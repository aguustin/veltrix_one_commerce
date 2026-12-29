import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type AdjustPrices,
  type CreatePriceList,
  type PriceListDto,
  type PriceListRows,
  type PriceListRowsQuery,
  type SetPrices,
  type SimulatePrices,
  type Simulation,
  type UpdatePriceList,
} from '@commerce/contracts';
import { Prisma, type PriceList } from '@commerce/db';
import { newId } from '@commerce/shared';
import {
  adjustPrice,
  applicableLists,
  applyPromotions,
  currencyDecimals,
  priceInList,
  resolvePrice,
  type CartLine,
  type ListPrices,
  type PriceListCandidate,
} from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import {
  assertVersion,
  categoryPaths,
  dec,
  defined,
  fromDay,
  invalid,
  notFound,
  orgContext,
  toFromDay,
  toUntilDay,
  unique,
  untilDay,
  variantLabel,
  type Fields,
  type OrgContext,
} from './catalog-common';
import { PromotionsService } from './promotions.service';

type ListRow = PriceList & {
  branch: { id: string; name: string } | null;
  _count: { items: number };
};
type Target = { productId?: string; variantId?: string; presentationId?: string };

const targetWhere = (priceListId: string, t: Target): Prisma.PriceListItemWhereInput => ({
  priceListId,
  productId: t.productId ?? null,
  variantId: t.variantId ?? null,
  presentationId: t.presentationId ?? null,
});

/** Listas de precios, sus precios con historial y la resolución de precios (02 §2, P03). */
@Injectable()
export class PriceListsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly promotions: PromotionsService,
  ) {}

  // ── Listas ───────────────────────────────────────────────────
  list(): Promise<{ items: PriceListDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const org = await orgContext(tx);
      const rows = await tx.priceList.findMany({
        include: LIST_INCLUDE,
        orderBy: [{ isActive: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      });
      return { items: rows.map((r) => this.toList(r, org)) };
    });
  }

  get(id: string): Promise<PriceListDto> {
    return this.tenantDb.run(async (tx) => this.listOf(tx, id, await orgContext(tx)));
  }

  create(input: CreatePriceList): Promise<PriceListDto> {
    return this.tenantDb.run((tx) =>
      unique(
        async () => {
          const org = await orgContext(tx);
          if (input.branchId) await this.assertBranch(tx, input.branchId);
          const id = newId();
          const { validFrom, validUntil, ...rest } = input;
          await tx.priceList.create({
            data: {
              id,
              organizationId: currentOrganizationId(),
              ...rest,
              validFrom: fromDay(validFrom, org.timezone),
              validTo: untilDay(validUntil, org.timezone),
              createdBy: this.actor(),
              updatedBy: this.actor(),
            },
          });
          await this.record(
            tx,
            DomainEventType.priceListCreated,
            id,
            input.branchId,
            diff<Fields>({}, input),
          );
          return this.listOf(tx, id, org);
        },
        () => 'name',
      ),
    );
  }

  update(id: string, input: UpdatePriceList): Promise<PriceListDto> {
    return this.tenantDb.run((tx) =>
      unique(
        async () => {
          const org = await orgContext(tx);
          const row = await tx.priceList.findUnique({ where: { id } });
          if (!row) throw notFound();
          assertVersion(row.version, input.version);
          const { version: _v, validFrom, validUntil, ...rest } = input;
          const fields = defined(rest);
          const scope = fields.scope ?? row.scope;
          const branchId = fields.branchId !== undefined ? fields.branchId : row.branchId;
          const channel = fields.channel !== undefined ? fields.channel : row.channel;
          // Al cambiar de alcance se limpian los datos del alcance anterior.
          const scoped = {
            branchId: scope === 'branch' ? branchId : null,
            channel: scope === 'channel' ? channel : null,
          };
          if (scope === 'branch' && !scoped.branchId) throw invalid('branchId', 'required');
          if (scope === 'channel' && !scoped.channel) throw invalid('channel', 'required');
          if (scoped.branchId && scoped.branchId !== row.branchId)
            await this.assertBranch(tx, scoped.branchId);
          const days = {
            ...(validFrom !== undefined ? { validFrom: fromDay(validFrom, org.timezone) } : {}),
            ...(validUntil !== undefined ? { validTo: untilDay(validUntil, org.timezone) } : {}),
          };
          const from = days.validFrom !== undefined ? days.validFrom : row.validFrom;
          const to = days.validTo !== undefined ? days.validTo : row.validTo;
          if (from && to && from >= to) throw invalid('validUntil', 'invalid_range');
          const next = { ...fields, ...scoped, ...days };
          const changes = diff<Fields>(row, next);
          if (Object.keys(changes).length > 0) {
            await tx.priceList.update({
              where: { id },
              data: { ...next, updatedBy: this.actor(), version: { increment: 1 } },
            });
            await this.record(tx, DomainEventType.priceListUpdated, id, scoped.branchId, changes);
          }
          return this.listOf(tx, id, org);
        },
        () => 'name',
      ),
    );
  }

  private async assertBranch(tx: Tx, branchId: string) {
    const b = await tx.branch.findUnique({ where: { id: branchId }, select: { isActive: true } });
    if (!b?.isActive) throw invalid('branchId', b ? 'inactive_branch' : 'not_found');
  }

  private async listOf(tx: Tx, id: string, org: OrgContext): Promise<PriceListDto> {
    const row = await tx.priceList.findUnique({ where: { id }, include: LIST_INCLUDE });
    if (!row) throw notFound();
    return this.toList(row, org);
  }

  private toList(r: ListRow, org: OrgContext): PriceListDto {
    return {
      id: r.id,
      name: r.name,
      currency: r.currency,
      scope: r.scope,
      branch: r.branch,
      channel: r.channel as PriceListDto['channel'],
      priority: r.priority,
      taxIncluded: r.taxIncluded,
      validFrom: toFromDay(r.validFrom, org.timezone),
      validUntil: toUntilDay(r.validTo, org.timezone),
      isActive: r.isActive,
      itemCount: r._count.items,
      version: r.version,
    };
  }

  // ── Precios de una lista ─────────────────────────────────────
  rows(priceListId: string, query: PriceListRowsQuery): Promise<PriceListRows> {
    return this.tenantDb.run(async (tx) => {
      const list = await tx.priceList.findUnique({ where: { id: priceListId } });
      if (!list) throw notFound();
      const decimals = currencyDecimals(list.currency);
      const page = keyset([{ field: 'name', dir: 'asc' }], query.cursor, query.limit);
      const q = query.q?.trim();
      const inList = { some: { priceListId } };
      const and: Prisma.ProductWhereInput[] = [];
      if (q)
        and.push({
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { variants: { some: { sku: { equals: q, mode: 'insensitive' } } } },
          ],
        });
      if (query.onlyPriced)
        and.push({
          OR: [
            { priceItems: inList },
            { variants: { some: { priceItems: inList } } },
            { variants: { some: { presentations: { some: { priceItems: inList } } } } },
          ],
        });
      const where: Prisma.ProductWhereInput = {
        // Un producto puntual se muestra en cualquier estado (ficha del producto).
        ...(query.productId ? { id: query.productId } : { status: { not: 'inactive' } }),
        ...(query.brandId ? { brandId: query.brandId } : {}),
        ...(query.categoryId
          ? { categoryId: { in: await this.subtree(tx, query.categoryId) } }
          : {}),
        ...(and.length ? { AND: and } : {}),
      };
      const products = await tx.product.findMany({
        where: page.where ? { AND: [where, page.where] } : where,
        orderBy: page.orderBy,
        take: page.take,
        include: {
          attributes: { select: { attributeId: true }, orderBy: { position: 'asc' } },
          variants: {
            where: { isActive: true },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
            include: {
              values: { include: { value: { select: { value: true } } } },
              presentations: {
                where: { isActive: true, isSellable: true },
                orderBy: [{ isBase: 'desc' }, { factor: 'asc' }],
              },
            },
          },
        },
      });
      const result = page.page(products);
      const prices = await this.pricesFor(tx, [priceListId], result.items);
      const lp = prices.get(priceListId)!;
      return {
        nextCursor: result.nextCursor,
        items: result.items.map((p) => {
          const order = p.attributes.map((a) => a.attributeId);
          return {
            product: { id: p.id, name: p.name, kind: p.kind, status: p.status },
            price: lp.byProduct.get(p.id) ?? null,
            variants: p.variants.map((v) => ({
              id: v.id,
              label: variantLabel(v.values, order),
              sku: v.sku,
              price: lp.byVariant.get(v.id) ?? null,
              presentations: v.presentations.map((pr) => {
                const eff = priceInList(
                  {
                    productId: p.id,
                    variantId: v.id,
                    presentationId: pr.id,
                    factor: pr.factor.toFixed(),
                  },
                  lp,
                  decimals,
                );
                return {
                  id: pr.id,
                  name: pr.name,
                  factor: pr.factor.toFixed(),
                  isBase: pr.isBase,
                  price: lp.byPresentation.get(pr.id) ?? null,
                  effective: eff?.price ?? null,
                  source: eff?.source ?? null,
                };
              }),
            })),
          };
        }),
      };
    });
  }

  private async subtree(tx: Tx, categoryId: string): Promise<string[]> {
    const rows = await tx.category.findMany({ select: { id: true, parentId: true, name: true } });
    const { chain } = categoryPaths(rows);
    return [...chain].filter(([, ids]) => ids.includes(categoryId)).map(([id]) => id);
  }

  /** Precios cargados en las listas para los productos dados (todas sus variantes y presentaciones). */
  private async pricesFor(
    tx: Tx,
    listIds: string[],
    products: { id: string; variants: { id: string; presentations: { id: string }[] }[] }[],
  ): Promise<Map<string, ListPrices>> {
    const productIds = products.map((p) => p.id);
    const variantIds = products.flatMap((p) => p.variants.map((v) => v.id));
    const presentationIds = products.flatMap((p) =>
      p.variants.flatMap((v) => v.presentations.map((x) => x.id)),
    );
    const items = await tx.priceListItem.findMany({
      where: {
        priceListId: { in: listIds },
        OR: [
          { productId: { in: productIds } },
          { variantId: { in: variantIds } },
          { presentationId: { in: presentationIds } },
        ],
      },
    });
    const out = new Map<
      string,
      {
        byProduct: Map<string, string>;
        byVariant: Map<string, string>;
        byPresentation: Map<string, string>;
      }
    >();
    for (const id of listIds)
      out.set(id, { byProduct: new Map(), byVariant: new Map(), byPresentation: new Map() });
    for (const i of items) {
      const m = out.get(i.priceListId)!;
      const price = i.price.toFixed();
      if (i.productId) m.byProduct.set(i.productId, price);
      else if (i.variantId) m.byVariant.set(i.variantId, price);
      else if (i.presentationId) m.byPresentation.set(i.presentationId, price);
    }
    return out;
  }

  setPrices(priceListId: string, input: SetPrices): Promise<{ changed: number }> {
    return this.tenantDb.run(async (tx) => {
      const list = await tx.priceList.findUnique({ where: { id: priceListId } });
      if (!list) throw notFound();
      await this.assertTargets(tx, input.items);
      let changed = 0;
      for (const item of input.items) {
        const { price, ...target } = item;
        if (await this.writePrice(tx, priceListId, target, price, 'manual', input.reason))
          changed++;
      }
      if (changed > 0) await this.pricesChanged(tx, list, changed, 'manual');
      return { changed };
    });
  }

  /** Los destinos existen (la FK compuesta además impide otra organización). */
  private async assertTargets(tx: Tx, items: Target[]) {
    const ids = (k: keyof Target) => [
      ...new Set(items.map((i) => i[k]).filter((x): x is string => !!x)),
    ];
    const [p, v, pr] = [ids('productId'), ids('variantId'), ids('presentationId')];
    const [cp, cv, cpr] = await Promise.all([
      p.length ? tx.product.count({ where: { id: { in: p } } }) : 0,
      v.length ? tx.variant.count({ where: { id: { in: v } } }) : 0,
      pr.length ? tx.presentation.count({ where: { id: { in: pr } } }) : 0,
    ]);
    if (cp !== p.length || cv !== v.length || cpr !== pr.length)
      throw invalid('items', 'not_found');
  }

  /** Escribe (o quita) un precio y deja historial. Devuelve si cambió. */
  async writePrice(
    tx: Tx,
    priceListId: string,
    target: Target,
    price: string | null,
    source: 'manual' | 'bulk' | 'import',
    reason: string | null,
  ): Promise<boolean> {
    const organizationId = currentOrganizationId();
    const current = await tx.priceListItem.findFirst({ where: targetWhere(priceListId, target) });
    if (price === null) {
      if (!current) return false;
      await tx.priceListItem.delete({ where: { id: current.id } });
    } else if (current) {
      if (current.price.eq(price)) return false;
      await tx.priceListItem.update({
        where: { id: current.id },
        data: { price, updatedBy: this.actor(), version: { increment: 1 } },
      });
    } else {
      await tx.priceListItem.create({
        data: {
          id: newId(),
          organizationId,
          priceListId,
          ...target,
          price,
          updatedBy: this.actor(),
        },
      });
    }
    await tx.priceChange.create({
      data: {
        id: newId(),
        organizationId,
        priceListId,
        ...target,
        previousPrice: current?.price ?? null,
        price,
        source,
        reason,
        changedBy: this.actor(),
      },
    });
    return true;
  }

  async pricesChanged(
    tx: Tx,
    list: { id: string; branchId: string | null },
    count: number,
    source: string,
    context?: Prisma.InputJsonObject,
  ) {
    await this.audit.record(tx, {
      category: 'data',
      action: DomainEventType.pricesChanged,
      entityType: 'price_list',
      entityId: list.id,
      branchId: list.branchId,
      changes: { prices: { from: null, to: count } },
      context: { source, ...context },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.pricesChanged,
      entityType: 'price_list',
      entityId: list.id,
      payload: { count, source },
    });
  }

  /** Ajuste masivo por porcentaje sobre los precios cargados (filtrable por categoría o marca). */
  adjust(priceListId: string, input: AdjustPrices): Promise<{ changed: number }> {
    return this.tenantDb.run(async (tx) => {
      const list = await tx.priceList.findUnique({ where: { id: priceListId } });
      if (!list) throw notFound();
      const productFilter: Prisma.ProductWhereInput = {
        ...(input.categoryId
          ? { categoryId: { in: await this.subtree(tx, input.categoryId) } }
          : {}),
        ...(input.brandId ? { brandId: input.brandId } : {}),
      };
      const filtered = input.categoryId || input.brandId;
      const items = await tx.priceListItem.findMany({
        where: {
          priceListId,
          ...(filtered
            ? {
                OR: [
                  { product: productFilter },
                  { variant: { product: productFilter } },
                  { presentation: { variant: { product: productFilter } } },
                ],
              }
            : {}),
        },
      });
      if (items.length > 20_000) throw invalid('percent', 'too_many');
      let changed = 0;
      for (const i of items) {
        const next = adjustPrice(i.price.toFixed(), input.percent, input.roundTo);
        const target = {
          ...(i.productId ? { productId: i.productId } : {}),
          ...(i.variantId ? { variantId: i.variantId } : {}),
          ...(i.presentationId ? { presentationId: i.presentationId } : {}),
        };
        if (await this.writePrice(tx, priceListId, target, next, 'bulk', input.reason)) changed++;
      }
      if (changed > 0) {
        await this.pricesChanged(tx, list, changed, 'bulk', {
          percent: input.percent,
          roundTo: input.roundTo,
          reason: input.reason,
        });
      }
      return { changed };
    });
  }

  // ── Resolución (simulador) ───────────────────────────────────
  simulate(input: SimulatePrices): Promise<Simulation> {
    return this.tenantDb.run(async (tx) => {
      const org = await orgContext(tx);
      const currency = input.currency ?? org.baseCurrency;
      if (!currency) throw invalid('currency', 'base_currency_missing');
      const at = input.at ? new Date(input.at).toISOString() : new Date().toISOString();
      const ctx = { at, currency, branchId: input.branchId, channel: input.channel };

      const presentations = await tx.presentation.findMany({
        where: { id: { in: input.lines.map((l) => l.presentationId) } },
        include: {
          variant: {
            include: {
              values: { include: { value: { select: { value: true } } } },
              product: {
                include: {
                  attributes: { select: { attributeId: true }, orderBy: { position: 'asc' } },
                },
              },
            },
          },
        },
      });
      const byId = new Map(presentations.map((p) => [p.id, p]));
      if (byId.size !== new Set(input.lines.map((l) => l.presentationId)).size)
        throw invalid('lines', 'not_found');

      const lists = await tx.priceList.findMany({ where: { isActive: true, currency } });
      const ordered = applicableLists(lists.map(toCandidate), ctx);
      const products = presentations.map((p) => ({
        id: p.variant.productId,
        variants: [{ id: p.variantId, presentations: [{ id: p.id }] }],
      }));
      const prices = await this.pricesFor(
        tx,
        ordered.map((l) => l.id),
        products,
      );
      const listName = new Map(lists.map((l) => [l.id, l.name]));
      const categories = await tx.category.findMany({
        select: { id: true, parentId: true, name: true },
      });
      const { chain } = categoryPaths(categories);

      const resolved = input.lines.map((l, i) => {
        const p = byId.get(l.presentationId)!;
        const r = resolvePrice(
          {
            productId: p.variant.productId,
            variantId: p.variantId,
            presentationId: p.id,
            factor: p.factor.toFixed(),
          },
          ordered,
          (id) => prices.get(id),
        );
        return { l, i, p, r };
      });
      const cart: CartLine[] = resolved
        .filter((x) => x.r)
        .map(({ l, i, p, r }) => ({
          key: String(i),
          productId: p.variant.productId,
          variantId: p.variantId,
          presentationId: p.id,
          categoryIds: p.variant.product.categoryId
            ? (chain.get(p.variant.product.categoryId) ?? [])
            : [],
          brandId: p.variant.product.brandId,
          quantity: l.quantity,
          unitPrice: r!.price,
        }));
      const promos = await this.promotions.inputs(tx);
      const applied = applyPromotions(cart, promos, ctx);
      const promoName = new Map(promos.map((p) => [p.id, p.name]));
      const decimals = currencyDecimals(currency);
      const zero = (0).toFixed(decimals);

      return {
        currency,
        at,
        lists: ordered.map((l) => ({
          id: l.id,
          name: listName.get(l.id) ?? '',
          scope: l.scope,
          priority: l.priority,
        })),
        lines: resolved.map(({ l, i, p, r }) => {
          const line = applied.lines.find((x) => x.key === String(i));
          const variant = variantLabel(
            p.variant.values,
            p.variant.product.attributes.map((a) => a.attributeId),
          );
          return {
            presentationId: p.id,
            label: [p.variant.product.name, variant, p.isBase ? null : p.name]
              .filter(Boolean)
              .join(' · '),
            quantity: l.quantity,
            unitPrice: r?.price ?? null,
            priceList: r ? { id: r.priceListId, name: listName.get(r.priceListId) ?? '' } : null,
            source: r?.source ?? null,
            taxIncluded: r?.taxIncluded ?? null,
            ivaRate: p.variant.product.ivaRate,
            gross: line?.gross ?? zero,
            discount: line?.discount ?? zero,
            net: line?.net ?? zero,
            promotions: (line?.promotions ?? []).map((x) => ({
              id: x.promotionId,
              name: promoName.get(x.promotionId) ?? '',
              discount: x.discount,
            })),
          };
        }),
        gross: applied.gross,
        discount: applied.discount,
        net: applied.net,
      };
    });
  }

  // ── Por contrato (Ventas) ────────────────────────────────────
  /**
   * Precios y promociones de un carrito dentro de la transacción de Ventas: misma resolución que
   * el simulador (P03), con las listas del cliente y de su grupo. Una línea con precio cambiado
   * (excepción) usa ese precio para las promociones.
   */
  async cartPrices(
    tx: Tx,
    input: {
      currency: string;
      branchId: string;
      channel: string;
      customerListIds: string[];
      lines: { presentationId: string; quantity: string; unitPrice: string | null }[];
    },
  ) {
    const at = new Date().toISOString();
    const ctx = {
      at,
      currency: input.currency,
      branchId: input.branchId,
      channel: input.channel,
      customerListIds: input.customerListIds,
    };
    const presentations = await tx.presentation.findMany({
      where: { id: { in: input.lines.map((l) => l.presentationId) } },
      include: { variant: { include: { product: true } } },
    });
    const byId = new Map(presentations.map((p) => [p.id, p]));
    const lists = await tx.priceList.findMany({
      where: { isActive: true, currency: input.currency },
    });
    const ordered = applicableLists(lists.map(toCandidate), ctx);
    const prices = await this.pricesFor(
      tx,
      ordered.map((l) => l.id),
      presentations.map((p) => ({
        id: p.variant.productId,
        variants: [{ id: p.variantId, presentations: [{ id: p.id }] }],
      })),
    );
    const listName = new Map(lists.map((l) => [l.id, l.name]));
    const categories = await tx.category.findMany({
      select: { id: true, parentId: true, name: true },
    });
    const { chain } = categoryPaths(categories);
    const resolved = input.lines.map((l) => {
      const p = byId.get(l.presentationId);
      const r = p
        ? resolvePrice(
            {
              productId: p.variant.productId,
              variantId: p.variantId,
              presentationId: p.id,
              factor: p.factor.toFixed(),
            },
            ordered,
            (id) => prices.get(id),
          )
        : null;
      return { l, p, r, unitPrice: l.unitPrice ?? r?.price ?? null };
    });
    const cart: CartLine[] = resolved
      .map((x, i) => ({ ...x, i }))
      .filter((x) => x.p && x.unitPrice !== null)
      .map(({ l, p, unitPrice, i }) => ({
        key: String(i),
        productId: p!.variant.productId,
        variantId: p!.variantId,
        presentationId: p!.id,
        categoryIds: p!.variant.product.categoryId
          ? (chain.get(p!.variant.product.categoryId) ?? [])
          : [],
        brandId: p!.variant.product.brandId,
        quantity: l.quantity,
        unitPrice: unitPrice!,
      }));
    const promos = await this.promotions.inputs(tx);
    const applied = applyPromotions(cart, promos, ctx);
    const promoName = new Map(promos.map((p) => [p.id, p.name]));
    const defaultTaxIncluded = ordered[0]?.taxIncluded ?? true;
    return resolved.map(({ r, unitPrice }, i) => {
      const line = applied.lines.find((x) => x.key === String(i));
      return {
        listPrice: r?.price ?? null,
        priceList: r ? { id: r.priceListId, name: listName.get(r.priceListId) ?? '' } : null,
        taxIncluded: r?.taxIncluded ?? defaultTaxIncluded,
        unitPrice,
        promotionDiscount: line?.discount ?? '0',
        promotions: (line?.promotions ?? []).map((x) => ({
          id: x.promotionId,
          name: promoName.get(x.promotionId) ?? '',
          discount: x.discount,
        })),
      };
    });
  }

  // ── Comunes ──────────────────────────────────────────────────
  private actor(): string | null {
    return this.access.current().memberId;
  }

  private async record(
    tx: Tx,
    eventType: DomainEventType,
    id: string,
    branchId: string | null | undefined,
    changes: Prisma.InputJsonObject,
  ) {
    await this.audit.record(tx, {
      category: 'data',
      action: eventType,
      entityType: 'price_list',
      entityId: id,
      branchId: branchId ?? null,
      changes,
    });
    await this.outbox.record(tx, {
      eventType,
      entityType: 'price_list',
      entityId: id,
      payload: { fields: Object.keys(changes) },
    });
  }
}

const LIST_INCLUDE = {
  branch: { select: { id: true, name: true } },
  _count: { select: { items: true } },
} satisfies Prisma.PriceListInclude;

export const toCandidate = (l: PriceList): PriceListCandidate => ({
  id: l.id,
  scope: l.scope,
  branchId: l.branchId,
  channel: l.channel,
  priority: l.priority,
  currency: l.currency,
  taxIncluded: l.taxIncluded,
  isActive: l.isActive,
  validFrom: l.validFrom?.toISOString() ?? null,
  validTo: l.validTo?.toISOString() ?? null,
  createdAt: l.createdAt.toISOString(),
});

export { dec };
