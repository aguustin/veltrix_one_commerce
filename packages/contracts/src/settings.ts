import { z } from 'zod';
import { SupportedLocale } from './me';

// ── Organización ───────────────────────────────────────────────
const Currency = z.string().regex(/^[A-Z]{3}$/);

/** Rubro principal (01 §2, §6). Orienta valores iniciales; no limita funcionalidades. */
export const BusinessType = z.enum([
  'apparel',
  'electronics',
  'hardware',
  'pets',
  'grocery',
  'perfumery',
  'cosmetics',
  'bookstore',
  'home',
  'other',
]);
export type BusinessType = z.infer<typeof BusinessType>;

/** Canales de venta (02 §5). `online` queda para una etapa posterior. */
export const SalesChannel = z.enum(['store', 'whatsapp', 'social', 'phone', 'assisted', 'online']);
export type SalesChannel = z.infer<typeof SalesChannel>;

export const OrganizationSettingsSchema = z.object({
  /** Dato de la plataforma, sólo lectura. */
  name: z.string(),
  baseCurrency: z.string().nullable(),
  /** La moneda base deja de poder cambiarse cuando existen operaciones registradas en ella. */
  baseCurrencyLocked: z.boolean(),
  defaultLocale: SupportedLocale,
  timezone: z.string(),
  fiscalYearStartMonth: z.number().int(),
  /** ISO-8601: 1 = lunes … 7 = domingo. */
  weekStart: z.number().int(),
  businessType: BusinessType.nullable(),
  salesChannels: z.array(SalesChannel),
  /** null mientras no se completó (o se omitió) el onboarding. Nunca bloquea el acceso. */
  onboardingCompletedAt: z.string().nullable(),
  version: z.number().int(),
});

export const UpdateOrganizationSettingsSchema = z
  .object({
    baseCurrency: Currency.optional(),
    defaultLocale: SupportedLocale.optional(),
    timezone: z.string().min(1).max(64).optional(),
    fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
    weekStart: z.number().int().min(1).max(7).optional(),
    businessType: BusinessType.nullable().optional(),
    salesChannels: z.array(SalesChannel).max(6).optional(),
    /** Marca el onboarding como completado u omitido. */
    completeOnboarding: z.literal(true).optional(),
    version: z.number().int().positive(),
  })
  .strict();

export type OrganizationSettings = z.infer<typeof OrganizationSettingsSchema>;

// ── Primeros pasos (onboarding, 01 §6) ─────────────────────────
/** Pasos para empezar a operar. Se calculan con los datos reales; nunca bloquean nada. */
export const SetupStepId = z.enum([
  'organization',
  'branches',
  'catalog',
  'prices',
  'stock',
  'cash',
  'payments',
  'fiscal',
  'team',
  'firstSale',
]);
export type SetupStepId = z.infer<typeof SetupStepId>;

export const SetupProgressSchema = z.object({
  steps: z.array(
    z.object({
      id: SetupStepId,
      done: z.boolean(),
      /** Los opcionales no cuentan para dar por terminados los primeros pasos. */
      required: z.boolean(),
      href: z.string(),
    }),
  ),
  /** Todos los obligatorios hechos. */
  completed: z.boolean(),
});
export type SetupProgress = z.infer<typeof SetupProgressSchema>;
export type UpdateOrganizationSettings = z.infer<typeof UpdateOrganizationSettingsSchema>;
