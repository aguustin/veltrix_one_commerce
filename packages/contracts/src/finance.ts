import { z } from 'zod';
import { MemberRefSchema } from './audit';
import { pageSchema } from './pagination';

/**
 * Finanzas (02 §9). Consolida gastos, ingresos, obligaciones, cuentas y movimientos de fondos sin
 * duplicar lo que es de Compras, Caja o Pagos: esos módulos originan obligaciones, gastos y
 * movimientos por contrato y Finanzas es su única dueña. No es un sistema contable.
 */
const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Ref = z.object({ id: Id, name: z.string() });
const Currency = z.string().regex(/^[A-Z]{3}$/, 'invalid_option');
const Money = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/, 'invalid_money');
const Positive = Money.refine((v) => Number(v) > 0, 'invalid_money');
const SignedMoney = z.string().regex(/^-?\d{1,14}(\.\d{1,4})?$/, 'invalid_money');
const Text = (max: number) => z.string().trim().max(max).nullable().default(null);
const Version = z.number().int().positive();
const Cursor = {
  cursor: z.string().max(2000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
};
/** Contraparte: un proveedor registrado o un nombre libre (alquiler, impuestos, servicios). */
export const CounterpartySchema = z.object({
  type: z.enum(['supplier', 'other']),
  id: Id.nullable(),
  name: z.string(),
});
const counterpartyOk = (v: { supplierId?: string | null; counterpartyName?: string | null }) =>
  !!v.supplierId || !!v.counterpartyName;

/** `payable`: se le debe al proveedor. `receivable`: el proveedor nos debe (nota de crédito). */
export const ObligationDirection = z.enum(['payable', 'receivable']);
export const ObligationStatus = z.enum(['open', 'partially_paid', 'paid', 'cancelled']);
export type ObligationDirection = z.infer<typeof ObligationDirection>;
export type ObligationStatus = z.infer<typeof ObligationStatus>;

export const ObligationSchema = z.object({
  id: Id,
  number: z.string(),
  direction: ObligationDirection,
  status: ObligationStatus,
  counterparty: CounterpartySchema,
  branch: Ref.nullable(),
  /** Documento que la originó en su módulo. */
  source: z.object({ type: z.string(), id: Id, number: z.string().nullable() }),
  description: z.string(),
  currency: z.string(),
  amount: z.string(),
  paidAmount: z.string(),
  outstanding: z.string(),
  issuedOn: Day,
  dueOn: Day.nullable(),
  overdue: z.boolean(),
  createdAt: z.string(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  can: z.object({ pay: z.boolean(), cancel: z.boolean() }),
  version: z.number().int(),
});
export const ObligationPageSchema = pageSchema(ObligationSchema);
/** Detalle: con lo imputado por pagos y compensaciones. */
export const ObligationDetailSchema = ObligationSchema.extend({
  allocations: z.array(
    z.object({
      id: Id,
      amount: z.string(),
      createdAt: z.string(),
      payment: z.object({
        id: Id,
        number: z.string(),
        method: z.enum(['account', 'cash', 'compensation']),
        status: z.enum(['recorded', 'cancelled']),
        occurredOn: Day,
      }),
    }),
  ),
});
/** Obligación manual (alquiler, impuestos, servicios, préstamos). */
export const CreateObligationSchema = z
  .object({
    direction: ObligationDirection,
    supplierId: Id.nullable().default(null),
    counterpartyName: Text(120),
    branchId: Id.nullable().default(null),
    description: z.string().trim().min(1).max(300),
    currency: Currency,
    amount: Positive,
    issuedOn: Day,
    dueOn: Day.nullable().default(null),
  })
  .strict()
  .refine(counterpartyOk, { message: 'required', path: ['counterpartyName'] })
  .refine((v) => !v.dueOn || v.dueOn >= v.issuedOn, { message: 'invalid_range', path: ['dueOn'] });
/** Sólo las manuales y sin imputaciones; las demás se anulan desde su documento. */
export const CancelObligationSchema = z
  .object({ reason: z.string().trim().min(1).max(300), version: Version })
  .strict();
export const ObligationQuerySchema = z
  .object({
    direction: ObligationDirection.optional(),
    status: ObligationStatus.optional(),
    supplierId: Id.optional(),
    currency: Currency.optional(),
    /** Sólo las vencidas con saldo. */
    overdue: z.enum(['true', 'false']).optional(),
    /** Sólo las que tienen saldo (abiertas o pagadas en parte). */
    outstanding: z.enum(['true', 'false']).optional(),
    q: z.string().trim().max(100).optional(),
    ...Cursor,
  })
  .strict();

/** Saldo pendiente por moneda (lo que se debe y lo que se tiene a favor). */
export const ObligationSummarySchema = z.object({
  items: z.array(
    z.object({
      currency: z.string(),
      payable: z.string(),
      receivable: z.string(),
      overdue: z.string(),
      dueSoon: z.string(),
    }),
  ),
});

export type ObligationDto = z.infer<typeof ObligationSchema>;
export type ObligationPage = z.infer<typeof ObligationPageSchema>;
export type ObligationQuery = z.infer<typeof ObligationQuerySchema>;
export type ObligationSummary = z.infer<typeof ObligationSummarySchema>;

// ── Gastos ──────────────────────────────────────────────────────────────────────
// Un gasto pagado con efectivo nace en Caja con su movimiento (02 §7). Los demás se registran en
// Finanzas: pagados desde una cuenta (con su movimiento) o a pagar (con su obligación).

export const ExpenseStatus = z.enum(['recorded', 'cancelled']);
export type ExpenseStatus = z.infer<typeof ExpenseStatus>;

export const FinanceCategoryKind = z.enum(['expense', 'income']);
export type FinanceCategoryKind = z.infer<typeof FinanceCategoryKind>;
export const ExpenseCategorySchema = z.object({
  id: Id,
  kind: FinanceCategoryKind,
  name: z.string(),
  isActive: z.boolean(),
  version: z.number().int(),
});
export const CreateExpenseCategorySchema = z
  .object({ name: z.string().trim().min(1).max(120), kind: FinanceCategoryKind.default('expense') })
  .strict();
export const ExpenseCategoryQuerySchema = z
  .object({ kind: FinanceCategoryKind.default('expense') })
  .strict();
export const UpdateExpenseCategorySchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export const ExpenseSchema = z.object({
  id: Id,
  number: z.string(),
  status: ExpenseStatus,
  category: Ref.nullable(),
  branch: Ref.nullable(),
  supplier: Ref.nullable(),
  description: z.string(),
  receipt: z.string().nullable(),
  currency: z.string(),
  amount: z.string(),
  issuedOn: Day,
  /** Cómo se pagó: efectivo de una caja, desde una cuenta o queda a pagar. */
  payment: z.enum(['cash', 'account', 'later']),
  /** Operación asociada: movimiento de caja (con su turno), de cuenta u obligación. */
  source: z
    .object({
      type: z.string(),
      id: Id,
      shift: z.object({ id: Id, number: z.string(), status: z.string() }).nullable(),
      movement: z.object({ id: Id, number: z.string(), account: Ref }).nullable().default(null),
      obligation: z
        .object({ id: Id, number: z.string(), status: ObligationStatus, outstanding: z.string() })
        .nullable()
        .default(null),
    })
    .nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  can: z.object({ cancel: z.boolean() }),
  version: z.number().int(),
});
export const ExpensePageSchema = pageSchema(ExpenseSchema);
export const ExpenseQuerySchema = z
  .object({
    status: ExpenseStatus.optional(),
    categoryId: Id.optional(),
    branchId: Id.optional(),
    payment: z.enum(['cash', 'account', 'later']).optional(),
    from: Day.optional(),
    to: Day.optional(),
    ...Cursor,
  })
  .strict();
/** Gasto registrado en Finanzas (el de efectivo se registra desde Caja). */
export const CreateExpenseSchema = z
  .object({
    description: z.string().trim().min(1).max(300),
    categoryId: Id.nullable().default(null),
    supplierId: Id.nullable().default(null),
    counterpartyName: Text(120),
    branchId: Id.nullable().default(null),
    receipt: Text(100),
    currency: Currency,
    amount: Positive,
    issuedOn: Day,
    payment: z.discriminatedUnion('mode', [
      z.object({ mode: z.literal('account'), accountId: Id, reference: Text(100) }).strict(),
      z.object({ mode: z.literal('later'), dueOn: Day.nullable().default(null) }).strict(),
    ]),
  })
  .strict()
  .refine((v) => v.payment.mode !== 'later' || counterpartyOk(v), {
    message: 'required',
    path: ['counterpartyName'],
  });
/** Anular un gasto revierte su pago: el efectivo vuelve a la caja (turno abierto), el dinero a la
 * cuenta, o se anula su obligación si no tiene pagos. */
export const CancelExpenseSchema = z
  .object({ reason: z.string().trim().min(1).max(300), version: z.number().int().positive() })
  .strict();

export type ExpenseCategoryDto = z.infer<typeof ExpenseCategorySchema>;
export type CreateExpenseCategory = z.infer<typeof CreateExpenseCategorySchema>;
export type UpdateExpenseCategory = z.infer<typeof UpdateExpenseCategorySchema>;
export type ExpenseDto = z.infer<typeof ExpenseSchema>;
export type ExpensePage = z.infer<typeof ExpensePageSchema>;
export type ExpenseQuery = z.infer<typeof ExpenseQuerySchema>;
export type CancelExpense = z.infer<typeof CancelExpenseSchema>;
export type CreateExpense = z.infer<typeof CreateExpenseSchema>;
export type ObligationDetailDto = z.infer<typeof ObligationDetailSchema>;
export type CreateObligation = z.infer<typeof CreateObligationSchema>;
export type CounterpartyDto = z.infer<typeof CounterpartySchema>;

// ── Cuentas y movimientos ─────────────────────────────────────────────────────────
// El saldo de una cuenta surge de sus movimientos; nunca se edita (02 §9). Un movimiento no se
// modifica: se revierte con otro. Sólo cambia su estado de conciliación.

export const FinanceAccountKind = z.enum(['bank', 'wallet', 'other']);
export type FinanceAccountKind = z.infer<typeof FinanceAccountKind>;

export const FinanceAccountSchema = z.object({
  id: Id,
  name: z.string(),
  kind: FinanceAccountKind,
  bankName: z.string().nullable(),
  identifier: z.string().nullable(),
  currency: z.string(),
  branch: Ref.nullable(),
  isActive: z.boolean(),
  /** Suma de todos los movimientos. */
  balance: z.string(),
  /** Suma de los movimientos conciliados. */
  reconciledBalance: z.string(),
  unreconciled: z.number().int(),
  lastMovementOn: Day.nullable(),
  version: z.number().int(),
});
export const FinanceAccountListSchema = z.object({ items: z.array(FinanceAccountSchema) });
/** Para elegir cuenta desde Caja (depósitos) y Pagos (acreditaciones), sin saldos. */
export const FinanceAccountOptionsSchema = z.object({
  items: z.array(
    z.object({ id: Id, name: z.string(), kind: FinanceAccountKind, currency: z.string() }),
  ),
});
export type FinanceAccountOptions = z.infer<typeof FinanceAccountOptionsSchema>;
export const CreateFinanceAccountSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    kind: FinanceAccountKind,
    bankName: Text(120),
    identifier: Text(60),
    currency: Currency,
    branchId: Id.nullable().default(null),
    /** Saldo inicial: se registra como primer movimiento. */
    openingBalance: SignedMoney.default('0'),
    openingOn: Day,
  })
  .strict();
export const UpdateFinanceAccountSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    bankName: Text(120),
    identifier: Text(60),
    branchId: Id.nullable().default(null),
    isActive: z.boolean().default(true),
    version: Version,
  })
  .strict();

export const FinanceMovementKind = z.enum([
  'opening',
  'income',
  'expense',
  'obligation_payment',
  'collection',
  'transfer_out',
  'transfer_in',
  'settlement_credit',
  'cash_deposit',
  'bank_fee',
  'adjustment',
  'reversal',
]);
export type FinanceMovementKind = z.infer<typeof FinanceMovementKind>;
/** Los que se registran a mano (el resto nace de su operación). */
export const ManualFinanceMovementKind = z.enum(['income', 'bank_fee', 'adjustment']);
export type ManualFinanceMovementKind = z.infer<typeof ManualFinanceMovementKind>;

export const FinanceMovementSchema = z.object({
  id: Id,
  number: z.string(),
  account: z.object({ id: Id, name: z.string(), currency: z.string() }),
  kind: FinanceMovementKind,
  currency: z.string(),
  /** Con signo: positivo entra, negativo sale. */
  amount: z.string(),
  occurredOn: Day,
  description: z.string(),
  reference: z.string().nullable(),
  category: Ref.nullable(),
  counterparty: CounterpartySchema.nullable(),
  /** Operación que lo originó en su módulo. */
  source: z.object({ type: z.string(), id: Id, number: z.string().nullable() }).nullable(),
  /** Transferencia: el movimiento de la otra cuenta. */
  pair: z.object({ id: Id, number: z.string(), account: Ref }).nullable(),
  reversalOf: z.object({ id: Id, number: z.string() }).nullable(),
  reversedBy: z.object({ id: Id, number: z.string() }).nullable(),
  reconciled: z.boolean(),
  reconciledAt: z.string().nullable(),
  statement: z.object({ id: Id, number: z.string(), lineId: Id }).nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  can: z.object({ reverse: z.boolean(), reconcile: z.boolean() }),
});
export const FinanceMovementPageSchema = pageSchema(FinanceMovementSchema);
export const FinanceMovementQuerySchema = z
  .object({
    accountId: Id.optional(),
    kind: FinanceMovementKind.optional(),
    categoryId: Id.optional(),
    reconciled: z.enum(['true', 'false']).optional(),
    from: Day.optional(),
    to: Day.optional(),
    q: z.string().trim().max(100).optional(),
    ...Cursor,
  })
  .strict();
/** Ingreso extraordinario, comisión o gasto bancario, o ajuste. */
export const CreateFinanceMovementSchema = z
  .object({
    accountId: Id,
    kind: ManualFinanceMovementKind,
    /** Ingreso y comisión: positivo (la comisión se registra como salida). Ajuste: con signo. */
    amount: SignedMoney.refine((v) => Number(v) !== 0, 'invalid_money'),
    occurredOn: Day,
    description: z.string().trim().min(1).max(300),
    reference: Text(100),
    categoryId: Id.nullable().default(null),
    supplierId: Id.nullable().default(null),
    counterpartyName: Text(120),
    /** Línea de extracto que origina el movimiento (queda conciliado con ella). */
    statementLineId: Id.nullable().default(null),
  })
  .strict()
  .refine((v) => v.kind === 'adjustment' || Number(v.amount) > 0, {
    message: 'invalid_money',
    path: ['amount'],
  });
export const ReverseFinanceMovementSchema = z
  .object({ reason: z.string().trim().min(5).max(300) })
  .strict();
export const ReconcileMovementSchema = z.object({ reconciled: z.boolean() }).strict();
/** Transferencia entre cuentas: dos movimientos relacionados, no ingreso ni gasto. */
export const CreateFinanceTransferSchema = z
  .object({
    fromAccountId: Id,
    toAccountId: Id,
    amount: Positive,
    /** Lo que entra en la cuenta destino si tiene otra moneda (tasa manual, P07). */
    toAmount: Positive.nullable().default(null),
    occurredOn: Day,
    description: Text(300),
    reference: Text(100),
  })
  .strict()
  .refine((v) => v.fromAccountId !== v.toAccountId, {
    message: 'same_account',
    path: ['toAccountId'],
  });

export type FinanceAccountDto = z.infer<typeof FinanceAccountSchema>;
export type FinanceAccountList = z.infer<typeof FinanceAccountListSchema>;
export type CreateFinanceAccount = z.infer<typeof CreateFinanceAccountSchema>;
export type UpdateFinanceAccount = z.infer<typeof UpdateFinanceAccountSchema>;
export type FinanceMovementDto = z.infer<typeof FinanceMovementSchema>;
export type FinanceMovementPage = z.infer<typeof FinanceMovementPageSchema>;
export type FinanceMovementQuery = z.infer<typeof FinanceMovementQuerySchema>;
export type CreateFinanceMovement = z.infer<typeof CreateFinanceMovementSchema>;
export type CreateFinanceTransfer = z.infer<typeof CreateFinanceTransferSchema>;

// ── Pagos de obligaciones ─────────────────────────────────────────────────────────
// Un pago (o cobro) sale de una cuenta o de una caja y se imputa a una o más obligaciones de la
// misma contraparte y moneda. Lo que no se imputa queda como anticipo. La compensación aplica
// notas de crédito (lo que nos deben) contra deudas, sin mover dinero.

export const FinancePaymentMethod = z.enum(['account', 'cash', 'compensation']);
export const FinancePaymentStatus = z.enum(['recorded', 'cancelled']);
export type FinancePaymentMethod = z.infer<typeof FinancePaymentMethod>;
export type FinancePaymentStatus = z.infer<typeof FinancePaymentStatus>;

const Allocations = z
  .array(z.object({ obligationId: Id, amount: Positive }).strict())
  .max(100)
  .refine((v) => new Set(v.map((a) => a.obligationId)).size === v.length, 'duplicated');

export const FinancePaymentSchema = z.object({
  id: Id,
  number: z.string(),
  direction: ObligationDirection,
  method: FinancePaymentMethod,
  status: FinancePaymentStatus,
  counterparty: CounterpartySchema,
  account: Ref.nullable(),
  shift: z.object({ id: Id, number: z.string(), register: Ref }).nullable(),
  movement: z.object({ id: Id, number: z.string() }).nullable(),
  currency: z.string(),
  amount: z.string(),
  appliedAmount: z.string(),
  /** Anticipo: lo que todavía no se imputó. */
  unapplied: z.string(),
  occurredOn: Day,
  reference: z.string().nullable(),
  note: z.string().nullable(),
  allocations: z.array(
    z.object({
      id: Id,
      amount: z.string(),
      createdAt: z.string(),
      obligation: z.object({
        id: Id,
        number: z.string(),
        direction: ObligationDirection,
        description: z.string(),
      }),
    }),
  ),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  can: z.object({ apply: z.boolean(), cancel: z.boolean() }),
  version: z.number().int(),
});
export const FinancePaymentPageSchema = pageSchema(FinancePaymentSchema);
export const FinancePaymentQuerySchema = z
  .object({
    direction: ObligationDirection.optional(),
    method: FinancePaymentMethod.optional(),
    status: FinancePaymentStatus.optional(),
    supplierId: Id.optional(),
    currency: Currency.optional(),
    /** Sólo los que tienen anticipo sin imputar. */
    unapplied: z.enum(['true', 'false']).optional(),
    from: Day.optional(),
    to: Day.optional(),
    ...Cursor,
  })
  .strict();
export const CreateFinancePaymentSchema = z
  .object({
    direction: ObligationDirection,
    supplierId: Id.nullable().default(null),
    counterpartyName: Text(120),
    method: z.enum(['account', 'cash']),
    accountId: Id.nullable().default(null),
    /** Efectivo: caja con turno abierto. */
    registerId: Id.nullable().default(null),
    currency: Currency,
    amount: Positive,
    occurredOn: Day,
    reference: Text(100),
    note: Text(300),
    allocations: Allocations.default([]),
  })
  .strict()
  .refine(counterpartyOk, { message: 'required', path: ['counterpartyName'] })
  .refine((v) => (v.method === 'account' ? !!v.accountId : !!v.registerId), {
    message: 'required',
    path: ['accountId'],
  });
/** Imputa el anticipo de un pago a obligaciones. */
export const ApplyFinancePaymentSchema = z
  .object({ allocations: Allocations.refine((v) => v.length > 0, 'required'), version: Version })
  .strict();
export const CreateCompensationSchema = z
  .object({
    supplierId: Id,
    currency: Currency,
    occurredOn: Day,
    /** Deudas que se cancelan. */
    payables: Allocations.refine((v) => v.length > 0, 'required'),
    /** Notas de crédito u otros saldos a favor que se aplican. */
    receivables: Allocations.refine((v) => v.length > 0, 'required'),
    note: Text(300),
  })
  .strict();
export const CancelFinancePaymentSchema = z
  .object({ reason: z.string().trim().min(5).max(300), version: Version })
  .strict();

export type FinancePaymentDto = z.infer<typeof FinancePaymentSchema>;
export type FinancePaymentPage = z.infer<typeof FinancePaymentPageSchema>;
export type FinancePaymentQuery = z.infer<typeof FinancePaymentQuerySchema>;
export type CreateFinancePayment = z.infer<typeof CreateFinancePaymentSchema>;
export type ApplyFinancePayment = z.infer<typeof ApplyFinancePaymentSchema>;
export type CreateCompensation = z.infer<typeof CreateCompensationSchema>;

// ── Conciliación bancaria ─────────────────────────────────────────────────────────

export const StatementLineStatus = z.enum(['unmatched', 'matched', 'ignored']);
export type StatementLineStatus = z.infer<typeof StatementLineStatus>;

const MovementBrief = z.object({
  id: Id,
  number: z.string(),
  kind: FinanceMovementKind,
  description: z.string(),
  occurredOn: Day,
  amount: z.string(),
  reference: z.string().nullable(),
});
export const StatementLineSchema = z.object({
  id: Id,
  position: z.number().int(),
  occurredOn: Day,
  description: z.string(),
  reference: z.string().nullable(),
  amount: z.string(),
  status: StatementLineStatus,
  movement: MovementBrief.nullable(),
});
export const StatementRowSchema = z.object({
  id: Id,
  number: z.string(),
  account: z.object({ id: Id, name: z.string(), currency: z.string() }),
  reference: z.string().nullable(),
  periodFrom: Day.nullable(),
  periodTo: Day.nullable(),
  closingBalance: z.string().nullable(),
  /** Saldo conciliado de la cuenta al cierre del período (para comparar con el del extracto). */
  reconciledBalance: z.string(),
  counts: z.object({
    total: z.number().int(),
    matched: z.number().int(),
    unmatched: z.number().int(),
    ignored: z.number().int(),
  }),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
});
export const StatementSchema = StatementRowSchema.extend({
  note: z.string().nullable(),
  lines: z.array(StatementLineSchema),
  can: z.object({ reconcile: z.boolean() }),
});
export const StatementPageSchema = pageSchema(StatementRowSchema);
export const StatementQuerySchema = z.object({ accountId: Id.optional(), ...Cursor }).strict();
export const ImportStatementSchema = z
  .object({
    accountId: Id,
    reference: Text(100),
    periodFrom: Day.nullable().default(null),
    periodTo: Day.nullable().default(null),
    closingBalance: SignedMoney.nullable().default(null),
    note: Text(300),
    rows: z
      .array(
        z
          .object({
            date: Day,
            description: z.string().trim().min(1).max(300),
            reference: Text(100),
            amount: SignedMoney.refine((v) => Number(v) !== 0, 'invalid_money'),
          })
          .strict(),
      )
      .min(1)
      .max(2000),
  })
  .strict();
export const MatchStatementLineSchema = z.object({ movementId: Id }).strict();
export const IgnoreStatementLineSchema = z.object({ ignored: z.boolean() }).strict();
export const LineCandidatesSchema = z.object({ items: z.array(MovementBrief) });

export type StatementLineDto = z.infer<typeof StatementLineSchema>;
export type StatementRowDto = z.infer<typeof StatementRowSchema>;
export type StatementDto = z.infer<typeof StatementSchema>;
export type StatementPage = z.infer<typeof StatementPageSchema>;
export type StatementQuery = z.infer<typeof StatementQuerySchema>;
export type ImportStatement = z.infer<typeof ImportStatementSchema>;
export type LineCandidates = z.infer<typeof LineCandidatesSchema>;

// ── Flujo de fondos, alertas y configuración ──────────────────────────────────────

const FlowAmounts = z.object({
  /** Cobros con tarjeta y otros medios pendientes de liquidar, y liquidaciones sin acreditar. */
  settlements: z.string(),
  /** Lo que nos deben en Finanzas (notas de crédito, cobros a terceros). */
  receivables: z.string(),
  /** Cuenta corriente de clientes. */
  customers: z.string(),
  /** Obligaciones a pagar. */
  payables: z.string(),
});
export const CashFlowSchema = z.object({
  today: Day,
  until: Day,
  currencies: z.array(
    z.object({
      currency: z.string(),
      available: z.object({ accounts: z.string(), cash: z.string(), total: z.string() }),
      /** El primero reúne lo vencido (sin fecha de inicio). */
      buckets: z.array(
        FlowAmounts.extend({
          from: Day.nullable(),
          to: Day,
          inflows: z.string(),
          outflows: z.string(),
          net: z.string(),
          /** Disponible proyectado al final del período. */
          projected: z.string(),
        }),
      ),
    }),
  ),
});
export const CashFlowQuerySchema = z
  .object({ days: z.coerce.number().int().min(7).max(180).default(30) })
  .strict();

export const FinanceAlertType = z.enum([
  'payable_overdue',
  'payable_due_soon',
  'receivable_overdue',
  'settlement_late',
  'account_negative',
  'statement_unmatched',
]);
export type FinanceAlertType = z.infer<typeof FinanceAlertType>;
export const FinanceAlertsSchema = z.object({
  dueSoonDays: z.number().int(),
  items: z.array(
    z.object({
      type: FinanceAlertType,
      severity: z.enum(['danger', 'warn', 'info']),
      count: z.number().int(),
      amounts: z.array(z.object({ currency: z.string(), amount: z.string() })),
    }),
  ),
});
export const FinanceSettingsSchema = z.object({
  dueSoonDays: z.number().int(),
  version: z.number().int(),
});
export const UpdateFinanceSettingsSchema = z
  .object({ dueSoonDays: z.number().int().min(0).max(90), version: Version })
  .strict();

export type CashFlowDto = z.infer<typeof CashFlowSchema>;
export type CashFlowQuery = z.infer<typeof CashFlowQuerySchema>;
export type FinanceAlertsDto = z.infer<typeof FinanceAlertsSchema>;
export type FinanceSettingsDto = z.infer<typeof FinanceSettingsSchema>;
export type UpdateFinanceSettings = z.infer<typeof UpdateFinanceSettingsSchema>;
