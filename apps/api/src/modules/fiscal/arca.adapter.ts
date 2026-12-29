import { signCms } from './cms';
import {
  FiscalUnavailableError,
  type AccessTicket,
  type AuthorizationResult,
  type FiscalAdapter,
  type FiscalCredentials,
  type FiscalObservation,
  type FiscalVoucher,
  type RegisteredVoucher,
} from './fiscal.port';

const URLS = {
  homologation: {
    wsaa: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms',
    wsfe: 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx',
  },
  production: {
    wsaa: 'https://wsaa.afip.gov.ar/ws/services/LoginCms',
    wsfe: 'https://servicios1.afip.gov.ar/wsfev1/service.asmx',
  },
} as const;

const FE_NS = 'http://ar.gov.afip.dif.FEV1/';
const TIMEOUT_MS = 20_000;

const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (v: string) =>
  v
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/** Primer valor de un elemento (sin importar el prefijo del espacio de nombres). */
const tag = (xml: string, name: string): string | null => {
  const m = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(
    xml,
  );
  return m ? m[1]!.trim() : null;
};
const all = (xml: string, name: string): string[] =>
  [
    ...xml.matchAll(
      new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'g'),
    ),
  ].map((m) => m[1]!);
const ymd = (d: string) => d.replace(/-/g, '');
const fromYmd = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

/**
 * Adaptador oficial de ARCA (P02): WSAA (`loginCms` con el ticket firmado en CMS) y WSFEv1
 * (`FECompUltimoAutorizado`, `FECompConsultar`, `FECAESolicitar`) por SOAP.
 *
 * NO PROBADO contra ARCA: falta el CUIT, el certificado y el punto de venta de la organización
 * (D45). La firma CMS se verificó con OpenSSL; los mensajes siguen el manual de WSFEv1.
 */
export class ArcaFiscalAdapter implements FiscalAdapter {
  constructor(private readonly environment: 'homologation' | 'production') {}

  async ticket(c: FiscalCredentials): Promise<AccessTicket | null> {
    if (c.ticket && c.ticket.expiresAt.getTime() > Date.now() + 10 * 60_000) return c.ticket;
    if (!c.certificatePem || !c.privateKeyPem) throw new Error('certificate_missing');
    const now = Date.now();
    const iso = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, '-00:00');
    const tra =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<loginTicketRequest version="1.0"><header>' +
      `<uniqueId>${Math.floor(now / 1000)}</uniqueId>` +
      `<generationTime>${iso(now - 10 * 60_000)}</generationTime>` +
      `<expirationTime>${iso(now + 10 * 60_000)}</expirationTime>` +
      '</header><service>wsfe</service></loginTicketRequest>';
    const cms = signCms(tra, c.certificatePem, c.privateKeyPem);
    const body =
      '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" ' +
      'xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov"><soapenv:Header/><soapenv:Body>' +
      `<wsaa:loginCms><wsaa:in0>${cms}</wsaa:in0></wsaa:loginCms></soapenv:Body></soapenv:Envelope>`;
    const xml = await this.soap(URLS[this.environment].wsaa, '', body);
    const fault = tag(xml, 'faultstring');
    if (fault) {
      // Ya hay un ticket vigente emitido para este certificado: ARCA no da otro hasta que venza.
      throw new Error(`wsaa: ${unesc(fault)}`);
    }
    const ret = unesc(tag(xml, 'loginCmsReturn') ?? '');
    const token = tag(ret, 'token');
    const sign = tag(ret, 'sign');
    const exp = tag(ret, 'expirationTime');
    if (!token || !sign || !exp) throw new FiscalUnavailableError('wsaa: respuesta inválida');
    return { token, sign, expiresAt: new Date(exp) };
  }

  private auth(c: FiscalCredentials) {
    if (!c.ticket) throw new Error('ticket_missing');
    return `<ar:Auth><ar:Token>${c.ticket.token}</ar:Token><ar:Sign>${c.ticket.sign}</ar:Sign><ar:Cuit>${c.cuit}</ar:Cuit></ar:Auth>`;
  }

  private envelope(inner: string) {
    return (
      `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="${FE_NS}">` +
      `<soapenv:Header/><soapenv:Body>${inner}</soapenv:Body></soapenv:Envelope>`
    );
  }

  async lastNumber(c: FiscalCredentials, pointOfSale: number, typeCode: number): Promise<number> {
    const xml = await this.fe(
      'FECompUltimoAutorizado',
      `<ar:FECompUltimoAutorizado>${this.auth(c)}<ar:PtoVta>${pointOfSale}</ar:PtoVta><ar:CbteTipo>${typeCode}</ar:CbteTipo></ar:FECompUltimoAutorizado>`,
    );
    this.assertNoErrors(xml);
    return Number(tag(xml, 'CbteNro') ?? 0);
  }

  async consult(
    c: FiscalCredentials,
    pointOfSale: number,
    typeCode: number,
    number: number,
  ): Promise<RegisteredVoucher | null> {
    const xml = await this.fe(
      'FECompConsultar',
      `<ar:FECompConsultar>${this.auth(c)}<ar:FeCompConsReq><ar:CbteTipo>${typeCode}</ar:CbteTipo><ar:CbteNro>${number}</ar:CbteNro><ar:PtoVta>${pointOfSale}</ar:PtoVta></ar:FeCompConsReq></ar:FECompConsultar>`,
    );
    const result = tag(xml, 'ResultGet');
    if (!result) return null;
    const cae = tag(result, 'CodAutorizacion');
    if (!cae) return null;
    return {
      number: Number(tag(result, 'CbteDesde')),
      issuedOn: fromYmd(tag(result, 'CbteFch') ?? ''),
      total: tag(result, 'ImpTotal') ?? '0',
      docNumber: tag(result, 'DocNro') ?? '0',
      cae,
      caeDueOn: fromYmd(tag(result, 'FchVto') ?? ''),
    };
  }

  async authorize(c: FiscalCredentials, v: FiscalVoucher): Promise<AuthorizationResult> {
    const iva = v.taxes.length
      ? `<ar:Iva>${v.taxes
          .map(
            (t) =>
              `<ar:AlicIva><ar:Id>${t.arcaId}</ar:Id><ar:BaseImp>${t.base}</ar:BaseImp><ar:Importe>${t.amount}</ar:Importe></ar:AlicIva>`,
          )
          .join('')}</ar:Iva>`
      : '';
    const assoc = v.associated
      ? `<ar:CbtesAsoc><ar:CbteAsoc><ar:Tipo>${v.associated.typeCode}</ar:Tipo><ar:PtoVta>${v.associated.pointOfSale}</ar:PtoVta><ar:Nro>${v.associated.number}</ar:Nro><ar:CbteFch>${ymd(v.associated.issuedOn)}</ar:CbteFch></ar:CbteAsoc></ar:CbtesAsoc>`
      : '';
    // El orden de los elementos sigue el esquema de WSFEv1.
    const detail =
      '<ar:FECAEDetRequest>' +
      '<ar:Concepto>1</ar:Concepto>' +
      `<ar:DocTipo>${v.receiver.docType}</ar:DocTipo>` +
      `<ar:DocNro>${esc(v.receiver.docNumber)}</ar:DocNro>` +
      `<ar:CbteDesde>${v.number}</ar:CbteDesde><ar:CbteHasta>${v.number}</ar:CbteHasta>` +
      `<ar:CbteFch>${ymd(v.issuedOn)}</ar:CbteFch>` +
      `<ar:ImpTotal>${v.total}</ar:ImpTotal>` +
      `<ar:ImpTotConc>${v.netUntaxed}</ar:ImpTotConc>` +
      `<ar:ImpNeto>${v.netTaxed}</ar:ImpNeto>` +
      `<ar:ImpOpEx>${v.exempt}</ar:ImpOpEx>` +
      '<ar:ImpTrib>0.00</ar:ImpTrib>' +
      `<ar:ImpIVA>${v.taxTotal}</ar:ImpIVA>` +
      `<ar:MonId>${v.currency}</ar:MonId><ar:MonCotiz>${v.exchangeRate}</ar:MonCotiz>` +
      `<ar:CondicionIVAReceptorId>${v.receiver.ivaConditionId}</ar:CondicionIVAReceptorId>` +
      assoc +
      iva +
      '</ar:FECAEDetRequest>';
    const xml = await this.fe(
      'FECAESolicitar',
      `<ar:FECAESolicitar>${this.auth(c)}<ar:FeCAEReq><ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>${v.pointOfSale}</ar:PtoVta><ar:CbteTipo>${v.typeCode}</ar:CbteTipo></ar:FeCabReq><ar:FeDetReq>${detail}</ar:FeDetReq></ar:FeCAEReq></ar:FECAESolicitar>`,
    );
    const observations: FiscalObservation[] = [
      ...this.items(xml, 'Obs'),
      ...this.items(xml, 'Err'),
      ...this.items(xml, 'Evt'),
    ];
    const det = tag(xml, 'FECAEDetResponse') ?? '';
    const result = tag(det, 'Resultado') ?? tag(xml, 'Resultado');
    const cae = tag(det, 'CAE');
    if (result === 'A' && cae) {
      return {
        status: 'authorized',
        cae,
        caeDueOn: fromYmd(tag(det, 'CAEFchVto') ?? ''),
        observations,
      };
    }
    if (result === 'R' || observations.length) return { status: 'rejected', observations };
    throw new FiscalUnavailableError('wsfe: respuesta sin resultado');
  }

  private items(xml: string, name: string): FiscalObservation[] {
    return all(xml, name).map((o) => ({
      code: tag(o, 'Code') ?? '',
      message: unesc(tag(o, 'Msg') ?? ''),
    }));
  }

  private assertNoErrors(xml: string) {
    const errors = this.items(xml, 'Err');
    if (errors.length)
      throw new Error(`wsfe: ${errors.map((e) => `${e.code} ${e.message}`).join('; ')}`);
  }

  private fe(method: string, inner: string) {
    return this.soap(URLS[this.environment].wsfe, `${FE_NS}${method}`, this.envelope(inner));
  }

  /** Errores de red, de servidor (5xx) o demoras → contingencia; el resto, rechazo. */
  private async soap(url: string, action: string, body: string): Promise<string> {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${action}"` },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new FiscalUnavailableError(`arca: ${(error as Error).message}`);
    }
    const text = await res.text();
    if (res.status >= 500 && !tag(text, 'faultstring')) {
      throw new FiscalUnavailableError(`arca: HTTP ${res.status}`);
    }
    return text;
  }
}
