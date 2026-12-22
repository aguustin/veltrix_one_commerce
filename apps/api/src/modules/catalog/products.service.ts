import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  VARIANTS_MAX,
  type AddProductCode,
  type CatalogHistoryEntry,
  type CreatePresentation,
  type CreateProduct,
  type FactorHistory,
  type GenerateVariants,
  type PresentationDto,
  type ProductCodeKind,
  type ProductDetail,
  type ProductPage,
  type ProductQuery,
  type ReadinessIssue,
  type Sellable,
  type UnitOfMeasure,
  type UpdatePresentation,
  type UpdateProduct,
  type UpdateVariant,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId } from '@commerce/shared';
import { isValidGtin } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import {
  assertVersion,
  categoryPaths,
  conflict,
  dec,
  defined,
  invalid,
  notFound,
  orgContext,
  unique,
  variantLabel,
  type Fields,
} from './catalog-common';

/** Nombre inicial de la presentación base según la unidad. */
const BASE_NAME: Record<UnitOfMeasure, string> = {
  unit: 'Unidad',
  kg: 'Kilogramo',
  g: 'Gramo',
  l: 'Litro',
  ml: 'Mililitro',
  m: 'Metro',
  cm: 'Centímetro',
  m2: 'Metro cuadrado',
};

const DETAIL = {
  category: { select: { id: true, name: true } },
  brand: { select: { id: true, name: true } },
  attributes: {
    include: { attribute: { select: { id: true, name: true } } },
    orderBy: { position: 'asc' },
  },
  variants: {
    include: {
      values: { include: { value: { select: { value: true } } } },
      presentations: {
        include: { codes: { orderBy: { createdAt: 'asc' } } },
        orderBy: [{ isBase: 'desc' }, { factor: 'asc' }, { createdAt: 'asc' }],
      },
    },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  },
} satisfies Prisma.ProductInclude;
type DetailRow = Prisma.ProductGetPayload<{ include: typeof DETAIL }>;

/** Variante: el SKU (las combinaciones repetidas se evitan antes de insertar). */
const fieldOfUnique = (target: string) => {
  const t = target.toLowerCase();
  if (t.includes('productcode') || t.includes('code')) return 'code';
  if (t.includes('combination')) return 'attributes';
  if (t.includes('variant') || t.includes('sku')) return 'sku';
  return 'name';
};

/** Productos, variantes, presentaciones y códigos (02 §2). */
@Injectable()
export class ProductsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  // ── Consulta ─────────────────────────────────────────────────
  list(query: ProductQuery): Promise<ProductPage> {
    return this.tenantDb.run(async (tx) => {
      const page = keyset([{ field: 'name', dir: 'asc' }], query.cursor, query.limit);
      const q = query.q?.trim();
      const where: Prisma.ProductWhereInput = {
        ...(query.status ? { status: query.status } : {}),
        ...(query.brandId ? { brandId: query.brandId } : {}),
        ...(query.categoryId
          ? { categoryId: { in: await this.subtree(tx, query.categoryId) } }
          : {}),
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { variants: { some: { sku: { equals: q, mode: 'insensitive' } } } },
                {
                  variants: {
                    some: {
                      presentations: {
                        some: { codes: { some: { code: { equals: q, mode: 'insensitive' } } } },
                      },
                    },
                  },
                },
              ],
            }
          : {}),
      };
      const rows = await tx.product.findMany({
        where: page.where ? { AND: [where, page.where] } : where,
        orderBy: page.orderBy,
        take: page.take,
        include: {
          brand: { select: { id: true, name: true } },
          variants: {
            where: { isActive: true },
            select: {
              sku: true,
              presentations: {
                where: { isBase: true },
                select: {
                  codes: { where: { kind: 'barcode' }, take: 1, orderBy: { createdAt: 'asc' } },
                },
              },
            },
            take: 2,
          },
          _count: { select: { variants: { where: { isActive: true } } } },
        },
      });
      const categories = await tx.category.findMany({
        select: { id: true, parentId: true, name: true },
      });
      const { path } = categoryPaths(categories);
      const result = page.page(rows);
      return {
        nextCursor: result.nextCursor,
        items: result.items.map((p) => {
          const single = p._count.variants === 1 ? p.variants[0] : undefined;
          return {
            id: p.id,
            name: p.name,
            kind: p.kind,
            status: p.status,
            category: p.categoryId
              ? {
                  id: p.categoryId,
                  name: categories.find((c) => c.id === p.categoryId)?.name ?? '',
                  path: path(p.categoryId),
                }
              : null,
            brand: p.brand,
            baseUnit: p.baseUnit,
            ivaRate: p.ivaRate,
            variantCount: p._count.variants,
            sku: single?.sku ?? null,
            barcode: single?.presentations[0]?.codes[0]?.code ?? null,
            updatedAt: p.updatedAt.toISOString(),
          };
        }),
      };
    });
  }

  /** La categoría y sus descendientes. */
  private async subtree(tx: Tx, categoryId: string): Promise<string[]> {
    const rows = await tx.category.findMany({ select: { id: true, parentId: true, name: true } });
    const { chain } = categoryPaths(rows);
    return [...chain].filter(([, ids]) => ids.includes(categoryId)).map(([id]) => id);
  }

  detail(id: string): Promise<ProductDetail> {
    return this.tenantDb.run((tx) => this.detailOf(tx, id));
  }

  private async detailOf(tx: Tx, id: string): Promise<ProductDetail> {
    const row = await tx.product.findUnique({ where: { id }, include: DETAIL });
    if (!row) throw notFound();
    const categories = row.categoryId
      ? await tx.category.findMany({ select: { id: true, parentId: true, name: true } })
      : [];
    const { path } = categoryPaths(categories);
    const order = row.attributes.map((a) => a.attributeId);
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      kind: row.kind,
      status: row.status,
      category: row.category ? { ...row.category, path: path(row.category.id) } : null,
      brand: row.brand,
      baseUnit: row.baseUnit,
      ivaRate: row.ivaRate,
      isSellable: row.isSellable,
      isPurchasable: row.isPurchasable,
      tracksStock: row.tracksStock,
      tracksLots: row.tracksLots,
      tracksExpiry: row.tracksExpiry,
      tracksSerials: row.tracksSerials,
      stockLocked: await this.hasStock(
        tx,
        row.variants.map((v) => v.id),
      ),
      attributes: row.attributes.map((a) => a.attribute),
      variants: row.variants.map((v) => ({
        id: v.id,
        sku: v.sku,
        label: variantLabel(v.values, order),
        values: v.values.map((x) => ({
          attributeId: x.attributeId,
          valueId: x.valueId,
          value: x.value.value,
        })),
        isActive: v.isActive,
        sortOrder: v.sortOrder,
        version: v.version,
        presentations: v.presentations.map(toPresentation),
      })),
      readiness: await this.readiness(tx, row),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      version: row.version,
    };
  }

  /**
   * Configuración comercial válida para activar un producto a la venta (02 §2, D14): alícuota de
   * IVA, al menos una variante activa, cada una con presentación vendible y con precio en alguna
   * lista activa (con herencia).
   */
  private async readiness(tx: Tx, row: DetailRow): Promise<ProductDetail['readiness']> {
    const issues: ReadinessIssue[] = [];
    if (!row.isSellable)
      return { ready: row.ivaRate !== null, issues: row.ivaRate ? [] : ['iva_rate_missing'] };
    if (!row.ivaRate) issues.push('iva_rate_missing');
    const active = row.variants.filter((v) => v.isActive);
    if (active.length === 0) issues.push('no_active_variant');
    const sellable = active.map((v) => ({
      v,
      presentations: v.presentations.filter((p) => p.isActive && p.isSellable),
    }));
    if (sellable.some((s) => s.presentations.length === 0)) issues.push('no_sellable_presentation');
    if (active.length > 0) {
      const items = await tx.priceListItem.findMany({
        where: {
          priceList: { isActive: true },
          OR: [
            { productId: row.id },
            { variantId: { in: active.map((v) => v.id) } },
            { presentationId: { in: sellable.flatMap((s) => s.presentations.map((p) => p.id)) } },
          ],
        },
        select: { productId: true, variantId: true, presentationId: true },
      });
      const productPriced = items.some((i) => i.productId === row.id);
      const priced = (s: (typeof sellable)[number]) =>
        productPriced ||
        items.some((i) => i.variantId === s.v.id) ||
        s.presentations.some((p) => items.some((i) => i.presentationId === p.id));
      if (!sellable.every(priced)) issues.push('no_price');
    }
    return { ready: issues.length === 0, issues };
  }

  // ── Alta y edición ───────────────────────────────────────────
  create(input: CreateProduct): Promise<ProductDetail> {
    return this.tenantDb.run((tx) =>
      unique(async () => this.detailOf(tx, await this.createWith(tx, input)), fieldOfUnique),
    );
  }

  /** Alta dentro de una transacción existente (también la usa la importación). */
  async createWith(tx: Tx, input: CreateProduct): Promise<string> {
    {
      {
        const organizationId = currentOrganizationId();
        const actor = this.actor();
        await this.assertRefs(tx, input.categoryId, input.brandId);
        const id = newId();
        const baseUnit = input.baseUnit ?? 'unit';
        await tx.product.create({
          data: {
            id,
            organizationId,
            name: input.name,
            description: input.description ?? null,
            categoryId: input.categoryId ?? null,
            brandId: input.brandId ?? null,
            baseUnit,
            ivaRate: input.ivaRate ?? null,
            isSellable: input.isSellable ?? true,
            isPurchasable: input.isPurchasable ?? true,
            tracksStock: input.tracksStock ?? true,
            ...tracking(
              input.tracksLots ?? false,
              input.tracksExpiry ?? false,
              input.tracksSerials ?? false,
            ),
            createdBy: actor,
            updatedBy: actor,
          },
        });
        const variantId = newId();
        await tx.variant.create({
          data: {
            id: variantId,
            organizationId,
            productId: id,
            sku: input.sku ?? null,
            createdBy: actor,
            updatedBy: actor,
          },
        });
        const presentationId = await this.insertPresentation(tx, {
          variantId,
          name: BASE_NAME[baseUnit],
          factor: '1',
          isBase: true,
          isSellable: true,
          isPurchasable: true,
        });
        if (input.barcode) await this.insertCode(tx, presentationId, 'barcode', input.barcode);
        const { price, priceListId, activate: _a, ...fields } = input;
        await this.record(
          tx,
          DomainEventType.productCreated,
          'product',
          id,
          diff<Fields>({}, fields),
        );
        if (price) {
          const listId = priceListId ?? (await this.generalList(tx)).id;
          await this.setInitialPrice(tx, listId, id, price);
        }
        if (input.activate) {
          const detail = await this.detailOf(tx, id);
          if (detail.readiness.ready) await this.setStatus(tx, id, 'draft', 'active');
        }
        return id;
      }
    }
  }

  /** Lista general de la moneda base; se crea la primera vez que hace falta. */
  async generalList(tx: Tx): Promise<{ id: string }> {
    const { baseCurrency } = await orgContext(tx);
    if (!baseCurrency) throw invalid('price', 'base_currency_missing');
    const existing = await tx.priceList.findFirst({
      where: { scope: 'general', currency: baseCurrency, isActive: true },
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    if (existing) return existing;
    const id = newId();
    await tx.priceList.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        name: 'Lista general',
        currency: baseCurrency,
        createdBy: this.actor(),
        updatedBy: this.actor(),
      },
    });
    await this.audit.record(tx, {
      category: 'data',
      action: DomainEventType.priceListCreated,
      entityType: 'price_list',
      entityId: id,
      changes: {
        name: { from: null, to: 'Lista general' },
        currency: { from: null, to: baseCurrency },
      },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.priceListCreated,
      entityType: 'price_list',
      entityId: id,
    });
    return { id };
  }

  async setInitialPrice(
    tx: Tx,
    priceListId: string,
    productId: string,
    price: string,
  ): Promise<void> {
    const list = await tx.priceList.findUnique({ where: { id: priceListId } });
    if (!list) throw invalid('priceListId', 'not_found');
    this.access.assert(this.access.current(), 'catalog.prices.manage');
    const organizationId = currentOrganizationId();
    await tx.priceListItem.create({
      data: { id: newId(), organizationId, priceListId, productId, price, updatedBy: this.actor() },
    });
    await tx.priceChange.create({
      data: {
        id: newId(),
        organizationId,
        priceListId,
        productId,
        previousPrice: null,
        price,
        source: 'manual',
        changedBy: this.actor(),
      },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.pricesChanged,
      entityType: 'price_list',
      entityId: priceListId,
      payload: { count: 1 },
    });
  }

  update(id: string, input: UpdateProduct): Promise<ProductDetail> {
    return this.tenantDb.run(async (tx) => {
      const row = await tx.product.findUnique({ where: { id } });
      if (!row) throw notFound();
      assertVersion(row.version, input.version);
      const { version: _v, status, ...rest } = input;
      const fields = defined(rest);
      await this.assertRefs(tx, fields.categoryId, fields.brandId);
      tracking(
        fields.tracksLots ?? row.tracksLots,
        fields.tracksExpiry ?? row.tracksExpiry,
        fields.tracksSerials ?? row.tracksSerials,
      );
      const changes = diff<Fields>(row, fields);
      const locked = STOCK_LOCKED.filter((k) => k in changes);
      if (locked.length) {
        const variants = await tx.variant.findMany({
          where: { productId: id },
          select: { id: true },
        });
        if (
          await this.hasStock(
            tx,
            variants.map((v) => v.id),
          )
        )
          throw conflict(locked[0]!, 'stock_exists');
      }
      if (Object.keys(changes).length > 0) {
        await tx.product.update({
          where: { id },
          data: { ...fields, updatedBy: this.actor(), version: { increment: 1 } },
        });
        await this.record(tx, DomainEventType.productUpdated, 'product', id, changes);
      }
      if (status && status !== row.status) {
        if (status === 'active') {
          const detail = await this.detailOf(tx, id);
          if (!detail.readiness.ready) {
            throw new AppError(
              ErrorCode.conflict,
              undefined,
              detail.readiness.issues.map((code) => ({ path: 'status', code })),
            );
          }
        }
        await this.setStatus(tx, id, row.status, status);
      }
      return this.detailOf(tx, id);
    });
  }

  private async setStatus(tx: Tx, id: string, from: string, to: 'draft' | 'active' | 'inactive') {
    await tx.product.update({
      where: { id },
      data: { status: to, updatedBy: this.actor(), version: { increment: 1 } },
    });
    await this.record(tx, DomainEventType.productStatusChanged, 'product', id, {
      status: { from, to },
    });
  }

  private async assertRefs(tx: Tx, categoryId?: string | null, brandId?: string | null) {
    if (categoryId) {
      const c = await tx.category.findUnique({
        where: { id: categoryId },
        select: { isActive: true },
      });
      if (!c?.isActive) throw invalid('categoryId', c ? 'inactive' : 'not_found');
    }
    if (brandId) {
      const b = await tx.brand.findUnique({ where: { id: brandId }, select: { isActive: true } });
      if (!b?.isActive) throw invalid('brandId', b ? 'inactive' : 'not_found');
    }
  }

  // ── Variantes ────────────────────────────────────────────────
  generateVariants(id: string, input: GenerateVariants): Promise<ProductDetail> {
    return this.tenantDb.run((tx) =>
      unique(async () => {
        await this.generateWith(tx, id, input.attributes, input.version);
        return this.detailOf(tx, id);
      }, fieldOfUnique),
    );
  }

  /** Genera las combinaciones que falten. Devuelve combinationKey → id de variante. */
  async generateWith(
    tx: Tx,
    id: string,
    attributes: GenerateVariants['attributes'],
    version?: number,
  ): Promise<Map<string, string>> {
    {
      {
        const input = { attributes };
        const organizationId = currentOrganizationId();
        const product = await tx.product.findUnique({
          where: { id },
          include: { attributes: true, variants: { include: { values: true } } },
        });
        if (!product) throw notFound();
        if (version !== undefined) assertVersion(product.version, version);
        const attributeIds = input.attributes.map((a) => a.attributeId);
        if (new Set(attributeIds).size !== attributeIds.length)
          throw invalid('attributes', 'duplicated');
        if (product.kind === 'variants') {
          const current = product.attributes.map((a) => a.attributeId).sort();
          if (current.join() !== [...attributeIds].sort().join())
            throw invalid('attributes', 'attributes_fixed');
        }
        // Valores válidos y activos de cada atributo.
        const values = await tx.attributeValue.findMany({
          where: {
            attributeId: { in: attributeIds },
            isActive: true,
            attribute: { isActive: true },
          },
          select: { id: true, attributeId: true },
        });
        for (const a of input.attributes) {
          for (const v of a.valueIds) {
            if (!values.some((x) => x.id === v && x.attributeId === a.attributeId))
              throw invalid('attributes', 'invalid_option');
          }
        }
        // Producto cartesiano, en el orden de los atributos.
        let combos: { attributeId: string; valueId: string }[][] = [[]];
        for (const a of input.attributes) {
          combos = combos.flatMap((c) =>
            [...new Set(a.valueIds)].map((valueId) => [
              ...c,
              { attributeId: a.attributeId, valueId },
            ]),
          );
        }
        const key = (c: { valueId: string }[]) =>
          c
            .map((x) => x.valueId)
            .sort()
            .join('.');
        const existing = new Set(product.variants.map((v) => v.combinationKey));
        const missing = combos.filter((c) => !existing.has(key(c)));
        if (
          product.variants.length + missing.length - (product.kind === 'simple' ? 1 : 0) >
          VARIANTS_MAX
        )
          throw invalid('attributes', 'too_many_variants');
        if (missing.length === 0) return this.variantKeys(tx, id);

        let pending = missing;
        if (product.kind === 'simple') {
          // La variante existente toma la primera combinación: conserva SKU, códigos y precios.
          const [first, ...rest] = missing;
          const base = product.variants[0]!;
          await tx.variant.update({
            where: { id: base.id },
            data: {
              combinationKey: key(first!),
              updatedBy: this.actor(),
              version: { increment: 1 },
            },
          });
          await tx.variantAttributeValue.createMany({
            data: first!.map((x) => ({ organizationId, variantId: base.id, ...x })),
          });
          await tx.productAttribute.createMany({
            data: attributeIds.map((attributeId, position) => ({
              organizationId,
              productId: id,
              attributeId,
              position,
            })),
          });
          await tx.product.update({ where: { id }, data: { kind: 'variants' } });
          pending = rest;
        }
        const nextOrder = product.variants.reduce((m, v) => Math.max(m, v.sortOrder), 0) + 1;
        const baseUnit = product.baseUnit;
        for (const [i, combo] of pending.entries()) {
          const variantId = newId();
          await tx.variant.create({
            data: {
              id: variantId,
              organizationId,
              productId: id,
              combinationKey: key(combo),
              sortOrder: nextOrder + i,
              createdBy: this.actor(),
              updatedBy: this.actor(),
            },
          });
          await tx.variantAttributeValue.createMany({
            data: combo.map((x) => ({ organizationId, variantId, ...x })),
          });
          await this.insertPresentation(tx, {
            variantId,
            name: BASE_NAME[baseUnit],
            factor: '1',
            isBase: true,
            isSellable: true,
            isPurchasable: true,
          });
        }
        await tx.product.update({
          where: { id },
          data: { updatedBy: this.actor(), version: { increment: 1 } },
        });
        await this.record(tx, DomainEventType.variantsChanged, 'product', id, {
          variants: { from: product.variants.length, to: product.variants.length + pending.length },
        });
        return this.variantKeys(tx, id);
      }
    }
  }

  private async variantKeys(tx: Tx, productId: string): Promise<Map<string, string>> {
    const rows = await tx.variant.findMany({
      where: { productId },
      select: { id: true, combinationKey: true },
    });
    return new Map(rows.map((v) => [v.combinationKey, v.id]));
  }

  updateVariant(variantId: string, input: UpdateVariant): Promise<ProductDetail> {
    return this.tenantDb.run((tx) =>
      unique(async () => {
        const v = await tx.variant.findUnique({
          where: { id: variantId },
          include: { product: true },
        });
        if (!v) throw notFound();
        assertVersion(v.version, input.version);
        const { version: _v, ...rest } = input;
        const fields = defined(rest);
        if (fields.isActive === false && v.isActive && v.product.status === 'active') {
          const others = await tx.variant.count({
            where: { productId: v.productId, isActive: true, id: { not: v.id } },
          });
          if (others === 0) throw conflict('isActive', 'last_active_variant');
        }
        const changes = diff<Fields>(v, fields);
        if (Object.keys(changes).length > 0) {
          await tx.variant.update({
            where: { id: variantId },
            data: { ...fields, updatedBy: this.actor(), version: { increment: 1 } },
          });
          await this.record(
            tx,
            DomainEventType.productUpdated,
            'variant',
            variantId,
            changes,
            v.productId,
          );
        }
        return this.detailOf(tx, v.productId);
      }, fieldOfUnique),
    );
  }

  // ── Presentaciones y códigos ─────────────────────────────────
  createPresentation(input: CreatePresentation): Promise<ProductDetail> {
    return this.tenantDb.run((tx) =>
      unique(async () => {
        const v = await tx.variant.findUnique({ where: { id: input.variantId } });
        if (!v) throw invalid('variantId', 'not_found');
        const id = await this.insertPresentation(tx, { ...input, isBase: false });
        if (input.barcode) await this.insertCode(tx, id, 'barcode', input.barcode);
        await this.record(
          tx,
          DomainEventType.productUpdated,
          'presentation',
          id,
          diff<Fields>({}, input),
          v.productId,
        );
        return this.detailOf(tx, v.productId);
      }, fieldOfUnique),
    );
  }

  /** Cambiar la equivalencia crea una versión nueva (P04); las operaciones guardan la suya. */
  updatePresentation(id: string, input: UpdatePresentation): Promise<ProductDetail> {
    return this.tenantDb.run(async (tx) => {
      const p = await tx.presentation.findUnique({ where: { id }, include: { variant: true } });
      if (!p) throw notFound();
      assertVersion(p.version, input.version);
      const { version: _v, factor, ...rest } = input;
      const fields = defined(rest);
      if (p.isBase && factor !== undefined && !new Prisma.Decimal(factor).eq(1))
        throw invalid('factor', 'base_factor');
      if (p.isBase && fields.isActive === false) throw conflict('isActive', 'base_presentation');
      const changes = diff<Fields>(p, fields);
      const factorChanged = factor !== undefined && !p.factor.eq(factor);
      if (factorChanged) {
        await tx.presentationFactorChange.create({
          data: {
            id: newId(),
            organizationId: currentOrganizationId(),
            presentationId: id,
            factorVersion: p.factorVersion + 1,
            factor,
            previousFactor: p.factor,
            changedBy: this.actor(),
          },
        });
        Object.assign(changes, { factor: { from: p.factor.toFixed(), to: factor } });
      }
      if (Object.keys(changes).length > 0) {
        await tx.presentation.update({
          where: { id },
          data: {
            ...fields,
            ...(factorChanged ? { factor, factorVersion: { increment: 1 } } : {}),
            updatedBy: this.actor(),
            version: { increment: 1 },
          },
        });
        await this.record(
          tx,
          factorChanged
            ? DomainEventType.presentationFactorChanged
            : DomainEventType.productUpdated,
          'presentation',
          id,
          changes,
          p.variant.productId,
        );
      }
      return this.detailOf(tx, p.variant.productId);
    });
  }

  factorHistory(presentationId: string): Promise<FactorHistory> {
    return this.tenantDb.run(async (tx) => {
      const p = await tx.presentation.findUnique({ where: { id: presentationId } });
      if (!p) throw notFound();
      const rows = await tx.presentationFactorChange.findMany({
        where: { presentationId },
        orderBy: { factorVersion: 'desc' },
      });
      const members = await this.memberRefs(
        tx,
        rows.map((r) => r.changedBy),
      );
      return {
        items: rows.map((r) => ({
          factorVersion: r.factorVersion,
          factor: r.factor.toFixed(),
          previousFactor: dec(r.previousFactor),
          changedAt: r.changedAt.toISOString(),
          changedBy: r.changedBy ? (members.get(r.changedBy) ?? null) : null,
        })),
        openOperationsOnPreviousVersions: await openOnPreviousVersions(tx, p.id, p.factorVersion),
      };
    });
  }

  addCode(input: AddProductCode): Promise<ProductDetail> {
    return this.tenantDb.run((tx) =>
      unique(async () => {
        const p = await tx.presentation.findUnique({
          where: { id: input.presentationId },
          include: { variant: true },
        });
        if (!p) throw invalid('presentationId', 'not_found');
        await this.insertCode(tx, p.id, input.kind, input.code);
        await this.record(
          tx,
          DomainEventType.productUpdated,
          'presentation',
          p.id,
          {
            [`code:${input.kind}`]: { from: null, to: input.code },
          },
          p.variant.productId,
        );
        return this.detailOf(tx, p.variant.productId);
      }, fieldOfUnique),
    );
  }

  removeCode(codeId: string): Promise<ProductDetail> {
    return this.tenantDb.run(async (tx) => {
      const c = await tx.productCode.findUnique({
        where: { id: codeId },
        include: { presentation: { include: { variant: true } } },
      });
      if (!c) throw notFound();
      await tx.productCode.delete({ where: { id: codeId } });
      await this.record(
        tx,
        DomainEventType.productUpdated,
        'presentation',
        c.presentationId,
        {
          [`code:${c.kind}`]: { from: c.code, to: null },
        },
        c.presentation.variant.productId,
      );
      return this.detailOf(tx, c.presentation.variant.productId);
    });
  }

  private async insertPresentation(
    tx: Tx,
    p: {
      variantId: string;
      name: string;
      factor: string;
      isBase: boolean;
      isSellable: boolean;
      isPurchasable: boolean;
    },
  ): Promise<string> {
    const id = newId();
    const organizationId = currentOrganizationId();
    await tx.presentation.create({
      data: { id, organizationId, ...p, createdBy: this.actor(), updatedBy: this.actor() },
    });
    await tx.presentationFactorChange.create({
      data: {
        id: newId(),
        organizationId,
        presentationId: id,
        factorVersion: 1,
        factor: p.factor,
        changedBy: this.actor(),
      },
    });
    return id;
  }

  /** Los GTIN numéricos (8, 12, 13 o 14 dígitos) deben tener dígito verificador válido. */
  async insertCode(tx: Tx, presentationId: string, kind: ProductCodeKind, code: string) {
    if (kind === 'barcode' && /^\d{8}$|^\d{12,14}$/.test(code) && !isValidGtin(code)) {
      throw invalid('code', 'invalid_gtin');
    }
    await tx.productCode.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        presentationId,
        kind,
        code,
        createdBy: this.actor(),
      },
    });
  }

  // ── Historial y búsqueda ─────────────────────────────────────
  history(productId: string): Promise<{ items: CatalogHistoryEntry[] }> {
    return this.tenantDb.run(async (tx) => {
      const product = await tx.product.findUnique({
        where: { id: productId },
        include: {
          variants: {
            select: { id: true, sku: true, presentations: { select: { id: true, name: true } } },
          },
        },
      });
      if (!product) throw notFound();
      const variantIds = product.variants.map((v) => v.id);
      const presentations = product.variants.flatMap((v) => v.presentations);
      const presentationIds = presentations.map((p) => p.id);
      const [audits, prices] = await Promise.all([
        tx.auditLog.findMany({
          where: {
            OR: [
              { entityType: 'product', entityId: productId },
              { entityType: 'variant', entityId: { in: variantIds } },
              { entityType: 'presentation', entityId: { in: presentationIds } },
            ],
          },
          orderBy: { occurredAt: 'desc' },
          take: 200,
        }),
        tx.priceChange.findMany({
          where: {
            OR: [
              { productId },
              { variantId: { in: variantIds } },
              { presentationId: { in: presentationIds } },
            ],
          },
          include: { priceList: { select: { id: true, name: true } } },
          orderBy: { changedAt: 'desc' },
          take: 200,
        }),
      ]);
      const members = await this.memberRefs(tx, [
        ...audits.map((a) => (a.actorType === 'member' ? a.actorId : null)),
        ...prices.map((p) => p.changedBy),
      ]);
      const targetLabel = (p: {
        productId: string | null;
        variantId: string | null;
        presentationId: string | null;
      }) =>
        p.productId
          ? product.name
          : p.variantId
            ? (product.variants.find((v) => v.id === p.variantId)?.sku ?? 'variante')
            : (presentations.find((x) => x.id === p.presentationId)?.name ?? 'presentación');
      const items: CatalogHistoryEntry[] = [
        ...audits.map((a) => ({
          id: a.id,
          occurredAt: a.occurredAt.toISOString(),
          actor: a.actorId ? (members.get(a.actorId) ?? null) : null,
          kind: 'change' as const,
          action: a.action,
          entityType: a.entityType,
          entityId: a.entityId,
          changes: (a.changes ?? {}) as Record<string, unknown>,
          price: null,
        })),
        ...prices.map((p) => ({
          id: p.id,
          occurredAt: p.changedAt.toISOString(),
          actor: p.changedBy ? (members.get(p.changedBy) ?? null) : null,
          kind: 'price' as const,
          action: DomainEventType.pricesChanged,
          entityType: 'price_list',
          entityId: p.priceListId,
          changes: {},
          price: {
            priceList: p.priceList,
            target: targetLabel(p),
            previousPrice: dec(p.previousPrice),
            price: dec(p.price),
            source: p.source,
            reason: p.reason,
          },
        })),
      ].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
      return { items: items.slice(0, 200) };
    });
  }

  /** Unidades comercializables por nombre, SKU o código exacto. */
  sellables(
    q: string,
    limit = 30,
    purpose: 'sale' | 'purchase' = 'sale',
  ): Promise<{ items: Sellable[] }> {
    return this.tenantDb.run(async (tx) => {
      const text = q.trim();
      const purchase = purpose === 'purchase';
      const rows = await tx.presentation.findMany({
        where: {
          isActive: true,
          ...(purchase ? { isPurchasable: true } : {}),
          variant: {
            isActive: true,
            product: {
              status: { not: 'inactive' },
              ...(purchase ? { isPurchasable: true, tracksStock: true } : {}),
            },
          },
          ...(text
            ? {
                OR: [
                  { variant: { product: { name: { contains: text, mode: 'insensitive' } } } },
                  { variant: { sku: { equals: text, mode: 'insensitive' } } },
                  { codes: { some: { code: { equals: text, mode: 'insensitive' } } } },
                ],
              }
            : {}),
        },
        include: SELLABLE,
        orderBy: [{ variant: { product: { name: 'asc' } } }, { factor: 'asc' }],
        take: limit,
      });
      return { items: rows.map(toSellable) };
    });
  }

  /** Búsqueda exacta por código de barras, interno o SKU (lector del POS). */
  lookup(code: string): Promise<Sellable> {
    return this.tenantDb.run(async (tx) => {
      const byCode = await tx.presentation.findFirst({
        where: { codes: { some: { code: { equals: code, mode: 'insensitive' } } } },
        include: SELLABLE,
      });
      const row =
        byCode ??
        (await tx.presentation.findFirst({
          where: { isBase: true, variant: { sku: { equals: code, mode: 'insensitive' } } },
          include: SELLABLE,
        }));
      if (!row) throw notFound();
      return toSellable(row);
    });
  }

  // ── Comunes ──────────────────────────────────────────────────
  /** Hay movimientos o reservas de stock de alguna de las variantes. */
  private async hasStock(tx: Tx, variantIds: string[]): Promise<boolean> {
    if (!variantIds.length) return false;
    const [movement, reservation] = await Promise.all([
      tx.stockMovement.findFirst({
        where: { variantId: { in: variantIds } },
        select: { id: true },
      }),
      tx.stockReservation.findFirst({
        where: { variantId: { in: variantIds } },
        select: { id: true },
      }),
    ]);
    return !!movement || !!reservation;
  }

  private actor(): string | null {
    return this.access.current().memberId;
  }

  private async memberRefs(tx: Tx, ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    const rows = unique.length
      ? await tx.member.findMany({
          where: { id: { in: unique } },
          select: { id: true, displayName: true, avatarUrl: true, status: true },
        })
      : [];
    return new Map(
      rows.map((m) => [
        m.id,
        { id: m.id, name: m.displayName, avatarUrl: m.avatarUrl, isActive: m.status === 'active' },
      ]),
    );
  }

  private async record(
    tx: Tx,
    eventType: DomainEventType,
    entityType: 'product' | 'variant' | 'presentation',
    entityId: string,
    changes: Prisma.InputJsonObject,
    productId?: string,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'data',
      action: eventType,
      entityType,
      entityId,
      changes,
      ...(productId ? { context: { productId } } : {}),
    });
    await this.outbox.record(tx, {
      eventType,
      entityType,
      entityId,
      payload: { productId: productId ?? entityId, fields: Object.keys(changes) },
    });
  }
}

/** Campos que no cambian una vez que el producto tiene stock (cambiarían el sentido de los saldos). */
const STOCK_LOCKED = [
  'baseUnit',
  'tracksStock',
  'tracksLots',
  'tracksExpiry',
  'tracksSerials',
] as const;

/** Vencimientos requiere lotes. */
function tracking(tracksLots: boolean, tracksExpiry: boolean, tracksSerials: boolean) {
  if (tracksExpiry && !tracksLots) throw invalid('tracksExpiry', 'requires_lots');
  return { tracksLots, tracksExpiry, tracksSerials };
}

/** Operaciones de inventario abiertas que usan una versión anterior de la equivalencia (P04). */
async function openOnPreviousVersions(
  tx: Tx,
  presentationId: string,
  current: number,
): Promise<number> {
  const older = { presentationId, factorVersion: { lt: current } };
  const [operations, reservations, transfers] = await Promise.all([
    tx.stockOperation.count({
      where: { status: 'pending_approval', movements: { some: older } },
    }),
    tx.stockReservation.count({ where: { ...older, status: 'active' } }),
    tx.stockTransfer.count({
      where: {
        status: { in: ['draft', 'dispatched', 'partially_received'] },
        lines: { some: older },
      },
    }),
  ]);
  return operations + reservations + transfers;
}

const SELLABLE = {
  codes: { select: { code: true } },
  variant: {
    include: {
      values: { include: { value: { select: { value: true } } } },
      product: {
        select: {
          id: true,
          name: true,
          baseUnit: true,
          status: true,
          ivaRate: true,
          tracksLots: true,
          tracksExpiry: true,
          tracksSerials: true,
          attributes: { select: { attributeId: true }, orderBy: { position: 'asc' } },
        },
      },
    },
  },
} satisfies Prisma.PresentationInclude;

function toSellable(p: Prisma.PresentationGetPayload<{ include: typeof SELLABLE }>): Sellable {
  const product = p.variant.product;
  return {
    presentationId: p.id,
    variantId: p.variantId,
    productId: product.id,
    productName: product.name,
    variantLabel: variantLabel(
      p.variant.values,
      product.attributes.map((a) => a.attributeId),
    ),
    presentationName: p.name,
    factor: p.factor.toFixed(),
    baseUnit: product.baseUnit,
    sku: p.variant.sku,
    codes: p.codes.map((c) => c.code),
    isActive: p.isActive && p.variant.isActive && product.status !== 'inactive',
    ivaRate: product.ivaRate,
    tracksLots: product.tracksLots,
    tracksExpiry: product.tracksExpiry,
    tracksSerials: product.tracksSerials,
  };
}

function toPresentation(
  p: Prisma.PresentationGetPayload<{ include: { codes: true } }>,
): PresentationDto {
  return {
    id: p.id,
    variantId: p.variantId,
    name: p.name,
    factor: p.factor.toFixed(),
    factorVersion: p.factorVersion,
    isBase: p.isBase,
    isSellable: p.isSellable,
    isPurchasable: p.isPurchasable,
    isActive: p.isActive,
    codes: p.codes.map((c) => ({ id: c.id, kind: c.kind, code: c.code })),
    version: p.version,
  };
}
