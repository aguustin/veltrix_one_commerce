import { z } from 'zod';
import { MemberRefSchema } from './audit';
import { pageSchema } from './pagination';
import { SalesChannel } from './settings';

/**
 * Catálogo y precios (02 §2, Etapa 2). Importes, cantidades y equivalencias viajan como texto
 * decimal: nunca pasan por `number`. Las fechas de vigencia son días de la zona de la organización
 * (ambos incluidos); la API las convierte a instantes.
 */
const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Name = (max: number) => z.string().trim().min(1).max(max);
export const MoneySchema = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/, 'invalid_money');
export const QuantitySchema = z
  .string()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'invalid_quantity')
  .refine((v) => Number(v) > 0, 'invalid_quantity');
export const FactorSchema = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, 'invalid_factor')
  .refine((v) => Number(v) > 0, 'invalid_factor');
const Percent = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,4})?$/)
  .refine((v) => Number(v) > 0 && Number(v) <= 100, 'invalid_percent');
const Currency = z.string().regex(/^[A-Z]{3}$/);
const Sku = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[A-Za-z0-9._\-/]+$/, 'invalid_sku');
const Code = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[A-Za-z0-9._-]+$/, 'invalid_code');

export const ProductStatus = z.enum(['draft', 'active', 'inactive']);
export const ProductKind = z.enum(['simple', 'variants']);
export const UnitOfMeasure = z.enum(['unit', 'kg', 'g', 'l', 'ml', 'm', 'cm', 'm2']);
/** Alícuotas de IVA de ARCA (P02). */
export const IvaRate = z.enum([
  'iva_0',
  'iva_2_5',
  'iva_5',
  'iva_10_5',
  'iva_21',
  'iva_27',
  'exempt',
  'not_taxed',
]);
export const ProductCodeKind = z.enum(['barcode', 'internal']);
/** `customer`: sólo se aplica a los clientes o grupos que la tienen asignada. */
export const PriceListScope = z.enum(['general', 'branch', 'channel', 'customer']);
export const PromotionType = z.enum(['percent', 'amount', 'promo_price', 'quantity', 'combo']);
export const PriceChangeSource = z.enum(['manual', 'bulk', 'import']);
/** Unidades que admiten cantidades fraccionadas. */
export const FRACTIONAL_UNITS: readonly z.infer<typeof UnitOfMeasure>[] = [
  'kg',
  'g',
  'l',
  'ml',
  'm',
  'cm',
  'm2',
];

export type ProductStatus = z.infer<typeof ProductStatus>;
export type ProductKind = z.infer<typeof ProductKind>;
export type UnitOfMeasure = z.infer<typeof UnitOfMeasure>;
export type IvaRate = z.infer<typeof IvaRate>;
export type ProductCodeKind = z.infer<typeof ProductCodeKind>;
export type PriceListScope = z.infer<typeof PriceListScope>;
export type PromotionType = z.infer<typeof PromotionType>;

const Ref = z.object({ id: Id, name: z.string() });

// ── Clasificación ─────────────────────────────────────────────

export const CategorySchema = z.object({
  id: Id,
  parentId: Id.nullable(),
  name: z.string(),
  /** "Bebidas › Gaseosas". */
  path: z.string(),
  depth: z.number().int(),
  isActive: z.boolean(),
  productCount: z.number().int(),
  version: z.number().int(),
});
export const CATEGORY_MAX_DEPTH = 5;
export const CreateCategorySchema = z
  .object({ name: Name(120), parentId: Id.nullable().default(null) })
  .strict();
export const UpdateCategorySchema = z
  .object({
    name: Name(120).optional(),
    parentId: Id.nullable().optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export const BrandSchema = z.object({
  id: Id,
  name: z.string(),
  isActive: z.boolean(),
  productCount: z.number().int(),
  version: z.number().int(),
});
export const CreateBrandSchema = z.object({ name: Name(120) }).strict();
export const UpdateBrandSchema = z
  .object({
    name: Name(120).optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export const AttributeValueSchema = z.object({
  id: Id,
  value: z.string(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  version: z.number().int(),
});
export const AttributeSchema = z.object({
  id: Id,
  name: z.string(),
  isActive: z.boolean(),
  values: z.array(AttributeValueSchema),
  version: z.number().int(),
});
const uniqueStrings = (v: string[]) => new Set(v.map((x) => x.toLowerCase())).size === v.length;
export const CreateAttributeSchema = z
  .object({
    name: Name(60),
    values: z.array(Name(60)).max(200).refine(uniqueStrings, 'duplicated').default([]),
  })
  .strict();
export const UpdateAttributeSchema = z
  .object({
    name: Name(60).optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();
export const CreateAttributeValueSchema = z.object({ value: Name(60) }).strict();
export const UpdateAttributeValueSchema = z
  .object({
    value: Name(60).optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

// ── Productos ─────────────────────────────────────────────────

export const ProductCodeSchema = z.object({ id: Id, kind: ProductCodeKind, code: z.string() });

export const PresentationSchema = z.object({
  id: Id,
  variantId: Id,
  name: z.string(),
  factor: z.string(),
  factorVersion: z.number().int(),
  isBase: z.boolean(),
  isSellable: z.boolean(),
  isPurchasable: z.boolean(),
  isActive: z.boolean(),
  codes: z.array(ProductCodeSchema),
  version: z.number().int(),
});

export const VariantSchema = z.object({
  id: Id,
  sku: z.string().nullable(),
  /** "Rojo / M"; vacío en un producto simple. */
  label: z.string(),
  values: z.array(z.object({ attributeId: Id, valueId: Id, value: z.string() })),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
  presentations: z.array(PresentationSchema),
  version: z.number().int(),
});

export const ProductRowSchema = z.object({
  id: Id,
  name: z.string(),
  kind: ProductKind,
  status: ProductStatus,
  category: Ref.extend({ path: z.string() }).nullable(),
  brand: Ref.nullable(),
  baseUnit: UnitOfMeasure,
  ivaRate: IvaRate.nullable(),
  variantCount: z.number().int(),
  /** SKU de la variante, si es una sola. */
  sku: z.string().nullable(),
  /** Primer código de barras de la presentación base, si es una sola variante. */
  barcode: z.string().nullable(),
  updatedAt: z.string(),
});
export const ProductPageSchema = pageSchema(ProductRowSchema);

/** Qué falta para poder activar un producto a la venta (D14). */
export const ReadinessIssue = z.enum([
  'iva_rate_missing',
  'no_active_variant',
  'no_sellable_presentation',
  'no_price',
]);
export type ReadinessIssue = z.infer<typeof ReadinessIssue>;

export const ProductDetailSchema = z.object({
  id: Id,
  name: z.string(),
  description: z.string().nullable(),
  kind: ProductKind,
  status: ProductStatus,
  category: Ref.extend({ path: z.string() }).nullable(),
  brand: Ref.nullable(),
  baseUnit: UnitOfMeasure,
  ivaRate: IvaRate.nullable(),
  isSellable: z.boolean(),
  isPurchasable: z.boolean(),
  tracksStock: z.boolean(),
  tracksLots: z.boolean(),
  tracksExpiry: z.boolean(),
  tracksSerials: z.boolean(),
  /** Ya tiene movimientos de stock: unidad base y seguimiento (stock, lotes, series) no cambian. */
  stockLocked: z.boolean(),
  attributes: z.array(Ref),
  variants: z.array(VariantSchema),
  readiness: z.object({ ready: z.boolean(), issues: z.array(ReadinessIssue) }),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number().int(),
});

export const ProductQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: ProductStatus.optional(),
    categoryId: Id.optional(),
    brandId: Id.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

const ProductFields = {
  name: Name(200),
  description: z.string().trim().max(4000).nullable().optional(),
  categoryId: Id.nullable().optional(),
  brandId: Id.nullable().optional(),
  baseUnit: UnitOfMeasure.optional(),
  ivaRate: IvaRate.nullable().optional(),
  isSellable: z.boolean().optional(),
  isPurchasable: z.boolean().optional(),
  tracksStock: z.boolean().optional(),
  /** Lotes, vencimientos (requiere lotes) y números de serie (02 §3). */
  tracksLots: z.boolean().optional(),
  tracksExpiry: z.boolean().optional(),
  tracksSerials: z.boolean().optional(),
};

/** Alta rápida (04 §6): solo el nombre es obligatorio; el resto se completa después. */
export const CreateProductSchema = z
  .object({
    ...ProductFields,
    sku: Sku.nullable().optional(),
    barcode: Code.nullable().optional(),
    /** Precio inicial en la lista indicada (o en la lista general de la moneda base). */
    price: MoneySchema.nullable().optional(),
    priceListId: Id.nullable().optional(),
    /** Intenta activarlo al crearlo; si le falta configuración queda en borrador. */
    activate: z.boolean().default(false),
  })
  .strict();

export const UpdateProductSchema = z
  .object({
    name: Name(200).optional(),
    description: ProductFields.description,
    categoryId: ProductFields.categoryId,
    brandId: ProductFields.brandId,
    baseUnit: ProductFields.baseUnit,
    ivaRate: ProductFields.ivaRate,
    isSellable: ProductFields.isSellable,
    isPurchasable: ProductFields.isPurchasable,
    tracksStock: ProductFields.tracksStock,
    tracksLots: ProductFields.tracksLots,
    tracksExpiry: ProductFields.tracksExpiry,
    tracksSerials: ProductFields.tracksSerials,
    status: ProductStatus.optional(),
    version: z.number().int().positive(),
  })
  .strict();

export const VARIANTS_MAX = 300;
/**
 * Genera las combinaciones que falten. La primera vez convierte un producto simple: su variante
 * existente toma la primera combinación y conserva SKU, códigos y precios.
 */
export const GenerateVariantsSchema = z
  .object({
    attributes: z
      .array(z.object({ attributeId: Id, valueIds: z.array(Id).min(1).max(100) }))
      .min(1)
      .max(3),
    version: z.number().int().positive(),
  })
  .strict();

export const UpdateVariantSchema = z
  .object({
    sku: Sku.nullable().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    version: z.number().int().positive(),
  })
  .strict();

export const CreatePresentationSchema = z
  .object({
    variantId: Id,
    name: Name(80),
    factor: FactorSchema,
    isSellable: z.boolean().default(true),
    isPurchasable: z.boolean().default(true),
    barcode: Code.nullable().optional(),
  })
  .strict();

/** Cambiar `factor` crea una versión nueva de la equivalencia (P04). La base no lo admite. */
export const UpdatePresentationSchema = z
  .object({
    name: Name(80).optional(),
    factor: FactorSchema.optional(),
    isSellable: z.boolean().optional(),
    isPurchasable: z.boolean().optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export const AddProductCodeSchema = z
  .object({ presentationId: Id, kind: ProductCodeKind, code: Code })
  .strict();

export const FactorChangeSchema = z.object({
  factorVersion: z.number().int(),
  factor: z.string(),
  previousFactor: z.string().nullable(),
  changedAt: z.string(),
  changedBy: MemberRefSchema.nullable(),
});
export const FactorHistorySchema = z.object({
  items: z.array(FactorChangeSchema),
  /**
   * Operaciones abiertas que todavía usan una versión anterior. Informativo, no bloquea (P04).
   * Hoy cuenta las de inventario (operaciones pendientes, reservas activas y transferencias sin
   * cerrar); compras y ventas sumarán las suyas.
   */
  openOperationsOnPreviousVersions: z.number().int(),
});

export const CatalogHistoryEntrySchema = z.object({
  id: z.string(),
  occurredAt: z.string(),
  actor: MemberRefSchema.nullable(),
  kind: z.enum(['change', 'price']),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  changes: z.record(z.unknown()),
  price: z
    .object({
      priceList: Ref,
      target: z.string(),
      previousPrice: z.string().nullable(),
      price: z.string().nullable(),
      source: PriceChangeSource,
      reason: z.string().nullable(),
    })
    .nullable(),
});

/** Unidad comercializable para buscadores (promociones, simulador y, después, POS). */
export const SellableSchema = z.object({
  presentationId: Id,
  variantId: Id,
  productId: Id,
  productName: z.string(),
  variantLabel: z.string(),
  presentationName: z.string(),
  factor: z.string(),
  baseUnit: UnitOfMeasure,
  sku: z.string().nullable(),
  codes: z.array(z.string()),
  isActive: z.boolean(),
  ivaRate: IvaRate.nullable(),
  tracksLots: z.boolean(),
  tracksExpiry: z.boolean(),
  tracksSerials: z.boolean(),
});

// ── Listas de precios ─────────────────────────────────────────

export const PriceListSchema = z.object({
  id: Id,
  name: z.string(),
  currency: z.string(),
  scope: PriceListScope,
  branch: Ref.nullable(),
  channel: SalesChannel.nullable(),
  priority: z.number().int(),
  taxIncluded: z.boolean(),
  validFrom: Day.nullable(),
  validUntil: Day.nullable(),
  isActive: z.boolean(),
  itemCount: z.number().int(),
  version: z.number().int(),
});

const validDays = (v: { validFrom?: string | null; validUntil?: string | null }) =>
  !v.validFrom || !v.validUntil || v.validFrom <= v.validUntil;
const scopeFields = (v: {
  scope?: z.infer<typeof PriceListScope>;
  branchId?: string | null;
  channel?: string | null;
}) =>
  v.scope === undefined ||
  (v.scope === 'general' && !v.branchId && !v.channel) ||
  (v.scope === 'branch' && !!v.branchId && !v.channel) ||
  (v.scope === 'channel' && !!v.channel && !v.branchId) ||
  (v.scope === 'customer' && !v.branchId && !v.channel);

export const CreatePriceListSchema = z
  .object({
    name: Name(120),
    currency: Currency,
    scope: PriceListScope.default('general'),
    branchId: Id.nullable().default(null),
    channel: SalesChannel.nullable().default(null),
    priority: z.number().int().min(-1000).max(1000).default(0),
    taxIncluded: z.boolean().default(true),
    validFrom: Day.nullable().default(null),
    validUntil: Day.nullable().default(null),
  })
  .strict()
  .refine(validDays, { path: ['validUntil'], params: { code: 'invalid_range' } })
  .refine(scopeFields, { path: ['scope'], params: { code: 'invalid_scope' } });

/** La moneda no cambia: los precios cargados están en ella. */
export const UpdatePriceListSchema = z
  .object({
    name: Name(120).optional(),
    scope: PriceListScope.optional(),
    branchId: Id.nullable().optional(),
    channel: SalesChannel.nullable().optional(),
    priority: z.number().int().min(-1000).max(1000).optional(),
    taxIncluded: z.boolean().optional(),
    validFrom: Day.nullable().optional(),
    validUntil: Day.nullable().optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict()
  .refine(validDays, { path: ['validUntil'], params: { code: 'invalid_range' } });

/** Precio cargado y precio efectivo (heredado dentro de la misma lista). */
const PriceCell = z.object({
  price: z.string().nullable(),
  effective: z.string().nullable(),
  source: z.enum(['presentation', 'variant', 'product']).nullable(),
});
export const PriceListRowSchema = z.object({
  product: z.object({ id: Id, name: z.string(), kind: ProductKind, status: ProductStatus }),
  price: z.string().nullable(),
  variants: z.array(
    z.object({
      id: Id,
      label: z.string(),
      sku: z.string().nullable(),
      price: z.string().nullable(),
      presentations: z.array(
        PriceCell.extend({ id: Id, name: z.string(), factor: z.string(), isBase: z.boolean() }),
      ),
    }),
  ),
});
export const PriceListRowsSchema = pageSchema(PriceListRowSchema);

export const PriceListRowsQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    productId: Id.optional(),
    categoryId: Id.optional(),
    brandId: Id.optional(),
    /** Solo productos con algún precio cargado en la lista. */
    onlyPriced: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();

const PriceTargetFields = {
  productId: Id.optional(),
  variantId: Id.optional(),
  presentationId: Id.optional(),
};
const oneTarget = (v: { productId?: string; variantId?: string; presentationId?: string }) =>
  [v.productId, v.variantId, v.presentationId].filter(Boolean).length === 1;

/** `price: null` quita el precio de la lista en ese nivel (vuelve a heredar). */
export const SetPricesSchema = z
  .object({
    items: z
      .array(
        z
          .object({ ...PriceTargetFields, price: MoneySchema.nullable() })
          .strict()
          .refine(oneTarget, { params: { code: 'one_target' } }),
      )
      .min(1)
      .max(500),
    reason: z.string().trim().max(300).nullable().default(null),
  })
  .strict();

export const AdjustPricesSchema = z
  .object({
    /** -90 … 1000. */
    percent: z
      .string()
      .regex(/^-?\d{1,4}(\.\d{1,2})?$/)
      .refine((v) => Number(v) >= -90 && Number(v) <= 1000 && Number(v) !== 0, 'invalid_percent'),
    /** Redondeo al múltiplo (p. ej. "10", "0.05"). */
    roundTo: MoneySchema.nullable().default(null),
    categoryId: Id.nullable().default(null),
    brandId: Id.nullable().default(null),
    reason: z.string().trim().min(1).max(300),
  })
  .strict();

// ── Promociones ───────────────────────────────────────────────

export const PromotionTargetKind = z.enum([
  'product',
  'variant',
  'presentation',
  'category',
  'brand',
]);
export const PromotionTargetSchema = z.object({
  kind: PromotionTargetKind,
  id: Id,
  label: z.string(),
});

export const PromotionSchema = z.object({
  id: Id,
  name: z.string(),
  type: PromotionType,
  isActive: z.boolean(),
  stackable: z.boolean(),
  priority: z.number().int(),
  validFrom: Day.nullable(),
  validUntil: Day.nullable(),
  currency: z.string().nullable(),
  percent: z.string().nullable(),
  amount: z.string().nullable(),
  price: z.string().nullable(),
  minQuantity: z.string().nullable(),
  payQuantity: z.string().nullable(),
  channels: z.array(SalesChannel),
  branches: z.array(Ref),
  targets: z.array(PromotionTargetSchema),
  comboItems: z.array(z.object({ presentationId: Id, label: z.string(), quantity: z.string() })),
  version: z.number().int(),
});

const PromotionFields = z.object({
  name: Name(120),
  type: PromotionType,
  isActive: z.boolean().default(true),
  stackable: z.boolean().default(false),
  priority: z.number().int().min(-1000).max(1000).default(0),
  validFrom: Day.nullable().default(null),
  validUntil: Day.nullable().default(null),
  currency: Currency.nullable().default(null),
  percent: Percent.nullable().default(null),
  amount: MoneySchema.nullable().default(null),
  price: MoneySchema.nullable().default(null),
  minQuantity: QuantitySchema.nullable().default(null),
  payQuantity: z
    .string()
    .regex(/^\d{1,14}(\.\d{1,4})?$/)
    .nullable()
    .default(null),
  channels: z.array(SalesChannel).max(6).default([]),
  branchIds: z.array(Id).max(500).default([]),
  targets: z
    .array(z.object({ kind: PromotionTargetKind, id: Id }).strict())
    .max(500)
    .default([]),
  comboItems: z
    .array(z.object({ presentationId: Id, quantity: QuantitySchema }).strict())
    .max(20)
    .default([]),
});

type PromotionInputShape = z.infer<typeof PromotionFields>;
/** Cada tipo exige sus datos (02 §2). */
function checkPromotion(v: PromotionInputShape, ctx: z.RefinementCtx) {
  const need = (path: keyof PromotionInputShape, ok: boolean, code = 'required') => {
    if (!ok) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], params: { code } });
  };
  if (v.validFrom && v.validUntil && v.validFrom > v.validUntil)
    need('validUntil', false, 'invalid_range');
  if (v.type !== 'combo') need('targets', v.targets.length > 0);
  switch (v.type) {
    case 'percent':
      need('percent', v.percent !== null);
      break;
    case 'amount':
      need('amount', v.amount !== null && Number(v.amount) > 0);
      need('currency', v.currency !== null);
      break;
    case 'promo_price':
      need('price', v.price !== null);
      need('currency', v.currency !== null);
      break;
    case 'quantity':
      need('minQuantity', v.minQuantity !== null);
      need('percent', v.percent !== null || v.payQuantity !== null);
      if (v.payQuantity !== null && v.minQuantity !== null)
        need('payQuantity', Number(v.payQuantity) < Number(v.minQuantity), 'invalid_range');
      break;
    case 'combo':
      need('comboItems', v.comboItems.reduce((n, i) => n + Number(i.quantity), 0) >= 2);
      need('price', v.price !== null);
      need('currency', v.currency !== null);
      break;
  }
}

export const CreatePromotionSchema = PromotionFields.strict().superRefine(checkPromotion);
/** Reemplaza la promoción completa (destinos, sucursales y combo incluidos). */
export const UpdatePromotionSchema = PromotionFields.extend({
  version: z.number().int().positive(),
})
  .strict()
  .superRefine(checkPromotion);

// ── Resolución de precios ─────────────────────────────────────

export const SimulatePricesSchema = z
  .object({
    branchId: Id.nullable().default(null),
    channel: SalesChannel.nullable().default(null),
    /** Instante a simular (ISO-8601). Por defecto, ahora. */
    at: z.string().datetime({ offset: true }).nullable().default(null),
    /** Por defecto, la moneda base de la organización. */
    currency: Currency.nullable().default(null),
    lines: z
      .array(z.object({ presentationId: Id, quantity: QuantitySchema }).strict())
      .min(1)
      .max(100),
  })
  .strict();

export const SimulationSchema = z.object({
  currency: z.string(),
  at: z.string(),
  /** Listas que aplicaban, en el orden de P03. */
  lists: z.array(Ref.extend({ scope: PriceListScope, priority: z.number().int() })),
  lines: z.array(
    z.object({
      presentationId: Id,
      label: z.string(),
      quantity: z.string(),
      unitPrice: z.string().nullable(),
      priceList: Ref.nullable(),
      source: z.enum(['presentation', 'variant', 'product']).nullable(),
      taxIncluded: z.boolean().nullable(),
      ivaRate: IvaRate.nullable(),
      gross: z.string(),
      discount: z.string(),
      net: z.string(),
      promotions: z.array(z.object({ id: Id, name: z.string(), discount: z.string() })),
    }),
  ),
  gross: z.string(),
  discount: z.string(),
  net: z.string(),
});

// ── Importación y exportación ─────────────────────────────────

/** El cuerpo de las solicitudes a la API tiene un límite de 1 MB. */
export const IMPORT_MAX_BYTES = 900_000;
export const IMPORT_MAX_ROWS = 5000;
export const ImportField = z.enum([
  'name',
  'sku',
  'barcode',
  'internalCode',
  'category',
  'brand',
  'unit',
  'ivaRate',
  'price',
  'description',
  /** Agrupa filas como variantes de un mismo producto. */
  'group',
]);
export type ImportField = z.infer<typeof ImportField>;

export const ImportRequestSchema = z
  .object({
    content: z.string().min(1).max(IMPORT_MAX_BYTES),
    /** Índice de columna por campo; sin él se detecta por los encabezados. */
    mapping: z.record(ImportField, z.number().int().min(0).max(199)).optional(),
    /** Columnas que son atributos de variante (p. ej. Talle, Color). */
    attributeColumns: z
      .array(z.object({ name: Name(60), column: z.number().int().min(0).max(199) }).strict())
      .max(3)
      .optional(),
    /** create: solo altas (los SKU existentes se omiten). upsert: actualiza por SKU. */
    mode: z.enum(['create', 'upsert']).default('create'),
    /** Lista en la que se cargan los precios del archivo. */
    priceListId: Id.nullable().default(null),
    /** Crea categorías y marcas que no existan. */
    createMissing: z.boolean().default(true),
  })
  .strict();

export const ImportRowResultSchema = z.object({
  line: z.number().int(),
  action: z.enum(['create', 'update', 'skip', 'error']),
  name: z.string(),
  sku: z.string().nullable(),
  errors: z.array(z.object({ field: z.string(), code: z.string() })),
});

export const ImportPreviewSchema = z.object({
  columns: z.array(z.string()),
  delimiter: z.string(),
  mapping: z.record(z.string(), z.number().int()),
  attributeColumns: z.array(z.object({ name: z.string(), column: z.number().int() })),
  rowCount: z.number().int(),
  sample: z.array(z.array(z.string())),
  rows: z.array(ImportRowResultSchema),
  summary: z.object({
    create: z.number().int(),
    update: z.number().int(),
    skip: z.number().int(),
    error: z.number().int(),
  }),
});

export const ImportResultSchema = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  skipped: z.number().int(),
  pricesSet: z.number().int(),
});

export type CategoryDto = z.infer<typeof CategorySchema>;
export type CreateCategory = z.infer<typeof CreateCategorySchema>;
export type UpdateCategory = z.infer<typeof UpdateCategorySchema>;
export type BrandDto = z.infer<typeof BrandSchema>;
export type CreateBrand = z.infer<typeof CreateBrandSchema>;
export type UpdateBrand = z.infer<typeof UpdateBrandSchema>;
export type AttributeDto = z.infer<typeof AttributeSchema>;
export type AttributeValueDto = z.infer<typeof AttributeValueSchema>;
export type CreateAttribute = z.infer<typeof CreateAttributeSchema>;
export type UpdateAttribute = z.infer<typeof UpdateAttributeSchema>;
export type CreateAttributeValue = z.infer<typeof CreateAttributeValueSchema>;
export type UpdateAttributeValue = z.infer<typeof UpdateAttributeValueSchema>;
export type ProductRow = z.infer<typeof ProductRowSchema>;
export type ProductPage = z.infer<typeof ProductPageSchema>;
export type ProductDetail = z.infer<typeof ProductDetailSchema>;
export type ProductQuery = z.infer<typeof ProductQuerySchema>;
export type CreateProduct = z.infer<typeof CreateProductSchema>;
export type UpdateProduct = z.infer<typeof UpdateProductSchema>;
export type GenerateVariants = z.infer<typeof GenerateVariantsSchema>;
export type UpdateVariant = z.infer<typeof UpdateVariantSchema>;
export type VariantDto = z.infer<typeof VariantSchema>;
export type PresentationDto = z.infer<typeof PresentationSchema>;
export type CreatePresentation = z.infer<typeof CreatePresentationSchema>;
export type UpdatePresentation = z.infer<typeof UpdatePresentationSchema>;
export type AddProductCode = z.infer<typeof AddProductCodeSchema>;
export type FactorHistory = z.infer<typeof FactorHistorySchema>;
export type CatalogHistoryEntry = z.infer<typeof CatalogHistoryEntrySchema>;
export type Sellable = z.infer<typeof SellableSchema>;
export type PriceListDto = z.infer<typeof PriceListSchema>;
export type CreatePriceList = z.infer<typeof CreatePriceListSchema>;
export type UpdatePriceList = z.infer<typeof UpdatePriceListSchema>;
export type PriceListRow = z.infer<typeof PriceListRowSchema>;
export type PriceListRows = z.infer<typeof PriceListRowsSchema>;
export type PriceListRowsQuery = z.infer<typeof PriceListRowsQuerySchema>;
export type SetPrices = z.infer<typeof SetPricesSchema>;
export type AdjustPrices = z.infer<typeof AdjustPricesSchema>;
export type PromotionDto = z.infer<typeof PromotionSchema>;
export type CreatePromotion = z.infer<typeof CreatePromotionSchema>;
export type UpdatePromotion = z.infer<typeof UpdatePromotionSchema>;
export type PromotionTargetKind = z.infer<typeof PromotionTargetKind>;
export type SimulatePrices = z.infer<typeof SimulatePricesSchema>;
export type Simulation = z.infer<typeof SimulationSchema>;
export type ImportRequest = z.infer<typeof ImportRequestSchema>;
export type ImportPreview = z.infer<typeof ImportPreviewSchema>;
export type ImportResult = z.infer<typeof ImportResultSchema>;
export type ImportRowResult = z.infer<typeof ImportRowResultSchema>;
