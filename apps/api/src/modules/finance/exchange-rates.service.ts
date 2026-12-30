import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateExchangeRate,
  ExchangeRateEntry,
  ExchangeRateLookup,
  ExchangeRatePage,
  ExchangeRateQuery,
  UpdateExchangeRate,
} from '@commerce/contracts';
import { Prisma, type ExchangeRate } from '@commerce/db';
import { newId, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { keyset } from '../../core/db/keyset';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  asDate,
  assertVersion,
  conflict,
  day,
  invalid,
  memberRefs,
  notFound,
  orgContext,
} from '../ops/ops-common';

/**
 * Origen automático de cotizaciones (P07). Todavía no hay ninguno conectado: el proveedor oficial
 * (BCRA, ARCA o un servicio de la plataforma, C10) queda como dependencia. Cuando exista, una tarea
 * lo llama y entrega lo obtenido a `ExchangeRatesService.importAutomatic`.
 */
export interface RateSource {
  /** Identificador que queda en `source` (p. ej. `bcra`). */
  readonly id: string;
  fetch(
    baseCurrency: string,
    currencies: string[],
    on: string,
  ): Promise<{ currency: string; rate: string }[]>;
}

/** Cotizaciones por moneda y fecha hacia la moneda base (P07, D108). */
@Injectable()
export class ExchangeRatesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  list(q: ExchangeRateQuery): Promise<ExchangeRatePage> {
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [
          { field: 'rateDate', dir: 'desc', date: true },
          { field: 'currency', dir: 'asc' },
        ],
        q.cursor,
        q.limit,
      );
      const where: Prisma.ExchangeRateWhereInput = {
        ...(q.currency ? { currency: q.currency } : {}),
        ...(q.from || q.to
          ? {
              rateDate: {
                ...(q.from ? { gte: asDate(q.from) } : {}),
                ...(q.to ? { lte: asDate(q.to) } : {}),
              },
            }
          : {}),
      };
      const rows = await tx.exchangeRate.findMany({
        where: page.where ? { AND: [where, page.where] } : where,
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      return { ...result, items: await this.dtos(tx, result.items) };
    });
  }

  /** Cotización vigente en una fecha: la del día o la anterior más reciente. */
  lookup(currency: string, on: string): Promise<ExchangeRateLookup> {
    return this.tenantDb.run(async (tx) => {
      const { baseCurrency } = await orgContext(tx);
      if (currency === baseCurrency)
        return { currency, on, rate: '1', rateDate: on, estimated: false };
      const row = await tx.exchangeRate.findFirst({
        where: { currency, rateDate: { lte: asDate(on) } },
        orderBy: { rateDate: 'desc' },
      });
      const rateDate = row ? day(row.rateDate) : null;
      return {
        currency,
        on,
        rate: row ? row.rate.toFixed() : null,
        rateDate,
        estimated: !!rateDate && rateDate !== on,
      };
    });
  }

  create(input: CreateExchangeRate): Promise<ExchangeRateEntry> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.assertForeign(tx, input.currency);
      const clash = await tx.exchangeRate.findFirst({
        where: { currency: input.currency, rateDate: asDate(input.rateDate) },
        select: { id: true },
      });
      if (clash) throw conflict('rateDate', 'duplicate');
      const row = await tx.exchangeRate.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          currency: input.currency,
          rateDate: asDate(input.rateDate),
          rate: input.rate,
          note: input.note,
          createdBy: ctx.memberId,
          updatedBy: ctx.memberId,
        },
      });
      await this.record(tx, 'exchange_rate.created', row, { rate: row.rate.toFixed() });
      return (await this.dtos(tx, [row]))[0]!;
    });
  }

  /** Corregir una cotización. Si era automática, pasa a manual: ya no la pisa el proveedor. */
  update(id: string, input: UpdateExchangeRate): Promise<ExchangeRateEntry> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const before = await tx.exchangeRate.findUnique({ where: { id } });
      if (!before) throw notFound();
      assertVersion(before.version, input.version);
      const row = await tx.exchangeRate.update({
        where: { id },
        data: {
          rate: input.rate,
          note: input.note,
          source: 'manual',
          version: { increment: 1 },
          updatedAt: this.clock.now(),
          updatedBy: ctx.memberId,
        },
      });
      await this.record(tx, 'exchange_rate.updated', row, {
        before: { rate: before.rate.toFixed(), source: before.source },
        after: { rate: row.rate.toFixed(), source: row.source },
      });
      return (await this.dtos(tx, [row]))[0]!;
    });
  }

  /** Borrar no cambia ningún documento: cada uno conserva su propia tasa. */
  remove(id: string, version: number): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const row = await tx.exchangeRate.findUnique({ where: { id } });
      if (!row) throw notFound();
      assertVersion(row.version, version);
      await tx.exchangeRate.delete({ where: { id } });
      await this.record(tx, 'exchange_rate.deleted', row, { rate: row.rate.toFixed() });
    });
  }

  /**
   * Carga lo que trae un proveedor automático para la organización actual. Nunca reemplaza una
   * cotización manual (regla del CRM); sí actualiza una automática anterior del mismo día.
   */
  async importAutomatic(
    tx: Tx,
    source: RateSource,
    on: string,
    rates: { currency: string; rate: string }[],
  ): Promise<{ created: number; updated: number; keptManual: number }> {
    const out = { created: 0, updated: 0, keptManual: 0 };
    const { baseCurrency } = await orgContext(tx);
    for (const r of rates) {
      if (r.currency === baseCurrency || !(Number(r.rate) > 0)) continue;
      const existing = await tx.exchangeRate.findFirst({
        where: { currency: r.currency, rateDate: asDate(on) },
      });
      if (existing?.source === 'manual') {
        out.keptManual += 1;
        continue;
      }
      const row = existing
        ? await tx.exchangeRate.update({
            where: { id: existing.id },
            data: {
              rate: r.rate,
              source: source.id,
              version: { increment: 1 },
              updatedAt: this.clock.now(),
              updatedBy: null,
            },
          })
        : await tx.exchangeRate.create({
            data: {
              id: newId(),
              organizationId: currentOrganizationId(),
              currency: r.currency,
              rateDate: asDate(on),
              rate: r.rate,
              source: source.id,
            },
          });
      await this.record(tx, existing ? 'exchange_rate.updated' : 'exchange_rate.created', row, {
        rate: row.rate.toFixed(),
      });
      if (existing) out.updated += 1;
      else out.created += 1;
    }
    return out;
  }

  private async assertForeign(tx: Tx, currency: string): Promise<void> {
    const { baseCurrency } = await orgContext(tx);
    if (!baseCurrency) throw invalid('currency', 'base_currency_missing');
    if (currency === baseCurrency) throw invalid('currency', 'base_currency');
  }

  private async record(
    tx: Tx,
    action: string,
    row: ExchangeRate,
    extra: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'data',
      action,
      entityType: 'exchange_rate',
      entityId: row.id,
      context: {
        currency: row.currency,
        rateDate: day(row.rateDate),
        source: row.source,
        ...extra,
      },
    });
  }

  private async dtos(tx: Tx, rows: ExchangeRate[]): Promise<ExchangeRateEntry[]> {
    const members = await memberRefs(
      tx,
      rows.map((r) => r.updatedBy),
    );
    return rows.map((r) => ({
      id: r.id,
      currency: r.currency,
      rateDate: day(r.rateDate)!,
      rate: r.rate.toFixed(),
      source: r.source,
      note: r.note,
      version: r.version,
      updatedAt: r.updatedAt.toISOString(),
      updatedBy: r.updatedBy ? (members.get(r.updatedBy) ?? null) : null,
    }));
  }
}
