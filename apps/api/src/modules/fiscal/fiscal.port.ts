/**
 * Puerto de facturación electrónica (P02). Ventas no conoce a ARCA: pide comprobantes a
 * `FiscalService`, que usa un adaptador según el entorno de la organización.
 */
export interface FiscalCredentials {
  cuit: string;
  certificatePem: string | null;
  privateKeyPem: string | null;
  /** Ticket de acceso vigente (WSAA), si hay. */
  ticket: AccessTicket | null;
}

export interface AccessTicket {
  token: string;
  sign: string;
  expiresAt: Date;
}

export interface FiscalVoucher {
  pointOfSale: number;
  typeCode: number;
  number: number;
  /** AAAA-MM-DD. */
  issuedOn: string;
  receiver: { docType: number; docNumber: string; ivaConditionId: number };
  currency: 'PES' | 'DOL';
  exchangeRate: string;
  total: string;
  netTaxed: string;
  netUntaxed: string;
  exempt: string;
  taxTotal: string;
  taxes: { arcaId: number; base: string; amount: string }[];
  associated: { typeCode: number; pointOfSale: number; number: number; issuedOn: string } | null;
}

export interface FiscalObservation {
  code: string;
  message: string;
}

export type AuthorizationResult =
  | { status: 'authorized'; cae: string; caeDueOn: string; observations: FiscalObservation[] }
  | { status: 'rejected'; observations: FiscalObservation[] };

/** El comprobante tal como lo tiene ARCA (para conciliar un intento sin respuesta). */
export interface RegisteredVoucher {
  number: number;
  issuedOn: string;
  total: string;
  docNumber: string;
  cae: string;
  caeDueOn: string;
}

/** Sin respuesta de ARCA (red, caída, demora): el comprobante queda en contingencia. */
export class FiscalUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FiscalUnavailableError';
  }
}

export interface FiscalAdapter {
  /** Autentica (WSAA) si hace falta y devuelve el ticket a guardar. */
  ticket(credentials: FiscalCredentials): Promise<AccessTicket | null>;
  lastNumber(
    credentials: FiscalCredentials,
    pointOfSale: number,
    typeCode: number,
  ): Promise<number>;
  consult(
    credentials: FiscalCredentials,
    pointOfSale: number,
    typeCode: number,
    number: number,
  ): Promise<RegisteredVoucher | null>;
  authorize(credentials: FiscalCredentials, voucher: FiscalVoucher): Promise<AuthorizationResult>;
}
