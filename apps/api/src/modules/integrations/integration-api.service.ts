import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type IntegrationCustomer,
  type IntegrationCustomerSummary,
  type IntegrationDraft,
  type IntegrationProductDto,
  type IntegrationQuote,
  type IntegrationSaleDto,
  type LinkCustomer,
  type Quote,
  type SaleDto,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId } from '@commerce/shared';
import { z } from 'zod';
import type {
  IntegrationProductQuerySchema,
  IntegrationSaleQuerySchema,
} from '@commerce/contracts';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { variantLabel } from '../catalog/catalog-common';
import { CustomersService } from '../customers/customers.service';
import { Notifier } from '../notifications/notifier';
import { amount, assertSeen, scopeFilter } from '../ops/ops-common';
import { SalePricing } from '../sales/sale-pricing';
import { SalesService } from '../sales/sales.service';

type ProductQuery = z.infer<typeof IntegrationProductQuerySchema>;
type SaleQuery = z.infer<typeof IntegrationSaleQuerySchema>;

const PRODUCT_INCLUDE = {
  category: { select: { name: true } },
  brand: { select: { name: true } },
  attributes: { select: { attributeId: true }, orderBy: { position: 'asc' as const } },
  variants: {
    orderBy: [{ sortOrder: 'asc' as const }, { id: 'asc' as const }],
    include: {
      values: { include: { value: { select: { value: true } } } },
      presentations: {
        where: { isActive: true },
        orderBy: [{ isBase: 'desc' as const }, { name: 'asc' as const }],
        include: {
          codes: { select: { code: true }, take: 1, orderBy: { createdAt: 'asc' as const } },
        },
      },
    },
  },
} satisfies Prisma.ProductInclude;
type ProductRow = Prisma.ProductGetPayload<{ include: typeof PRODUCT_INCLUDE }>;

const toProduct = (p: ProductRow): IntegrationProductDto => {
  const order = p.attributes.map((a) => a.attributeId);
  return {
    id: p.id,
    name: p.name,
    status: p.status,
    category: p.category?.name ?? null,
    brand: p.brand?.name ?? null,
    ivaRate: p.ivaRate ?? null,
    updatedAt: p.updatedAt.toISOString(),
    variants: p.variants.map((v) => ({
      id: v.id,
      label: variantLabel(v.values, order),
      sku: v.sku,
      isActive: v.isActive,
      presentations: v.presentations.map((pr) => ({
        id: pr.id,
        name: pr.name,
        factor: pr.factor.toFixed(),
        barcode: pr.codes[0]?.code ?? null,
        sellable: pr.isSellable && p.isSellable,
      })),
    })),
  };
};

/**
 * API de integración v1 (P06, 03 §9). Commerce es la fuente del catálogo y los precios; los otros
 * productos leen y cotizan acá y preparan borradores que confirma una persona. Cada pedido corre
 * con la cuenta técnica del cliente: su rol filtra lo que ve, como a cualquier usuario.
 */
@Injectable()
export class IntegrationApiService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly customers: CustomersService,
    private readonly pricing: SalePricing,
    private readonly sales: SalesService,
    private readonly notifier: Notifier,
  ) {}

  private client() {
    const client = requestContext.require().integrationClient;
    if (!client) throw new AppError(ErrorCode.integrationClientRequired);
    return client;
  }

  // ── Catálogo ─────────────────────────────────────────────────
  products(
    query: ProductQuery,
  ): Promise<{ items: IntegrationProductDto[]; nextCursor: string | null }> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'catalog.view');
    return this.tenantDb.run(async (tx) => {
      const q = query.q?.trim();
      const rows = await tx.product.findMany({
        where: {
          AND: [
            { status: { not: 'draft' } },
            query.updatedSince ? { updatedAt: { gte: new Date(query.updatedSince) } } : {},
            query.cursor ? { id: { gt: query.cursor } } : {},
            q
              ? {
                  OR: [
                    { name: { contains: q, mode: 'insensitive' } },
                    { variants: { some: { sku: { equals: q, mode: 'insensitive' } } } },
                    {
                      variants: {
                        some: { presentations: { some: { codes: { some: { code: q } } } } },
                      },
                    },
                  ],
                }
              : {},
          ],
        },
        include: PRODUCT_INCLUDE,
        orderBy: { id: 'asc' },
        take: query.limit + 1,
      });
      const page = rows.slice(0, query.limit);
      return {
        items: page.map(toProduct),
        nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  product(id: string): Promise<IntegrationProductDto> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'catalog.view');
    return this.tenantDb.run(async (tx) => {
      const p = await tx.product.findFirst({
        where: { id, status: { not: 'draft' } },
        include: PRODUCT_INCLUDE,
      });
      if (!p) throw new AppError(ErrorCode.notFound);
      return toProduct(p);
    });
  }

  // ── Cotización (motor de precios de Commerce) ────────────────
  quote(input: IntegrationQuote): Promise<Quote> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const warehouseId = input.warehouseId ?? (await this.defaultWarehouse(tx, ctx));
      const priced = await this.pricing.price(tx, ctx, {
        warehouseId,
        channel: 'assisted',
        customerId: input.customerId,
        currency: input.currency,
        globalDiscountPercent: '0',
        lines: input.lines.map((l) => ({
          presentationId: l.presentationId,
          quantity: l.quantity,
          unitPrice: null,
          discountPercent: '0',
          lotId: null,
          serials: [],
        })),
      });
      return priced.quote;
    });
  }

  /** Primer depósito activo que vende, en una sucursal donde la cuenta técnica puede vender. */
  private async defaultWarehouse(tx: Tx, ctx: AccessContext): Promise<string> {
    const rows = await tx.warehouse.findMany({
      where: { isActive: true, allowsSales: true, branch: { isActive: true } },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      select: { id: true, branchId: true },
    });
    const scope = ctx.permissions['sales.create'].scope;
    const w = rows.find((r) => scope === 'org' || ctx.branchIds.includes(r.branchId));
    if (!w) {
      throw new AppError(ErrorCode.validationFailed, undefined, [
        { path: 'warehouseId', code: 'required' },
      ]);
    }
    return w.id;
  }

  // ── Clientes ─────────────────────────────────────────────────
  /** Crea y vincula. Idempotente por `externalId`: si ya estaba vinculado, devuelve ese cliente. */
  createCustomer(input: IntegrationCustomer): Promise<IntegrationCustomerSummary> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'customers.manage');
    const client = this.client();
    return this.tenantDb.run(async (tx) => {
      await this.lockExternal(tx, client.product, 'customer', input.externalId);
      const linked = await this.linkedId(tx, client.product, 'customer', input.externalId);
      if (linked) return this.summaryIn(tx, linked);
      const created = await this.customers.createIn(tx, {
        kind: input.kind,
        name: input.name,
        tradeName: null,
        code: null,
        docType: input.docNumber ? (input.docType ?? 'other') : null,
        docNumber: input.docNumber,
        taxCondition: null,
        email: input.email,
        phone: input.phone,
        address: null,
        city: null,
        notes: null,
        groupId: null,
        crmContactId: client.product === 'crm' ? input.externalId.slice(0, 100) : null,
        priceListId: null,
        discountPercent: null,
        creditEnabled: false,
        creditLimit: null,
        creditTermDays: 30,
        blockOnOverdue: true,
      });
      await this.link(tx, client.product, 'customer', created.id, input);
      return this.summaryIn(tx, created.id);
    });
  }

  /** Vincula un cliente existente (p. ej. elegido en el CRM tras buscar por documento). */
  linkCustomer(input: LinkCustomer): Promise<IntegrationCustomerSummary> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'customers.manage');
    const client = this.client();
    return this.tenantDb.run(async (tx) => {
      await this.lockExternal(tx, client.product, 'customer', input.externalId);
      const customer = await tx.customer.findFirst({ where: { id: input.customerId } });
      if (!customer || customer.mergedIntoId) throw new AppError(ErrorCode.notFound);
      const linked = await this.linkedId(tx, client.product, 'customer', input.externalId);
      if (linked && linked !== customer.id) {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'externalId', code: 'already_linked' },
        ]);
      }
      if (!linked) await this.link(tx, client.product, 'customer', customer.id, input);
      return this.summaryIn(tx, customer.id);
    });
  }

  customerSummary(id: string): Promise<IntegrationCustomerSummary> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'customers.view');
    return this.tenantDb.run((tx) => this.summaryIn(tx, id));
  }

  customerByExternal(externalId: string): Promise<IntegrationCustomerSummary> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'customers.view');
    const client = this.client();
    return this.tenantDb.run(async (tx) => {
      const id = await this.linkedId(tx, client.product, 'customer', externalId);
      if (!id) throw new AppError(ErrorCode.notFound);
      return this.summaryIn(tx, id);
    });
  }

  /** Resumen sin detalle de transacciones (03 §9): totales de 12 meses por moneda. */
  private async summaryIn(tx: Tx, id: string): Promise<IntegrationCustomerSummary> {
    let c = await tx.customer.findFirst({ where: { id } });
    // Si se fusionó, se informa el cliente que quedó.
    if (c?.mergedIntoId) c = await tx.customer.findFirst({ where: { id: c.mergedIntoId } });
    if (!c) throw new AppError(ErrorCode.notFound);
    const since = new Date(Date.now() - 365 * 86_400_000);
    const [links, totals, last] = await Promise.all([
      tx.externalLink.findMany({
        where: { entityType: 'customer', localId: c.id },
        select: { product: true, externalId: true },
        orderBy: { createdAt: 'asc' },
      }),
      tx.sale.groupBy({
        by: ['currency'],
        where: { customerId: c.id, status: 'confirmed', confirmedAt: { gte: since } },
        _count: { _all: true },
        _sum: { total: true },
      }),
      tx.sale.findFirst({
        where: { customerId: c.id, status: 'confirmed' },
        orderBy: { confirmedAt: 'desc' },
        select: { confirmedAt: true },
      }),
    ]);
    return {
      id: c.id,
      name: c.tradeName ?? c.name,
      kind: c.kind,
      docType: c.docType,
      docNumber: c.docNumber,
      email: c.email,
      isActive: c.isActive,
      links,
      purchases: totals.map((t) => ({
        currency: t.currency,
        count: t._count._all,
        total: amount(t._sum.total ?? 0, t.currency),
      })),
      lastPurchaseOn: last?.confirmedAt?.toISOString().slice(0, 10) ?? null,
    };
  }

  // ── Ventas (lectura) ─────────────────────────────────────────
  listSales(query: SaleQuery): Promise<{ items: IntegrationSaleDto[]; nextCursor: string | null }> {
    const ctx = this.access.current();
    const client = this.client();
    return this.tenantDb.run(async (tx) => {
      let ids: string[] | null = null;
      if (query.externalId) {
        const links = await tx.externalLink.findMany({
          where: { product: client.product, entityType: 'sale', externalId: query.externalId },
          select: { localId: true },
        });
        ids = links.map((l) => l.localId);
      }
      const rows = await tx.sale.findMany({
        where: {
          AND: [
            scopeFilter(ctx, 'sales.view'),
            { held: false },
            query.customerId ? { customerId: query.customerId } : {},
            ids ? { id: { in: ids } } : {},
            query.cursor ? { id: { lt: query.cursor } } : {},
          ],
        },
        orderBy: { id: 'desc' },
        take: query.limit + 1,
      });
      const page = rows.slice(0, query.limit);
      return {
        items: await this.toSales(tx, page),
        nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  sale(id: string): Promise<IntegrationSaleDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const sale = await tx.sale.findFirst({ where: { id, held: false } });
      if (!sale) throw new AppError(ErrorCode.notFound);
      assertSeen(ctx, 'sales.view', { branchId: sale.branchId, ownerId: sale.createdBy });
      return (await this.toSales(tx, [sale]))[0]!;
    });
  }

  private async toSales(
    tx: Tx,
    rows: Prisma.SaleGetPayload<object>[],
  ): Promise<IntegrationSaleDto[]> {
    const links = rows.length
      ? await tx.externalLink.findMany({
          where: { entityType: 'sale', localId: { in: rows.map((r) => r.id) } },
          select: { localId: true, product: true, externalId: true },
        })
      : [];
    return rows.map((s) => ({
      id: s.id,
      number: s.number,
      orderNumber: s.orderNumber,
      status: s.status,
      origin: s.origin,
      customerId: s.customerId,
      currency: s.currency,
      total: amount(s.total, s.currency),
      paymentStatus: s.paymentStatus,
      deliveryStatus: s.deliveryStatus,
      createdAt: s.createdAt.toISOString(),
      confirmedAt: s.confirmedAt?.toISOString() ?? null,
      links: links
        .filter((l) => l.localId === s.id)
        .map((l) => ({ product: l.product, externalId: l.externalId })),
    }));
  }

  // ── Borradores de pedido (P06) ───────────────────────────────
  /**
   * Prepara un pedido en borrador desde una propuesta aceptada. Nunca confirma, cobra, reserva ni
   * mueve stock (02 §12, 03 §9): queda para que una persona de ventas lo revise y confirme, con sus
   * propios permisos de precio y descuento. Idempotente por `idempotencyKey`.
   */
  async createDraft(input: IntegrationDraft): Promise<SaleDto> {
    const client = this.client();
    const ctx = this.access.current();
    const warehouseId =
      input.warehouseId ?? (await this.tenantDb.run((tx) => this.defaultWarehouse(tx, ctx)));
    if (input.customerId) {
      const ok = await this.tenantDb.run((tx) =>
        tx.customer.count({ where: { id: input.customerId! } }),
      );
      if (!ok) {
        throw new AppError(ErrorCode.validationFailed, undefined, [
          { path: 'customerId', code: 'not_found' },
        ]);
      }
    }
    // Un registro externo (p. ej. una propuesta) prepara un solo pedido; los reintentos con la
    // misma clave devuelven el mismo borrador.
    const existing = await this.tenantDb.run(async (tx) => {
      const linked = await this.linkedId(tx, client.product, 'sale', input.externalId);
      if (!linked) return null;
      const sale = await tx.sale.findFirst({
        where: { id: linked },
        select: { id: true, idempotencyKey: true },
      });
      return sale;
    });
    if (existing && existing.idempotencyKey !== input.idempotencyKey) {
      throw new AppError(ErrorCode.conflict, existing.id, [
        { path: 'externalId', code: 'already_linked' },
      ]);
    }
    const note = [input.label, input.note].filter(Boolean).join(' — ') || null;
    return this.sales.save(
      {
        kind: 'order',
        warehouseId,
        channel: 'assisted',
        customerId: input.customerId,
        currency: input.currency,
        globalDiscountPercent: '0',
        lines: input.lines.map((l) => ({
          presentationId: l.presentationId,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discountPercent: l.discountPercent,
          lotId: null,
          serials: [],
        })),
        deliveryMode: 'immediate',
        deliveryAddress: null,
        deliveryOn: null,
        heldLabel: null,
        note: note?.slice(0, 1000) ?? null,
        idempotencyKey: input.idempotencyKey,
      },
      {
        origin: client.product,
        onCreated: async (tx, saleId, branchId) => {
          await this.link(tx, client.product, 'sale', saleId, input, input.label);
          await this.audit.record(tx, {
            category: 'operations',
            action: 'sale.draft_received',
            entityType: 'sale',
            entityId: saleId,
            branchId,
            context: {
              origin: client.product,
              externalId: input.externalId,
              externalType: input.externalType,
              lines: input.lines.length,
            },
          });
          const sale = await tx.sale.findFirstOrThrow({
            where: { id: saleId },
            select: { orderNumber: true, total: true, currency: true },
          });
          await this.notifier.notifyPermission(
            tx,
            'sales.create',
            { branchId, ownerId: null },
            {
              type: 'sale_draft_received',
              params: {
                origin: client.product,
                number: sale.orderNumber,
                label: input.label,
                total: amount(sale.total, sale.currency),
                currency: sale.currency,
              },
              href: `/sales/orders?open=${saleId}`,
              dedupeKey: `sale_draft_received:${saleId}`,
            },
          );
        },
      },
    );
  }

  // ── Vínculos externos ────────────────────────────────────────
  private async lockExternal(tx: Tx, product: string, entityType: string, externalId: string) {
    const key = `${currentOrganizationId()}:${product}:${entityType}:${externalId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }

  private async linkedId(
    tx: Tx,
    product: string,
    entityType: string,
    externalId: string,
  ): Promise<string | null> {
    const link = await tx.externalLink.findFirst({
      where: { product, entityType, externalId },
      select: { localId: true },
    });
    return link?.localId ?? null;
  }

  private async link(
    tx: Tx,
    product: string,
    entityType: 'customer' | 'sale' | 'product',
    localId: string,
    ref: { externalId: string; externalType: string | null },
    label: string | null = null,
  ): Promise<void> {
    await tx.externalLink.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        product,
        entityType,
        localId,
        externalId: ref.externalId,
        externalType: ref.externalType,
        label,
        createdBy: requestContext.require().memberId ?? null,
      },
    });
    await this.audit.record(tx, {
      category: 'data',
      action: 'external_link.created',
      entityType,
      entityId: localId,
      context: { product, externalId: ref.externalId, externalType: ref.externalType },
    });
  }
}
