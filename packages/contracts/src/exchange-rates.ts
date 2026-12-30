import { z } from 'zod';
import { MemberRefSchema } from './audit';
import { pageSchema } from './pagination';
import { ExchangeRateSchema } from './purchasing';

/**
 * Cotizaciones (P07, D108): una por moneda y fecha, en unidades de moneda base por unidad de la
 * moneda. Reglas, iguales a las del CRM (su D09):
 * - sin cotización del día se usa la anterior más reciente;
 * - lo cerrado se convierte con la cotización de su fecha (o la propia del documento) y lo abierto
 *   (saldos) con la vigente;
 * - una cotización manual nunca la reemplaza una automática.
 * Los documentos conservan su propia tasa: la tabla sólo la propone al cargarlos.
 */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid_date');
const Currency = z.string().regex(/^[A-Z]{3}$/, 'invalid_option');
const Note = z.string().trim().max(300).nullable().default(null);

export const ExchangeRateEntrySchema = z.object({
  id: z.string().uuid(),
  currency: z.string(),
  rateDate: Day,
  rate: z.string(),
  /** `manual` o el identificador del proveedor automático. */
  source: z.string(),
  note: z.string().nullable(),
  version: z.number().int(),
  updatedAt: z.string(),
  updatedBy: MemberRefSchema.nullable(),
});
export type ExchangeRateEntry = z.infer<typeof ExchangeRateEntrySchema>;
export const ExchangeRatePageSchema = pageSchema(ExchangeRateEntrySchema);
export type ExchangeRatePage = z.infer<typeof ExchangeRatePageSchema>;

export const ExchangeRateQuerySchema = z
  .object({
    currency: Currency.optional(),
    from: Day.optional(),
    to: Day.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type ExchangeRateQuery = z.infer<typeof ExchangeRateQuerySchema>;

export const CreateExchangeRateSchema = z
  .object({ currency: Currency, rateDate: Day, rate: ExchangeRateSchema, note: Note })
  .strict();
export type CreateExchangeRate = z.infer<typeof CreateExchangeRateSchema>;

export const UpdateExchangeRateSchema = z
  .object({ rate: ExchangeRateSchema, note: Note, version: z.number().int().positive() })
  .strict();
export type UpdateExchangeRate = z.infer<typeof UpdateExchangeRateSchema>;

export const DeleteExchangeRateSchema = z.object({ version: z.number().int().positive() }).strict();

/** Cotización que se propone para un documento o se usa para convertir. */
export const ExchangeRateLookupQuerySchema = z.object({ currency: Currency, on: Day }).strict();
export type ExchangeRateLookupQuery = z.infer<typeof ExchangeRateLookupQuerySchema>;

export const ExchangeRateLookupSchema = z.object({
  currency: z.string(),
  on: Day,
  /** Null si no hay ninguna cotización hasta esa fecha. */
  rate: z.string().nullable(),
  rateDate: Day.nullable(),
  /** La cotización es de un día anterior (no hay del día pedido). */
  estimated: z.boolean(),
});
export type ExchangeRateLookup = z.infer<typeof ExchangeRateLookupSchema>;
