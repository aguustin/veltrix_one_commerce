import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type CreateSupplier,
  type CreateSupplierProduct,
  type PurchasingSettingsDto,
  type SupplierDetail,
  type SupplierDto,
  type SupplierPage,
  type SupplierProductDto,
  type SupplierProductQuery,
  type SupplierQuery,
  type UpdatePurchasingSettings,
  type UpdateSupplier,
  type UpdateSupplierProduct,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { defined, unique } from '../catalog/catalog-common';
import { ObligationsService } from '../finance/obligations.service';
import {
  assertVersion,
  conflict,
  day,
  notFound,
  presentations,
  purchasable,
  purchasingSettings,
  toItem,
} from './purchasing-common';

type SupplierRow = Prisma.SupplierGetPayload<object>;

const toSupplier = (s: SupplierRow): SupplierDto => ({
  id: s.id,
  kind: s.kind,
  name: s.name,
  tradeName: s.tradeName,
  code: s.code,
  taxId: s.taxId,
  taxCondition: s.taxCondition,
  email: s.email,
  phone: s.phone,
  address: s.address,
  city: s.city,
  contactName: s.contactName,
  currency: s.currency,
  paymentTermDays: s.paymentTermDays,
  notes: s.notes,
  isActive: s.isActive,
  createdAt: s.createdAt.toISOString(),
  version: s.version,
});

const OPEN_ORDER = ['pending_approval', 'approved', 'partially_received'] as const;

/** Proveedores, relación proveedor-producto y configuración de compras (02 §4). */
@Injectable()
export class SuppliersService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly obligations: ObligationsService,
  ) {}

  // ── Proveedores ──────────────────────────────────────────────
  list(query: SupplierQuery): Promise<SupplierPage> {
    return this.tenantDb.run(async (tx) => {
      const page = keyset([{ field: 'name', dir: 'asc' }], query.cursor, query.limit);
      const q = query.q?.trim();
      const rows = await tx.supplier.findMany({
        where: {
          AND: [
            query.status === 'all' ? {} : { isActive: query.status === 'active' },
            q
              ? {
                  OR: [
                    { name: { contains: q, mode: 'insensitive' } },
                    { tradeName: { contains: q, mode: 'insensitive' } },
                    { code: { equals: q, mode: 'insensitive' } },
                    { taxId: { startsWith: q.replace(/\D/g, '') || q } },
                  ],
                }
              : {},
            page.where ?? {},
          ],
        },
        include: { _count: { select: { products: true } } },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      const open = await tx.purchaseOrder.groupBy({
        by: ['supplierId'],
        where: {
          supplierId: { in: result.items.map((r) => r.id) },
          status: { in: [...OPEN_ORDER] },
        },
        _count: { _all: true },
      });
      const openBy = new Map(open.map((o) => [o.supplierId, o._count._all]));
      return {
        items: result.items.map((s) => ({
          id: s.id,
          kind: s.kind,
          name: s.name,
          tradeName: s.tradeName,
          code: s.code,
          taxId: s.taxId,
          taxCondition: s.taxCondition,
          phone: s.phone,
          email: s.email,
          isActive: s.isActive,
          productCount: s._count.products,
          openOrders: openBy.get(s.id) ?? 0,
        })),
        nextCursor: result.nextCursor,
      };
    });
  }

  detail(id: string): Promise<SupplierDetail> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const s = await tx.supplier.findUnique({ where: { id } });
      if (!s) throw notFound();
      const [openOrders, receipts, last, uninvoiced, openReturns] = await Promise.all([
        tx.purchaseOrder.count({ where: { supplierId: id, status: { in: [...OPEN_ORDER] } } }),
        tx.purchaseReceipt.count({ where: { supplierId: id, status: 'posted' } }),
        tx.purchaseReceipt.findFirst({
          where: { supplierId: id, status: 'posted' },
          orderBy: { receivedOn: 'desc' },
          select: { receivedOn: true },
        }),
        tx.purchaseReceipt.count({
          where: {
            supplierId: id,
            status: 'posted',
            lines: { some: { condition: { not: 'rejected' }, invoicedQuantity: { equals: 0 } } },
          },
        }),
        tx.purchaseReturn.count({ where: { supplierId: id, status: 'open' } }),
      ]);
      const balances = this.access.has(ctx, 'finance.view')
        ? await this.obligations.balances(tx, id)
        : null;
      return {
        ...toSupplier(s),
        summary: {
          openOrders,
          receipts,
          lastReceiptOn: day(last?.receivedOn),
          uninvoicedReceipts: uninvoiced,
          openReturns,
        },
        balances,
        can: { manage: this.access.has(ctx, 'suppliers.manage') },
      };
    });
  }

  create(input: CreateSupplier): Promise<SupplierDto> {
    return this.tenantDb.run(async (tx) => {
      await this.assertUnique(tx, input.code, input.taxId, null);
      const id = newId();
      const ctx = this.access.current();
      const row = await unique(
        () =>
          tx.supplier.create({
            data: {
              id,
              organizationId: currentOrganizationId(),
              ...input,
              createdBy: ctx.memberId,
              updatedBy: ctx.memberId,
            },
          }),
        (target) => (target.includes('tax') ? 'taxId' : 'code'),
      );
      await this.audit.record(tx, {
        category: 'data',
        action: 'supplier.created',
        entityType: 'supplier',
        entityId: id,
        context: { name: input.name },
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.supplierCreated,
        entityType: 'supplier',
        entityId: id,
        payload: { name: input.name, taxId: input.taxId },
      });
      return toSupplier(row);
    });
  }

  update(id: string, input: UpdateSupplier): Promise<SupplierDto> {
    return this.tenantDb.run(async (tx) => {
      const current = await tx.supplier.findUnique({ where: { id } });
      if (!current) throw notFound();
      assertVersion(current.version, input.version);
      const { version: _v, ...fields } = input;
      const data = defined(fields);
      await this.assertUnique(tx, data.code, data.taxId, id);
      const ctx = this.access.current();
      const row = await tx.supplier.update({
        where: { id },
        data: { ...data, updatedBy: ctx.memberId, version: { increment: 1 } },
      });
      const changes = Object.fromEntries(
        Object.keys(data)
          .filter(
            (k) => (current as Record<string, unknown>)[k] !== (row as Record<string, unknown>)[k],
          )
          .map((k) => [
            k,
            {
              from: (current as Record<string, unknown>)[k] as Prisma.InputJsonValue,
              to: (row as Record<string, unknown>)[k] as Prisma.InputJsonValue,
            },
          ]),
      );
      await this.audit.record(tx, {
        category: 'data',
        action: 'supplier.updated',
        entityType: 'supplier',
        entityId: id,
        changes,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.supplierUpdated,
        entityType: 'supplier',
        entityId: id,
        payload: { fields: Object.keys(changes) },
      });
      return toSupplier(row);
    });
  }

  private async assertUnique(
    tx: Tx,
    code: string | null | undefined,
    taxId: string | null | undefined,
    self: string | null,
  ) {
    if (code) {
      const other = await tx.supplier.findFirst({
        where: {
          code: { equals: code, mode: 'insensitive' },
          ...(self ? { NOT: { id: self } } : {}),
        },
      });
      if (other) throw conflict('code', 'duplicated');
    }
    if (taxId) {
      const other = await tx.supplier.findFirst({
        where: { taxId, ...(self ? { NOT: { id: self } } : {}) },
      });
      if (other) throw conflict('taxId', 'tax_id_taken');
    }
  }

  // ── Relación proveedor-producto ──────────────────────────────
  products(query: SupplierProductQuery): Promise<{ items: SupplierProductDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.supplierProduct.findMany({
        where: {
          ...(query.supplierId ? { supplierId: query.supplierId } : {}),
          ...(query.variantId ? { variantId: query.variantId } : {}),
        },
        include: { supplier: { select: { id: true, name: true, tradeName: true } } },
        orderBy: [{ isPreferred: 'desc' }, { createdAt: 'asc' }],
        take: 1000,
      });
      return { items: await this.toProducts(tx, rows) };
    });
  }

  addProduct(supplierId: string, input: CreateSupplierProduct): Promise<SupplierProductDto> {
    return this.tenantDb.run(async (tx) => {
      const supplier = await tx.supplier.findUnique({ where: { id: supplierId } });
      if (!supplier) throw notFound();
      const p = await purchasable(tx, input.presentationId, 'product');
      const exists = await tx.supplierProduct.findFirst({
        where: { supplierId, presentationId: p.id },
      });
      if (exists) throw conflict('presentationId', 'duplicated');
      if (input.isPreferred) await this.clearPreferred(tx, p.variantId, null);
      const ctx = this.access.current();
      const id = newId();
      await tx.supplierProduct.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          supplierId,
          variantId: p.variantId,
          presentationId: p.id,
          supplierCode: input.supplierCode,
          cost: input.cost,
          currency: input.currency,
          minQuantity: input.minQuantity,
          multiple: input.multiple,
          leadTimeDays: input.leadTimeDays,
          isPreferred: input.isPreferred,
          createdBy: ctx.memberId,
          updatedBy: ctx.memberId,
        },
      });
      await this.productsChanged(tx, supplierId, 'added', id);
      return this.productOf(tx, id);
    });
  }

  updateProduct(id: string, input: UpdateSupplierProduct): Promise<SupplierProductDto> {
    return this.tenantDb.run(async (tx) => {
      const row = await tx.supplierProduct.findUnique({ where: { id } });
      if (!row) throw notFound();
      assertVersion(row.version, input.version);
      const { version: _v, ...fields } = input;
      if (fields.isPreferred) await this.clearPreferred(tx, row.variantId, id);
      await tx.supplierProduct.update({
        where: { id },
        data: {
          ...defined(fields),
          updatedBy: this.access.current().memberId,
          version: { increment: 1 },
        },
      });
      await this.productsChanged(tx, row.supplierId, 'updated', id);
      return this.productOf(tx, id);
    });
  }

  removeProduct(id: string): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const row = await tx.supplierProduct.findUnique({ where: { id } });
      if (!row) throw notFound();
      await tx.supplierProduct.delete({ where: { id } });
      await this.productsChanged(tx, row.supplierId, 'removed', id);
    });
  }

  private async clearPreferred(tx: Tx, variantId: string, except: string | null) {
    await tx.supplierProduct.updateMany({
      where: { variantId, isPreferred: true, ...(except ? { NOT: { id: except } } : {}) },
      data: { isPreferred: false, version: { increment: 1 } },
    });
  }

  private async productsChanged(tx: Tx, supplierId: string, change: string, id: string) {
    await this.audit.record(tx, {
      category: 'data',
      action: 'supplier.products_changed',
      entityType: 'supplier',
      entityId: supplierId,
      context: { change, supplierProductId: id },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.supplierProductsChanged,
      entityType: 'supplier',
      entityId: supplierId,
      payload: { change, supplierProductId: id },
    });
  }

  private async productOf(tx: Tx, id: string): Promise<SupplierProductDto> {
    const row = await tx.supplierProduct.findUniqueOrThrow({
      where: { id },
      include: { supplier: { select: { id: true, name: true, tradeName: true } } },
    });
    return (await this.toProducts(tx, [row]))[0]!;
  }

  private async toProducts(
    tx: Tx,
    rows: Prisma.SupplierProductGetPayload<{
      include: { supplier: { select: { id: true; name: true; tradeName: true } } };
    }>[],
  ): Promise<SupplierProductDto[]> {
    const pres = await presentations(
      tx,
      rows.map((r) => r.presentationId),
    );
    return rows
      .filter((r) => pres.has(r.presentationId))
      .map((r) => ({
        id: r.id,
        supplier: { id: r.supplier.id, name: r.supplier.tradeName ?? r.supplier.name },
        item: toItem(pres.get(r.presentationId)!),
        supplierCode: r.supplierCode,
        cost: r.cost?.toFixed() ?? null,
        currency: r.currency,
        minQuantity: r.minQuantity?.toFixed() ?? null,
        multiple: r.multiple?.toFixed() ?? null,
        leadTimeDays: r.leadTimeDays,
        isPreferred: r.isPreferred,
        lastCost: r.lastCost?.toFixed() ?? null,
        lastCostOn: day(r.lastCostOn),
        version: r.version,
      }));
  }

  /**
   * Último costo recibido del proveedor por presentación. Si todavía no existe la relación, se
   * crea con ese precio: la próxima orden lo propone.
   */
  async recordLastCost(
    tx: Tx,
    supplierId: string,
    lines: { variantId: string; presentationId: string; unitPrice: string; receivedOn: string }[],
    currency: string,
    actor: string | null,
  ) {
    for (const l of lines) {
      const row = await tx.supplierProduct.findFirst({
        where: { supplierId, presentationId: l.presentationId },
      });
      const lastCostOn = new Date(`${l.receivedOn}T00:00:00Z`);
      if (row) {
        if (row.lastCostOn && row.lastCostOn > lastCostOn) continue;
        await tx.supplierProduct.update({
          where: { id: row.id },
          data: { lastCost: l.unitPrice, lastCostOn, version: { increment: 1 } },
        });
      } else {
        await tx.supplierProduct.create({
          data: {
            id: newId(),
            organizationId: currentOrganizationId(),
            supplierId,
            variantId: l.variantId,
            presentationId: l.presentationId,
            cost: l.unitPrice,
            currency,
            lastCost: l.unitPrice,
            lastCostOn,
            createdBy: actor,
            updatedBy: actor,
          },
        });
      }
    }
  }

  // ── Configuración ────────────────────────────────────────────
  settings(): Promise<PurchasingSettingsDto> {
    return this.tenantDb.run(async (tx) => {
      const s = await purchasingSettings(tx);
      return {
        approvalThreshold: s.approvalThreshold?.toFixed() ?? null,
        defaultPaymentTermDays: s.defaultPaymentTermDays,
        version: s.version,
      };
    });
  }

  updateSettings(input: UpdatePurchasingSettings): Promise<PurchasingSettingsDto> {
    return this.tenantDb.run(async (tx) => {
      const current = await purchasingSettings(tx);
      assertVersion(current.version, input.version);
      const before = {
        approvalThreshold: current.approvalThreshold?.toFixed() ?? null,
        defaultPaymentTermDays: current.defaultPaymentTermDays,
      };
      const data = {
        ...(input.approvalThreshold !== undefined
          ? { approvalThreshold: input.approvalThreshold }
          : {}),
        ...(input.defaultPaymentTermDays !== undefined
          ? { defaultPaymentTermDays: input.defaultPaymentTermDays }
          : {}),
        updatedBy: this.access.current().memberId,
      };
      const row = current.row
        ? await tx.purchasingSettings.update({
            where: { organizationId: current.row.organizationId },
            data: { ...data, version: { increment: 1 } },
          })
        : await tx.purchasingSettings.create({
            data: { organizationId: currentOrganizationId(), ...data, version: 2 },
          });
      const after = {
        approvalThreshold: row.approvalThreshold?.toFixed() ?? null,
        defaultPaymentTermDays: row.defaultPaymentTermDays,
      };
      const changes = Object.fromEntries(
        (Object.keys(after) as (keyof typeof after)[])
          .filter((k) => before[k] !== after[k])
          .map((k) => [k, { from: before[k], to: after[k] }]),
      );
      await this.audit.record(tx, {
        category: 'administration',
        action: 'purchasing.settings_updated',
        entityType: 'purchasing_settings',
        changes,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.purchasingSettingsUpdated,
        entityType: 'purchasing_settings',
        entityId: currentOrganizationId(),
        payload: { fields: Object.keys(changes) },
      });
      return { ...after, version: row.version };
    });
  }

  /** Búsqueda rápida de proveedores activos para los selectores. */
  search(q: string) {
    return this.tenantDb.run(async (tx) => {
      const text = q.trim();
      const rows = await tx.supplier.findMany({
        where: {
          isActive: true,
          ...(text
            ? {
                OR: [
                  { name: { contains: text, mode: 'insensitive' } },
                  { tradeName: { contains: text, mode: 'insensitive' } },
                  { code: { equals: text, mode: 'insensitive' } },
                  { taxId: { startsWith: text.replace(/\D/g, '') || text } },
                ],
              }
            : {}),
        },
        orderBy: { name: 'asc' },
        take: 30,
      });
      return { items: rows.map(toSupplier) };
    });
  }
}
