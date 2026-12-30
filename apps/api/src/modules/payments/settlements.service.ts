import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type CancelSettlement,
  type CreatePaymentCondition,
  type CreatePaymentProvider,
  type CreateSettlement,
  type CreditSettlement,
  type ImportSettlement,
  type PaymentConditionDto,
  type PaymentProviderDto,
  type PaymentProviderOption,
  type ResolveSettlement,
  type SettlementDto,
  type SettlementLineMatch,
  type SettlementPage,
  type SettlementQuery,
  type UpdatePaymentCondition,
  type UpdatePaymentProvider,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId } from '@commerce/shared';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { AccountsService } from '../finance/accounts.service';
import { SecretBox } from '../../core/security/secret-box';
import {
  amount,
  asDate,
  assertVersion,
  branchRefs,
  conflict,
  D,
  day,
  invalid,
  memberOf,
  memberRefs,
  nextNumber,
  notFound,
  ZERO,
  type Dec,
} from '../ops/ops-common';

type ProviderRow = Prisma.PaymentProviderGetPayload<object>;
type ConditionRow = Prisma.PaymentConditionGetPayload<object>;
type SettlementRow = Prisma.PaymentSettlementGetPayload<object>;
type PaymentRow = Prisma.PaymentTransactionGetPayload<object>;

/** Tolerancia de redondeo al comparar netos. */
const CENT = new Prisma.Decimal('0.01');
const signed = (p: PaymentRow) => p.amount.times(p.direction === 'refund' ? -1 : 1);
const expectedOf = (p: PaymentRow) => p.netExpected ?? signed(p);

/**
 * Proveedores de pago con sus condiciones y la conciliación de sus liquidaciones (02 §8). Una
 * liquidación agrupa transacciones confirmadas del proveedor, informa bruto, comisiones, costos,
 * retenciones, ajustes y neto, y se acredita en uno o más depósitos. Las credenciales se guardan
 * cifradas y nunca se devuelven. Sólo existe la integración `manual`: no se inventan contratos de
 * proveedores externos.
 */
@Injectable()
export class SettlementsService {
  private readonly box: SecretBox;

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly accounts: AccountsService,
    @Inject(ENV) env: Env,
  ) {
    this.box = new SecretBox(env.PAYMENTS_SECRET_KEY, env.PAYMENTS_SECRET_KEY_PREVIOUS);
  }

  // ── Proveedores ──────────────────────────────────────────────
  providers(): Promise<PaymentProviderDto[]> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.paymentProvider.findMany({ orderBy: { name: 'asc' } });
      return this.providerDtos(tx, rows);
    });
  }

  /** Lo que necesita el punto de venta: proveedores activos y sus medios. */
  options(): Promise<PaymentProviderOption[]> {
    return this.tenantDb.run(async (tx) =>
      (
        await tx.paymentProvider.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } })
      ).map((p) => ({ id: p.id, name: p.name, methods: p.methods, defaultFor: p.defaultFor })),
    );
  }

  createProvider(input: CreatePaymentProvider): Promise<PaymentProviderDto> {
    return this.tenantDb.run(async (tx) => {
      if (await tx.paymentProvider.findFirst({ where: { name: input.name } })) {
        throw conflict('name', 'duplicate');
      }
      await this.assertDefaults(tx, input.defaultFor, null);
      const id = newId();
      await tx.paymentProvider.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          name: input.name,
          kind: input.kind,
          methods: input.methods,
          defaultFor: input.defaultFor,
          integration: input.integration,
          accountId: await this.accountFor(tx, input.accountId),
          credentials: input.credentials ? this.box.seal(input.credentials) : null,
          createdBy: this.access.current().memberId,
        },
      });
      await this.event(tx, 'payment_provider.created', DomainEventType.paymentProviderChanged, {
        entityType: 'payment_provider',
        id,
        context: this.providerContext(input, !!input.credentials),
      });
      return this.providerOf(tx, id);
    });
  }

  updateProvider(id: string, input: UpdatePaymentProvider): Promise<PaymentProviderDto> {
    return this.tenantDb.run(async (tx) => {
      const p = await tx.paymentProvider.findUnique({ where: { id } });
      if (!p) throw notFound();
      assertVersion(p.version, input.version);
      const clash = await tx.paymentProvider.findFirst({
        where: { name: input.name, id: { not: id } },
      });
      if (clash) throw conflict('name', 'duplicate');
      await this.assertDefaults(tx, input.isActive ? input.defaultFor : [], id);
      await tx.paymentProvider.update({
        where: { id },
        data: {
          name: input.name,
          kind: input.kind,
          methods: input.methods,
          defaultFor: input.isActive ? input.defaultFor : [],
          integration: input.integration,
          accountId: await this.accountFor(tx, input.accountId),
          isActive: input.isActive,
          ...(input.credentials !== undefined
            ? { credentials: input.credentials ? this.box.seal(input.credentials) : null }
            : {}),
          version: { increment: 1 },
        },
      });
      await this.event(tx, 'payment_provider.updated', DomainEventType.paymentProviderChanged, {
        entityType: 'payment_provider',
        id,
        context: {
          ...this.providerContext(input, input.credentials !== undefined),
          isActive: input.isActive,
        },
      });
      return this.providerOf(tx, id);
    });
  }

  /** Un medio tiene a lo sumo un proveedor predeterminado. */
  private async assertDefaults(tx: Tx, methods: string[], except: string | null) {
    if (!methods.length) return;
    const others = await tx.paymentProvider.findMany({
      where: { isActive: true, ...(except ? { id: { not: except } } : {}) },
    });
    if (others.some((o) => o.defaultFor.some((m) => methods.includes(m)))) {
      throw conflict('defaultFor', 'duplicate');
    }
  }

  private providerContext(
    input: { name: string; kind: string; methods: string[]; defaultFor: string[] },
    credentialsChanged: boolean,
  ) {
    // Las credenciales nunca entran a la auditoría: sólo que cambiaron.
    return {
      name: input.name,
      kind: input.kind,
      methods: input.methods,
      defaultFor: input.defaultFor,
      ...(credentialsChanged ? { credentialsChanged: true } : {}),
    };
  }

  private async providerOf(tx: Tx, id: string) {
    const row = await tx.paymentProvider.findUniqueOrThrow({ where: { id } });
    return (await this.providerDtos(tx, [row]))[0]!;
  }

  /** Cuenta de acreditación predeterminada: existente y activa. */
  private async accountFor(tx: Tx, accountId: string | null) {
    if (!accountId) return null;
    const a = await tx.financeAccount.findUnique({ where: { id: accountId } });
    if (!a || !a.isActive) throw invalid('accountId', 'not_found');
    return a.id;
  }

  private async providerDtos(tx: Tx, rows: ProviderRow[]): Promise<PaymentProviderDto[]> {
    const accounts = await tx.financeAccount.findMany({
      where: { id: { in: rows.map((r) => r.accountId).filter((x): x is string => !!x) } },
      select: { id: true, name: true },
    });
    const account = new Map(accounts.map((a) => [a.id, a]));
    const conditions = await tx.paymentCondition.findMany({
      where: { providerId: { in: rows.map((r) => r.id) } },
      orderBy: [{ method: 'asc' }, { createdAt: 'asc' }],
    });
    const branches = await branchRefs(
      tx,
      conditions.map((c) => c.branchId).filter((x): x is string => !!x),
    );
    const dto = (c: ConditionRow) => conditionDto(c, branches);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      methods: r.methods,
      defaultFor: r.defaultFor,
      integration: 'manual' as const,
      hasCredentials: !!r.credentials,
      account: r.accountId ? (account.get(r.accountId) ?? null) : null,
      isActive: r.isActive,
      conditions: conditions.filter((c) => c.providerId === r.id).map(dto),
      version: r.version,
    }));
  }

  // ── Condiciones ──────────────────────────────────────────────
  createCondition(providerId: string, input: CreatePaymentCondition): Promise<PaymentProviderDto> {
    return this.tenantDb.run(async (tx) => {
      const p = await tx.paymentProvider.findUnique({ where: { id: providerId } });
      if (!p) throw notFound();
      await this.assertCondition(tx, p, input);
      const id = newId();
      await tx.paymentCondition.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          providerId,
          ...this.conditionData(input),
        },
      });
      await this.event(tx, 'payment_condition.created', DomainEventType.paymentConditionChanged, {
        entityType: 'payment_provider',
        id: providerId,
        context: { provider: p.name, conditionId: id, ...this.conditionContext(input) },
      });
      return this.providerOf(tx, providerId);
    });
  }

  updateCondition(id: string, input: UpdatePaymentCondition): Promise<PaymentProviderDto> {
    return this.tenantDb.run(async (tx) => {
      const c = await tx.paymentCondition.findUnique({ where: { id } });
      if (!c) throw notFound();
      assertVersion(c.version, input.version);
      const p = await tx.paymentProvider.findUniqueOrThrow({ where: { id: c.providerId } });
      await this.assertCondition(tx, p, input);
      await tx.paymentCondition.update({
        where: { id },
        data: { ...this.conditionData(input), isActive: input.isActive, version: { increment: 1 } },
      });
      await this.event(tx, 'payment_condition.updated', DomainEventType.paymentConditionChanged, {
        entityType: 'payment_provider',
        id: p.id,
        context: {
          provider: p.name,
          conditionId: id,
          ...this.conditionContext(input),
          isActive: input.isActive,
        },
      });
      return this.providerOf(tx, p.id);
    });
  }

  private async assertCondition(tx: Tx, p: ProviderRow, input: CreatePaymentCondition) {
    if (input.method && !p.methods.includes(input.method))
      throw invalid('method', 'invalid_option');
    if (input.branchId && !(await tx.branch.findUnique({ where: { id: input.branchId } }))) {
      throw invalid('branchId', 'not_found');
    }
  }

  private conditionData(input: CreatePaymentCondition) {
    return {
      method: input.method,
      cardBrand: input.cardBrand,
      installmentsFrom: input.installmentsFrom,
      installmentsTo: input.installmentsTo,
      branchId: input.branchId,
      feePercent: input.feePercent,
      fixedFee: input.fixedFee,
      financialCostPercent: input.financialCostPercent,
      withholdingPercent: input.withholdingPercent,
      settlementDays: input.settlementDays,
      validFrom: input.validFrom ? asDate(input.validFrom) : null,
      validUntil: input.validUntil ? asDate(input.validUntil) : null,
    };
  }

  private conditionContext(input: CreatePaymentCondition): Prisma.InputJsonObject {
    return {
      method: input.method,
      cardBrand: input.cardBrand,
      installmentsFrom: input.installmentsFrom,
      installmentsTo: input.installmentsTo,
      branchId: input.branchId,
      feePercent: input.feePercent,
      fixedFee: input.fixedFee,
      financialCostPercent: input.financialCostPercent,
      withholdingPercent: input.withholdingPercent,
      settlementDays: input.settlementDays,
    };
  }

  // ── Liquidaciones ────────────────────────────────────────────
  /** Conciliación manual: las transacciones elegidas componen la liquidación. */
  create(input: CreateSettlement): Promise<SettlementDto> {
    return this.tenantDb.run(async (tx) => {
      const provider = await this.provider(tx, input.providerId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`settlement:${provider.id}`}, 0))`;
      await this.lockPayments(tx, input.paymentIds);
      const payments = await tx.paymentTransaction.findMany({
        where: { id: { in: input.paymentIds } },
      });
      if (payments.length !== input.paymentIds.length) throw invalid('paymentIds', 'not_found');
      for (const p of payments) {
        if (
          p.providerId !== provider.id ||
          p.status !== 'confirmed' ||
          p.currency !== input.currency
        ) {
          throw invalid('paymentIds', 'invalid_option');
        }
        if (p.settlementId) throw conflict('paymentIds', 'already_settled');
      }
      const gross = payments.reduce((a, p) => a.plus(signed(p)), ZERO);
      const expectedNet = payments.reduce((a, p) => a.plus(expectedOf(p)), ZERO);
      const lines = payments.map((p) => ({
        paymentId: p.id,
        reference: p.reference,
        occurredOn: asDate(day(p.createdAt)!),
        gross: signed(p),
        fee: p.feeAmount,
        net: expectedOf(p),
        expectedNet: expectedOf(p),
        match: 'ok' as SettlementLineMatch,
      }));
      return this.persist(tx, provider, input, 'manual', {
        gross,
        fees: new D(input.fees),
        expectedNet,
        lines,
        net: gross
          .minus(input.fees)
          .minus(input.financialCosts)
          .minus(input.withholdings)
          .plus(input.adjustments),
      });
    });
  }

  /**
   * Conciliación importada: cada fila del resumen del proveedor se busca entre sus transacciones
   * confirmadas sin liquidar, primero por referencia y luego por importe y fecha. Las filas sin
   * coincidencia y los netos distintos quedan señalados como diferencias pendientes.
   */
  import(input: ImportSettlement): Promise<SettlementDto> {
    return this.tenantDb.run(async (tx) => {
      const provider = await this.provider(tx, input.providerId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`settlement:${provider.id}`}, 0))`;
      const candidates = await tx.paymentTransaction.findMany({
        where: {
          providerId: provider.id,
          status: 'confirmed',
          currency: input.currency,
          settlementId: null,
        },
        orderBy: { createdAt: 'asc' },
      });
      const used = new Set<string>();
      const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();
      const lines = input.rows.map((row) => {
        const gross = new D(row.gross);
        const ref = norm(row.reference);
        const free = candidates.filter((c) => !used.has(c.id));
        const match =
          (ref && free.find((c) => norm(c.reference) === ref || norm(c.number) === ref)) ||
          free.find((c) => signed(c).eq(gross) && (!row.date || day(c.createdAt) === row.date)) ||
          null;
        if (match) used.add(match.id);
        const net = new D(row.net);
        const expected = match ? expectedOf(match) : null;
        return {
          paymentId: match?.id ?? null,
          reference: row.reference,
          occurredOn: row.date ? asDate(row.date) : null,
          gross,
          fee: new D(row.fee),
          net,
          expectedNet: expected,
          match: (!match
            ? 'unmatched'
            : net.minus(expected!).abs().lt(CENT)
              ? 'ok'
              : 'amount_difference') as SettlementLineMatch,
        };
      });
      const sum = (pick: (l: (typeof lines)[number]) => Dec) =>
        lines.reduce((a, l) => a.plus(pick(l)), ZERO);
      return this.persist(tx, provider, input, 'import', {
        gross: sum((l) => l.gross),
        fees: sum((l) => l.fee),
        expectedNet: sum((l) => l.expectedNet ?? ZERO),
        lines,
        net: sum((l) => l.net)
          .minus(input.financialCosts)
          .minus(input.withholdings)
          .plus(input.adjustments),
      });
    });
  }

  private async persist(
    tx: Tx,
    provider: ProviderRow,
    input: CreateSettlement | ImportSettlement,
    source: 'manual' | 'import',
    totals: {
      gross: Dec;
      fees: Dec;
      net: Dec;
      expectedNet: Dec;
      lines: {
        paymentId: string | null;
        reference: string | null;
        occurredOn: Date | null;
        gross: Dec;
        fee: Dec;
        net: Dec;
        expectedNet: Dec | null;
        match: SettlementLineMatch;
      }[];
    },
  ): Promise<SettlementDto> {
    const ctx = this.access.current();
    const id = newId();
    const number = await nextNumber(tx, 'payment_settlement', 'LQ');
    const difference = totals.net.minus(totals.expectedNet);
    const issues = totals.lines.filter((l) => l.match !== 'ok').length;
    const differenceStatus = difference.abs().gte(CENT) || issues ? 'pending' : 'none';
    await tx.paymentSettlement.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        number,
        providerId: provider.id,
        reference: input.reference,
        source,
        currency: input.currency,
        settledOn: asDate(input.settledOn),
        gross: totals.gross,
        fees: totals.fees,
        financialCosts: input.financialCosts,
        withholdings: input.withholdings,
        adjustments: input.adjustments,
        net: totals.net,
        expectedNet: totals.expectedNet,
        status: 'open',
        differenceStatus,
        note: input.note,
        createdBy: ctx.memberId,
        lines: { create: totals.lines.map((l) => ({ id: newId(), ...l })) },
      },
    });
    const matched = totals.lines.map((l) => l.paymentId).filter((x): x is string => !!x);
    await tx.paymentTransaction.updateMany({
      where: { id: { in: matched } },
      data: { settlementId: id, version: { increment: 1 } },
    });
    await this.event(tx, 'payment_settlement.recorded', DomainEventType.settlementRecorded, {
      entityType: 'payment_settlement',
      id,
      context: {
        number,
        provider: provider.name,
        source,
        currency: input.currency,
        gross: amount(totals.gross, input.currency),
        net: amount(totals.net, input.currency),
        expectedNet: amount(totals.expectedNet, input.currency),
        payments: matched.length,
        issues,
      },
    });
    return this.detailOf(tx, id);
  }

  /** Acreditación (total o parcial) del neto en la cuenta. */
  credit(id: string, input: CreditSettlement): Promise<SettlementDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const s = await this.lock(tx, id, input.version);
      if (s.status !== 'open' && s.status !== 'partially_credited') {
        throw conflict('status', 'not_open');
      }
      const value = new D(input.amount);
      const credited = s.creditedAmount.plus(value);
      if (credited.gt(s.net)) throw invalid('amount', 'exceeds_pending');
      const creditId = newId();
      // La acreditación en una cuenta de Finanzas genera su movimiento, en la misma operación.
      const movement = input.accountId
        ? await this.accounts.recordFromSource(
            tx,
            {
              accountId: input.accountId,
              kind: 'settlement_credit',
              currency: s.currency,
              amount: value,
              occurredOn: input.creditedOn,
              description: `Acreditación de la liquidación ${s.number}`,
              reference: input.reference ?? s.reference,
              sourceType: 'payment_settlement_credit',
              sourceId: creditId,
            },
            ctx.memberId,
          )
        : null;
      await tx.paymentSettlementCredit.create({
        data: {
          id: creditId,
          organizationId: currentOrganizationId(),
          settlementId: id,
          accountId: input.accountId,
          creditedOn: asDate(input.creditedOn),
          amount: value,
          reference: input.reference,
          note: input.note,
          createdBy: ctx.memberId,
        },
      });
      await tx.paymentSettlement.update({
        where: { id },
        data: {
          creditedAmount: credited,
          status: credited.eq(s.net) ? 'credited' : 'partially_credited',
          version: { increment: 1 },
        },
      });
      await this.event(tx, 'payment_settlement.credited', DomainEventType.settlementCredited, {
        entityType: 'payment_settlement',
        id,
        context: {
          number: s.number,
          amount: amount(value, s.currency),
          creditedOn: input.creditedOn,
          ...(input.reference ? { reference: input.reference } : {}),
          ...(movement ? { financeMovement: movement.number } : {}),
        },
      });
      return this.detailOf(tx, id);
    });
  }

  resolve(id: string, input: ResolveSettlement): Promise<SettlementDto> {
    return this.tenantDb.run(async (tx) => {
      const s = await this.lock(tx, id, input.version);
      if (s.differenceStatus !== 'pending') throw conflict('status', 'not_pending');
      await tx.paymentSettlement.update({
        where: { id },
        data: {
          differenceStatus: 'resolved',
          differenceNote: input.note,
          version: { increment: 1 },
        },
      });
      await this.event(
        tx,
        'payment_settlement.difference_resolved',
        DomainEventType.settlementResolved,
        {
          entityType: 'payment_settlement',
          id,
          context: {
            number: s.number,
            difference: amount(s.net.minus(s.expectedNet), s.currency),
            note: input.note,
          },
        },
      );
      return this.detailOf(tx, id);
    });
  }

  /** Sólo sin acreditaciones: las transacciones vuelven a quedar sin liquidar. */
  cancel(id: string, input: CancelSettlement): Promise<SettlementDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const s = await this.lock(tx, id, input.version);
      if (s.status !== 'open' || !s.creditedAmount.isZero())
        throw conflict('status', 'has_credits');
      await tx.paymentTransaction.updateMany({
        where: { settlementId: id },
        data: { settlementId: null, version: { increment: 1 } },
      });
      await tx.paymentSettlement.update({
        where: { id },
        data: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: ctx.memberId,
          note: input.reason,
          version: { increment: 1 },
        },
      });
      await this.event(tx, 'payment_settlement.cancelled', DomainEventType.settlementCancelled, {
        entityType: 'payment_settlement',
        id,
        context: { number: s.number, reason: input.reason },
      });
      return this.detailOf(tx, id);
    });
  }

  list(query: SettlementQuery): Promise<SettlementPage> {
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.paymentSettlement.findMany({
        where: {
          AND: [
            query.providerId ? { providerId: query.providerId } : {},
            query.status ? { status: query.status } : {},
            query.differenceStatus ? { differenceStatus: query.differenceStatus } : {},
            page.where ?? {},
          ],
        },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      const dtos = await this.dtos(tx, result.items, false);
      return {
        items: dtos.map(({ lines: _l, credits: _c, ...row }) => row),
        nextCursor: result.nextCursor,
      };
    });
  }

  detail(id: string): Promise<SettlementDto> {
    return this.tenantDb.run((tx) => this.detailOf(tx, id));
  }

  private async detailOf(tx: Tx, id: string): Promise<SettlementDto> {
    const s = await tx.paymentSettlement.findUnique({ where: { id } });
    if (!s) throw notFound();
    return (await this.dtos(tx, [s], true))[0]!;
  }

  private async dtos(tx: Tx, rows: SettlementRow[], full: boolean): Promise<SettlementDto[]> {
    const ctx = this.access.current();
    const ids = rows.map((r) => r.id);
    const [providers, lines, credits, issues] = await Promise.all([
      tx.paymentProvider.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.providerId))] } },
        select: { id: true, name: true },
      }),
      full
        ? tx.paymentSettlementLine.findMany({ where: { settlementId: { in: ids } } })
        : Promise.resolve([]),
      full
        ? tx.paymentSettlementCredit.findMany({
            where: { settlementId: { in: ids } },
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve([]),
      tx.paymentSettlementLine.groupBy({
        by: ['settlementId'],
        where: { settlementId: { in: ids }, match: { not: 'ok' } },
        _count: { _all: true },
      }),
    ]);
    const [payments, members] = await Promise.all([
      tx.paymentTransaction.findMany({
        where: { id: { in: lines.map((l) => l.paymentId).filter((x): x is string => !!x) } },
      }),
      memberRefs(tx, [...rows.map((r) => r.createdBy), ...credits.map((c) => c.createdBy)]),
    ]);
    const providerOf = new Map(providers.map((p) => [p.id, p]));
    const paymentOf = new Map(payments.map((p) => [p.id, p]));
    const creditAccounts = await tx.financeAccount.findMany({
      where: { id: { in: credits.map((c) => c.accountId).filter((x): x is string => !!x) } },
      select: { id: true, name: true },
    });
    const creditAccount = new Map(creditAccounts.map((a) => [a.id, a]));
    const issuesOf = new Map(issues.map((i) => [i.settlementId, i._count._all]));
    const reconcile = this.access.has(ctx, 'payments.reconcile');
    return rows.map((s) => {
      const c = s.currency;
      const active = s.status !== 'cancelled';
      return {
        id: s.id,
        number: s.number,
        provider: providerOf.get(s.providerId) ?? { id: s.providerId, name: '—' },
        reference: s.reference,
        source: s.source as 'manual' | 'import',
        currency: c,
        settledOn: day(s.settledOn)!,
        gross: amount(s.gross, c),
        fees: amount(s.fees, c),
        financialCosts: amount(s.financialCosts, c),
        withholdings: amount(s.withholdings, c),
        adjustments: amount(s.adjustments, c),
        net: amount(s.net, c),
        expectedNet: amount(s.expectedNet, c),
        difference: amount(s.net.minus(s.expectedNet), c),
        creditedAmount: amount(s.creditedAmount, c),
        pendingCredit: amount(active ? s.net.minus(s.creditedAmount) : 0, c),
        status: s.status,
        differenceStatus: s.differenceStatus,
        differenceNote: s.differenceNote,
        note: s.note,
        issues: issuesOf.get(s.id) ?? 0,
        lines: lines
          .filter((l) => l.settlementId === s.id)
          .map((l) => {
            const p = l.paymentId ? paymentOf.get(l.paymentId) : null;
            return {
              id: l.id,
              payment: p
                ? {
                    id: p.id,
                    number: p.number,
                    direction: p.direction,
                    method: p.method,
                    amount: amount(p.amount, p.currency),
                    createdAt: p.createdAt.toISOString(),
                  }
                : null,
              reference: l.reference,
              occurredOn: day(l.occurredOn),
              gross: amount(l.gross, c),
              fee: amount(l.fee, c),
              net: amount(l.net, c),
              expectedNet: l.expectedNet ? amount(l.expectedNet, c) : null,
              match: l.match as SettlementLineMatch,
            };
          }),
        credits: credits
          .filter((x) => x.settlementId === s.id)
          .map((x) => ({
            id: x.id,
            account: x.accountId
              ? (creditAccount.get(x.accountId) ?? { id: x.accountId, name: '—' })
              : null,
            creditedOn: day(x.creditedOn)!,
            amount: amount(x.amount, c),
            reference: x.reference,
            note: x.note,
            createdAt: x.createdAt.toISOString(),
            createdBy: memberOf(members, x.createdBy),
          })),
        createdAt: s.createdAt.toISOString(),
        createdBy: memberOf(members, s.createdBy),
        cancelledAt: s.cancelledAt?.toISOString() ?? null,
        can: {
          credit:
            reconcile &&
            (s.status === 'open' || s.status === 'partially_credited') &&
            s.net.gt(s.creditedAmount),
          resolve: reconcile && s.differenceStatus === 'pending',
          cancel: reconcile && s.status === 'open' && s.creditedAmount.isZero(),
        },
        version: s.version,
      };
    });
  }

  private async provider(tx: Tx, id: string) {
    const p = await tx.paymentProvider.findUnique({ where: { id } });
    if (!p) throw invalid('providerId', 'not_found');
    return p;
  }

  private async lockPayments(tx: Tx, ids: string[]) {
    await tx.$executeRaw`SELECT id FROM payment_transaction WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
  }

  private async lock(tx: Tx, id: string, version: number) {
    await tx.$executeRaw`SELECT id FROM payment_settlement WHERE id = ${id}::uuid FOR UPDATE`;
    const s = await tx.paymentSettlement.findUnique({ where: { id } });
    if (!s) throw notFound();
    assertVersion(s.version, version);
    return s;
  }

  private async event(
    tx: Tx,
    action: string,
    eventType: DomainEventType,
    e: { entityType: string; id: string; context: Prisma.InputJsonObject },
  ) {
    await this.audit.record(tx, {
      category: 'operations',
      action,
      entityType: e.entityType,
      entityId: e.id,
      context: e.context,
    });
    await this.outbox.record(tx, {
      eventType,
      entityType: e.entityType,
      entityId: e.id,
      payload: e.context,
    });
  }
}

function conditionDto(
  c: ConditionRow,
  branches: Map<string, { id: string; name: string }>,
): PaymentConditionDto {
  return {
    id: c.id,
    providerId: c.providerId,
    method: c.method,
    cardBrand: c.cardBrand,
    installmentsFrom: c.installmentsFrom,
    installmentsTo: c.installmentsTo,
    branch: c.branchId ? (branches.get(c.branchId) ?? { id: c.branchId, name: '—' }) : null,
    feePercent: new D(c.feePercent).toFixed(2),
    fixedFee: new D(c.fixedFee).toFixed(2),
    financialCostPercent: new D(c.financialCostPercent).toFixed(2),
    withholdingPercent: new D(c.withholdingPercent).toFixed(2),
    settlementDays: c.settlementDays,
    validFrom: day(c.validFrom),
    validUntil: day(c.validUntil),
    isActive: c.isActive,
    version: c.version,
  };
}
