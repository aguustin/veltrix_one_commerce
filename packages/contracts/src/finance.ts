import { z } from 'zod';
import { pageSchema } from './pagination';

/**
 * Finanzas (02 §9). En la Etapa 4 sólo existe la obligación mínima (P01): la crean otros módulos
 * por contrato —hoy Compras, al registrar un comprobante de proveedor— y Finanzas es su única
 * dueña. Los pagos (Etapa 6 en adelante) la cancelan total o parcialmente.
 */
const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Ref = z.object({ id: Id, name: z.string() });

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
  counterparty: z.object({ type: z.literal('supplier'), id: Id, name: z.string() }),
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
  version: z.number().int(),
});
export const ObligationPageSchema = pageSchema(ObligationSchema);
export const ObligationQuerySchema = z
  .object({
    direction: ObligationDirection.optional(),
    status: ObligationStatus.optional(),
    supplierId: Id.optional(),
    /** Sólo las vencidas con saldo. */
    overdue: z.enum(['true', 'false']).optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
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
