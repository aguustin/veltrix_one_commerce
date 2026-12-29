import { Injectable } from '@nestjs/common';
import {
  CREDIT_FIELDS,
  DomainEventType,
  type CreateCustomer,
  type CreateCustomerGroup,
  type CustomerDto,
  type CustomerDuplicate,
  type CustomerDuplicatesQuery,
  type CustomerGroupDto,
  type CustomerPage,
  type CustomerQuery,
  type CustomerRow as CustomerRowDto,
  type MergeCustomer,
  type UpdateCustomer,
  type UpdateCustomerGroup,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import { unique } from '../catalog/catalog-common';
import {
  amount,
  assertVersion,
  conflict,
  D,
  invalid,
  memberOf,
  memberRefs,
  nameOf,
  notFound,
  orgContext,
  ZERO,
} from '../ops/ops-common';
import { AccountService } from './account.service';

type CustomerRow = Prisma.CustomerGetPayload<object>;

const digits = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '');

/**
 * Clientes (02 §6): fichas de personas y empresas, grupos y condiciones comerciales. No se
 * eliminan: se desactivan o se fusionan (con `customers.merge`); la fusión mueve las ventas y el
 * saldo de cuenta corriente al destino y conserva el historial.
 */
@Injectable()
export class CustomersService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly account: AccountService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  // ── Consultas ────────────────────────────────────────────────
  list(query: CustomerQuery): Promise<CustomerPage> {
    return this.tenantDb.run(async (tx) => {
      const page = keyset([{ field: 'name', dir: 'asc' }], query.cursor, query.limit);
      const debtors =
        query.withDebt === 'true'
          ? (
              await tx.customerAccountEntry.findMany({
                where: { side: 'debit', openAmount: { gt: 0 } },
                select: { customerId: true },
                distinct: ['customerId'],
              })
            ).map((r) => r.customerId)
          : null;
      const rows = await tx.customer.findMany({
        where: {
          AND: [
            query.status === 'all' ? {} : { isActive: query.status === 'active' },
            query.groupId ? { groupId: query.groupId } : {},
            debtors ? { id: { in: debtors } } : {},
            query.q ? this.searchWhere(query.q) : {},
            page.where ?? {},
          ],
        },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      return { items: await this.rows(tx, result.items), nextCursor: result.nextCursor };
    });
  }

  /** Búsqueda rápida para el POS y los pedidos: activos y sin fusionar. */
  search(q: string): Promise<CustomerRowDto[]> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.customer.findMany({
        where: { AND: [{ isActive: true, mergedIntoId: null }, this.searchWhere(q)] },
        orderBy: { name: 'asc' },
        take: 20,
      });
      return this.rows(tx, rows);
    });
  }

  private searchWhere(q: string): Prisma.CustomerWhereInput {
    const n = digits(q);
    return {
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { tradeName: { contains: q, mode: 'insensitive' } },
        { code: { equals: q, mode: 'insensitive' } },
        { email: { equals: q, mode: 'insensitive' } },
        ...(n.length >= 5 ? [{ docNumber: { startsWith: n } }, { phone: { contains: n } }] : []),
      ],
    };
  }

  detail(id: string): Promise<CustomerDto> {
    return this.tenantDb.run((tx) => this.detailOf(tx, id));
  }

  async detailOf(tx: Tx, id: string): Promise<CustomerDto> {
    const ctx = this.access.current();
    const c = await tx.customer.findUnique({ where: { id } });
    if (!c) throw notFound();
    const [row] = await this.rows(tx, [c]);
    const [sales, last, openOrders, list, members, credit] = await Promise.all([
      tx.sale.aggregate({
        where: { customerId: id, status: 'confirmed' },
        _count: { _all: true },
        _sum: { total: true },
      }),
      tx.sale.findFirst({
        where: { customerId: id, status: 'confirmed' },
        orderBy: { confirmedAt: 'desc' },
        select: { confirmedAt: true },
      }),
      tx.sale.count({ where: { customerId: id, status: 'draft', orderNumber: { not: null } } }),
      c.priceListId
        ? tx.priceList.findUnique({
            where: { id: c.priceListId },
            select: { id: true, name: true },
          })
        : Promise.resolve(null),
      memberRefs(tx, [c.createdBy]),
      this.account.creditInfo(tx, c),
    ]);
    const { baseCurrency } = await orgContext(tx);
    return {
      ...row!,
      address: c.address,
      city: c.city,
      notes: c.notes,
      crmContactId: c.crmContactId,
      priceList: list,
      discountPercent: c.discountPercent?.toFixed() ?? null,
      creditLimit: c.creditLimit ? amount(c.creditLimit, baseCurrency ?? 'ARS') : null,
      creditTermDays: c.creditTermDays,
      blockOnOverdue: c.blockOnOverdue,
      creditAvailable: credit.enabled ? credit.available : null,
      summary: {
        sales: sales._count._all,
        total: amount(sales._sum.total ?? 0, baseCurrency ?? 'ARS'),
        lastSaleAt: last?.confirmedAt?.toISOString() ?? null,
        openOrders,
      },
      createdAt: c.createdAt.toISOString(),
      createdBy: memberOf(members, c.createdBy),
      updatedAt: c.updatedAt.toISOString(),
      can: {
        manage: this.access.has(ctx, 'customers.manage') && !c.mergedIntoId,
        credit: this.access.has(ctx, 'customers.credit.manage') && !c.mergedIntoId,
        merge: this.access.has(ctx, 'customers.merge') && !c.mergedIntoId,
      },
      version: c.version,
    };
  }

  private async rows(tx: Tx, rows: CustomerRow[]): Promise<CustomerRowDto[]> {
    const [groups, merged, balances] = await Promise.all([
      tx.customerGroup.findMany({
        where: { id: { in: rows.map((r) => r.groupId).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      }),
      tx.customer.findMany({
        where: { id: { in: rows.map((r) => r.mergedIntoId).filter((x): x is string => !!x) } },
        select: { id: true, name: true, tradeName: true },
      }),
      this.account.balancesOf(
        tx,
        rows.map((r) => r.id),
      ),
    ]);
    const group = new Map(groups.map((g) => [g.id, g]));
    const target = new Map(merged.map((m) => [m.id, { id: m.id, name: nameOf(m) }]));
    return rows.map((c) => ({
      id: c.id,
      kind: c.kind,
      name: c.name,
      tradeName: c.tradeName,
      code: c.code,
      docType: c.docType,
      docNumber: c.docNumber,
      taxCondition: c.taxCondition,
      email: c.email,
      phone: c.phone,
      group: c.groupId ? (group.get(c.groupId) ?? null) : null,
      creditEnabled: c.creditEnabled,
      balances: (balances.get(c.id) ?? []).filter((b) => !new D(b.balance).isZero()),
      isActive: c.isActive,
      mergedInto: c.mergedIntoId ? (target.get(c.mergedIntoId) ?? null) : null,
    }));
  }

  /** Posibles duplicados (02 §6): mismo documento, email o teléfono, o mismo nombre. */
  duplicates(query: CustomerDuplicatesQuery): Promise<CustomerDuplicate[]> {
    return this.tenantDb.run(async (tx) => {
      const doc = digits(query.docNumber) || query.docNumber?.trim();
      const phone = digits(query.phone);
      const or: Prisma.CustomerWhereInput[] = [];
      if (doc) or.push({ docNumber: doc });
      if (query.email) or.push({ email: { equals: query.email.trim(), mode: 'insensitive' } });
      if (phone.length >= 6) or.push({ phone: { contains: phone.slice(-8) } });
      if (query.name && query.name.trim().length >= 3) {
        or.push({ name: { equals: query.name.trim(), mode: 'insensitive' } });
      }
      if (!or.length) return [];
      const rows = await tx.customer.findMany({
        where: {
          AND: [{ mergedIntoId: null }, query.excludeId ? { id: { not: query.excludeId } } : {}],
          OR: or,
        },
        take: 10,
      });
      return rows.map((c) => {
        const reasons: CustomerDuplicate['reasons'] = [];
        if (doc && c.docNumber === doc) reasons.push('doc');
        if (query.email && c.email?.toLowerCase() === query.email.trim().toLowerCase())
          reasons.push('email');
        if (phone.length >= 6 && digits(c.phone).includes(phone.slice(-8))) reasons.push('phone');
        if (query.name && c.name.toLowerCase() === query.name.trim().toLowerCase())
          reasons.push('name');
        return {
          id: c.id,
          name: nameOf(c),
          docNumber: c.docNumber,
          email: c.email,
          phone: c.phone,
          reasons,
        };
      });
    });
  }

  // ── Alta y edición ───────────────────────────────────────────
  create(input: CreateCustomer): Promise<CustomerDto> {
    return this.tenantDb.run((tx) => this.createIn(tx, input));
  }

  /** Alta dentro de una transacción existente (la usa también la API de integración). */
  async createIn(tx: Tx, input: CreateCustomer): Promise<CustomerDto> {
    const ctx = this.access.current();
    {
      this.assertCreditFields(input, defaultsOf(input));
      await this.assertRefs(tx, input);
      const id = newId();
      await unique(
        () =>
          tx.customer.create({
            data: {
              id,
              organizationId: currentOrganizationId(),
              ...input,
              docNumber: normalizeDoc(input.docType, input.docNumber),
              createdBy: ctx.memberId,
              updatedBy: ctx.memberId,
            },
          }),
        () => 'code',
      );
      await this.audit.record(tx, {
        category: 'data',
        action: 'customer.created',
        entityType: 'customer',
        entityId: id,
        context: { name: input.name, kind: input.kind },
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.customerCreated,
        entityType: 'customer',
        entityId: id,
        payload: { name: input.name, kind: input.kind, docNumber: input.docNumber },
      });
      return this.detailOf(tx, id);
    }
  }

  update(id: string, input: UpdateCustomer): Promise<CustomerDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const c = await tx.customer.findUnique({ where: { id } });
      if (!c) throw notFound();
      assertVersion(c.version, input.version);
      if (c.mergedIntoId) throw conflict('id', 'merged');
      const { version: _v, ...fields } = input;
      const changed = Object.fromEntries(
        Object.entries(fields).filter(([, v]) => v !== undefined),
      ) as Partial<CreateCustomer> & { isActive?: boolean };
      const touchesData = Object.keys(changed).some(
        (k) => !(CREDIT_FIELDS as string[]).includes(k),
      );
      if (touchesData) this.access.assert(ctx, 'customers.manage');
      this.assertCreditFields(changed, {
        priceListId: c.priceListId,
        discountPercent: c.discountPercent?.toFixed() ?? null,
        creditEnabled: c.creditEnabled,
        creditLimit: c.creditLimit?.toFixed() ?? null,
        creditTermDays: c.creditTermDays,
        blockOnOverdue: c.blockOnOverdue,
      });
      await this.assertRefs(tx, changed);
      const docType = changed.docType !== undefined ? changed.docType : c.docType;
      const docNumber = changed.docNumber !== undefined ? changed.docNumber : c.docNumber;
      if ((docType === null) !== (docNumber === null)) throw invalid('docNumber', 'required');
      await unique(
        () =>
          tx.customer.update({
            where: { id },
            data: {
              ...changed,
              ...(changed.docNumber !== undefined
                ? { docNumber: normalizeDoc(docType, changed.docNumber ?? null) }
                : {}),
              updatedBy: ctx.memberId,
              version: { increment: 1 },
            },
          }),
        () => 'code',
      );
      const before = Object.fromEntries(
        Object.keys(changed).map((k) => {
          const v = (c as Record<string, unknown>)[k];
          return [k, v instanceof Prisma.Decimal ? v.toFixed() : v];
        }),
      );
      const changes = diff(before, changed as Record<string, unknown>);
      await this.audit.record(tx, {
        category: 'data',
        action: 'customer.updated',
        entityType: 'customer',
        entityId: id,
        changes,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.customerUpdated,
        entityType: 'customer',
        entityId: id,
        payload: { fields: Object.keys(changes) },
      });
      return this.detailOf(tx, id);
    });
  }

  /** Las condiciones comerciales y de crédito requieren `customers.credit.manage`. */
  private assertCreditFields(
    input: Partial<Record<(typeof CREDIT_FIELDS)[number], unknown>>,
    current: Record<(typeof CREDIT_FIELDS)[number], unknown>,
  ) {
    const ctx = this.access.current();
    const touched = CREDIT_FIELDS.some(
      (k) => input[k] !== undefined && JSON.stringify(input[k]) !== JSON.stringify(current[k]),
    );
    if (touched) this.access.assert(ctx, 'customers.credit.manage');
  }

  private async assertRefs(
    tx: Tx,
    input: { groupId?: string | null; priceListId?: string | null },
  ) {
    if (input.groupId) {
      const g = await tx.customerGroup.findUnique({ where: { id: input.groupId } });
      if (!g || !g.isActive) throw invalid('groupId', 'not_found');
    }
    if (input.priceListId) {
      const l = await tx.priceList.findUnique({ where: { id: input.priceListId } });
      if (!l) throw invalid('priceListId', 'not_found');
      if (l.scope !== 'customer') throw invalid('priceListId', 'not_customer_list');
    }
  }

  // ── Fusión ───────────────────────────────────────────────────
  merge(id: string, input: MergeCustomer): Promise<CustomerDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (id === input.targetId) throw invalid('targetId', 'same');
      await tx.$executeRaw`SELECT id FROM customer WHERE id IN (${id}::uuid, ${input.targetId}::uuid) ORDER BY id FOR UPDATE`;
      const [source, target] = await Promise.all([
        tx.customer.findUnique({ where: { id } }),
        tx.customer.findUnique({ where: { id: input.targetId } }),
      ]);
      if (!source) throw notFound();
      if (!target) throw invalid('targetId', 'not_found');
      assertVersion(source.version, input.version);
      if (source.mergedIntoId) throw conflict('id', 'merged');
      if (target.mergedIntoId || !target.isActive) throw invalid('targetId', 'inactive');
      const open = await tx.sale.count({
        where: { customerId: id, status: 'draft', held: false, reserved: true },
      });
      if (open) throw conflict('id', 'open_orders');

      // Ventas, pagos y devoluciones pasan al destino; los originales conservan la foto del cliente.
      const sales = await tx.sale.updateMany({
        where: { customerId: id },
        data: { customerId: target.id },
      });
      await tx.paymentTransaction.updateMany({
        where: { customerId: id },
        data: { customerId: target.id },
      });
      await tx.saleReturn.updateMany({
        where: { customerId: id },
        data: { customerId: target.id },
      });

      // La cuenta corriente es inmutable: el saldo de cada moneda se cierra en el origen y se abre
      // en el destino con movimientos de transferencia.
      const balances = (await this.account.balancesOf(tx, [id])).get(id) ?? [];
      for (const b of balances) {
        const value = new D(b.balance);
        if (value.isZero()) continue;
        const owes = value.gt(ZERO);
        const abs = value.abs();
        const note = (other: CustomerRow) => `Fusión con ${nameOf(other)}`;
        await this.account.post(
          tx,
          {
            customerId: id,
            kind: 'adjustment',
            side: owes ? 'credit' : 'debit',
            currency: b.currency,
            amount: abs,
            description: note(target),
            sourceType: 'merge',
            sourceId: target.id,
          },
          ctx.memberId,
        );
        await this.account.post(
          tx,
          {
            customerId: target.id,
            kind: 'adjustment',
            side: owes ? 'debit' : 'credit',
            currency: b.currency,
            amount: abs,
            description: note(source),
            sourceType: 'merge',
            sourceId: source.id,
          },
          ctx.memberId,
        );
      }
      await tx.customer.update({
        where: { id },
        data: {
          mergedIntoId: target.id,
          isActive: false,
          code: null,
          updatedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      const context = {
        targetId: target.id,
        targetName: nameOf(target),
        reason: input.reason,
        sales: sales.count,
        balances: balances.map((b) => ({ currency: b.currency, balance: b.balance })),
      };
      await this.audit.record(tx, {
        category: 'data',
        action: 'customer.merged',
        entityType: 'customer',
        entityId: id,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.customerMerged,
        entityType: 'customer',
        entityId: id,
        payload: context,
      });
      return this.detailOf(tx, target.id);
    });
  }

  // ── Grupos ───────────────────────────────────────────────────
  groups(): Promise<CustomerGroupDto[]> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.customerGroup.findMany({ orderBy: { name: 'asc' } });
      return this.groupDtos(tx, rows);
    });
  }

  createGroup(input: CreateCustomerGroup): Promise<CustomerGroupDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      this.assertCreditFields(input, { priceListId: null, discountPercent: null } as never);
      await this.assertRefs(tx, { priceListId: input.priceListId });
      const id = newId();
      await unique(
        () =>
          tx.customerGroup.create({
            data: {
              id,
              organizationId: currentOrganizationId(),
              ...input,
              createdBy: ctx.memberId,
            },
          }),
        () => 'name',
      );
      await this.groupEvent(tx, id, 'customer_group.created', { name: input.name });
      const row = await tx.customerGroup.findUniqueOrThrow({ where: { id } });
      return (await this.groupDtos(tx, [row]))[0]!;
    });
  }

  updateGroup(id: string, input: UpdateCustomerGroup): Promise<CustomerGroupDto> {
    return this.tenantDb.run(async (tx) => {
      const g = await tx.customerGroup.findUnique({ where: { id } });
      if (!g) throw notFound();
      assertVersion(g.version, input.version);
      this.assertCreditFields(input, {
        priceListId: g.priceListId,
        discountPercent: g.discountPercent?.toFixed() ?? null,
      } as never);
      if (input.priceListId) await this.assertRefs(tx, { priceListId: input.priceListId });
      const { version: _v, ...fields } = input;
      await unique(
        () =>
          tx.customerGroup.update({
            where: { id },
            data: { ...fields, version: { increment: 1 } },
          }),
        () => 'name',
      );
      await this.groupEvent(tx, id, 'customer_group.updated', { fields: Object.keys(fields) });
      const row = await tx.customerGroup.findUniqueOrThrow({ where: { id } });
      return (await this.groupDtos(tx, [row]))[0]!;
    });
  }

  private async groupDtos(
    tx: Tx,
    rows: Prisma.CustomerGroupGetPayload<object>[],
  ): Promise<CustomerGroupDto[]> {
    const [lists, counts] = await Promise.all([
      tx.priceList.findMany({
        where: { id: { in: rows.map((r) => r.priceListId).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      }),
      tx.customer.groupBy({
        by: ['groupId'],
        where: { groupId: { in: rows.map((r) => r.id) }, isActive: true },
        _count: { _all: true },
      }),
    ]);
    const list = new Map(lists.map((l) => [l.id, l]));
    const count = new Map(counts.map((c) => [c.groupId, c._count._all]));
    return rows.map((g) => ({
      id: g.id,
      name: g.name,
      priceList: g.priceListId ? (list.get(g.priceListId) ?? null) : null,
      discountPercent: g.discountPercent?.toFixed() ?? null,
      isActive: g.isActive,
      customerCount: count.get(g.id) ?? 0,
      version: g.version,
    }));
  }

  private async groupEvent(tx: Tx, id: string, action: string, context: Prisma.InputJsonObject) {
    await this.audit.record(tx, {
      category: 'data',
      action,
      entityType: 'customer_group',
      entityId: id,
      context,
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.customerGroupChanged,
      entityType: 'customer_group',
      entityId: id,
      payload: context,
    });
  }

  // ── Por contrato (Ventas) ────────────────────────────────────
  /** Cliente al que se le puede vender: existe, activo y sin fusionar. */
  async forSale(tx: Tx, customerId: string, path = 'customerId'): Promise<CustomerRow> {
    const c = await tx.customer.findUnique({ where: { id: customerId } });
    if (!c) throw invalid(path, 'not_found');
    if (c.mergedIntoId) throw invalid(path, 'merged');
    if (!c.isActive) throw invalid(path, 'inactive_customer');
    return c;
  }

  /** Listas de precios del cliente para la resolución (P03): la suya y la de su grupo. */
  async pricingOf(tx: Tx, c: CustomerRow) {
    const group = c.groupId
      ? await tx.customerGroup.findUnique({ where: { id: c.groupId } })
      : null;
    const listIds = [c.priceListId, group?.isActive ? group.priceListId : null].filter(
      (x): x is string => !!x,
    );
    const discount = c.discountPercent ?? (group?.isActive ? group.discountPercent : null);
    return { listIds, discountPercent: discount };
  }
}

const defaultsOf = (_input: CreateCustomer) => ({
  priceListId: null,
  discountPercent: null,
  creditEnabled: false,
  creditLimit: null,
  creditTermDays: 30,
  blockOnOverdue: true,
});

/** CUIT, CUIL y DNI se guardan sólo con dígitos. */
function normalizeDoc(type: string | null | undefined, value: string | null): string | null {
  if (!value) return null;
  return type === 'passport' || type === 'other' ? value.trim().toUpperCase() : digits(value);
}
