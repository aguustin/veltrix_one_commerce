import { z } from 'zod';
import { MemberRefSchema } from './audit';
import { IvaRate, MoneySchema, UnitOfMeasure } from './catalog';
import { StockQuantitySchema, StockStatus } from './inventory';
import { pageSchema } from './pagination';

/**
 * Compras y proveedores (02 §4, Etapa 4). Las órdenes no mueven stock; las recepciones registran
 * un ingreso en Inventario con su costo; los comprobantes del proveedor originan obligaciones en
 * Finanzas. Cantidades e importes viajan como texto decimal; los precios de compra, sin IVA.
 */
const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Ref = z.object({ id: Id, name: z.string() });
const NumberRef = z.object({ id: Id, number: z.string() });
const Currency = z.string().regex(/^[A-Z]{3}$/, 'invalid_option');
const Note = z.string().trim().max(1000).nullable().default(null);
const Text = (max: number) => z.string().trim().min(1).max(max);
const OptionalText = (max: number) => z.string().trim().max(max).nullable().default(null);

/** Porcentaje de descuento entre 0 y 100, hasta 4 decimales. */
export const PercentSchema = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,4})?$/, 'invalid_percent')
  .refine((v) => Number(v) <= 100, 'invalid_percent');
/** Tasa de cambio a la moneda base: positiva, hasta 6 decimales. */
export const ExchangeRateSchema = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, 'rate')
  .refine((v) => Number(v) > 0, 'rate');

const SerialNumbers = z
  .array(z.string().trim().min(1).max(80))
  .max(1000)
  .refine((v) => new Set(v.map((x) => x.toLowerCase())).size === v.length, 'duplicated');
const LotInput = z
  .object({ code: z.string().trim().min(1).max(60), expiresOn: Day.nullable().default(null) })
  .strict();

/** Artículo comprado: la presentación de compra con su variante y producto. */
export const PurchaseItemSchema = z.object({
  variantId: Id,
  productId: Id,
  presentationId: Id,
  productName: z.string(),
  variantLabel: z.string(),
  presentationName: z.string(),
  /** Unidades base que contiene la presentación (la vigente o la que se usó en el documento). */
  factor: z.string(),
  baseUnit: UnitOfMeasure,
  sku: z.string().nullable(),
  ivaRate: IvaRate.nullable(),
  tracksLots: z.boolean(),
  tracksExpiry: z.boolean(),
  tracksSerials: z.boolean(),
});

// ── Proveedores ───────────────────────────────────────────────
export const SupplierKind = z.enum(['company', 'person']);
/** Condición frente al IVA (ARCA): define qué comprobantes emite el proveedor. */
export const TaxCondition = z.enum([
  'registered',
  'monotax',
  'exempt',
  'final_consumer',
  'not_responsible',
  'uncategorized',
]);
export type SupplierKind = z.infer<typeof SupplierKind>;
export type TaxCondition = z.infer<typeof TaxCondition>;

const SupplierFields = {
  kind: SupplierKind.default('company'),
  /** Razón social o nombre completo. */
  name: Text(200),
  tradeName: OptionalText(200),
  code: z
    .string()
    .trim()
    .regex(/^[\w.-]{1,40}$/, 'invalid_code')
    .nullable()
    .default(null),
  /** CUIT/CUIL (11 dígitos) o DNI, sin guiones. */
  taxId: z
    .string()
    .trim()
    .regex(/^\d{7,11}$/, 'invalid_tax_id')
    .nullable()
    .default(null),
  taxCondition: TaxCondition.nullable().default(null),
  email: z.string().trim().email('invalid_email').max(200).nullable().default(null),
  phone: OptionalText(40),
  address: OptionalText(300),
  city: OptionalText(120),
  contactName: OptionalText(120),
  /** Moneda habitual de sus precios; null = la moneda base. */
  currency: Currency.nullable().default(null),
  /** Plazo de pago en días; null = el de la configuración de compras. */
  paymentTermDays: z.number().int().min(0).max(365).nullable().default(null),
  notes: z.string().trim().max(2000).nullable().default(null),
};
export const CreateSupplierSchema = z.object(SupplierFields).strict();
export const UpdateSupplierSchema = z
  .object(SupplierFields)
  .partial()
  .extend({ isActive: z.boolean().optional(), version: z.number().int().positive() })
  .strict();

export const SupplierSchema = z.object({
  id: Id,
  kind: SupplierKind,
  name: z.string(),
  tradeName: z.string().nullable(),
  code: z.string().nullable(),
  taxId: z.string().nullable(),
  taxCondition: TaxCondition.nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  contactName: z.string().nullable(),
  currency: z.string().nullable(),
  paymentTermDays: z.number().int().nullable(),
  notes: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.string(),
  version: z.number().int(),
});
export const SupplierRowSchema = SupplierSchema.pick({
  id: true,
  kind: true,
  name: true,
  tradeName: true,
  code: true,
  taxId: true,
  taxCondition: true,
  phone: true,
  email: true,
  isActive: true,
}).extend({ productCount: z.number().int(), openOrders: z.number().int() });
export const SupplierPageSchema = pageSchema(SupplierRowSchema);
export const SupplierQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: z.enum(['active', 'inactive', 'all']).default('active'),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

/** Ficha: datos, actividad y, con permiso de Finanzas, el saldo por moneda. */
export const SupplierDetailSchema = SupplierSchema.extend({
  summary: z.object({
    openOrders: z.number().int(),
    receipts: z.number().int(),
    lastReceiptOn: Day.nullable(),
    uninvoicedReceipts: z.number().int(),
    openReturns: z.number().int(),
  }),
  balances: z
    .array(z.object({ currency: z.string(), payable: z.string(), receivable: z.string() }))
    .nullable(),
  can: z.object({ manage: z.boolean() }),
});

// ── Relación proveedor-producto ───────────────────────────────
export const SupplierProductSchema = z.object({
  id: Id,
  supplier: Ref,
  item: PurchaseItemSchema,
  supplierCode: z.string().nullable(),
  /** Precio del proveedor por presentación de compra, sin IVA. */
  cost: z.string().nullable(),
  currency: z.string(),
  minQuantity: z.string().nullable(),
  multiple: z.string().nullable(),
  leadTimeDays: z.number().int().nullable(),
  isPreferred: z.boolean(),
  /** Último costo de compra recibido (por presentación). */
  lastCost: z.string().nullable(),
  lastCostOn: Day.nullable(),
  version: z.number().int(),
});
export const SupplierProductQuerySchema = z
  .object({ supplierId: Id.optional(), variantId: Id.optional() })
  .strict()
  .refine((q) => q.supplierId || q.variantId, { message: 'required', path: ['supplierId'] });
const SupplierProductFields = {
  supplierCode: OptionalText(60),
  cost: MoneySchema.nullable().default(null),
  currency: Currency,
  minQuantity: StockQuantitySchema.nullable().default(null),
  multiple: StockQuantitySchema.nullable().default(null),
  leadTimeDays: z.number().int().min(0).max(365).nullable().default(null),
  isPreferred: z.boolean().default(false),
};
export const CreateSupplierProductSchema = z
  .object({ presentationId: Id, ...SupplierProductFields })
  .strict();
export const UpdateSupplierProductSchema = z
  .object({
    supplierCode: SupplierProductFields.supplierCode.optional(),
    cost: SupplierProductFields.cost.optional(),
    currency: Currency.optional(),
    minQuantity: SupplierProductFields.minQuantity.optional(),
    multiple: SupplierProductFields.multiple.optional(),
    leadTimeDays: SupplierProductFields.leadTimeDays.optional(),
    isPreferred: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

// ── Órdenes de compra ─────────────────────────────────────────
export const PurchaseOrderStatus = z.enum([
  'draft',
  'pending_approval',
  'approved',
  'partially_received',
  'received',
  'closed',
  'cancelled',
]);
export type PurchaseOrderStatus = z.infer<typeof PurchaseOrderStatus>;

export const OrderLineInputSchema = z
  .object({
    presentationId: Id,
    quantity: StockQuantitySchema,
    unitPrice: MoneySchema,
    discountPercent: PercentSchema.default('0'),
    /** null = la alícuota del producto. */
    ivaRate: IvaRate.nullable().default(null),
    supplierCode: OptionalText(60),
  })
  .strict();
const OrderFields = {
  supplierId: Id,
  /** Depósito de recepción previsto; las recepciones pueden ir a otro. */
  warehouseId: Id,
  currency: Currency,
  exchangeRate: ExchangeRateSchema.nullable().default(null),
  expectedOn: Day.nullable().default(null),
  paymentTermDays: z.number().int().min(0).max(365).nullable().default(null),
  note: Note,
  lines: z.array(OrderLineInputSchema).min(1).max(300),
};
export const CreateOrderSchema = z.object({ ...OrderFields, idempotencyKey: Id }).strict();
export const UpdateOrderSchema = z
  .object({
    supplierId: Id.optional(),
    warehouseId: Id.optional(),
    currency: Currency.optional(),
    exchangeRate: OrderFields.exchangeRate.optional(),
    expectedOn: OrderFields.expectedOn.optional(),
    paymentTermDays: OrderFields.paymentTermDays.optional(),
    note: Note.optional(),
    lines: OrderFields.lines.optional(),
    version: z.number().int().positive(),
  })
  .strict();
export const DecideOrderSchema = z
  .object({ version: z.number().int().positive(), note: Note })
  .strict();
export const CloseOrderSchema = z
  .object({ version: z.number().int().positive(), reason: Text(300) })
  .strict();

export const OrderLineSchema = z.object({
  id: Id,
  position: z.number().int(),
  item: PurchaseItemSchema,
  supplierCode: z.string().nullable(),
  /** Cantidades en la presentación de la línea. */
  quantity: z.string(),
  receivedQuantity: z.string(),
  rejectedQuantity: z.string(),
  returnedQuantity: z.string(),
  pendingQuantity: z.string(),
  invoicedQuantity: z.string(),
  unitPrice: z.string(),
  discountPercent: z.string(),
  ivaRate: IvaRate.nullable(),
  net: z.string(),
  tax: z.string(),
});
const Totals = z.object({ net: z.string(), tax: z.string(), total: z.string() });
export const OrderSchema = z.object({
  id: Id,
  number: z.string(),
  status: PurchaseOrderStatus,
  supplier: Ref,
  branch: Ref,
  warehouse: Ref,
  currency: z.string(),
  exchangeRate: z.string().nullable(),
  expectedOn: Day.nullable(),
  paymentTermDays: z.number().int().nullable(),
  note: z.string().nullable(),
  totals: Totals,
  rejectionNote: z.string().nullable(),
  closeReason: z.string().nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  submittedAt: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decidedBy: MemberRefSchema.nullable(),
  closedAt: z.string().nullable(),
  lines: z.array(OrderLineSchema),
  receipts: z.array(NumberRef.extend({ receivedOn: Day, status: z.string() })),
  invoices: z.array(NumberRef.extend({ documentNumber: z.string(), status: z.string() })),
  /** Al enviarla queda pendiente de aprobación (supera el umbral y quien la envía no aprueba). */
  needsApproval: z.boolean(),
  can: z.object({
    edit: z.boolean(),
    submit: z.boolean(),
    approve: z.boolean(),
    receive: z.boolean(),
    close: z.boolean(),
    cancel: z.boolean(),
  }),
  version: z.number().int(),
});
export const OrderRowSchema = OrderSchema.pick({
  id: true,
  number: true,
  status: true,
  supplier: true,
  branch: true,
  warehouse: true,
  currency: true,
  expectedOn: true,
  totals: true,
  createdAt: true,
  createdBy: true,
}).extend({ lineCount: z.number().int(), receivedPercent: z.number() });
export const OrderPageSchema = pageSchema(OrderRowSchema);
export const OrderQuerySchema = z
  .object({
    supplierId: Id.optional(),
    branchId: Id.optional(),
    status: PurchaseOrderStatus.optional(),
    /** Aprobadas o recibidas en parte: lo que falta recibir. */
    open: z.enum(['true', 'false']).optional(),
    q: z.string().trim().max(40).optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

// ── Recepciones y compras directas ────────────────────────────
/**
 * Estado de lo recibido (02 §4): sólo lo aceptado queda disponible; lo dañado y lo pendiente de
 * revisión ingresa como no disponible; lo rechazado no ingresa (vuelve con el transportista).
 */
export const ReceiptCondition = z.enum(['accepted', 'quarantine', 'damaged', 'rejected']);
export type ReceiptCondition = z.infer<typeof ReceiptCondition>;
export const CONDITION_STATUS: Record<
  Exclude<ReceiptCondition, 'rejected'>,
  z.infer<typeof StockStatus>
> = { accepted: 'sellable', quarantine: 'quarantine', damaged: 'damaged' };

export const PurchaseReceiptStatus = z.enum(['posted', 'reversed']);
export type PurchaseReceiptStatus = z.infer<typeof PurchaseReceiptStatus>;

export const ReceiptLineInputSchema = z
  .object({
    /** Línea de la orden que se recibe; sin orden (compra directa), null. */
    orderLineId: Id.nullable().default(null),
    /** Con línea de orden se usa la de la orden. */
    presentationId: Id.nullable().default(null),
    condition: ReceiptCondition.default('accepted'),
    quantity: StockQuantitySchema,
    /** Compra directa: precio sin IVA. Con orden se toma el de la orden. */
    unitPrice: MoneySchema.nullable().default(null),
    discountPercent: PercentSchema.default('0'),
    ivaRate: IvaRate.nullable().default(null),
    locationId: Id.nullable().default(null),
    lot: LotInput.nullable().default(null),
    serials: SerialNumbers.default([]),
  })
  .strict();
export const ChargeInputSchema = z
  .object({ description: Text(120), amount: MoneySchema })
  .strict()
  .refine((c) => Number(c.amount) > 0, { message: 'invalid_money', path: ['amount'] });

/** Comprobante que llega con la mercadería (compra directa): se registra en el mismo paso. */
export const InvoiceKind = z.enum(['invoice', 'debit_note', 'credit_note']);
export const InvoiceLetter = z.enum(['A', 'B', 'C', 'M', 'E', 'X']);
export type InvoiceKind = z.infer<typeof InvoiceKind>;
export type InvoiceLetter = z.infer<typeof InvoiceLetter>;
const InvoiceHeader = {
  letter: InvoiceLetter.nullable().default(null),
  /** Número del proveedor ("0001-00001234"). */
  documentNumber: z
    .string()
    .trim()
    .regex(/^[\w\-./ ]{1,30}$/, 'invalid_code'),
  issuedOn: Day,
  /** null = emisión + plazo de pago del proveedor (o de la configuración). */
  dueOn: Day.nullable().default(null),
  /** Percepciones y otros tributos que no son IVA. */
  otherTaxes: MoneySchema.default('0'),
};
export const ReceiptInvoiceSchema = z.object(InvoiceHeader).strict();

export const CreateReceiptSchema = z
  .object({
    orderId: Id.nullable().default(null),
    /** Obligatorio en compras directas; con orden debe coincidir. */
    supplierId: Id.nullable().default(null),
    warehouseId: Id,
    receivedOn: Day,
    /** Remito del proveedor. */
    deliveryNote: OptionalText(40),
    /** Compra directa: la moneda de los precios. Con orden, la de la orden. */
    currency: Currency.nullable().default(null),
    /** Obligatoria si la moneda no es la base (con orden, se toma la de la orden si no se indica). */
    exchangeRate: ExchangeRateSchema.nullable().default(null),
    note: Note,
    charges: z.array(ChargeInputSchema).max(20).default([]),
    invoice: ReceiptInvoiceSchema.nullable().default(null),
    idempotencyKey: Id,
    lines: z.array(ReceiptLineInputSchema).min(1).max(300),
  })
  .strict();
export const ReverseReceiptSchema = z
  .object({ version: z.number().int().positive(), reason: Text(300), idempotencyKey: Id })
  .strict();

const LotRef = z.object({ id: Id, code: z.string(), expiresOn: Day.nullable() });
export const PurchaseReceiptLineSchema = z.object({
  id: Id,
  orderLineId: Id.nullable(),
  item: PurchaseItemSchema,
  condition: ReceiptCondition,
  quantity: z.string(),
  baseQuantity: z.string(),
  lot: LotRef.nullable(),
  location: z.object({ id: Id, code: z.string() }).nullable(),
  serials: z.array(z.string()),
  unitPrice: z.string(),
  discountPercent: z.string(),
  ivaRate: IvaRate.nullable(),
  net: z.string(),
  allocatedCharges: z.string(),
  /** Costo de adquisición por unidad base en la moneda del documento (neto + gastos). */
  unitCost: z.string(),
  /** El mismo costo en la moneda base; null si falta la tasa. */
  unitCostBase: z.string().nullable(),
  invoicedQuantity: z.string(),
  returnedQuantity: z.string(),
});
export const ReceiptSchema = z.object({
  id: Id,
  number: z.string(),
  status: PurchaseReceiptStatus,
  supplier: Ref,
  order: NumberRef.nullable(),
  branch: Ref,
  warehouse: Ref,
  receivedOn: Day,
  deliveryNote: z.string().nullable(),
  currency: z.string(),
  exchangeRate: z.string().nullable(),
  note: z.string().nullable(),
  charges: z.array(z.object({ id: Id, description: z.string(), amount: z.string() })),
  totals: z.object({ net: z.string(), charges: z.string(), total: z.string() }),
  operation: NumberRef.nullable(),
  reversalOperation: NumberRef.nullable(),
  invoices: z.array(NumberRef.extend({ documentNumber: z.string(), status: z.string() })),
  returns: z.array(NumberRef),
  lines: z.array(PurchaseReceiptLineSchema),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  reversedAt: z.string().nullable(),
  reversedBy: MemberRefSchema.nullable(),
  reversalReason: z.string().nullable(),
  can: z.object({ reverse: z.boolean(), return: z.boolean(), invoice: z.boolean() }),
  version: z.number().int(),
});
export const ReceiptRowSchema = ReceiptSchema.pick({
  id: true,
  number: true,
  status: true,
  supplier: true,
  order: true,
  branch: true,
  warehouse: true,
  receivedOn: true,
  deliveryNote: true,
  currency: true,
  totals: true,
  createdAt: true,
  createdBy: true,
}).extend({
  lineCount: z.number().int(),
  /** Hay mercadería dañada, en revisión o rechazada. */
  hasIssues: z.boolean(),
  invoiced: z.enum(['none', 'partial', 'full']),
});
export const ReceiptPageSchema = pageSchema(ReceiptRowSchema);
export const ReceiptQuerySchema = z
  .object({
    supplierId: Id.optional(),
    orderId: Id.optional(),
    warehouseId: Id.optional(),
    status: PurchaseReceiptStatus.optional(),
    direct: z.enum(['true', 'false']).optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

/** Líneas recibidas que todavía no se facturaron por completo (para conciliar comprobantes). */
export const UninvoicedLineSchema = z.object({
  receipt: NumberRef.extend({ receivedOn: Day, currency: z.string() }),
  order: NumberRef.nullable(),
  line: PurchaseReceiptLineSchema,
  pendingQuantity: z.string(),
});
export const UninvoicedQuerySchema = z.object({ supplierId: Id }).strict();

// ── Comprobantes del proveedor ────────────────────────────────
export const PurchaseInvoiceStatus = z.enum(['posted', 'voided']);
export const InvoiceMatch = z.enum(['ok', 'price_difference', 'quantity_difference', 'unmatched']);
export const Reconciliation = z.enum(['matched', 'differences', 'unmatched']);
export type PurchaseInvoiceStatus = z.infer<typeof PurchaseInvoiceStatus>;
export type InvoiceMatch = z.infer<typeof InvoiceMatch>;
export type Reconciliation = z.infer<typeof Reconciliation>;

export const InvoiceLineInputSchema = z
  .object({
    /** Línea recibida que factura (conciliación). */
    receiptLineId: Id.nullable().default(null),
    /** Artículo sin recepción asociada. */
    presentationId: Id.nullable().default(null),
    /** Sin artículo (flete, servicio): obligatorio. */
    description: OptionalText(200),
    quantity: StockQuantitySchema,
    unitPrice: MoneySchema,
    discountPercent: PercentSchema.default('0'),
    ivaRate: IvaRate.nullable().default(null),
  })
  .strict();
export const CreateInvoiceSchema = z
  .object({
    supplierId: Id,
    /** Sucursal que recibe el comprobante (alcance de permisos). */
    branchId: Id,
    kind: InvoiceKind.default('invoice'),
    ...InvoiceHeader,
    currency: Currency,
    exchangeRate: ExchangeRateSchema.nullable().default(null),
    orderId: Id.nullable().default(null),
    /** Nota de crédito por una devolución. */
    returnId: Id.nullable().default(null),
    note: Note,
    idempotencyKey: Id,
    lines: z.array(InvoiceLineInputSchema).min(1).max(300),
  })
  .strict();
export const VoidInvoiceSchema = z
  .object({ version: z.number().int().positive(), reason: Text(300) })
  .strict();

export const InvoiceLineSchema = z.object({
  id: Id,
  position: z.number().int(),
  item: PurchaseItemSchema.nullable(),
  description: z.string(),
  receiptLine: z
    .object({
      id: Id,
      receipt: NumberRef,
      quantity: z.string(),
      unitPrice: z.string(),
      discountPercent: z.string(),
      invoicedQuantity: z.string(),
    })
    .nullable(),
  quantity: z.string(),
  unitPrice: z.string(),
  discountPercent: z.string(),
  ivaRate: IvaRate.nullable(),
  net: z.string(),
  tax: z.string(),
  match: InvoiceMatch,
});
export const InvoiceSchema = z.object({
  id: Id,
  number: z.string(),
  kind: InvoiceKind,
  letter: InvoiceLetter.nullable(),
  documentNumber: z.string(),
  status: PurchaseInvoiceStatus,
  supplier: Ref,
  branch: Ref,
  issuedOn: Day,
  dueOn: Day.nullable(),
  currency: z.string(),
  exchangeRate: z.string().nullable(),
  totals: z.object({
    net: z.string(),
    tax: z.string(),
    otherTaxes: z.string(),
    total: z.string(),
    byRate: z.array(z.object({ ivaRate: IvaRate, net: z.string(), tax: z.string() })),
  }),
  order: NumberRef.nullable(),
  return: NumberRef.nullable(),
  obligation: NumberRef.extend({ status: z.string(), outstanding: z.string() }).nullable(),
  reconciliation: Reconciliation,
  note: z.string().nullable(),
  lines: z.array(InvoiceLineSchema),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  voidedAt: z.string().nullable(),
  voidedBy: MemberRefSchema.nullable(),
  voidReason: z.string().nullable(),
  can: z.object({ void: z.boolean() }),
  version: z.number().int(),
});
export const InvoiceRowSchema = InvoiceSchema.pick({
  id: true,
  number: true,
  kind: true,
  letter: true,
  documentNumber: true,
  status: true,
  supplier: true,
  branch: true,
  issuedOn: true,
  dueOn: true,
  currency: true,
  reconciliation: true,
  createdAt: true,
}).extend({ total: z.string() });
export const InvoicePageSchema = pageSchema(InvoiceRowSchema);
export const InvoiceQuerySchema = z
  .object({
    supplierId: Id.optional(),
    kind: InvoiceKind.optional(),
    status: PurchaseInvoiceStatus.optional(),
    reconciliation: Reconciliation.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

// ── Devoluciones al proveedor ─────────────────────────────────
/** Qué se espera del proveedor (02 §4): reintegro, reposición o crédito. */
export const ReturnResolution = z.enum(['refund', 'replacement', 'credit']);
export const ReturnReason = z.enum([
  'damaged',
  'defective',
  'wrong_item',
  'expired',
  'excess',
  'other',
]);
export const PurchaseReturnStatus = z.enum(['open', 'settled']);
export type ReturnResolution = z.infer<typeof ReturnResolution>;
export type ReturnReason = z.infer<typeof ReturnReason>;
export type PurchaseReturnStatus = z.infer<typeof PurchaseReturnStatus>;

export const ReturnLineInputSchema = z
  .object({
    /** Línea recibida que se devuelve: fija artículo, costo y, con orden, la línea a reponer. */
    receiptLineId: Id.nullable().default(null),
    presentationId: Id.nullable().default(null),
    quantity: StockQuantitySchema,
    /** De qué estado sale (lo dañado suele estar como "dañado"). */
    status: StockStatus.default('sellable'),
    lotId: Id.nullable().default(null),
    locationId: Id.nullable().default(null),
    serials: SerialNumbers.default([]),
    /** Sin línea recibida: costo por presentación, sin IVA. */
    unitCost: MoneySchema.nullable().default(null),
  })
  .strict();
export const CreateReturnSchema = z
  .object({
    supplierId: Id,
    warehouseId: Id,
    receiptId: Id.nullable().default(null),
    resolution: ReturnResolution,
    reason: ReturnReason,
    note: Note,
    idempotencyKey: Id,
    lines: z.array(ReturnLineInputSchema).min(1).max(300),
  })
  .strict();
export const SettleReturnSchema = z
  .object({ version: z.number().int().positive(), note: Note })
  .strict();

export const PurchaseReturnLineSchema = z.object({
  id: Id,
  receiptLineId: Id.nullable(),
  item: PurchaseItemSchema,
  quantity: z.string(),
  baseQuantity: z.string(),
  status: StockStatus,
  lot: LotRef.nullable(),
  serials: z.array(z.string()),
  unitCost: z.string(),
  amount: z.string(),
});
export const ReturnSchema = z.object({
  id: Id,
  number: z.string(),
  status: PurchaseReturnStatus,
  resolution: ReturnResolution,
  reason: ReturnReason,
  supplier: Ref,
  branch: Ref,
  warehouse: Ref,
  receipt: NumberRef.nullable(),
  order: NumberRef.nullable(),
  currency: z.string(),
  amount: z.string(),
  note: z.string().nullable(),
  operation: NumberRef.nullable(),
  creditNotes: z.array(NumberRef.extend({ documentNumber: z.string(), total: z.string() })),
  lines: z.array(PurchaseReturnLineSchema),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  settledAt: z.string().nullable(),
  settledBy: MemberRefSchema.nullable(),
  settleNote: z.string().nullable(),
  can: z.object({ settle: z.boolean(), creditNote: z.boolean() }),
  version: z.number().int(),
});
export const ReturnRowSchema = ReturnSchema.pick({
  id: true,
  number: true,
  status: true,
  resolution: true,
  reason: true,
  supplier: true,
  branch: true,
  warehouse: true,
  receipt: true,
  currency: true,
  amount: true,
  createdAt: true,
  createdBy: true,
}).extend({ lineCount: z.number().int() });
export const ReturnPageSchema = pageSchema(ReturnRowSchema);
export const ReturnQuerySchema = z
  .object({
    supplierId: Id.optional(),
    status: PurchaseReturnStatus.optional(),
    resolution: ReturnResolution.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

// ── Configuración ─────────────────────────────────────────────
export const PurchasingSettingsSchema = z.object({
  /**
   * Las órdenes cuyo total con IVA (en moneda base) supera este importe necesitan aprobación
   * cuando las envía alguien que no puede aprobar. null = nunca; 0 = siempre.
   */
  approvalThreshold: z.string().nullable(),
  defaultPaymentTermDays: z.number().int(),
  version: z.number().int(),
});
export const UpdatePurchasingSettingsSchema = z
  .object({
    approvalThreshold: MoneySchema.nullable().optional(),
    defaultPaymentTermDays: z.number().int().min(0).max(365).optional(),
    version: z.number().int().positive(),
  })
  .strict();

export type PurchaseItem = z.infer<typeof PurchaseItemSchema>;
export type CreateSupplier = z.infer<typeof CreateSupplierSchema>;
export type UpdateSupplier = z.infer<typeof UpdateSupplierSchema>;
export type SupplierDto = z.infer<typeof SupplierSchema>;
export type SupplierRow = z.infer<typeof SupplierRowSchema>;
export type SupplierPage = z.infer<typeof SupplierPageSchema>;
export type SupplierQuery = z.infer<typeof SupplierQuerySchema>;
export type SupplierDetail = z.infer<typeof SupplierDetailSchema>;
export type SupplierProductDto = z.infer<typeof SupplierProductSchema>;
export type SupplierProductQuery = z.infer<typeof SupplierProductQuerySchema>;
export type CreateSupplierProduct = z.infer<typeof CreateSupplierProductSchema>;
export type UpdateSupplierProduct = z.infer<typeof UpdateSupplierProductSchema>;
export type OrderLineInput = z.infer<typeof OrderLineInputSchema>;
export type CreateOrder = z.infer<typeof CreateOrderSchema>;
export type UpdateOrder = z.infer<typeof UpdateOrderSchema>;
export type DecideOrder = z.infer<typeof DecideOrderSchema>;
export type CloseOrder = z.infer<typeof CloseOrderSchema>;
export type OrderLineDto = z.infer<typeof OrderLineSchema>;
export type OrderDto = z.infer<typeof OrderSchema>;
export type OrderRow = z.infer<typeof OrderRowSchema>;
export type OrderPage = z.infer<typeof OrderPageSchema>;
export type OrderQuery = z.infer<typeof OrderQuerySchema>;
export type ReceiptLineInput = z.infer<typeof ReceiptLineInputSchema>;
export type CreateReceipt = z.infer<typeof CreateReceiptSchema>;
export type ReverseReceipt = z.infer<typeof ReverseReceiptSchema>;
export type ReceiptLineDto = z.infer<typeof PurchaseReceiptLineSchema>;
export type ReceiptDto = z.infer<typeof ReceiptSchema>;
export type ReceiptRow = z.infer<typeof ReceiptRowSchema>;
export type ReceiptPage = z.infer<typeof ReceiptPageSchema>;
export type ReceiptQuery = z.infer<typeof ReceiptQuerySchema>;
export type UninvoicedLine = z.infer<typeof UninvoicedLineSchema>;
export type InvoiceLineInput = z.infer<typeof InvoiceLineInputSchema>;
export type CreateInvoice = z.infer<typeof CreateInvoiceSchema>;
export type VoidInvoice = z.infer<typeof VoidInvoiceSchema>;
export type InvoiceLineDto = z.infer<typeof InvoiceLineSchema>;
export type InvoiceDto = z.infer<typeof InvoiceSchema>;
export type InvoiceRow = z.infer<typeof InvoiceRowSchema>;
export type InvoicePage = z.infer<typeof InvoicePageSchema>;
export type InvoiceQuery = z.infer<typeof InvoiceQuerySchema>;
export type ReturnLineInput = z.infer<typeof ReturnLineInputSchema>;
export type CreateReturn = z.infer<typeof CreateReturnSchema>;
export type SettleReturn = z.infer<typeof SettleReturnSchema>;
export type ReturnLineDto = z.infer<typeof PurchaseReturnLineSchema>;
export type ReturnDto = z.infer<typeof ReturnSchema>;
export type ReturnRow = z.infer<typeof ReturnRowSchema>;
export type ReturnPage = z.infer<typeof ReturnPageSchema>;
export type ReturnQuery = z.infer<typeof ReturnQuerySchema>;
export type PurchasingSettingsDto = z.infer<typeof PurchasingSettingsSchema>;
export type UpdatePurchasingSettings = z.infer<typeof UpdatePurchasingSettingsSchema>;
