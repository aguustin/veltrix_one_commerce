import { randomInt } from 'node:crypto';
import type {
  AuthorizationResult,
  FiscalAdapter,
  FiscalVoucher,
  RegisteredVoucher,
} from './fiscal.port';

/**
 * Adaptador simulado (desarrollo y demostraciones): no se conecta con ARCA. La numeración la
 * lleva el servicio con los comprobantes guardados; el CAE es de prueba (14 dígitos que empiezan
 * con 0) y vence a los 10 días, como uno real.
 */
export class SimulatedFiscalAdapter implements FiscalAdapter {
  constructor(
    private readonly lastLocal: (pointOfSale: number, typeCode: number) => Promise<number>,
  ) {}

  ticket() {
    return Promise.resolve(null);
  }

  lastNumber(_c: unknown, pointOfSale: number, typeCode: number): Promise<number> {
    return this.lastLocal(pointOfSale, typeCode);
  }

  consult(): Promise<RegisteredVoucher | null> {
    return Promise.resolve(null);
  }

  authorize(_c: unknown, voucher: FiscalVoucher): Promise<AuthorizationResult> {
    const cae = `0${String(randomInt(10 ** 6, 10 ** 7 - 1))}${String(randomInt(10 ** 5, 10 ** 6 - 1))}0`;
    const due = new Date(`${voucher.issuedOn}T00:00:00Z`);
    due.setUTCDate(due.getUTCDate() + 10);
    return Promise.resolve({
      status: 'authorized',
      cae: cae.slice(0, 14),
      caeDueOn: due.toISOString().slice(0, 10),
      observations: [],
    });
  }
}
