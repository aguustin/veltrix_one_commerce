import { z } from 'zod';
import { MemberRefSchema } from './audit';
import { IvaRate, MoneySchema, UnitOfMeasure } from './catalog';
import { StockQuantitySchema, StockStatus } from './inventory';
import { pageSchema } from './pagination';
import { PaymentDirection, PaymentInputSchema, PaymentMethod, PaymentStatus } from './payments';
import { PercentSchema, TaxCondition } from './purchasing';
import { SalesChannel } from './settings';

/**
 * Ventas, pedidos y POS (02 §5, Etapa 5). Un pedido o un carrito suspendido es una venta en
 * borrador; al confirmarse toma número y conserva la foto de precios, descuentos y condiciones.
 * El estado comercial, el de cobro y el de entrega son independientes. Los cambios y devoluciones
 * son operaciones relacionadas: nunca modifican la venta original.
 */
const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Ref = z.object({ id: Id, name: z.string() });
const NumberRef = z.object({ id: Id, number: z.string() });
const Currency = z.string().regex(/^[A-Z]{3}$/, 'invalid_option');
const Note = z.string().trim().max(1000).nullable().default(null);
const SerialNumbers = z
  .array(z.string().trim().min(1).max(80))
  .max(1000)
  .refine((v) => new Set(v.map((x) => x.toLowerCase())).size === v.length, 'duplicated');

export const SaleStatus = z.enum(['draft', 'confirmed', 'cancelled']);
export const SalePaymentStatus = z.enum(['unpaid', 'partial', 'paid']);
export const DeliveryMode = z.enum(['immediate', 'pickup', 'delivery']);
export const DeliveryStatus = z.enum(['pending', 'partial', 'delivered']);
export const RefundMode = z.enum(['payment', 'account', 'exchange', 'none']);
export const SaleReturnReason = z.enum(['changed_mind', 'defective', 'wrong_item', 'other']);
export type SaleStatus = z.infer<typeof SaleStatus>;
export type SalePaymentStatus = z.infer<typeof SalePaymentStatus>;
export type DeliveryMode = z.infer<typeof DeliveryMode>;
export type DeliveryStatus = z.infer<typeof DeliveryStatus>;
export type RefundMode = z.infer<typeof RefundMode>;
export type SaleReturnReason = z.infer<typeof SaleReturnReason>;

/** Artículo vendido: la presentación con su variante y producto (foto al guardarse). */
export const SaleItemSchema = z.object({
  variantId: Id,
  productId: Id,
  presentationId: Id,
  productName: z.string(),
  variantLabel: z.string(),
  presentationName: z.string(),
  factor: z.string(),
  baseUnit: UnitOfMeasure,
  sku: z.string().nullable(),
  tracksStock: z.boolean(),
  tracksLots: z.boolean(),
  tracksSerials: z.boolean(),
});

// ── Entrada ───────────────────────────────────────────────────
export const SaleLineInputSchema = z
  .object({
    presentationId: Id,
    quantity: StockQuantitySchema,
    /** Precio distinto del de lista (excepción `sales.price.override`); null = el de lista. */
    unitPrice: MoneySchema.nullable().default(null),
    discountPercent: PercentSchema.default('0'),
    lotId: Id.nullable().default(null),
    serials: SerialNumbers.default([]),
  })
  .strict();

const PricingFields = {
  warehouseId: Id,
  channel: SalesChannel.default('store'),
  customerId: Id.nullable().default(null),
  /** null = la moneda base. */
  currency: Currency.nullable().default(null),
  globalDiscountPercent: PercentSchema.default('0'),
  lines: z.array(SaleLineInputSchema).max(300),
};
const DeliveryFields = {
  deliveryMode: DeliveryMode.default('immediate'),
  deliveryAddress: z.string().trim().max(300).nullable().default(null),
  deliveryOn: Day.nullable().default(null),
};

/** Cotización: precios resueltos, promociones, descuentos e impuestos, sin guardar nada. */
export const QuoteSaleSchema = z.object(PricingFields).strict();

export const QuoteLineSchema = z.object({
  presentationId: Id,
  item: SaleItemSchema,
  quantity: z.string(),
  listPrice: z.string().nullable(),
  priceList: Ref.nullable(),
  taxIncluded: z.boolean(),
  ivaRate: IvaRate.nullable(),
  unitPrice: z.string().nullable(),
  priceOverridden: z.boolean(),
  promotionDiscount: z.string(),
  promotions: z.array(z.object({ id: Id, name: z.string(), discount: z.string() })),
  discountPercent: z.string(),
  gross: z.string(),
  discountAmount: z.string(),
  net: z.string(),
  tax: z.string(),
  total: z.string(),
  /** Disponible para vender en el depósito (unidades base); null = no lleva stock. */
  available: z.string().nullable(),
  warnings: z.array(z.enum(['no_price', 'no_stock', 'inactive', 'not_sellable'])),
});
export const SaleTotalsSchema = z.object({
  gross: z.string(),
  discount: z.string(),
  net: z.string(),
  tax: z.string(),
  total: z.string(),
});
export const CreditInfoSchema = z.object({
  enabled: z.boolean(),
  limit: z.string().nullable(),
  balance: z.string(),
  overdue: z.string(),
  available: z.string().nullable(),
  /** Venderle a crédito exige la excepción `customers.credit.exception`. */
  blocked: z.enum(['disabled', 'overdue', 'limit']).nullable(),
});
export const QuoteSchema = z.object({
  currency: z.string(),
  lines: z.array(QuoteLineSchema),
  totals: SaleTotalsSchema,
  maxDiscountPercent: z.string(),
  /** Lo que el pedido necesita para confirmarse según los permisos de quien lo carga. */
  needs: z.object({ discountException: z.boolean(), priceException: z.boolean() }),
  customer: z
    .object({
      id: Id,
      name: z.string(),
      taxCondition: TaxCondition.nullable(),
      discountPercent: z.string().nullable(),
      priceList: Ref.nullable(),
      credit: CreditInfoSchema,
    })
    .nullable(),
});

/** Guarda un pedido (`order`, PE-) o un carrito suspendido del POS (`cart`). */
export const SaveSaleSchema = z
  .object({
    ...PricingFields,
    ...DeliveryFields,
    kind: z.enum(['order', 'cart']),
    heldLabel: z.string().trim().max(80).nullable().default(null),
    note: Note,
    idempotencyKey: z.string().uuid(),
  })
  .strict();
export const UpdateSaleSchema = z
  .object({ ...PricingFields, ...DeliveryFields })
  .partial()
  .extend({
    heldLabel: z.string().trim().max(80).nullable().optional(),
    note: z.string().trim().max(1000).nullable().optional(),
    version: z.number().int().positive(),
  })
  .strict();

/**
 * Confirma una venta: nueva (POS) o un borrador (`saleId`). `expectedTotal` es el total que vio
 * quien cobra: si los precios cambiaron, la API responde 409 `price_changed` con la cotización.
 */
export const CheckoutSchema = z
  .object({
    ...PricingFields,
    ...DeliveryFields,
    saleId: Id.nullable().default(null),
    version: z.number().int().positive().nullable().default(null),
    payments: z.array(PaymentInputSchema).max(10).default([]),
    /** Importe que va a la cuenta corriente del cliente. */
    toAccount: MoneySchema.default('0'),
    /** Caja del turno (requerida si hay efectivo). */
    registerId: Id.nullable().default(null),
    expectedTotal: MoneySchema,
    /** Emitir comprobante electrónico (ARCA). */
    invoice: z.boolean().default(false),
    /** Cambio: devolución cuyo importe se aplica a esta venta. */
    exchangeReturnId: Id.nullable().default(null),
    note: Note,
    idempotencyKey: z.string().uuid(),
  })
  .strict()
  .refine((c) => c.lines.length > 0, { message: 'required', path: ['lines'] });

/** Cobro posterior de una venta confirmada (saldo pendiente). */
export const SalePaymentSchema = z
  .object({
    payments: z.array(PaymentInputSchema).max(10).default([]),
    toAccount: MoneySchema.default('0'),
    registerId: Id.nullable().default(null),
    idempotencyKey: z.string().uuid(),
  })
  .strict();
/** Entrega total o parcial (retiro o envío): descuenta stock y consume la reserva. */
export const DeliverSaleSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            lineId: Id,
            quantity: StockQuantitySchema,
            lotId: Id.nullable().default(null),
            serials: SerialNumbers.default([]),
          })
          .strict(),
      )
      .min(1)
      .max(300),
    note: z.string().trim().max(300).nullable().default(null),
    idempotencyKey: z.string().uuid(),
  })
  .strict();
export const CancelSaleSchema = z
  .object({
    version: z.number().int().positive(),
    reason: z.string().trim().min(1).max(300),
  })
  .strict();
export const CreateSaleReturnSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            lineId: Id,
            quantity: StockQuantitySchema,
            /** Estado con el que vuelve al stock. */
            status: StockStatus.default('sellable'),
            serials: SerialNumbers.default([]),
          })
          .strict(),
      )
      .min(1)
      .max(300),
    reason: SaleReturnReason,
    note: Note,
    refundMode: RefundMode,
    /** Reintegro (`payment`): medios y montos; deben sumar el importe a reintegrar. */
    refunds: z.array(PaymentInputSchema).max(5).default([]),
    registerId: Id.nullable().default(null),
    idempotencyKey: z.string().uuid(),
  })
  .strict();

// ── Salida ────────────────────────────────────────────────────
export const SalePaymentRefSchema = z.object({
  id: Id,
  number: z.string(),
  direction: PaymentDirection,
  method: PaymentMethod,
  status: PaymentStatus,
  amount: z.string(),
  change: z.string().nullable(),
  reference: z.string().nullable(),
  createdAt: z.string(),
});
export const FiscalRefSchema = z.object({
  id: Id,
  kind: z.enum(['invoice', 'credit_note']),
  letter: z.string(),
  typeCode: z.number().int(),
  pointOfSale: z.number().int(),
  number: z.number().int().nullable(),
  status: z.enum(['pending', 'authorized', 'rejected']),
  cae: z.string().nullable(),
  caeDueOn: Day.nullable(),
  lastError: z.string().nullable(),
  environment: z.enum(['simulated', 'homologation', 'production']),
});
export const SaleLineSchema = z.object({
  id: Id,
  position: z.number().int(),
  item: SaleItemSchema,
  quantity: z.string(),
  listPrice: z.string().nullable(),
  priceList: Ref.nullable(),
  taxIncluded: z.boolean(),
  ivaRate: IvaRate.nullable(),
  unitPrice: z.string(),
  priceOverridden: z.boolean(),
  promotionDiscount: z.string(),
  promotions: z.array(z.object({ id: Id, name: z.string(), discount: z.string() })),
  discountPercent: z.string(),
  discountAmount: z.string(),
  net: z.string(),
  tax: z.string(),
  total: z.string(),
  deliveredQuantity: z.string(),
  returnedQuantity: z.string(),
  /** Importe ya devuelto de la línea (con IVA). */
  returnedAmount: z.string(),
  pendingDelivery: z.string(),
  reserved: z.boolean(),
  lot: z.object({ id: Id, code: z.string() }).nullable(),
  serials: z.array(z.string()),
});
const SaleCustomerSchema = z.object({
  id: Id,
  name: z.string(),
  docType: z.string().nullable(),
  docNumber: z.string().nullable(),
  taxCondition: TaxCondition.nullable(),
});
export const SaleRowSchema = z.object({
  id: Id,
  number: z.string().nullable(),
  orderNumber: z.string().nullable(),
  status: SaleStatus,
  held: z.boolean(),
  heldLabel: z.string().nullable(),
  channel: SalesChannel,
  /** Producto Veltrix que preparó el borrador (p. ej. `crm`); null = cargado en Commerce. */
  origin: z.string().nullable(),
  branch: Ref,
  warehouse: Ref,
  customer: SaleCustomerSchema.nullable(),
  currency: z.string(),
  total: z.string(),
  paymentStatus: SalePaymentStatus,
  deliveryMode: DeliveryMode,
  deliveryStatus: DeliveryStatus,
  fiscalStatus: z.enum(['pending', 'authorized', 'rejected']).nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  confirmedAt: z.string().nullable(),
});
export const SaleSchema = SaleRowSchema.extend({
  globalDiscountPercent: z.string(),
  totals: SaleTotalsSchema,
  paidAmount: z.string(),
  pendingAmount: z.string(),
  creditAmount: z.string(),
  returnedAmount: z.string(),
  /** Lo que falta cobrar (total − devuelto − cobrado − a cuenta). */
  balanceDue: z.string(),
  deliveryAddress: z.string().nullable(),
  deliveryOn: Day.nullable(),
  reserved: z.boolean(),
  note: z.string().nullable(),
  lines: z.array(SaleLineSchema),
  payments: z.array(SalePaymentRefSchema),
  deliveries: z.array(
    NumberRef.extend({
      createdAt: z.string(),
      createdBy: MemberRefSchema.nullable(),
      lines: z.array(z.object({ lineId: Id, quantity: z.string() })),
    }),
  ),
  returns: z.array(
    NumberRef.extend({ amount: z.string(), refundMode: RefundMode, createdAt: z.string() }),
  ),
  fiscal: FiscalRefSchema.nullable(),
  exchangeOf: NumberRef.nullable(),
  confirmedBy: MemberRefSchema.nullable(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  can: z.object({
    edit: z.boolean(),
    checkout: z.boolean(),
    pay: z.boolean(),
    deliver: z.boolean(),
    cancel: z.boolean(),
    return: z.boolean(),
    invoice: z.boolean(),
  }),
  version: z.number().int(),
});
export const SalePageSchema = pageSchema(SaleRowSchema);
export const SaleQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    /** `sales`: confirmadas y anuladas; `orders`: pedidos en borrador; `held`: carritos. */
    view: z.enum(['sales', 'orders', 'held', 'all']).default('sales'),
    status: SaleStatus.optional(),
    paymentStatus: SalePaymentStatus.optional(),
    deliveryStatus: DeliveryStatus.optional(),
    branchId: Id.optional(),
    customerId: Id.optional(),
    channel: SalesChannel.optional(),
    from: Day.optional(),
    to: Day.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

// ── Devoluciones ──────────────────────────────────────────────
export const SaleReturnSchema = z.object({
  id: Id,
  number: z.string(),
  sale: NumberRef,
  branch: Ref,
  warehouse: Ref,
  customer: Ref.nullable(),
  reason: SaleReturnReason,
  note: z.string().nullable(),
  currency: z.string(),
  amount: z.string(),
  refundMode: RefundMode,
  operation: NumberRef.nullable(),
  exchangeSale: NumberRef.nullable(),
  lines: z.array(
    z.object({
      saleLineId: Id,
      item: SaleItemSchema,
      quantity: z.string(),
      status: StockStatus.nullable(),
      amount: z.string(),
      serials: z.array(z.string()),
    }),
  ),
  payments: z.array(SalePaymentRefSchema),
  fiscal: FiscalRefSchema.nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
});
export const SaleReturnRowSchema = SaleReturnSchema.pick({
  id: true,
  number: true,
  sale: true,
  branch: true,
  customer: true,
  reason: true,
  currency: true,
  amount: true,
  refundMode: true,
  exchangeSale: true,
  createdAt: true,
  createdBy: true,
});
export const SaleReturnPageSchema = pageSchema(SaleReturnRowSchema);
export const SaleReturnQuerySchema = z
  .object({
    saleId: Id.optional(),
    branchId: Id.optional(),
    customerId: Id.optional(),
    /** Cambios con crédito sin usar. */
    openExchange: z.enum(['true', 'false']).optional(),
    q: z.string().trim().max(100).optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

// ── Configuración ─────────────────────────────────────────────
export const SalesSettingsSchema = z.object({
  maxDiscountPercent: z.string(),
  reserveOrders: z.boolean(),
  orderValidityDays: z.number().int().nullable(),
  version: z.number().int(),
});
export const UpdateSalesSettingsSchema = z
  .object({
    maxDiscountPercent: PercentSchema.optional(),
    reserveOrders: z.boolean().optional(),
    orderValidityDays: z.number().int().min(1).max(365).nullable().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export type SaleItem = z.infer<typeof SaleItemSchema>;
export type SaleLineInput = z.infer<typeof SaleLineInputSchema>;
export type QuoteSale = z.infer<typeof QuoteSaleSchema>;
export type QuoteLine = z.infer<typeof QuoteLineSchema>;
export type SaleTotals = z.infer<typeof SaleTotalsSchema>;
export type CreditInfo = z.infer<typeof CreditInfoSchema>;
export type Quote = z.infer<typeof QuoteSchema>;
export type SaveSale = z.infer<typeof SaveSaleSchema>;
export type UpdateSale = z.infer<typeof UpdateSaleSchema>;
export type Checkout = z.infer<typeof CheckoutSchema>;
export type SalePayment = z.infer<typeof SalePaymentSchema>;
export type DeliverSale = z.infer<typeof DeliverSaleSchema>;
export type CancelSale = z.infer<typeof CancelSaleSchema>;
export type CreateSaleReturn = z.infer<typeof CreateSaleReturnSchema>;
export type SalePaymentRef = z.infer<typeof SalePaymentRefSchema>;
export type FiscalRef = z.infer<typeof FiscalRefSchema>;
export type SaleLineDto = z.infer<typeof SaleLineSchema>;
export type SaleRow = z.infer<typeof SaleRowSchema>;
export type SaleDto = z.infer<typeof SaleSchema>;
export type SalePage = z.infer<typeof SalePageSchema>;
export type SaleQuery = z.infer<typeof SaleQuerySchema>;
export type SaleReturnDto = z.infer<typeof SaleReturnSchema>;
export type SaleReturnRow = z.infer<typeof SaleReturnRowSchema>;
export type SaleReturnPage = z.infer<typeof SaleReturnPageSchema>;
export type SaleReturnQuery = z.infer<typeof SaleReturnQuerySchema>;
export type SalesSettingsDto = z.infer<typeof SalesSettingsSchema>;
export type UpdateSalesSettings = z.infer<typeof UpdateSalesSettingsSchema>;
