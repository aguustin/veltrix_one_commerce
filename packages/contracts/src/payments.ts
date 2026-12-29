import { z } from 'zod';
import { MemberRefSchema } from './audit';
import { MoneySchema } from './catalog';
import { pageSchema } from './pagination';

/**
 * Pagos (02 §8), mínimo adelantado a la Etapa 5 (P01): cada cobro o reintegro es una transacción
 * independiente. Las transferencias informadas quedan pendientes hasta que alguien las verifica.
 * La Etapa 6 agrega proveedores con condiciones (comisiones, costos, retenciones y plazos),
 * liquidaciones con acreditación parcial, conciliación manual o importada, reembolsos y
 * contracargos. Transacción, liquidación y acreditación son conceptos independientes.
 */
const Id = z.string().uuid();
const Ref = z.object({ id: Id, name: z.string() });
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const SignedMoney = z.string().regex(/^-?\d{1,14}(\.\d{1,4})?$/, 'invalid_money');
const Percent = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,4})?$/, 'invalid_percent')
  .refine((v) => Number(v) <= 100, 'invalid_percent');

export const PaymentMethod = z.enum([
  'cash',
  'debit_card',
  'credit_card',
  'transfer',
  'qr',
  'wallet',
  'other',
]);
export const PaymentStatus = z.enum(['pending', 'confirmed', 'rejected']);
export const PaymentDirection = z.enum(['inbound', 'refund']);
export type PaymentMethod = z.infer<typeof PaymentMethod>;
export type PaymentStatus = z.infer<typeof PaymentStatus>;
export type PaymentDirection = z.infer<typeof PaymentDirection>;

/** Medios que nacen pendientes de verificación (02 §5: transferencias informadas). */
export const VERIFIED_LATER: readonly PaymentMethod[] = ['transfer'];

const positive = (v: string) => Number(v) > 0;

/** Un medio dentro de un cobro (pago mixto: varios). */
export const PaymentInputSchema = z
  .object({
    method: PaymentMethod,
    /** Importe que se aplica a la operación. */
    amount: MoneySchema.refine(positive, 'invalid_money'),
    /** Efectivo: lo que entregó el cliente; el excedente es vuelto. */
    tendered: MoneySchema.nullable().default(null),
    /** Comprobante del posnet, número de operación o referencia de la transferencia. */
    reference: z.string().trim().max(100).nullable().default(null),
    cardBrand: z.string().trim().max(40).nullable().default(null),
    installments: z.number().int().min(1).max(60).nullable().default(null),
    /** Proveedor que procesa el cobro; null: el predeterminado del medio, si hay. */
    providerId: Id.nullable().default(null),
  })
  .strict()
  .refine((p) => p.tendered === null || p.method === 'cash', {
    message: 'invalid',
    path: ['tendered'],
  })
  .refine((p) => p.tendered === null || Number(p.tendered) >= Number(p.amount), {
    message: 'tendered_short',
    path: ['tendered'],
  });

export const PaymentSchema = z.object({
  id: Id,
  number: z.string(),
  direction: PaymentDirection,
  method: PaymentMethod,
  status: PaymentStatus,
  currency: z.string(),
  amount: z.string(),
  tendered: z.string().nullable(),
  change: z.string().nullable(),
  reference: z.string().nullable(),
  cardBrand: z.string().nullable(),
  installments: z.number().int().nullable(),
  source: z.object({ type: z.string(), id: Id, number: z.string().nullable() }),
  customer: Ref.nullable(),
  branch: Ref,
  shift: z.object({ id: Id, number: z.string() }).nullable(),
  provider: Ref.nullable(),
  feeAmount: z.string(),
  financialCost: z.string(),
  withholdingAmount: z.string(),
  /** Neto que debería acreditar el proveedor (los reintegros restan). */
  netExpected: z.string().nullable(),
  settlementExpectedOn: Day.nullable(),
  settlement: z.object({ id: Id, number: z.string() }).nullable(),
  refundOf: z.object({ id: Id, number: z.string() }).nullable(),
  /** Reembolsado o perdido por contracargo. */
  reversedAmount: z.string(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  decidedAt: z.string().nullable(),
  decidedBy: MemberRefSchema.nullable(),
  decisionNote: z.string().nullable(),
  can: z.object({ decide: z.boolean(), refund: z.boolean(), chargeback: z.boolean() }),
  version: z.number().int(),
});
export const PaymentPageSchema = pageSchema(PaymentSchema);
export const PaymentQuerySchema = z
  .object({
    status: PaymentStatus.optional(),
    method: PaymentMethod.optional(),
    direction: PaymentDirection.optional(),
    branchId: Id.optional(),
    customerId: Id.optional(),
    providerId: Id.optional(),
    /** `pending`: confirmadas con proveedor y sin liquidar; `settled`: ya liquidadas. */
    settlement: z.enum(['pending', 'settled']).optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export const DecidePaymentSchema = z
  .object({
    version: z.number().int().positive(),
    note: z.string().trim().max(300).nullable().default(null),
  })
  .strict();

// ── Proveedores y condiciones ─────────────────────────────────────────────────

export const PaymentProviderKind = z.enum(['card_processor', 'bank', 'wallet', 'gateway', 'other']);
export type PaymentProviderKind = z.infer<typeof PaymentProviderKind>;

/**
 * Adaptadores de integración disponibles y lo que cada uno sabe hacer. No se asume que todos los
 * proveedores ofrezcan las mismas operaciones (02 §8): `manual` no consulta nada en línea, la
 * conciliación se hace a mano o importando el resumen del proveedor.
 */
export const PAYMENT_INTEGRATIONS = {
  manual: { operations: ['settlement_manual', 'settlement_import'] },
} as const;
export const PaymentIntegration = z.enum(['manual']);
export type PaymentIntegration = z.infer<typeof PaymentIntegration>;

export const PaymentConditionSchema = z.object({
  id: Id,
  providerId: Id,
  method: PaymentMethod.nullable(),
  cardBrand: z.string().nullable(),
  installmentsFrom: z.number().int().nullable(),
  installmentsTo: z.number().int().nullable(),
  branch: Ref.nullable(),
  feePercent: z.string(),
  fixedFee: z.string(),
  financialCostPercent: z.string(),
  withholdingPercent: z.string(),
  settlementDays: z.number().int(),
  validFrom: Day.nullable(),
  validUntil: Day.nullable(),
  isActive: z.boolean(),
  version: z.number().int(),
});
const ConditionFields = {
  method: PaymentMethod.nullable().default(null),
  cardBrand: z.string().trim().max(40).nullable().default(null),
  installmentsFrom: z.number().int().min(1).max(60).nullable().default(null),
  installmentsTo: z.number().int().min(1).max(60).nullable().default(null),
  branchId: Id.nullable().default(null),
  feePercent: Percent.default('0'),
  fixedFee: MoneySchema.default('0'),
  financialCostPercent: Percent.default('0'),
  withholdingPercent: Percent.default('0'),
  settlementDays: z.number().int().min(0).max(365).default(0),
  validFrom: Day.nullable().default(null),
  validUntil: Day.nullable().default(null),
};
const rangeOk = (c: {
  installmentsFrom?: number | null;
  installmentsTo?: number | null;
  validFrom?: string | null;
  validUntil?: string | null;
}) =>
  (c.installmentsFrom === undefined ||
    c.installmentsFrom === null ||
    c.installmentsTo === undefined ||
    c.installmentsTo === null ||
    c.installmentsFrom <= c.installmentsTo) &&
  (!c.validFrom || !c.validUntil || c.validFrom <= c.validUntil);
export const CreatePaymentConditionSchema = z
  .object(ConditionFields)
  .strict()
  .refine(rangeOk, { message: 'invalid_range', path: ['installmentsTo'] });
export const UpdatePaymentConditionSchema = z
  .object({
    ...ConditionFields,
    isActive: z.boolean().default(true),
    version: z.number().int().positive(),
  })
  .strict()
  .refine(rangeOk, { message: 'invalid_range', path: ['installmentsTo'] });

export const PaymentProviderSchema = z.object({
  id: Id,
  name: z.string(),
  kind: PaymentProviderKind,
  methods: z.array(PaymentMethod),
  defaultFor: z.array(PaymentMethod),
  integration: PaymentIntegration,
  /** Las credenciales nunca se devuelven: sólo si hay guardadas. */
  hasCredentials: z.boolean(),
  /** Cuenta financiera donde suele acreditar. */
  account: z.object({ id: Id, name: z.string() }).nullable(),
  isActive: z.boolean(),
  conditions: z.array(PaymentConditionSchema),
  version: z.number().int(),
});
const ProviderFields = {
  name: z.string().trim().min(1).max(120),
  kind: PaymentProviderKind,
  methods: z
    .array(PaymentMethod.exclude(['cash']))
    .min(1)
    .max(7),
  defaultFor: z
    .array(PaymentMethod.exclude(['cash']))
    .max(7)
    .default([]),
  integration: PaymentIntegration.default('manual'),
  accountId: Id.nullable().default(null),
};
const defaultsOk = (p: { methods?: string[]; defaultFor?: string[] }) =>
  !p.defaultFor || !p.methods || p.defaultFor.every((m) => p.methods!.includes(m));
export const CreatePaymentProviderSchema = z
  .object({ ...ProviderFields, credentials: z.string().max(4000).nullable().default(null) })
  .strict()
  .refine(defaultsOk, { message: 'invalid_option', path: ['defaultFor'] });
export const UpdatePaymentProviderSchema = z
  .object({
    ...ProviderFields,
    /** undefined: no cambia; null: las borra; texto: las reemplaza. */
    credentials: z.string().max(4000).nullable().optional(),
    isActive: z.boolean().default(true),
    version: z.number().int().positive(),
  })
  .strict()
  .refine(defaultsOk, { message: 'invalid_option', path: ['defaultFor'] });
/** Lo que necesita el punto de venta para elegir proveedor. */
export const PaymentProviderOptionSchema = z.object({
  id: Id,
  name: z.string(),
  methods: z.array(PaymentMethod),
  defaultFor: z.array(PaymentMethod),
});

// ── Liquidaciones y conciliación ──────────────────────────────────────────────

export const SettlementStatus = z.enum(['open', 'partially_credited', 'credited', 'cancelled']);
export const SettlementDifferenceStatus = z.enum(['none', 'pending', 'resolved']);
export const SettlementLineMatch = z.enum(['ok', 'amount_difference', 'unmatched', 'missing']);
export type SettlementStatus = z.infer<typeof SettlementStatus>;
export type SettlementDifferenceStatus = z.infer<typeof SettlementDifferenceStatus>;
export type SettlementLineMatch = z.infer<typeof SettlementLineMatch>;

export const SettlementLineSchema = z.object({
  id: Id,
  payment: z
    .object({
      id: Id,
      number: z.string(),
      direction: PaymentDirection,
      method: PaymentMethod,
      amount: z.string(),
      createdAt: z.string(),
    })
    .nullable(),
  reference: z.string().nullable(),
  occurredOn: Day.nullable(),
  gross: z.string(),
  fee: z.string(),
  net: z.string(),
  expectedNet: z.string().nullable(),
  match: SettlementLineMatch,
});
export const SettlementCreditSchema = z.object({
  id: Id,
  account: z.object({ id: Id, name: z.string() }).nullable(),
  creditedOn: Day,
  amount: z.string(),
  reference: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
});
export const SettlementSchema = z.object({
  id: Id,
  number: z.string(),
  provider: Ref,
  reference: z.string().nullable(),
  source: z.enum(['manual', 'import']),
  currency: z.string(),
  settledOn: Day,
  gross: z.string(),
  fees: z.string(),
  financialCosts: z.string(),
  withholdings: z.string(),
  adjustments: z.string(),
  /** Neto informado por el proveedor. */
  net: z.string(),
  /** Neto esperado según las transacciones conciliadas. */
  expectedNet: z.string(),
  difference: z.string(),
  creditedAmount: z.string(),
  pendingCredit: z.string(),
  status: SettlementStatus,
  differenceStatus: SettlementDifferenceStatus,
  differenceNote: z.string().nullable(),
  note: z.string().nullable(),
  /** Filas sin transacción o con importe distinto. */
  issues: z.number().int(),
  lines: z.array(SettlementLineSchema),
  credits: z.array(SettlementCreditSchema),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  cancelledAt: z.string().nullable(),
  can: z.object({ credit: z.boolean(), resolve: z.boolean(), cancel: z.boolean() }),
  version: z.number().int(),
});
export const SettlementRowSchema = SettlementSchema.omit({ lines: true, credits: true });
export const SettlementPageSchema = pageSchema(SettlementRowSchema);
export const SettlementQuerySchema = z
  .object({
    providerId: Id.optional(),
    status: SettlementStatus.optional(),
    differenceStatus: SettlementDifferenceStatus.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
const SettlementHeader = {
  providerId: Id,
  currency: z.string().regex(/^[A-Z]{3}$/, 'invalid_option'),
  reference: z.string().trim().max(100).nullable().default(null),
  settledOn: Day,
  financialCosts: MoneySchema.default('0'),
  withholdings: MoneySchema.default('0'),
  /** Ajustes del proveedor (con signo: contracargos, bonificaciones). */
  adjustments: SignedMoney.default('0'),
  note: z.string().trim().max(500).nullable().default(null),
};
/** Conciliación manual: se eligen las transacciones confirmadas que incluye la liquidación. */
export const CreateSettlementSchema = z
  .object({
    ...SettlementHeader,
    paymentIds: z.array(Id).min(1).max(1000),
    fees: MoneySchema.default('0'),
  })
  .strict()
  .refine((v) => new Set(v.paymentIds).size === v.paymentIds.length, {
    message: 'duplicated',
    path: ['paymentIds'],
  });
/** Conciliación importada: filas del resumen del proveedor (CSV ya interpretado). */
export const ImportSettlementSchema = z
  .object({
    ...SettlementHeader,
    rows: z
      .array(
        z
          .object({
            reference: z.string().trim().max(100).nullable().default(null),
            date: Day.nullable().default(null),
            gross: SignedMoney,
            fee: MoneySchema.default('0'),
            net: SignedMoney,
          })
          .strict(),
      )
      .min(1)
      .max(2000),
  })
  .strict();
export const CreditSettlementSchema = z
  .object({
    /** Cuenta financiera donde entró: genera el movimiento en Finanzas. */
    accountId: Id.nullable().default(null),
    creditedOn: Day,
    amount: MoneySchema.refine((v) => Number(v) > 0, 'invalid_money'),
    reference: z.string().trim().max(100).nullable().default(null),
    note: z.string().trim().max(300).nullable().default(null),
    version: z.number().int().positive(),
  })
  .strict();
export const ResolveSettlementSchema = z
  .object({ note: z.string().trim().min(1).max(500), version: z.number().int().positive() })
  .strict();
export const CancelSettlementSchema = z
  .object({ reason: z.string().trim().min(1).max(300), version: z.number().int().positive() })
  .strict();

// ── Reembolsos y contracargos ─────────────────────────────────────────────────

export const PaymentReversalKind = z.enum(['refund', 'chargeback']);
export const PaymentReversalStatus = z.enum(['done', 'open', 'won', 'lost']);
export type PaymentReversalKind = z.infer<typeof PaymentReversalKind>;
export type PaymentReversalStatus = z.infer<typeof PaymentReversalStatus>;

export const PaymentReversalSchema = z.object({
  id: Id,
  number: z.string(),
  kind: PaymentReversalKind,
  status: PaymentReversalStatus,
  payment: z.object({
    id: Id,
    number: z.string(),
    method: PaymentMethod,
    amount: z.string(),
    source: z.object({ type: z.string(), id: Id, number: z.string().nullable() }),
  }),
  currency: z.string(),
  amount: z.string(),
  reason: z.string(),
  refundPayment: z.object({ id: Id, number: z.string() }).nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  decidedAt: z.string().nullable(),
  decidedBy: MemberRefSchema.nullable(),
  decisionNote: z.string().nullable(),
  can: z.object({ resolve: z.boolean() }),
  version: z.number().int(),
});
export const PaymentReversalPageSchema = pageSchema(PaymentReversalSchema);
export const PaymentReversalQuerySchema = z
  .object({
    kind: PaymentReversalKind.optional(),
    status: PaymentReversalStatus.optional(),
    paymentId: Id.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
/** Reembolso de un pago confirmado (total o parcial) por el mismo medio. */
export const RefundPaymentSchema = z
  .object({
    amount: MoneySchema.refine((v) => Number(v) > 0, 'invalid_money'),
    reason: z.string().trim().min(1).max(300),
    reference: z.string().trim().max(100).nullable().default(null),
    /** Efectivo: caja con turno abierto de donde sale el dinero. */
    registerId: Id.nullable().default(null),
    version: z.number().int().positive(),
  })
  .strict();
export const ChargebackSchema = z
  .object({
    amount: MoneySchema.refine((v) => Number(v) > 0, 'invalid_money'),
    reason: z.string().trim().min(1).max(300),
    version: z.number().int().positive(),
  })
  .strict();
export const ResolveChargebackSchema = z
  .object({
    outcome: z.enum(['won', 'lost']),
    note: z.string().trim().max(300).nullable().default(null),
    version: z.number().int().positive(),
  })
  .strict();

export type PaymentInput = z.infer<typeof PaymentInputSchema>;
export type PaymentConditionDto = z.infer<typeof PaymentConditionSchema>;
export type CreatePaymentCondition = z.infer<typeof CreatePaymentConditionSchema>;
export type UpdatePaymentCondition = z.infer<typeof UpdatePaymentConditionSchema>;
export type PaymentProviderDto = z.infer<typeof PaymentProviderSchema>;
export type CreatePaymentProvider = z.infer<typeof CreatePaymentProviderSchema>;
export type UpdatePaymentProvider = z.infer<typeof UpdatePaymentProviderSchema>;
export type PaymentProviderOption = z.infer<typeof PaymentProviderOptionSchema>;
export type SettlementLineDto = z.infer<typeof SettlementLineSchema>;
export type SettlementCreditDto = z.infer<typeof SettlementCreditSchema>;
export type SettlementDto = z.infer<typeof SettlementSchema>;
export type SettlementRow = z.infer<typeof SettlementRowSchema>;
export type SettlementPage = z.infer<typeof SettlementPageSchema>;
export type SettlementQuery = z.infer<typeof SettlementQuerySchema>;
export type CreateSettlement = z.infer<typeof CreateSettlementSchema>;
export type ImportSettlement = z.infer<typeof ImportSettlementSchema>;
export type CreditSettlement = z.infer<typeof CreditSettlementSchema>;
export type ResolveSettlement = z.infer<typeof ResolveSettlementSchema>;
export type CancelSettlement = z.infer<typeof CancelSettlementSchema>;
export type PaymentReversalDto = z.infer<typeof PaymentReversalSchema>;
export type PaymentReversalPage = z.infer<typeof PaymentReversalPageSchema>;
export type PaymentReversalQuery = z.infer<typeof PaymentReversalQuerySchema>;
export type RefundPayment = z.infer<typeof RefundPaymentSchema>;
export type Chargeback = z.infer<typeof ChargebackSchema>;
export type ResolveChargeback = z.infer<typeof ResolveChargebackSchema>;
export type PaymentDto = z.infer<typeof PaymentSchema>;
export type PaymentPage = z.infer<typeof PaymentPageSchema>;
export type PaymentQuery = z.infer<typeof PaymentQuerySchema>;
export type DecidePayment = z.infer<typeof DecidePaymentSchema>;
