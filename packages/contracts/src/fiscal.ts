import { z } from 'zod';
import { MoneySchema } from './catalog';
import { pageSchema } from './pagination';
import { TaxCondition } from './purchasing';

/**
 * Facturación electrónica con ARCA (P02, Etapa 5). Ventas pide el comprobante por contrato; el
 * adaptador (simulado u oficial: WSAA + WSFEv1) lo autoriza y devuelve el CAE. Si ARCA no responde,
 * el comprobante queda pendiente (contingencia) y se reintenta.
 */
const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Ref = z.object({ id: Id, name: z.string() });

export const FiscalEnvironment = z.enum(['simulated', 'homologation', 'production']);
export const FiscalDocumentKind = z.enum(['invoice', 'credit_note']);
export const FiscalDocumentStatus = z.enum(['pending', 'authorized', 'rejected']);
export type FiscalEnvironment = z.infer<typeof FiscalEnvironment>;
export type FiscalDocumentKind = z.infer<typeof FiscalDocumentKind>;
export type FiscalDocumentStatus = z.infer<typeof FiscalDocumentStatus>;

/** Lo que falta para emitir en el entorno elegido. */
export const FiscalMissing = z.enum([
  'cuit',
  'legal_name',
  'tax_condition',
  'certificate',
  'certificate_expired',
  'point_of_sale',
]);
export type FiscalMissing = z.infer<typeof FiscalMissing>;

export const FiscalPointOfSaleSchema = z.object({
  id: Id,
  branch: Ref,
  number: z.number().int(),
  isActive: z.boolean(),
  version: z.number().int(),
});
export const FiscalSettingsSchema = z.object({
  enabled: z.boolean(),
  environment: FiscalEnvironment,
  cuit: z.string().nullable(),
  legalName: z.string().nullable(),
  taxCondition: TaxCondition.nullable(),
  grossIncome: z.string().nullable(),
  activityStart: Day.nullable(),
  address: z.string().nullable(),
  anonymousLimit: z.string().nullable(),
  certificate: z.object({
    uploaded: z.boolean(),
    subject: z.string().nullable(),
    expiresAt: z.string().nullable(),
  }),
  pointsOfSale: z.array(FiscalPointOfSaleSchema),
  ready: z.boolean(),
  missing: z.array(FiscalMissing),
  version: z.number().int(),
});
export const UpdateFiscalSettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    environment: FiscalEnvironment.optional(),
    cuit: z
      .string()
      .trim()
      .regex(/^\d{11}$/, 'invalid_tax_id')
      .nullable()
      .optional(),
    legalName: z.string().trim().max(200).nullable().optional(),
    /** Emisor: responsable inscripto, monotributo o exento. */
    taxCondition: z.enum(['registered', 'monotax', 'exempt']).nullable().optional(),
    grossIncome: z.string().trim().max(40).nullable().optional(),
    activityStart: Day.nullable().optional(),
    address: z.string().trim().max(300).nullable().optional(),
    anonymousLimit: MoneySchema.nullable().optional(),
    version: z.number().int().positive(),
  })
  .strict();
/** Certificado de ARCA y su clave privada, en PEM. Se guardan cifrados. */
export const UploadCertificateSchema = z
  .object({
    certificate: z.string().trim().min(100).max(20_000),
    privateKey: z.string().trim().min(100).max(20_000),
  })
  .strict();
export const CreatePointOfSaleSchema = z
  .object({ branchId: Id, number: z.number().int().min(1).max(99_999) })
  .strict();
export const UpdatePointOfSaleSchema = z
  .object({ isActive: z.boolean(), version: z.number().int().positive() })
  .strict();

export const FiscalDocumentSchema = z.object({
  id: Id,
  source: z.object({ type: z.string(), id: Id, number: z.string().nullable() }),
  branch: Ref,
  environment: FiscalEnvironment,
  kind: FiscalDocumentKind,
  letter: z.string(),
  typeCode: z.number().int(),
  pointOfSale: z.number().int(),
  number: z.number().int().nullable(),
  status: FiscalDocumentStatus,
  issuedOn: Day,
  receiver: z.object({
    docType: z.number().int(),
    docNumber: z.string(),
    name: z.string().nullable(),
    taxCondition: TaxCondition.nullable(),
  }),
  currency: z.string(),
  netTaxed: z.string(),
  netUntaxed: z.string(),
  exempt: z.string(),
  taxTotal: z.string(),
  total: z.string(),
  taxes: z.array(
    z.object({
      ivaRate: z.string(),
      arcaId: z.number().int(),
      base: z.string(),
      amount: z.string(),
    }),
  ),
  associated: z
    .object({ id: Id, letter: z.string(), pointOfSale: z.number(), number: z.number().nullable() })
    .nullable(),
  cae: z.string().nullable(),
  caeDueOn: Day.nullable(),
  attempts: z.number().int(),
  nextAttemptAt: z.string().nullable(),
  lastError: z.string().nullable(),
  observations: z.array(z.object({ code: z.string(), message: z.string() })),
  authorizedAt: z.string().nullable(),
  createdAt: z.string(),
  can: z.object({ retry: z.boolean() }),
  version: z.number().int(),
});
export const FiscalDocumentPageSchema = pageSchema(FiscalDocumentSchema);
export const FiscalDocumentQuerySchema = z
  .object({
    status: FiscalDocumentStatus.optional(),
    kind: FiscalDocumentKind.optional(),
    branchId: Id.optional(),
    from: Day.optional(),
    to: Day.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export const FiscalTestResultSchema = z.object({
  ok: z.boolean(),
  environment: FiscalEnvironment,
  message: z.string().nullable(),
  /** Último número autorizado por punto de venta y tipo (FECompUltimoAutorizado). */
  lastNumbers: z.array(
    z.object({ pointOfSale: z.number(), typeCode: z.number(), number: z.number() }),
  ),
});

export type FiscalPointOfSaleDto = z.infer<typeof FiscalPointOfSaleSchema>;
export type FiscalSettingsDto = z.infer<typeof FiscalSettingsSchema>;
export type UpdateFiscalSettings = z.infer<typeof UpdateFiscalSettingsSchema>;
export type UploadCertificate = z.infer<typeof UploadCertificateSchema>;
export type CreatePointOfSale = z.infer<typeof CreatePointOfSaleSchema>;
export type UpdatePointOfSale = z.infer<typeof UpdatePointOfSaleSchema>;
export type FiscalDocumentDto = z.infer<typeof FiscalDocumentSchema>;
export type FiscalDocumentPage = z.infer<typeof FiscalDocumentPageSchema>;
export type FiscalDocumentQuery = z.infer<typeof FiscalDocumentQuerySchema>;
export type FiscalTestResult = z.infer<typeof FiscalTestResultSchema>;
