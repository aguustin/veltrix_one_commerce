import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  IMPORT_MAX_ROWS,
  ImportField,
  VARIANTS_MAX,
  type ImportPreview,
  type ImportRequest,
  type ImportResult,
  type ImportRowResult,
  type IvaRate,
  type UnitOfMeasure,
} from '@commerce/contracts';
import { currencyDecimals, isValidGtin, newId, priceInList } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { categoryPaths, invalid, variantLabel } from './catalog-common';
import { parseCsv, toCsv } from './csv';
import { PriceListsService } from './price-lists.service';
import { ProductsService } from './products.service';

/** Encabezados reconocidos por campo (es / en, sin tildes ni mayúsculas). */
const ALIASES: Record<ImportField, string[]> = {
  name: ['nombre', 'producto', 'descripcion corta', 'name', 'product'],
  sku: ['sku', 'codigo', 'cod', 'articulo', 'code'],
  barcode: ['codigo de barras', 'barras', 'ean', 'gtin', 'upc', 'barcode'],
  internalCode: ['codigo interno', 'plu', 'interno', 'internal code'],
  category: ['categoria', 'rubro', 'category'],
  brand: ['marca', 'brand'],
  unit: ['unidad', 'unidad de medida', 'um', 'unit'],
  ivaRate: ['iva', 'alicuota', 'alicuota iva', 'vat', 'tax'],
  price: ['precio', 'precio de venta', 'pvp', 'price'],
  description: ['descripcion', 'detalle', 'description'],
  group: ['grupo', 'modelo', 'producto padre', 'group', 'parent'],
};
const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();

const UNITS: Record<string, UnitOfMeasure> = {
  u: 'unit',
  un: 'unit',
  unid: 'unit',
  unidad: 'unit',
  unidades: 'unit',
  unit: 'unit',
  kg: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  kilogramo: 'kg',
  g: 'g',
  gr: 'g',
  gramo: 'g',
  gramos: 'g',
  l: 'l',
  lt: 'l',
  litro: 'l',
  litros: 'l',
  ml: 'ml',
  cc: 'ml',
  m: 'm',
  mt: 'm',
  metro: 'm',
  metros: 'm',
  cm: 'cm',
  m2: 'm2',
  'm²': 'm2',
};
const IVA: Record<string, IvaRate> = {
  '0': 'iva_0',
  '2.5': 'iva_2_5',
  '5': 'iva_5',
  '10.5': 'iva_10_5',
  '21': 'iva_21',
  '27': 'iva_27',
  exento: 'exempt',
  exempt: 'exempt',
  'no gravado': 'not_taxed',
  'not taxed': 'not_taxed',
};

/** "1.234,50" · "1,234.50" · "1234,5" · "$ 1.500" → "1234.50". */
export function parseAmount(raw: string): string | null {
  let s = raw.replace(/[^\d.,-]/g, '');
  if (!s || s.startsWith('-')) return null;
  const comma = s.lastIndexOf(',');
  const dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? ',' : '.';
    s = s
      .split(decimal === ',' ? '.' : ',')
      .join('')
      .replace(',', '.');
  } else if (comma >= 0) {
    s = s.split(',').length > 2 ? s.split(',').join('') : s.replace(',', '.');
  } else if (s.split('.').length > 2) {
    s = s.split('.').join('');
  }
  return /^\d{1,14}(\.\d{1,4})?$/.test(s) ? s : null;
}

const parseIva = (raw: string): IvaRate | null => {
  const k = fold(raw).replace('%', '').replace(',', '.').trim();
  return IVA[k] ?? IVA[String(Number(k))] ?? null;
};

interface ParsedRow {
  line: number;
  name: string;
  sku: string | null;
  barcode: string | null;
  internalCode: string | null;
  category: string | null;
  brand: string | null;
  unit: UnitOfMeasure | null;
  ivaRate: IvaRate | null;
  price: string | null;
  description: string | null;
  group: string | null;
  attributes: { name: string; value: string }[];
  errors: { field: string; code: string }[];
  action: ImportRowResult['action'];
  existingVariantId: string | null;
}

/** Importación y exportación inicial del catálogo (02 §2). */
@Injectable()
export class ImportExportService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly products: ProductsService,
    private readonly priceLists: PriceListsService,
  ) {}

  preview(input: ImportRequest): Promise<ImportPreview> {
    return this.tenantDb.run(async (tx) => {
      const { columns, delimiter, rows, mapping, attributeColumns, parsed } = await this.analyze(
        tx,
        input,
      );
      const results = parsed.map(toResult);
      const errors = results.filter((r) => r.action === 'error');
      return {
        columns,
        delimiter,
        mapping,
        attributeColumns,
        rowCount: rows.length,
        sample: rows.slice(0, 5),
        rows: [
          ...results.filter((r) => r.action !== 'error').slice(0, 200),
          ...errors.slice(0, 500),
        ].sort((a, b) => a.line - b.line),
        summary: {
          create: results.filter((r) => r.action === 'create').length,
          update: results.filter((r) => r.action === 'update').length,
          skip: results.filter((r) => r.action === 'skip').length,
          error: errors.length,
        },
      };
    });
  }

  /** Aplica las filas válidas. Las que tienen errores se omiten (la vista previa las detalla). */
  commit(input: ImportRequest): Promise<ImportResult> {
    return this.tenantDb.run(
      async (tx) => {
        const { parsed } = await this.analyze(tx, input);
        const organizationId = currentOrganizationId();
        const listId = input.priceListId;
        const result: ImportResult = { created: 0, updated: 0, skipped: 0, pricesSet: 0 };
        const categoryIds = new Map<string, string>();
        const brandIds = new Map<string, string>();

        const ensureCategory = async (path: string | null): Promise<string | null> => {
          if (!path) return null;
          const key = fold(path);
          if (categoryIds.has(key)) return categoryIds.get(key)!;
          let parentId: string | null = null;
          for (const name of splitPath(path)) {
            const found: { id: string } | null = await tx.category.findFirst({
              where: { parentId, name: { equals: name, mode: 'insensitive' } },
              select: { id: true },
            });
            if (found) parentId = found.id;
            else if (!input.createMissing) return null;
            else {
              const id = newId();
              await tx.category.create({
                data: {
                  id,
                  organizationId,
                  parentId,
                  name,
                  createdBy: this.actor(),
                  updatedBy: this.actor(),
                },
              });
              parentId = id;
            }
          }
          categoryIds.set(key, parentId!);
          return parentId;
        };
        const ensureBrand = async (name: string | null): Promise<string | null> => {
          if (!name) return null;
          const key = fold(name);
          if (brandIds.has(key)) return brandIds.get(key)!;
          const found = await tx.brand.findFirst({
            where: { name: { equals: name, mode: 'insensitive' } },
            select: { id: true },
          });
          if (!found && !input.createMissing) return null;
          const id = found?.id ?? newId();
          if (!found)
            await tx.brand.create({
              data: { id, organizationId, name, createdBy: this.actor(), updatedBy: this.actor() },
            });
          brandIds.set(key, id);
          return id;
        };
        const setPrice = async (
          target: { productId?: string; variantId?: string },
          price: string | null,
        ) => {
          if (!listId || !price) return;
          if (await this.priceLists.writePrice(tx, listId, target, price, 'import', 'Importación'))
            result.pricesSet++;
        };

        // Productos nuevos: agrupados (variantes) o de a uno.
        const groups = new Map<string, ParsedRow[]>();
        for (const r of parsed) {
          if (r.action === 'skip') result.skipped++;
          if (r.action !== 'create') continue;
          const key = r.group ? `g:${fold(r.group)}` : `r:${r.line}`;
          groups.set(key, [...(groups.get(key) ?? []), r]);
        }
        for (const rows of groups.values()) {
          const first = rows[0]!;
          const variantRows = rows.filter((r) => r.attributes.length > 0);
          const simple = variantRows.length === 0;
          const productId = await this.products.createWith(tx, {
            name: first.name,
            description: first.description,
            categoryId: await ensureCategory(first.category),
            brandId: await ensureBrand(first.brand),
            baseUnit: first.unit ?? 'unit',
            ivaRate: first.ivaRate,
            sku: simple ? first.sku : null,
            barcode: simple ? first.barcode : null,
            activate: false,
          });
          if (simple) {
            await this.addInternal(tx, productId, null, first.internalCode);
            await setPrice({ productId }, first.price);
          } else {
            const attributes = await this.ensureAttributes(tx, variantRows);
            const keys = await this.products.generateWith(
              tx,
              productId,
              attributes.map((a) => ({ attributeId: a.id, valueIds: [...new Set(a.valueIds)] })),
            );
            for (const r of variantRows) {
              const combo = r.attributes
                .map((a) =>
                  attributes.find((x) => x.name === fold(a.name))!.values.get(fold(a.value))!,
                )
                .sort()
                .join('.');
              const variantId = keys.get(combo);
              if (!variantId) continue;
              if (r.sku)
                await tx.variant.update({ where: { id: variantId }, data: { sku: r.sku } });
              const base = await tx.presentation.findFirst({
                where: { variantId, isBase: true },
                select: { id: true },
              });
              if (base && r.barcode)
                await this.products.insertCode(tx, base.id, 'barcode', r.barcode);
              await this.addInternal(tx, productId, variantId, r.internalCode);
              await setPrice({ variantId }, r.price);
            }
            // Combinaciones generadas que el archivo no traía: quedan inactivas.
            const listed = new Set(
              variantRows.map((r) =>
                r.attributes
                  .map((a) =>
                    attributes.find((x) => x.name === fold(a.name))!.values.get(fold(a.value))!,
                  )
                  .sort()
                  .join('.'),
              ),
            );
            const extra = [...keys].filter(([k]) => !listed.has(k)).map(([, id]) => id);
            if (extra.length)
              await tx.variant.updateMany({
                where: { id: { in: extra } },
                data: { isActive: false },
              });
          }
          result.created++;
        }

        // Actualizaciones por SKU.
        for (const r of parsed.filter((x) => x.action === 'update' && x.existingVariantId)) {
          const variant = await tx.variant.findUniqueOrThrow({
            where: { id: r.existingVariantId! },
            select: { productId: true },
          });
          await tx.product.update({
            where: { id: variant.productId },
            data: {
              ...(r.name ? { name: r.name } : {}),
              ...(r.description ? { description: r.description } : {}),
              ...(r.category ? { categoryId: await ensureCategory(r.category) } : {}),
              ...(r.brand ? { brandId: await ensureBrand(r.brand) } : {}),
              ...(r.ivaRate ? { ivaRate: r.ivaRate } : {}),
              updatedBy: this.actor(),
              version: { increment: 1 },
            },
          });
          if (r.barcode) {
            const base = await tx.presentation.findFirst({
              where: { variantId: r.existingVariantId!, isBase: true },
              select: { id: true },
            });
            const exists = await tx.productCode.findFirst({
              where: { kind: 'barcode', code: r.barcode },
            });
            if (base && !exists) await this.products.insertCode(tx, base.id, 'barcode', r.barcode);
          }
          await setPrice({ variantId: r.existingVariantId! }, r.price);
          result.updated++;
        }

        if (result.pricesSet > 0 && listId) {
          const list = await tx.priceList.findUniqueOrThrow({ where: { id: listId } });
          await this.priceLists.pricesChanged(tx, list, result.pricesSet, 'import');
        }
        await this.audit.record(tx, {
          category: 'data_exchange',
          action: DomainEventType.catalogImported,
          entityType: 'catalog',
          changes: {
            created: { from: null, to: result.created },
            updated: { from: null, to: result.updated },
          },
          context: {
            mode: input.mode,
            rows: parsed.length,
            skipped: result.skipped,
            pricesSet: result.pricesSet,
          },
        });
        await this.outbox.record(tx, {
          eventType: DomainEventType.catalogImported,
          entityType: 'catalog',
          entityId: organizationId,
          payload: { ...result },
        });
        return result;
      },
      { timeoutMs: 120_000 },
    );
  }

  /** Atributos y valores de las columnas de variante; crea los que falten. */
  private async ensureAttributes(tx: Tx, rows: ParsedRow[]) {
    const organizationId = currentOrganizationId();
    const names = [...new Set(rows.flatMap((r) => r.attributes.map((a) => a.name)))];
    const out: { id: string; name: string; values: Map<string, string>; valueIds: string[] }[] = [];
    for (const name of names) {
      let attribute = await tx.attribute.findFirst({
        where: { name: { equals: name, mode: 'insensitive' } },
        include: { values: true },
      });
      if (!attribute) {
        const id = newId();
        await tx.attribute.create({
          data: { id, organizationId, name, createdBy: this.actor(), updatedBy: this.actor() },
        });
        attribute = await tx.attribute.findUniqueOrThrow({
          where: { id },
          include: { values: true },
        });
      }
      const values = new Map(attribute.values.map((v) => [fold(v.value), v.id]));
      const wanted = [
        ...new Set(
          rows.flatMap((r) => r.attributes.filter((a) => a.name === name).map((a) => a.value)),
        ),
      ];
      let order = attribute.values.reduce((m, v) => Math.max(m, v.sortOrder), -1);
      for (const value of wanted) {
        if (values.has(fold(value))) continue;
        const id = newId();
        await tx.attributeValue.create({
          data: { id, organizationId, attributeId: attribute.id, value, sortOrder: ++order },
        });
        values.set(fold(value), id);
      }
      out.push({
        id: attribute.id,
        name: fold(name),
        values,
        valueIds: wanted.map((v) => values.get(fold(v))!),
      });
    }
    return out;
  }

  private async addInternal(
    tx: Tx,
    productId: string,
    variantId: string | null,
    code: string | null,
  ) {
    if (!code) return;
    const base = await tx.presentation.findFirst({
      where: { isBase: true, variant: variantId ? { id: variantId } : { productId } },
      select: { id: true },
    });
    if (base) await this.products.insertCode(tx, base.id, 'internal', code);
  }

  /** Lee, mapea y valida todas las filas contra el archivo y la base. */
  private async analyze(tx: Tx, input: ImportRequest) {
    const { rows: all, delimiter } = parseCsv(input.content);
    const [header = [], ...rows] = all.filter((r) => r.some((c) => c.trim() !== ''));
    if (rows.length === 0) throw invalid('content', 'empty_file');
    if (rows.length > IMPORT_MAX_ROWS) throw invalid('content', 'too_many_rows');
    const columns = header.map((h) => h.trim());
    const mapping: Partial<Record<ImportField, number>> = input.mapping ?? detectMapping(columns);
    if (mapping.name === undefined && mapping.sku === undefined)
      throw invalid('mapping', 'name_or_sku_required');
    const attributeColumns =
      input.attributeColumns ??
      columns.flatMap((c, column) => {
        const m = /^(?:atributo|attribute)\s*:\s*(.+)$/i.exec(c);
        return m ? [{ name: m[1]!.trim(), column }] : [];
      });
    if (input.priceListId) {
      const list = await tx.priceList.findUnique({ where: { id: input.priceListId } });
      if (!list) throw invalid('priceListId', 'not_found');
      this.access.assert(this.access.current(), 'catalog.prices.manage');
    }

    const cell = (row: string[], f: ImportField) => {
      const i = mapping[f];
      const v = i === undefined ? '' : (row[i] ?? '').trim();
      return v === '' ? null : v;
    };
    const parsed: ParsedRow[] = rows.map((row, i) => {
      const errors: ParsedRow['errors'] = [];
      const unitRaw = cell(row, 'unit');
      const ivaRaw = cell(row, 'ivaRate');
      const priceRaw = cell(row, 'price');
      const unit = unitRaw ? (UNITS[fold(unitRaw)] ?? null) : null;
      const ivaRate = ivaRaw ? parseIva(ivaRaw) : null;
      const price = priceRaw ? parseAmount(priceRaw) : null;
      if (unitRaw && !unit) errors.push({ field: 'unit', code: 'invalid_option' });
      if (ivaRaw && !ivaRate) errors.push({ field: 'ivaRate', code: 'invalid_option' });
      if (priceRaw && !price) errors.push({ field: 'price', code: 'invalid_money' });
      if (price && !input.priceListId) errors.push({ field: 'price', code: 'price_list_required' });
      const sku = cell(row, 'sku');
      if (sku && !/^[A-Za-z0-9._\-/]{1,60}$/.test(sku))
        errors.push({ field: 'sku', code: 'invalid_sku' });
      const barcode = cell(row, 'barcode');
      if (
        barcode &&
        (!/^[A-Za-z0-9._-]{1,48}$/.test(barcode) ||
          (/^\d{8}$|^\d{12,14}$/.test(barcode) && !isValidGtin(barcode)))
      )
        errors.push({ field: 'barcode', code: 'invalid_gtin' });
      const internalCode = cell(row, 'internalCode');
      if (internalCode && !/^[A-Za-z0-9._-]{1,48}$/.test(internalCode))
        errors.push({ field: 'internalCode', code: 'invalid_code' });
      const name = (cell(row, 'name') ?? '').slice(0, 200);
      const attributes = attributeColumns
        .map((a) => ({ name: a.name, value: (row[a.column] ?? '').trim().slice(0, 60) }))
        .filter((a) => a.value !== '');
      return {
        line: i + 2,
        name,
        sku,
        barcode,
        internalCode,
        category: cell(row, 'category')?.slice(0, 600) ?? null,
        brand: cell(row, 'brand')?.slice(0, 120) ?? null,
        unit,
        ivaRate,
        price,
        description: cell(row, 'description')?.slice(0, 4000) ?? null,
        // Sin columna de grupo, las filas con atributos y el mismo nombre son variantes.
        group: cell(row, 'group') ?? (attributes.length > 0 && name ? name : null),
        attributes,
        errors,
        action: 'create',
        existingVariantId: null,
      };
    });

    // Duplicados dentro del archivo.
    const dupes = (field: 'sku' | 'barcode' | 'internalCode') => {
      const seen = new Map<string, number>();
      for (const r of parsed) {
        const v = r[field]?.toLowerCase();
        if (!v) continue;
        if (seen.has(v)) r.errors.push({ field, code: 'duplicated_in_file' });
        else seen.set(v, r.line);
      }
    };
    dupes('sku');
    dupes('barcode');
    dupes('internalCode');

    // Contra la base.
    const skus = parsed.map((r) => r.sku).filter((x): x is string => !!x);
    const existingSkus = skus.length
      ? await tx.variant.findMany({
          where: { sku: { in: skus, mode: 'insensitive' } },
          select: { id: true, sku: true },
        })
      : [];
    const skuMap = new Map(existingSkus.map((v) => [v.sku!.toLowerCase(), v.id]));
    const codes = parsed
      .flatMap((r) => [r.barcode, r.internalCode])
      .filter((x): x is string => !!x);
    const existingCodes = codes.length
      ? await tx.productCode.findMany({
          where: { code: { in: codes, mode: 'insensitive' } },
          select: { code: true, kind: true, presentation: { select: { variantId: true } } },
        })
      : [];
    const groupsWithAttributes = new Map<string, Set<string>>();
    for (const r of parsed) {
      const existing = r.sku ? skuMap.get(r.sku.toLowerCase()) : undefined;
      if (existing) {
        r.existingVariantId = existing;
        r.action = input.mode === 'upsert' ? 'update' : 'skip';
      } else if (!r.name) {
        r.errors.push({ field: 'name', code: 'required' });
      }
      for (const [field, kind] of [
        ['barcode', 'barcode'],
        ['internalCode', 'internal'],
      ] as const) {
        const v = r[field];
        const taken =
          v &&
          existingCodes.find((c) => c.kind === kind && c.code.toLowerCase() === v.toLowerCase());
        if (taken && taken.presentation.variantId !== r.existingVariantId)
          r.errors.push({ field, code: 'duplicated' });
      }
      if (r.action === 'create' && r.group && r.attributes.length > 0) {
        const key = `${fold(r.group)}|${r.attributes
          .map((a) => `${fold(a.name)}=${fold(a.value)}`)
          .sort()
          .join('|')}`;
        const set = groupsWithAttributes.get(fold(r.group)) ?? new Set();
        if (set.has(key)) r.errors.push({ field: 'attributes', code: 'duplicated_in_file' });
        set.add(key);
        groupsWithAttributes.set(fold(r.group), set);
      }
      if (r.errors.length > 0) r.action = 'error';
    }
    // En un grupo con más de una fila, todas deben traer sus atributos.
    const groupSizes = new Map<string, number>();
    for (const r of parsed)
      if (r.group) groupSizes.set(fold(r.group), (groupSizes.get(fold(r.group)) ?? 0) + 1);
    for (const r of parsed) {
      if (
        r.action === 'create' &&
        r.group &&
        r.attributes.length === 0 &&
        (groupSizes.get(fold(r.group)) ?? 0) > 1
      ) {
        r.action = 'error';
        r.errors.push({ field: 'attributes', code: 'attributes_required' });
      }
    }
    // Combinaciones posibles por grupo (se generan todas y se desactivan las que no vienen).
    const valuesByGroup = new Map<string, Map<string, Set<string>>>();
    for (const r of parsed) {
      if (r.action !== 'create' || !r.group || r.attributes.length === 0) continue;
      const g = valuesByGroup.get(fold(r.group)) ?? new Map<string, Set<string>>();
      for (const a of r.attributes)
        g.set(fold(a.name), (g.get(fold(a.name)) ?? new Set()).add(fold(a.value)));
      valuesByGroup.set(fold(r.group), g);
    }
    for (const r of parsed) {
      const g = r.group && r.action === 'create' ? valuesByGroup.get(fold(r.group)) : undefined;
      if (g && [...g.values()].reduce((n, v) => n * v.size, 1) > VARIANTS_MAX) {
        r.action = 'error';
        r.errors.push({ field: 'group', code: 'too_many_variants' });
      }
    }
    // Un grupo con alguna fila inválida no se importa a medias.
    const broken = new Set(
      parsed.filter((r) => r.action === 'error' && r.group).map((r) => fold(r.group!)),
    );
    for (const r of parsed) {
      if (r.action === 'create' && r.group && broken.has(fold(r.group))) {
        r.action = 'error';
        r.errors.push({ field: 'group', code: 'group_has_errors' });
      }
    }
    return {
      columns,
      delimiter,
      rows,
      parsed,
      attributeColumns,
      mapping: Object.fromEntries(Object.entries(mapping)) as Record<string, number>,
    };
  }

  // ── Exportación ──────────────────────────────────────────────
  /** Una fila por presentación activa, con el precio efectivo de la lista indicada. */
  export(priceListId: string | null): Promise<string> {
    return this.tenantDb.run(
      async (tx) => {
        const list = priceListId
          ? await tx.priceList.findUnique({ where: { id: priceListId } })
          : null;
        if (priceListId && !list) throw invalid('priceListId', 'not_found');
        const [products, categories] = await Promise.all([
          tx.product.findMany({
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
            include: {
              brand: { select: { name: true } },
              attributes: {
                select: { attributeId: true, attribute: { select: { name: true } } },
                orderBy: { position: 'asc' },
              },
              variants: {
                orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
                include: {
                  values: { include: { value: { select: { value: true } } } },
                  presentations: {
                    where: { isActive: true },
                    include: { codes: true },
                    orderBy: [{ isBase: 'desc' }, { factor: 'asc' }],
                  },
                },
              },
            },
            take: 50_000,
          }),
          tx.category.findMany({ select: { id: true, parentId: true, name: true } }),
        ]);
        const { path } = categoryPaths(categories);
        const items = list
          ? await tx.priceListItem.findMany({ where: { priceListId: list.id } })
          : [];
        const by = (k: 'productId' | 'variantId' | 'presentationId') =>
          new Map(items.filter((i) => i[k]).map((i) => [i[k]!, i.price.toFixed()]));
        const prices = {
          byProduct: by('productId'),
          byVariant: by('variantId'),
          byPresentation: by('presentationId'),
        };
        const decimals = list ? currencyDecimals(list.currency) : 2;
        const attrNames = [
          ...new Set(products.flatMap((p) => p.attributes.map((a) => a.attribute.name))),
        ];
        const header = [
          'Grupo',
          'Nombre',
          'SKU',
          'Variante',
          ...attrNames.map((n) => `Atributo: ${n}`),
          'Presentación',
          'Equivalencia',
          'Código de barras',
          'Código interno',
          'Categoría',
          'Marca',
          'Unidad',
          'IVA',
          'Estado',
          'Precio',
        ];
        const lines: string[][] = [header];
        for (const p of products) {
          const order = p.attributes.map((a) => a.attributeId);
          for (const v of p.variants) {
            for (const pr of v.presentations) {
              const price = list
                ? priceInList(
                    {
                      productId: p.id,
                      variantId: v.id,
                      presentationId: pr.id,
                      factor: pr.factor.toFixed(),
                    },
                    prices,
                    decimals,
                  )
                : null;
              lines.push([
                p.kind === 'variants' ? p.name : '',
                p.name,
                v.sku ?? '',
                variantLabel(v.values, order),
                ...attrNames.map((n) => {
                  const a = p.attributes.find((x) => x.attribute.name === n);
                  return a
                    ? (v.values.find((x) => x.attributeId === a.attributeId)?.value.value ?? '')
                    : '';
                }),
                pr.name,
                pr.factor.toFixed(),
                pr.codes
                  .filter((c) => c.kind === 'barcode')
                  .map((c) => c.code)
                  .join(' '),
                pr.codes
                  .filter((c) => c.kind === 'internal')
                  .map((c) => c.code)
                  .join(' '),
                p.categoryId ? path(p.categoryId) : '',
                p.brand?.name ?? '',
                p.baseUnit,
                ivaLabel(p.ivaRate),
                p.status,
                price?.price ?? '',
              ]);
            }
          }
        }
        await this.audit.record(tx, {
          category: 'data_exchange',
          action: 'catalog.exported',
          entityType: 'catalog',
          context: { rows: lines.length - 1, priceListId },
        });
        return toCsv(lines);
      },
      { timeoutMs: 60_000 },
    );
  }

  private actor(): string | null {
    return this.access.current().memberId;
  }
}

const ivaLabel = (r: IvaRate | null) =>
  r === null
    ? ''
    : r === 'exempt'
      ? 'Exento'
      : r === 'not_taxed'
        ? 'No gravado'
        : r.replace('iva_', '').replace('_', ',');

const splitPath = (path: string) =>
  path
    .split(/\s*(?:>|›|\/)\s*/)
    .map((x) => x.trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 5);

function detectMapping(columns: string[]): Partial<Record<ImportField, number>> {
  const out: Partial<Record<ImportField, number>> = {};
  const folded = columns.map(fold);
  for (const field of ImportField.options) {
    const i = folded.findIndex(
      (c, idx) => ALIASES[field].includes(c) && !Object.values(out).includes(idx),
    );
    if (i >= 0) out[field] = i;
  }
  return out;
}

const toResult = (r: ParsedRow): ImportRowResult => ({
  line: r.line,
  action: r.action,
  name: r.name || r.sku || '',
  sku: r.sku,
  errors: r.errors,
});
