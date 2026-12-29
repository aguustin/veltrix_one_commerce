import { Injectable } from '@nestjs/common';
import type { CounterpartyDto, ObligationStatus } from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import type { Tx } from '../../core/db/prisma.service';
import { conflict, ZERO, type Dec } from '../ops/ops-common';

/**
 * Lo que Finanzas necesita de Caja. Caja lo registra al iniciar (Caja ya depende de Finanzas por
 * los gastos en efectivo; así se evita la dependencia circular).
 */
export interface CashPort {
  /**
   * Registra en el turno abierto de la caja el efectivo de un pago (−) o cobro (+) de Finanzas.
   * Valida el permiso para operar la caja y, si sale dinero, que alcance.
   */
  record(
    tx: Tx,
    input: {
      registerId: string;
      currency: string;
      amount: Dec;
      sourceId: string;
      note: string;
      reference: string | null;
    },
  ): Promise<{ shiftId: string; movementId: string }>;
  /** Revierte ese movimiento; el turno tiene que seguir abierto. */
  reverse(tx: Tx, input: { movementId: string; sourceId: string; note: string }): Promise<void>;
  /** Efectivo en todas las cajas (turnos abiertos, lo que quedó al cerrar y en tránsito). */
  available(tx: Tx): Promise<Map<string, Dec>>;
  /** Número del turno y caja, para mostrar el origen de un pago en efectivo. */
  shifts(
    tx: Tx,
    ids: string[],
  ): Promise<Map<string, { id: string; number: string; register: { id: string; name: string } }>>;
}

@Injectable()
export class FinanceBridge {
  private cashPort: CashPort | null = null;

  registerCash(port: CashPort) {
    this.cashPort = port;
  }

  get cash(): CashPort {
    if (!this.cashPort) throw conflict('method', 'unavailable');
    return this.cashPort;
  }
}

/** Estado de una obligación según lo pagado. */
export function obligationStatus(amount: Dec, paid: Dec): ObligationStatus {
  if (paid.gte(amount)) return 'paid';
  return paid.gt(0) ? 'partially_paid' : 'open';
}

export const ACTIVE_OBLIGATION: ObligationStatus[] = ['open', 'partially_paid'];

/** Contraparte para mostrar: proveedor registrado o nombre libre. */
export function counterpartyOf(
  row: { supplierId: string | null; counterpartyName: string | null },
  suppliers: Map<string, { id: string; name: string; tradeName: string | null }>,
): CounterpartyDto {
  if (row.supplierId) {
    const s = suppliers.get(row.supplierId);
    return { type: 'supplier', id: row.supplierId, name: s ? (s.tradeName ?? s.name) : '—' };
  }
  return { type: 'other', id: null, name: row.counterpartyName ?? '—' };
}

export async function supplierMap(tx: Tx, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  const rows = unique.length
    ? await tx.supplier.findMany({
        where: { id: { in: unique } },
        select: { id: true, name: true, tradeName: true },
      })
    : [];
  return new Map(rows.map((s) => [s.id, s]));
}

/** Suma por moneda. */
export function sumBy<T>(
  rows: T[],
  currency: (r: T) => string,
  value: (r: T) => Dec,
): Map<string, Dec> {
  const out = new Map<string, Dec>();
  for (const r of rows) out.set(currency(r), (out.get(currency(r)) ?? ZERO).plus(value(r)));
  return out;
}

/** Concilia una línea de extracto con un movimiento de la misma cuenta y el mismo importe. */
export async function linkStatementLine(
  tx: Tx,
  lineId: string,
  movementId: string,
  actor: string | null,
  now: Date,
) {
  await tx.$executeRaw`SELECT id FROM finance_statement_line WHERE id = ${lineId}::uuid FOR UPDATE`;
  await tx.$executeRaw`SELECT id FROM finance_movement WHERE id = ${movementId}::uuid FOR UPDATE`;
  const line = await tx.financeStatementLine.findUnique({
    where: { id: lineId },
    include: { statement: { select: { accountId: true } } },
  });
  const movement = await tx.financeMovement.findUnique({ where: { id: movementId } });
  if (!line) throw conflict('statementLineId', 'not_found');
  if (!movement) throw conflict('movementId', 'not_found');
  if (line.status !== 'unmatched') throw conflict('statementLineId', 'already_matched');
  if (movement.reconciledAt) throw conflict('movementId', 'already_reconciled');
  if (movement.accountId !== line.statement.accountId)
    throw conflict('movementId', 'other_account');
  if (!new Prisma.Decimal(movement.amount).eq(line.amount)) {
    throw conflict('movementId', 'amount_mismatch');
  }
  await tx.financeStatementLine.update({
    where: { id: lineId },
    data: { status: 'matched', movementId, decidedAt: now, decidedBy: actor },
  });
  await tx.financeMovement.update({
    where: { id: movementId },
    data: { reconciledAt: now, reconciledBy: actor, statementLineId: lineId },
  });
}
