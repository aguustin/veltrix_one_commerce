import { z } from 'zod';
import { MemberRefSchema } from './audit';
import { MoneySchema } from './catalog';
import { pageSchema } from './pagination';

/**
 * Caja y tesorería (02 §7). Cajas operativas de punto de venta y cajas centrales; turnos con
 * responsable individual; movimientos de efectivo (cobros, ingresos, retiros, gastos, depósitos y
 * entregas entre cajas); arqueos con aprobación de diferencias; cierre con retiro y corrección
 * excepcional y auditada de cierres confirmados. Cada moneda se controla por separado y los
 * medios no efectivo nunca cambian el saldo de la caja.
 */
const Id = z.string().uuid();
const Ref = z.object({ id: Id, name: z.string() });
const Currency = z.string().regex(/^[A-Z]{3}$/, 'invalid_option');
const positive = (v: string) => Number(v) > 0;
const Reason = z.string().trim().min(1).max(300);
const Note = (max: number) => z.string().trim().max(max).nullable().default(null);

export const CashRegisterKind = z.enum(['pos', 'central']);
export type CashRegisterKind = z.infer<typeof CashRegisterKind>;

export const CashRegisterSchema = z.object({
  id: Id,
  code: z.string(),
  name: z.string(),
  kind: CashRegisterKind,
  branch: Ref,
  isActive: z.boolean(),
  /** Turno abierto en esta caja, si hay. */
  openShift: z
    .object({
      id: Id,
      number: z.string(),
      openedAt: z.string(),
      openedBy: MemberRefSchema.nullable(),
    })
    .nullable(),
  version: z.number().int(),
});
export const CreateCashRegisterSchema = z
  .object({
    branchId: Id,
    code: z
      .string()
      .trim()
      .regex(/^[\w.-]{1,20}$/, 'invalid_code'),
    name: z.string().trim().min(1).max(120),
    kind: CashRegisterKind.default('pos'),
  })
  .strict();
export const UpdateCashRegisterSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    kind: CashRegisterKind.optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export const CashShiftStatus = z.enum(['open', 'closed']);
export type CashShiftStatus = z.infer<typeof CashShiftStatus>;
export const CashMovementKind = z.enum([
  'opening',
  'sale',
  'refund',
  'account_payment',
  'income',
  'withdrawal',
  'expense',
  'deposit',
  'transfer_out',
  'transfer_in',
  'adjustment',
  'finance_payment',
]);
export type CashMovementKind = z.infer<typeof CashMovementKind>;
/** Movimientos que una persona registra a mano en un turno abierto. */
export const ManualCashMovementKind = z.enum(['income', 'withdrawal', 'expense', 'deposit']);
export type ManualCashMovementKind = z.infer<typeof ManualCashMovementKind>;
export const CashDifferenceStatus = z.enum(['none', 'pending', 'approved', 'rejected']);
export type CashDifferenceStatus = z.infer<typeof CashDifferenceStatus>;

const AmountByCurrency = z.object({ currency: Currency, amount: MoneySchema }).strict();
const amountsByCurrency = (min: number) =>
  z
    .array(AmountByCurrency)
    .min(min)
    .max(5)
    .refine((v) => new Set(v.map((x) => x.currency)).size === v.length, 'duplicated');

export const OpenShiftSchema = z
  .object({
    registerId: Id,
    /** Efectivo inicial por moneda (puede ser cero). */
    opening: amountsByCurrency(1),
    note: Note(1000),
  })
  .strict();
export const CloseShiftSchema = z
  .object({
    version: z.number().int().positive(),
    /** Efectivo contado por moneda. */
    declared: amountsByCurrency(1),
    /** Lo que se retira al cerrar, por moneda (no puede superar lo contado). */
    withdrawals: amountsByCurrency(0).default([]),
    /** Caja que recibe el retiro (entrega a caja central); null: retiro fuera de la caja. */
    toRegisterId: Id.nullable().default(null),
    /** Explicación obligatoria cuando la diferencia supera la tolerancia. */
    differenceReason: Note(500),
    note: Note(1000),
  })
  .strict();

/** Movimiento manual: ingreso, retiro, gasto pagado en efectivo o depósito bancario. */
export const CreateCashMovementSchema = z
  .object({
    kind: ManualCashMovementKind,
    currency: Currency,
    amount: MoneySchema.refine(positive, 'invalid_money'),
    reason: Reason,
    /** Comprobante, boleta de depósito u otra referencia. */
    reference: z.string().trim().max(100).nullable().default(null),
    /** Sólo para gastos: datos del gasto que se registra en Finanzas. */
    expense: z
      .object({
        categoryId: Id.nullable().default(null),
        supplierId: Id.nullable().default(null),
      })
      .strict()
      .nullable()
      .default(null),
    /** Sólo para depósitos: cuenta financiera donde entra (genera su movimiento en Finanzas). */
    accountId: Id.nullable().default(null),
  })
  .strict();

export const CashBalanceSchema = z.object({
  currency: z.string(),
  opening: z.string(),
  sales: z.string(),
  refunds: z.string(),
  accountPayments: z.string(),
  incomes: z.string(),
  withdrawals: z.string(),
  expenses: z.string(),
  deposits: z.string(),
  transfersIn: z.string(),
  transfersOut: z.string(),
  adjustments: z.string(),
  /** Pagos y cobros de obligaciones de Finanzas en efectivo. */
  financePayments: z.string(),
  /** Lo que debería haber en la caja. */
  expected: z.string(),
  /** Al cerrar: lo contado, la diferencia, lo retirado y lo que quedó. */
  declared: z.string().nullable(),
  difference: z.string().nullable(),
  withdrawn: z.string().nullable(),
  remaining: z.string().nullable(),
  /** Declarado vigente tras correcciones excepcionales del cierre. */
  corrected: z.string().nullable(),
});
export const CashMovementSchema = z.object({
  id: Id,
  kind: CashMovementKind,
  currency: z.string(),
  amount: z.string(),
  source: z.object({ type: z.string(), id: Id, number: z.string().nullable() }).nullable(),
  payment: z.object({ id: Id, number: z.string() }).nullable(),
  note: z.string().nullable(),
  reference: z.string().nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
});

const DiffLine = z.object({
  currency: z.string(),
  expected: z.string(),
  declared: z.string(),
  difference: z.string(),
});

export const CashAuditSchema = z.object({
  id: Id,
  number: z.string(),
  status: CashDifferenceStatus,
  shift: z.object({ id: Id, number: z.string() }),
  register: Ref.extend({ code: z.string() }),
  branch: Ref,
  lines: z.array(DiffLine),
  reason: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  decidedAt: z.string().nullable(),
  decidedBy: MemberRefSchema.nullable(),
  decisionNote: z.string().nullable(),
  can: z.object({ decide: z.boolean() }),
  version: z.number().int(),
});
export const CreateCashAuditSchema = z
  .object({
    counts: amountsByCurrency(1),
    /** Explicación obligatoria cuando la diferencia supera la tolerancia. */
    reason: Note(500),
    note: Note(500),
  })
  .strict();
/** Aprobación o rechazo de una diferencia (arqueo o cierre). */
export const DecideCashDifferenceSchema = z
  .object({
    version: z.number().int().positive(),
    note: Note(500),
  })
  .strict();

export const CashCorrectionSchema = z.object({
  id: Id,
  currency: z.string(),
  previousDeclared: z.string(),
  declared: z.string(),
  reason: z.string(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
});
/** Corrección excepcional de lo declarado en un cierre confirmado. */
export const CorrectClosureSchema = z
  .object({
    currency: Currency,
    declared: MoneySchema,
    reason: z.string().trim().min(5).max(500),
  })
  .strict();

export const CashTransferStatus = z.enum(['in_transit', 'received', 'cancelled']);
export type CashTransferStatus = z.infer<typeof CashTransferStatus>;
const RegisterRef = Ref.extend({ code: z.string(), kind: CashRegisterKind, branch: Ref });
export const CashTransferSchema = z.object({
  id: Id,
  number: z.string(),
  status: CashTransferStatus,
  from: z.object({ register: RegisterRef, shift: z.object({ id: Id, number: z.string() }) }),
  to: z.object({
    register: RegisterRef,
    shift: z.object({ id: Id, number: z.string() }).nullable(),
  }),
  currency: z.string(),
  amount: z.string(),
  note: z.string().nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  receivedAt: z.string().nullable(),
  receivedBy: MemberRefSchema.nullable(),
  cancelledAt: z.string().nullable(),
  cancelledBy: MemberRefSchema.nullable(),
  cancelReason: z.string().nullable(),
  can: z.object({ receive: z.boolean(), cancel: z.boolean() }),
  version: z.number().int(),
});
export const CashTransferPageSchema = pageSchema(CashTransferSchema);
export const CashTransferQuerySchema = z
  .object({
    status: CashTransferStatus.optional(),
    registerId: Id.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export const CreateCashTransferSchema = z
  .object({
    fromShiftId: Id,
    toRegisterId: Id,
    currency: Currency,
    amount: MoneySchema.refine(positive, 'invalid_money'),
    note: Note(300),
  })
  .strict();
export const ReceiveCashTransferSchema = z
  .object({ version: z.number().int().positive() })
  .strict();
export const CancelCashTransferSchema = z
  .object({ version: z.number().int().positive(), reason: Reason })
  .strict();

export const CashShiftSchema = z.object({
  id: Id,
  number: z.string(),
  status: CashShiftStatus,
  register: Ref.extend({ code: z.string(), kind: CashRegisterKind }),
  branch: Ref,
  openedAt: z.string(),
  openedBy: MemberRefSchema.nullable(),
  closedAt: z.string().nullable(),
  closedBy: MemberRefSchema.nullable(),
  note: z.string().nullable(),
  closeNote: z.string().nullable(),
  differenceStatus: CashDifferenceStatus,
  differenceReason: z.string().nullable(),
  differenceDecidedAt: z.string().nullable(),
  differenceDecidedBy: MemberRefSchema.nullable(),
  differenceNote: z.string().nullable(),
  /** Diferencias entre lo que quedó en el turno anterior y lo que se declaró al abrir. */
  openingDifferences: z.array(
    z.object({ currency: z.string(), previous: z.string(), opening: z.string() }),
  ),
  balances: z.array(CashBalanceSchema),
  /** Medios no efectivo cobrados en el turno (informativo: no cambian el saldo de caja). */
  otherMethods: z.array(z.object({ method: z.string(), currency: z.string(), amount: z.string() })),
  movements: z.array(CashMovementSchema),
  audits: z.array(CashAuditSchema),
  transfers: z.array(CashTransferSchema),
  corrections: z.array(CashCorrectionSchema),
  can: z.object({
    close: z.boolean(),
    operate: z.boolean(),
    approve: z.boolean(),
    correct: z.boolean(),
  }),
  version: z.number().int(),
});
export const CashShiftRowSchema = CashShiftSchema.pick({
  id: true,
  number: true,
  status: true,
  register: true,
  branch: true,
  openedAt: true,
  openedBy: true,
  closedAt: true,
  closedBy: true,
  differenceStatus: true,
  balances: true,
});
export const CashShiftPageSchema = pageSchema(CashShiftRowSchema);
export const CashShiftQuerySchema = z
  .object({
    registerId: Id.optional(),
    branchId: Id.optional(),
    status: CashShiftStatus.optional(),
    differenceStatus: CashDifferenceStatus.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

/** Sugerencia para abrir: lo que quedó en la caja al cerrar el turno anterior. */
export const OpeningSuggestionSchema = z.object({
  lastShift: z.object({ id: Id, number: z.string(), closedAt: z.string() }).nullable(),
  amounts: z.array(z.object({ currency: z.string(), amount: z.string() })),
});

export const CashSettingsSchema = z.object({
  /** Diferencia (en valor absoluto, por moneda) que no requiere aprobación. */
  differenceTolerance: z.string(),
  version: z.number().int(),
});
export const UpdateCashSettingsSchema = z
  .object({
    differenceTolerance: MoneySchema,
    version: z.number().int().positive(),
  })
  .strict();

/** Tesorería: saldos de todas las cajas, entregas en tránsito y diferencias por aprobar. */
export const TreasurySchema = z.object({
  registers: z.array(
    z.object({
      register: RegisterRef,
      isActive: z.boolean(),
      openShift: z
        .object({
          id: Id,
          number: z.string(),
          openedAt: z.string(),
          openedBy: MemberRefSchema.nullable(),
        })
        .nullable(),
      /** Turno abierto: esperado; cerrada: lo que quedó en el último cierre. */
      balances: z.array(z.object({ currency: z.string(), amount: z.string() })),
      lastClosedAt: z.string().nullable(),
    }),
  ),
  totals: z.array(z.object({ currency: z.string(), amount: z.string(), inTransit: z.string() })),
  inTransit: z.array(CashTransferSchema),
  pending: z.array(
    z.object({
      type: z.enum(['audit', 'shift']),
      id: Id,
      number: z.string(),
      shiftId: Id,
      register: Ref.extend({ code: z.string() }),
      branch: Ref,
      lines: z.array(DiffLine),
      reason: z.string().nullable(),
      createdAt: z.string(),
      createdBy: MemberRefSchema.nullable(),
      version: z.number().int(),
    }),
  ),
});

export type CashRegisterDto = z.infer<typeof CashRegisterSchema>;
export type CreateCashRegister = z.infer<typeof CreateCashRegisterSchema>;
export type UpdateCashRegister = z.infer<typeof UpdateCashRegisterSchema>;
export type OpenShift = z.infer<typeof OpenShiftSchema>;
export type CloseShift = z.infer<typeof CloseShiftSchema>;
export type CreateCashMovement = z.infer<typeof CreateCashMovementSchema>;
export type CashBalance = z.infer<typeof CashBalanceSchema>;
export type CashMovementDto = z.infer<typeof CashMovementSchema>;
export type CashAuditDto = z.infer<typeof CashAuditSchema>;
export type CreateCashAudit = z.infer<typeof CreateCashAuditSchema>;
export type DecideCashDifference = z.infer<typeof DecideCashDifferenceSchema>;
export type CashCorrectionDto = z.infer<typeof CashCorrectionSchema>;
export type CorrectClosure = z.infer<typeof CorrectClosureSchema>;
export type CashTransferDto = z.infer<typeof CashTransferSchema>;
export type CashTransferPage = z.infer<typeof CashTransferPageSchema>;
export type CashTransferQuery = z.infer<typeof CashTransferQuerySchema>;
export type CreateCashTransfer = z.infer<typeof CreateCashTransferSchema>;
export type ReceiveCashTransfer = z.infer<typeof ReceiveCashTransferSchema>;
export type CancelCashTransfer = z.infer<typeof CancelCashTransferSchema>;
export type CashShiftDto = z.infer<typeof CashShiftSchema>;
export type CashShiftRow = z.infer<typeof CashShiftRowSchema>;
export type CashShiftPage = z.infer<typeof CashShiftPageSchema>;
export type CashShiftQuery = z.infer<typeof CashShiftQuerySchema>;
export type OpeningSuggestion = z.infer<typeof OpeningSuggestionSchema>;
export type CashSettingsDto = z.infer<typeof CashSettingsSchema>;
export type UpdateCashSettings = z.infer<typeof UpdateCashSettingsSchema>;
export type TreasuryDto = z.infer<typeof TreasurySchema>;
