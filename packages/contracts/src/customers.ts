import { z } from 'zod';
import { MemberRefSchema } from './audit';
import { MoneySchema } from './catalog';
import { pageSchema } from './pagination';
import { PaymentInputSchema } from './payments';
import { PercentSchema, TaxCondition } from './purchasing';

/**
 * Clientes y cuenta corriente (02 §6, Etapa 5). Un cliente es una persona o una empresa; no se
 * elimina: se desactiva o se fusiona con otro (con autorización, conservando el historial). La
 * cuenta corriente se forma con ventas a crédito, cobros, créditos y ajustes autorizados.
 */
const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Ref = z.object({ id: Id, name: z.string() });
const Currency = z.string().regex(/^[A-Z]{3}$/, 'invalid_option');
const OptionalText = (max: number) => z.string().trim().max(max).nullable().default(null);

export const CustomerKind = z.enum(['person', 'company']);
export const CustomerDocType = z.enum(['cuit', 'cuil', 'dni', 'passport', 'other']);
export type CustomerKind = z.infer<typeof CustomerKind>;
export type CustomerDocType = z.infer<typeof CustomerDocType>;

const DocNumber = z
  .string()
  .trim()
  .regex(/^[\dA-Za-z]{5,20}$/, 'invalid_tax_id');

/** Datos de la ficha (`customers.manage`). */
const CustomerFields = {
  kind: CustomerKind.default('person'),
  name: z.string().trim().min(1).max(200),
  tradeName: OptionalText(200),
  code: z
    .string()
    .trim()
    .regex(/^[\w.-]{1,40}$/, 'invalid_code')
    .nullable()
    .default(null),
  docType: CustomerDocType.nullable().default(null),
  docNumber: DocNumber.nullable().default(null),
  taxCondition: TaxCondition.nullable().default(null),
  email: z.string().trim().email('invalid_email').max(200).nullable().default(null),
  phone: OptionalText(40),
  address: OptionalText(300),
  city: OptionalText(120),
  notes: z.string().trim().max(2000).nullable().default(null),
  groupId: Id.nullable().default(null),
  crmContactId: OptionalText(100),
};
/** Condiciones comerciales y de crédito (`customers.credit.manage`). */
const CreditFields = {
  priceListId: Id.nullable().default(null),
  discountPercent: PercentSchema.nullable().default(null),
  creditEnabled: z.boolean().default(false),
  creditLimit: MoneySchema.nullable().default(null),
  creditTermDays: z.number().int().min(0).max(365).default(30),
  blockOnOverdue: z.boolean().default(true),
};
export const CREDIT_FIELDS = Object.keys(CreditFields) as (keyof typeof CreditFields)[];

export const CreateCustomerSchema = z
  .object({ ...CustomerFields, ...CreditFields })
  .strict()
  .refine((c) => (c.docType === null) === (c.docNumber === null), {
    message: 'required',
    path: ['docNumber'],
  });
export const UpdateCustomerSchema = z
  .object({ ...CustomerFields, ...CreditFields })
  .partial()
  .extend({ isActive: z.boolean().optional(), version: z.number().int().positive() })
  .strict();

export const CustomerBalanceSchema = z.object({
  currency: z.string(),
  /** Saldo: positivo, lo que debe; negativo, a favor. */
  balance: z.string(),
  overdue: z.string(),
});

export const CustomerRowSchema = z.object({
  id: Id,
  kind: CustomerKind,
  name: z.string(),
  tradeName: z.string().nullable(),
  code: z.string().nullable(),
  docType: CustomerDocType.nullable(),
  docNumber: z.string().nullable(),
  taxCondition: TaxCondition.nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  group: Ref.nullable(),
  creditEnabled: z.boolean(),
  balances: z.array(CustomerBalanceSchema),
  isActive: z.boolean(),
  mergedInto: Ref.nullable(),
});
export const CustomerSchema = CustomerRowSchema.extend({
  address: z.string().nullable(),
  city: z.string().nullable(),
  notes: z.string().nullable(),
  crmContactId: z.string().nullable(),
  priceList: Ref.nullable(),
  discountPercent: z.string().nullable(),
  creditLimit: z.string().nullable(),
  creditTermDays: z.number().int(),
  blockOnOverdue: z.boolean(),
  /** Crédito disponible en moneda base (límite − saldo); null = sin límite o sin crédito. */
  creditAvailable: z.string().nullable(),
  summary: z.object({
    sales: z.number().int(),
    total: z.string(),
    lastSaleAt: z.string().nullable(),
    openOrders: z.number().int(),
  }),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  updatedAt: z.string(),
  can: z.object({ manage: z.boolean(), credit: z.boolean(), merge: z.boolean() }),
  version: z.number().int(),
});
export const CustomerPageSchema = pageSchema(CustomerRowSchema);
export const CustomerQuerySchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    status: z.enum(['active', 'inactive', 'all']).default('active'),
    groupId: Id.optional(),
    withDebt: z.enum(['true', 'false']).optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
/** Búsqueda rápida (POS, pedidos): por nombre, documento, código, email o teléfono. */
export const CustomerSearchQuerySchema = z
  .object({ q: z.string().trim().min(1).max(200) })
  .strict();

/** Posibles duplicados de una ficha nueva o existente (02 §6: avisar antes de crear). */
export const CustomerDuplicatesQuerySchema = z
  .object({
    name: z.string().trim().max(200).optional(),
    docNumber: z.string().trim().max(20).optional(),
    email: z.string().trim().max(200).optional(),
    phone: z.string().trim().max(40).optional(),
    excludeId: Id.optional(),
  })
  .strict();
export const CustomerDuplicateSchema = z.object({
  id: Id,
  name: z.string(),
  docNumber: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  reasons: z.array(z.enum(['doc', 'email', 'phone', 'name'])),
});
/** Fusiona este cliente en `targetId`: el origen queda inactivo y apunta al destino. */
export const MergeCustomerSchema = z
  .object({
    targetId: Id,
    version: z.number().int().positive(),
    reason: z.string().trim().min(1).max(300),
  })
  .strict();

// ── Grupos ────────────────────────────────────────────────────
export const CustomerGroupSchema = z.object({
  id: Id,
  name: z.string(),
  priceList: Ref.nullable(),
  discountPercent: z.string().nullable(),
  isActive: z.boolean(),
  customerCount: z.number().int(),
  version: z.number().int(),
});
const GroupFields = {
  name: z.string().trim().min(1).max(120),
  priceListId: Id.nullable().default(null),
  discountPercent: PercentSchema.nullable().default(null),
};
export const CreateCustomerGroupSchema = z.object(GroupFields).strict();
export const UpdateCustomerGroupSchema = z
  .object(GroupFields)
  .partial()
  .extend({ isActive: z.boolean().optional(), version: z.number().int().positive() })
  .strict();

// ── Cuenta corriente ──────────────────────────────────────────
export const AccountEntryKind = z.enum(['charge', 'payment', 'credit', 'adjustment']);
export type AccountEntryKind = z.infer<typeof AccountEntryKind>;

export const AccountEntrySchema = z.object({
  id: Id,
  number: z.string(),
  kind: AccountEntryKind,
  side: z.enum(['debit', 'credit']),
  currency: z.string(),
  amount: z.string(),
  openAmount: z.string(),
  issuedOn: Day,
  dueOn: Day.nullable(),
  overdue: z.boolean(),
  description: z.string(),
  source: z.object({ type: z.string(), id: Id, number: z.string().nullable() }).nullable(),
  /** Saldo acumulado después de este movimiento (en su moneda). */
  runningBalance: z.string(),
  allocations: z.array(
    z.object({ entryId: Id, number: z.string(), amount: z.string(), createdAt: z.string() }),
  ),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
});
export const AccountStatementSchema = z.object({
  customer: Ref,
  balances: z.array(CustomerBalanceSchema),
  entries: z.array(AccountEntrySchema),
  can: z.object({ collect: z.boolean(), adjust: z.boolean() }),
});
export const AccountQuerySchema = z
  .object({
    currency: Currency.optional(),
    open: z.enum(['true', 'false']).optional(),
    from: Day.optional(),
    to: Day.optional(),
  })
  .strict();

/** Cobro de cuenta corriente: se imputa a los cargos indicados o a los más antiguos (FIFO). */
export const AccountPaymentSchema = z
  .object({
    currency: Currency,
    payments: z.array(PaymentInputSchema).min(1).max(10),
    allocations: z
      .array(z.object({ entryId: Id, amount: MoneySchema }).strict())
      .max(200)
      .nullable()
      .default(null),
    /** Caja del turno (requerida si hay efectivo). */
    registerId: Id.nullable().default(null),
    /** Sucursal del cobro si no hay caja. */
    branchId: Id.nullable().default(null),
    note: z.string().trim().max(300).nullable().default(null),
    idempotencyKey: z.string().uuid(),
  })
  .strict();
/** Ajuste autorizado (`customers.credit.exception`): aumenta (`debit`) o baja (`credit`) la deuda. */
export const AccountAdjustmentSchema = z
  .object({
    currency: Currency,
    side: z.enum(['debit', 'credit']),
    amount: MoneySchema.refine((v) => Number(v) > 0, 'invalid_money'),
    reason: z.string().trim().min(1).max(300),
    idempotencyKey: z.string().uuid(),
  })
  .strict();
export const AccountPaymentResultSchema = z.object({
  /** Un haber por pago confirmado; las transferencias se acreditan al verificarse. */
  entries: z.array(z.object({ id: Id, number: z.string() })),
  payments: z.array(z.object({ id: Id, number: z.string(), status: z.string() })),
  allocated: z.string(),
  /** Lo que queda a favor del cliente. */
  unallocated: z.string(),
});

export type CreateCustomer = z.infer<typeof CreateCustomerSchema>;
export type UpdateCustomer = z.infer<typeof UpdateCustomerSchema>;
export type CustomerBalance = z.infer<typeof CustomerBalanceSchema>;
export type CustomerRow = z.infer<typeof CustomerRowSchema>;
export type CustomerDto = z.infer<typeof CustomerSchema>;
export type CustomerPage = z.infer<typeof CustomerPageSchema>;
export type CustomerQuery = z.infer<typeof CustomerQuerySchema>;
export type CustomerDuplicatesQuery = z.infer<typeof CustomerDuplicatesQuerySchema>;
export type CustomerDuplicate = z.infer<typeof CustomerDuplicateSchema>;
export type MergeCustomer = z.infer<typeof MergeCustomerSchema>;
export type CustomerGroupDto = z.infer<typeof CustomerGroupSchema>;
export type CreateCustomerGroup = z.infer<typeof CreateCustomerGroupSchema>;
export type UpdateCustomerGroup = z.infer<typeof UpdateCustomerGroupSchema>;
export type AccountEntryDto = z.infer<typeof AccountEntrySchema>;
export type AccountStatement = z.infer<typeof AccountStatementSchema>;
export type AccountQuery = z.infer<typeof AccountQuerySchema>;
export type AccountPayment = z.infer<typeof AccountPaymentSchema>;
export type AccountAdjustment = z.infer<typeof AccountAdjustmentSchema>;
export type AccountPaymentResult = z.infer<typeof AccountPaymentResultSchema>;
