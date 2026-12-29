import { z } from 'zod';
import { MemberRefSchema } from './audit';
import { pageSchema } from './pagination';

/**
 * Inventario (02 §3, Etapa 3). El stock se lleva por variante en su unidad base; las cantidades
 * que se escriben en una presentación se convierten con su equivalencia vigente y la operación la
 * conserva (P04). Cantidades y equivalencias viajan como texto decimal.
 */
const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Ref = z.object({ id: Id, name: z.string() });
const NumberRef = z.object({ id: Id, number: z.string() });

/** Cantidad positiva con hasta 4 decimales. */
export const StockQuantitySchema = z
  .string()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'invalid_quantity')
  .refine((v) => Number(v) > 0, 'invalid_quantity');
/** Cantidad con signo (ajustes): distinta de cero. */
export const SignedQuantitySchema = z
  .string()
  .regex(/^-?\d{1,14}(\.\d{1,4})?$/, 'invalid_quantity')
  .refine((v) => Number(v) !== 0, 'invalid_quantity');
/** Cantidad contada: cero o más. */
export const CountedQuantitySchema = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/, 'invalid_quantity');

export const StockStatus = z.enum(['sellable', 'quarantine', 'damaged']);
export const StockOperationKind = z.enum([
  'receipt',
  'issue',
  'adjustment',
  'count',
  'reclassify',
  'transfer_out',
  'transfer_in',
  'return_in',
  'reversal',
  /** Devolución a proveedor (Compras). */
  'return_out',
  /** Entrega de una venta (Ventas). */
  'sale',
]);
export const StockOperationStatus = z.enum(['pending_approval', 'posted', 'rejected', 'reversed']);
export const StockReservationStatus = z.enum(['active', 'released', 'consumed', 'expired']);
export const StockTransferStatus = z.enum([
  'draft',
  'dispatched',
  'partially_received',
  'received',
  'closed',
  'cancelled',
]);
export const StockCountStatus = z.enum(['open', 'pending_approval', 'posted', 'cancelled']);
export const StockSerialStatus = z.enum(['in_stock', 'in_transit', 'out']);

/** Motivos de las operaciones manuales. */
export const StockReason = z.enum([
  'initial_load',
  'found',
  'correction',
  'internal_use',
  'sample',
  'loss',
  'theft',
  'expired',
  'damage',
  'discard',
  'inspection',
  'relocation',
  'customer_return',
  'other',
]);

export type StockStatus = z.infer<typeof StockStatus>;
export type StockOperationKind = z.infer<typeof StockOperationKind>;
export type StockOperationStatus = z.infer<typeof StockOperationStatus>;
export type StockReservationStatus = z.infer<typeof StockReservationStatus>;
export type StockTransferStatus = z.infer<typeof StockTransferStatus>;
export type StockCountStatus = z.infer<typeof StockCountStatus>;
export type StockSerialStatus = z.infer<typeof StockSerialStatus>;
export type StockReason = z.infer<typeof StockReason>;

/** Artículo de inventario: una variante con su producto. */
export const StockItemSchema = z.object({
  variantId: Id,
  productId: Id,
  productName: z.string(),
  variantLabel: z.string(),
  sku: z.string().nullable(),
  baseUnit: z.string(),
  /** Presentación base (factor 1): la que usan reposición y recuentos para proponer líneas. */
  basePresentationId: Id.nullable(),
  tracksLots: z.boolean(),
  tracksExpiry: z.boolean(),
  tracksSerials: z.boolean(),
});

const SerialNumbers = z
  .array(z.string().trim().min(1).max(80))
  .max(1000)
  .refine((v) => new Set(v.map((x) => x.toLowerCase())).size === v.length, 'duplicated');
const LotInput = z
  .object({ code: z.string().trim().min(1).max(60), expiresOn: Day.nullable().default(null) })
  .strict();

// ── Depósitos visibles para inventario ────────────────────────
export const InventoryWarehouseSchema = z.object({
  id: Id,
  code: z.string(),
  name: z.string(),
  branch: Ref,
  allowsSales: z.boolean(),
  isDefault: z.boolean(),
  isActive: z.boolean(),
  locations: z.array(z.object({ id: Id, code: z.string(), name: z.string().nullable() })),
});

// ── Operaciones ───────────────────────────────────────────────
const Common = {
  warehouseId: Id,
  reason: StockReason.nullable().default(null),
  note: z.string().trim().max(1000).nullable().default(null),
  /** Requiere la excepción `inventory.negative_stock`; queda auditado. */
  allowNegative: z.boolean().default(false),
  /** La generá el cliente al abrir el formulario: reintentar no duplica la operación. */
  idempotencyKey: Id,
};
const LineBase = {
  presentationId: Id,
  locationId: Id.nullable().default(null),
  serials: SerialNumbers.default([]),
};

export const ReceiptLineSchema = z
  .object({
    ...LineBase,
    quantity: StockQuantitySchema,
    lot: LotInput.nullable().default(null),
    status: StockStatus.default('sellable'),
  })
  .strict();
export const IssueLineSchema = z
  .object({
    ...LineBase,
    quantity: StockQuantitySchema,
    /** Sin lote, se toma primero lo que vence antes (FEFO). */
    lotId: Id.nullable().default(null),
    status: StockStatus.default('sellable'),
  })
  .strict();
export const AdjustmentLineSchema = z
  .object({
    ...LineBase,
    /** Positivo suma, negativo resta. */
    quantity: SignedQuantitySchema,
    lotId: Id.nullable().default(null),
    lot: LotInput.nullable().default(null),
    status: StockStatus.default('sellable'),
  })
  .strict();
export const ReclassifyLineSchema = z
  .object({
    ...LineBase,
    quantity: StockQuantitySchema,
    lotId: Id.nullable().default(null),
    fromStatus: StockStatus,
    toStatus: StockStatus,
    /** Cambio de ubicación dentro del depósito. */
    toLocationId: Id.nullable().default(null),
  })
  .strict();
export const ReturnLineSchema = z
  .object({
    ...LineBase,
    quantity: StockQuantitySchema,
    lot: LotInput.nullable().default(null),
    /** La devolución clasifica la mercadería según su estado (02 §3). */
    status: StockStatus,
  })
  .strict();

const lines = <T extends z.ZodTypeAny>(line: T) => z.array(line).min(1).max(200);
export const CreateOperationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('receipt'), ...Common, lines: lines(ReceiptLineSchema) }).strict(),
  z.object({ kind: z.literal('issue'), ...Common, lines: lines(IssueLineSchema) }).strict(),
  z
    .object({ kind: z.literal('adjustment'), ...Common, lines: lines(AdjustmentLineSchema) })
    .strict(),
  z
    .object({ kind: z.literal('reclassify'), ...Common, lines: lines(ReclassifyLineSchema) })
    .strict(),
  z.object({ kind: z.literal('return_in'), ...Common, lines: lines(ReturnLineSchema) }).strict(),
]);
export type CreateOperation = z.infer<typeof CreateOperationSchema>;
export const MANUAL_OPERATION_KINDS = [
  'receipt',
  'issue',
  'adjustment',
  'reclassify',
  'return_in',
] as const;

export const DecideOperationSchema = z
  .object({
    version: z.number().int().positive(),
    note: z.string().trim().max(1000).nullable().default(null),
  })
  .strict();
export const ReverseOperationSchema = z
  .object({
    version: z.number().int().positive(),
    reason: z.string().trim().min(1).max(300),
    idempotencyKey: Id,
  })
  .strict();

export const MovementLineSchema = z.object({
  id: Id,
  item: StockItemSchema,
  warehouse: Ref,
  location: z.object({ id: Id, code: z.string() }).nullable(),
  lot: z.object({ id: Id, code: z.string(), expiresOn: Day.nullable() }).nullable(),
  status: StockStatus,
  /** Unidades base, con signo. */
  quantity: z.string(),
  presentation: z
    .object({
      id: Id,
      name: z.string(),
      quantity: z.string(),
      factor: z.string(),
      factorVersion: z.number().int(),
    })
    .nullable(),
  serials: z.array(z.string()),
});

export const OperationSchema = z.object({
  id: Id,
  number: z.string(),
  kind: StockOperationKind,
  status: StockOperationStatus,
  reason: StockReason.nullable(),
  note: z.string().nullable(),
  warehouse: Ref,
  branch: Ref,
  allowNegative: z.boolean(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  postedAt: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decidedBy: MemberRefSchema.nullable(),
  reversalOf: NumberRef.nullable(),
  reversedBy: NumberRef.nullable(),
  transfer: NumberRef.nullable(),
  count: NumberRef.nullable(),
  /** Documento de otro módulo que la originó (recepción o devolución de compra). */
  source: z.object({ type: z.string(), id: Id, number: z.string().nullable() }).nullable(),
  lines: z.array(MovementLineSchema),
  /** Acciones que puede hacer quien consulta. */
  can: z.object({ approve: z.boolean(), reverse: z.boolean() }),
  version: z.number().int(),
});

export const OperationRowSchema = OperationSchema.omit({ lines: true, can: true }).extend({
  lineCount: z.number().int(),
});
export const OperationPageSchema = pageSchema(OperationRowSchema);
export const OperationQuerySchema = z
  .object({
    warehouseId: Id.optional(),
    kind: StockOperationKind.optional(),
    status: StockOperationStatus.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

/** Libro de movimientos: sólo operaciones confirmadas (y revertidas, que siguen contando). */
export const MovementRowSchema = MovementLineSchema.extend({
  occurredAt: z.string(),
  operation: z.object({
    id: Id,
    number: z.string(),
    kind: StockOperationKind,
    status: StockOperationStatus,
  }),
});
export const MovementPageSchema = pageSchema(MovementRowSchema);
export const MovementQuerySchema = z
  .object({
    warehouseId: Id.optional(),
    variantId: Id.optional(),
    kind: StockOperationKind.optional(),
    from: Day.optional(),
    to: Day.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

// ── Existencias ───────────────────────────────────────────────
export const StockFilter = z.enum([
  'all',
  'with_stock',
  'low',
  'negative',
  'reserved',
  'unavailable',
]);
export const StockQuerySchema = z
  .object({
    warehouseId: Id.optional(),
    q: z.string().trim().max(100).optional(),
    categoryId: Id.optional(),
    filter: StockFilter.default('all'),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

/**
 * Físico = vendible + no disponible. Disponible = vendible − reservado (02 §3).
 * En tránsito: despachado hacia el depósito (o desde él, sin depósito elegido) y aún no recibido.
 */
const Levels = {
  physical: z.string(),
  sellable: z.string(),
  unavailable: z.string(),
  reserved: z.string(),
  available: z.string(),
  inTransit: z.string(),
};
export const StockRowSchema = z.object({
  item: StockItemSchema,
  ...Levels,
  minQuantity: z.string().nullable(),
  targetQuantity: z.string().nullable(),
  low: z.boolean(),
});
export const StockPageSchema = pageSchema(StockRowSchema);

export const StockDetailSchema = z.object({
  item: StockItemSchema,
  warehouses: z.array(
    z.object({
      warehouse: Ref,
      branch: Ref,
      ...Levels,
      quarantine: z.string(),
      damaged: z.string(),
      rule: z.object({ minQuantity: z.string(), targetQuantity: z.string() }).nullable(),
    }),
  ),
  balances: z.array(
    z.object({
      warehouse: Ref,
      location: z.object({ id: Id, code: z.string() }).nullable(),
      lot: z.object({ id: Id, code: z.string(), expiresOn: Day.nullable() }).nullable(),
      status: StockStatus,
      quantity: z.string(),
    }),
  ),
  serials: z.array(
    z.object({ id: Id, serial: z.string(), status: StockSerialStatus, warehouse: Ref.nullable() }),
  ),
  presentations: z.array(
    z.object({ id: Id, name: z.string(), factor: z.string(), isBase: z.boolean() }),
  ),
});

export const LotSchema = z.object({
  id: Id,
  code: z.string(),
  expiresOn: Day.nullable(),
  /** Vendible en el depósito pedido (o en todos). */
  quantity: z.string(),
});

// ── Reservas ──────────────────────────────────────────────────
export const ReservationSchema = z.object({
  id: Id,
  item: StockItemSchema,
  warehouse: Ref,
  branch: Ref,
  quantity: z.string(),
  presentation: z.object({ id: Id, name: z.string(), quantity: z.string() }).nullable(),
  status: StockReservationStatus,
  expiresAt: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  closedAt: z.string().nullable(),
  version: z.number().int(),
});
export const ReservationPageSchema = pageSchema(ReservationSchema);
export const ReservationQuerySchema = z
  .object({
    warehouseId: Id.optional(),
    variantId: Id.optional(),
    status: StockReservationStatus.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export const CreateReservationSchema = z
  .object({
    warehouseId: Id,
    presentationId: Id,
    quantity: StockQuantitySchema,
    /** Por defecto, el vencimiento configurado; null: sin vencimiento. */
    expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
    note: z.string().trim().max(300).nullable().default(null),
    idempotencyKey: Id,
  })
  .strict();
export const ReleaseReservationSchema = z.object({ version: z.number().int().positive() }).strict();

// ── Transferencias ────────────────────────────────────────────
export const TransferLineSchema = z.object({
  id: Id,
  item: StockItemSchema,
  lot: z.object({ id: Id, code: z.string() }).nullable(),
  presentation: z.object({ id: Id, name: z.string(), quantity: z.string() }).nullable(),
  quantity: z.string(),
  dispatchedQuantity: z.string(),
  receivedQuantity: z.string(),
  shortQuantity: z.string(),
  inTransit: z.string(),
  /** Series despachadas que todavía no se recibieron. */
  serialsInTransit: z.array(z.string()),
});
export const TransferSchema = z.object({
  id: Id,
  number: z.string(),
  status: StockTransferStatus,
  origin: Ref.extend({ branch: Ref }),
  destination: Ref.extend({ branch: Ref }),
  note: z.string().nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  dispatchedAt: z.string().nullable(),
  receivedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  lines: z.array(TransferLineSchema),
  operations: z.array(
    z.object({
      id: Id,
      number: z.string(),
      kind: StockOperationKind,
      postedAt: z.string().nullable(),
    }),
  ),
  can: z.object({
    edit: z.boolean(),
    dispatch: z.boolean(),
    receive: z.boolean(),
    close: z.boolean(),
  }),
  version: z.number().int(),
});
export const TransferRowSchema = TransferSchema.omit({
  lines: true,
  operations: true,
  can: true,
}).extend({
  lineCount: z.number().int(),
  inTransit: z.string(),
});
export const TransferPageSchema = pageSchema(TransferRowSchema);
export const TransferQuerySchema = z
  .object({
    status: StockTransferStatus.optional(),
    warehouseId: Id.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
const TransferLineInput = z
  .object({ presentationId: Id, quantity: StockQuantitySchema, lotId: Id.nullable().default(null) })
  .strict();
export const CreateTransferSchema = z
  .object({
    originWarehouseId: Id,
    destinationWarehouseId: Id,
    note: z.string().trim().max(1000).nullable().default(null),
    lines: z.array(TransferLineInput).min(1).max(200),
    idempotencyKey: Id,
  })
  .strict()
  .refine((v) => v.originWarehouseId !== v.destinationWarehouseId, {
    path: ['destinationWarehouseId'],
    params: { code: 'same_warehouse' },
  });
export const UpdateTransferSchema = z
  .object({
    note: z.string().trim().max(1000).nullable().optional(),
    lines: z.array(TransferLineInput).min(1).max(200).optional(),
    version: z.number().int().positive(),
  })
  .strict();
export const DispatchTransferSchema = z
  .object({
    version: z.number().int().positive(),
    /** Series por línea, para los artículos que las llevan. */
    serials: z
      .array(z.object({ lineId: Id, serials: SerialNumbers }).strict())
      .max(200)
      .default([]),
    /** Ubicación de origen por línea, si corresponde. */
    locations: z
      .array(z.object({ lineId: Id, locationId: Id }).strict())
      .max(200)
      .default([]),
    idempotencyKey: Id,
  })
  .strict();
export const ReceiveTransferSchema = z
  .object({
    version: z.number().int().positive(),
    lines: z
      .array(
        z
          .object({
            lineId: Id,
            quantity: StockQuantitySchema,
            status: StockStatus.default('sellable'),
            locationId: Id.nullable().default(null),
            serials: SerialNumbers.default([]),
          })
          .strict(),
      )
      .min(1)
      .max(400),
    idempotencyKey: Id,
  })
  .strict();
export const CloseTransferSchema = z
  .object({
    version: z.number().int().positive(),
    note: z.string().trim().max(1000).nullable().default(null),
  })
  .strict();

// ── Recuentos ─────────────────────────────────────────────────
export const CountLineSchema = z.object({
  id: Id,
  item: StockItemSchema,
  location: z.object({ id: Id, code: z.string() }).nullable(),
  lot: z.object({ id: Id, code: z.string() }).nullable(),
  /** null en recuentos a ciegas abiertos. */
  expectedQuantity: z.string().nullable(),
  countedQuantity: z.string().nullable(),
  difference: z.string().nullable(),
  countedAt: z.string().nullable(),
  countedBy: MemberRefSchema.nullable(),
});
export const CountSchema = z.object({
  id: Id,
  number: z.string(),
  status: StockCountStatus,
  warehouse: Ref,
  branch: Ref,
  blind: z.boolean(),
  category: Ref.nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  submittedAt: z.string().nullable(),
  operation: z
    .object({ id: Id, number: z.string(), status: StockOperationStatus, version: z.number().int() })
    .nullable(),
  lines: z.array(CountLineSchema),
  progress: z.object({ counted: z.number().int(), total: z.number().int() }),
  can: z.object({ count: z.boolean(), approve: z.boolean() }),
  version: z.number().int(),
});
export const CountRowSchema = CountSchema.omit({ lines: true, can: true });
export const CountPageSchema = pageSchema(CountRowSchema);
export const CountQuerySchema = z
  .object({
    status: StockCountStatus.optional(),
    warehouseId: Id.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export const CreateCountSchema = z
  .object({
    warehouseId: Id,
    categoryId: Id.nullable().default(null),
    /** Artículos puntuales; sin ellos, los de la categoría (o todo el depósito) con stock o regla. */
    variantIds: z.array(Id).max(2000).default([]),
    blind: z.boolean().default(false),
    note: z.string().trim().max(1000).nullable().default(null),
  })
  .strict();
export const SetCountLinesSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            /** Línea existente o, para agregar, variante con ubicación y lote opcionales. */
            lineId: Id.optional(),
            variantId: Id.optional(),
            locationId: Id.nullable().default(null),
            lotId: Id.nullable().default(null),
            countedQuantity: CountedQuantitySchema.nullable(),
          })
          .strict()
          .refine((l) => !!l.lineId !== !!l.variantId, { params: { code: 'one_target' } }),
      )
      .min(1)
      .max(500),
  })
  .strict();
export const SubmitCountSchema = z
  .object({
    version: z.number().int().positive(),
    /** Las líneas sin contar se toman como cero. Si no, se ignoran. */
    uncountedAsZero: z.boolean().default(false),
  })
  .strict();

// ── Reposición ────────────────────────────────────────────────
export const ReplenishmentRowSchema = z.object({
  item: StockItemSchema,
  warehouse: Ref,
  ruleId: Id.nullable(),
  minQuantity: z.string().nullable(),
  targetQuantity: z.string().nullable(),
  available: z.string(),
  inTransit: z.string(),
  /** Para llegar al objetivo; editable en la pantalla, no compra nada sola (02 §3). */
  suggested: z.string(),
  version: z.number().int().nullable(),
});
export const ReplenishmentPageSchema = pageSchema(ReplenishmentRowSchema);
export const ReplenishmentQuerySchema = z
  .object({
    warehouseId: Id,
    /** Sólo los que están por debajo del mínimo. */
    onlyBelow: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .default('true'),
    q: z.string().trim().max(100).optional(),
    categoryId: Id.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .strict();
export const SetRulesSchema = z
  .object({
    warehouseId: Id,
    rules: z
      .array(
        z
          .object({
            variantId: Id,
            /** null quita la regla. */
            minQuantity: CountedQuantitySchema.nullable(),
            targetQuantity: CountedQuantitySchema.nullable(),
          })
          .strict()
          .refine(
            (r) =>
              (r.minQuantity === null) === (r.targetQuantity === null) &&
              (r.minQuantity === null || Number(r.targetQuantity) >= Number(r.minQuantity)),
            { path: ['targetQuantity'], params: { code: 'invalid_range' } },
          ),
      )
      .min(1)
      .max(500),
  })
  .strict();

// ── Configuración ─────────────────────────────────────────────
export const InventorySettingsSchema = z.object({
  adjustmentApprovalUnits: z.string(),
  reservationHours: z.number().int().nullable(),
  version: z.number().int(),
});
export const UpdateInventorySettingsSchema = z
  .object({
    adjustmentApprovalUnits: CountedQuantitySchema.optional(),
    reservationHours: z
      .number()
      .int()
      .min(1)
      .max(24 * 90)
      .nullable()
      .optional(),
    version: z.number().int().positive(),
  })
  .strict();

export type StockItem = z.infer<typeof StockItemSchema>;
export type InventoryWarehouse = z.infer<typeof InventoryWarehouseSchema>;
export type ReceiptLine = z.infer<typeof ReceiptLineSchema>;
export type IssueLine = z.infer<typeof IssueLineSchema>;
export type AdjustmentLine = z.infer<typeof AdjustmentLineSchema>;
export type ReclassifyLine = z.infer<typeof ReclassifyLineSchema>;
export type ReturnLine = z.infer<typeof ReturnLineSchema>;
export type DecideOperation = z.infer<typeof DecideOperationSchema>;
export type ReverseOperation = z.infer<typeof ReverseOperationSchema>;
export type MovementLine = z.infer<typeof MovementLineSchema>;
export type OperationDto = z.infer<typeof OperationSchema>;
export type OperationRow = z.infer<typeof OperationRowSchema>;
export type OperationPage = z.infer<typeof OperationPageSchema>;
export type OperationQuery = z.infer<typeof OperationQuerySchema>;
export type MovementRow = z.infer<typeof MovementRowSchema>;
export type MovementPage = z.infer<typeof MovementPageSchema>;
export type MovementQuery = z.infer<typeof MovementQuerySchema>;
export type StockFilter = z.infer<typeof StockFilter>;
export type StockQuery = z.infer<typeof StockQuerySchema>;
export type StockRow = z.infer<typeof StockRowSchema>;
export type StockPage = z.infer<typeof StockPageSchema>;
export type StockDetail = z.infer<typeof StockDetailSchema>;
export type LotDto = z.infer<typeof LotSchema>;
export type ReservationDto = z.infer<typeof ReservationSchema>;
export type ReservationPage = z.infer<typeof ReservationPageSchema>;
export type ReservationQuery = z.infer<typeof ReservationQuerySchema>;
export type CreateReservation = z.infer<typeof CreateReservationSchema>;
export type ReleaseReservation = z.infer<typeof ReleaseReservationSchema>;
export type TransferLineDto = z.infer<typeof TransferLineSchema>;
export type TransferDto = z.infer<typeof TransferSchema>;
export type TransferRow = z.infer<typeof TransferRowSchema>;
export type TransferPage = z.infer<typeof TransferPageSchema>;
export type TransferQuery = z.infer<typeof TransferQuerySchema>;
export type CreateTransfer = z.infer<typeof CreateTransferSchema>;
export type UpdateTransfer = z.infer<typeof UpdateTransferSchema>;
export type DispatchTransfer = z.infer<typeof DispatchTransferSchema>;
export type ReceiveTransfer = z.infer<typeof ReceiveTransferSchema>;
export type CloseTransfer = z.infer<typeof CloseTransferSchema>;
export type CountLineDto = z.infer<typeof CountLineSchema>;
export type CountDto = z.infer<typeof CountSchema>;
export type CountRow = z.infer<typeof CountRowSchema>;
export type CountPage = z.infer<typeof CountPageSchema>;
export type CountQuery = z.infer<typeof CountQuerySchema>;
export type CreateCount = z.infer<typeof CreateCountSchema>;
export type SetCountLines = z.infer<typeof SetCountLinesSchema>;
export type SubmitCount = z.infer<typeof SubmitCountSchema>;
export type ReplenishmentRow = z.infer<typeof ReplenishmentRowSchema>;
export type ReplenishmentPage = z.infer<typeof ReplenishmentPageSchema>;
export type ReplenishmentQuery = z.infer<typeof ReplenishmentQuerySchema>;
export type SetRules = z.infer<typeof SetRulesSchema>;
export type InventorySettingsDto = z.infer<typeof InventorySettingsSchema>;
export type UpdateInventorySettings = z.infer<typeof UpdateInventorySettingsSchema>;

/** Acciones que sólo piden la versión vista (anular un borrador, cancelar un recuento). */
export const VersionOnlySchema = z.object({ version: z.number().int().positive() }).strict();
export type VersionOnly = z.infer<typeof VersionOnlySchema>;
