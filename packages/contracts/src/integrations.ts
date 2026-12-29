import { z } from 'zod';
import { MemberRefSchema } from './audit';
import { DomainEventType } from './domain-events';

/**
 * Integración con el ecosistema Veltrix (Etapa 9, 03 §8–14).
 *
 * Son contratos PROPIOS de Commerce (su API de integración y sus eventos publicados), versionados
 * como `v1`. No son contratos de la plataforma: la emisión de credenciales entre servicios (C09) y
 * el transporte de eventos de plataforma (C08) siguen sin validar y van detrás de adaptadores.
 */
const Id = z.string().uuid();
const Currency = z.string().regex(/^[A-Z]{3}$/, 'invalid_option');

export const INTEGRATION_API_VERSION = 'v1';

export const IntegrationProduct = z.enum(['crm', 'projects', 'desk', 'flow', 'other']);
export type IntegrationProduct = z.infer<typeof IntegrationProduct>;

/**
 * Alcances de la API de integración. Son un filtro previo: después se aplica igual el rol de la
 * cuenta técnica del cliente sobre cada registro.
 */
export const IntegrationScope = z.enum([
  'catalog.read',
  /** Cotizar con el motor de precios de Commerce (P06). */
  'prices.read',
  'customers.read',
  /** Crear clientes y vincularlos con registros del otro producto. */
  'customers.write',
  'sales.read',
  /** Preparar borradores de pedido (nunca confirma, cobra ni mueve stock: 03 §9, 02 §12). */
  'sales.drafts',
  'inventory.read',
  /** Sólo eventos de compras: no hay endpoints de escritura. */
  'purchasing.read',
]);
export type IntegrationScope = z.infer<typeof IntegrationScope>;

// ── Eventos publicados (03 §10) ──────────────────────────────────────────────────

/**
 * Catálogo público de eventos `v1` → evento de dominio interno y alcance de lectura que exige.
 * El nombre público es estable aunque cambie el interno.
 */
export const INTEGRATION_EVENTS = {
  'sale.completed': { internal: [DomainEventType.saleConfirmed], scope: 'sales.read' },
  'sale.cancelled': { internal: [DomainEventType.saleCancelled], scope: 'sales.read' },
  'sale.delivered': { internal: [DomainEventType.saleDelivered], scope: 'sales.read' },
  'sale.returned': { internal: [DomainEventType.saleReturned], scope: 'sales.read' },
  'sale.refunded': { internal: [DomainEventType.paymentRefunded], scope: 'sales.read' },
  'customer.created': { internal: [DomainEventType.customerCreated], scope: 'customers.read' },
  'customer.updated': { internal: [DomainEventType.customerUpdated], scope: 'customers.read' },
  'customer.merged': { internal: [DomainEventType.customerMerged], scope: 'customers.read' },
  'inventory.low_stock': { internal: [DomainEventType.inventoryLowStock], scope: 'inventory.read' },
  'purchase.received': { internal: [DomainEventType.purchaseReceived], scope: 'purchasing.read' },
  'catalog.product_changed': {
    internal: [
      DomainEventType.productCreated,
      DomainEventType.productUpdated,
      DomainEventType.productStatusChanged,
      DomainEventType.variantsChanged,
    ],
    scope: 'catalog.read',
  },
  'catalog.prices_changed': {
    internal: [DomainEventType.pricesChanged, DomainEventType.priceListUpdated],
    scope: 'prices.read',
  },
} as const satisfies Record<string, { internal: readonly string[]; scope: IntegrationScope }>;

export type IntegrationEvent = keyof typeof INTEGRATION_EVENTS;
export const IntegrationEventSchema = z.enum(
  Object.keys(INTEGRATION_EVENTS) as [IntegrationEvent, ...IntegrationEvent[]],
);
export const WEBHOOK_PING = 'webhook.ping';
/** Fallas seguidas que desactivan una suscripción. */
export const WEBHOOK_MAX_FAILURES = 15;
export const MAX_WEBHOOKS = 20;
export const MAX_INTEGRATION_CLIENTS = 20;
/** Encabezado con la firma `t=<unix>,v1=<hex hmac-sha256("t.body")>`. */
export const WEBHOOK_SIGNATURE_HEADER = 'veltrix-signature';
/** Encabezado de correlación entre productos (03 §13). */
export const CORRELATION_HEADER = 'x-correlation-id';

/**
 * Sobre de un evento publicado. Lleva sólo datos mínimos (03 §10): el consumidor consulta el
 * resto por la API con sus propios permisos. Debe tolerar duplicados y desorden.
 */
export const IntegrationEnvelopeSchema = z.object({
  id: Id,
  type: z.string(),
  specVersion: z.literal('1'),
  occurredAt: z.string(),
  /** Id global de la organización (opaco, de la plataforma). */
  organizationId: z.string(),
  source: z.literal('commerce'),
  correlationId: z.string().nullable(),
  data: z.object({ object: z.string(), id: z.string() }).catchall(z.unknown()),
});
export type IntegrationEnvelope = z.infer<typeof IntegrationEnvelopeSchema>;

// ── Clientes de integración (Administración) ────────────────────────────────────

const ClientFields = {
  name: z.string().trim().min(1).max(120),
  scopes: z.array(IntegrationScope).min(1).max(20),
  roleId: Id,
};
export const CreateIntegrationClientSchema = z
  .object({
    ...ClientFields,
    product: IntegrationProduct,
    /** `client_id` emitido por la plataforma para ese producto (C09). */
    clientId: z
      .string()
      .trim()
      .regex(/^[\w.:-]{3,200}$/, 'invalid'),
  })
  .strict();
export const UpdateIntegrationClientSchema = z
  .object(ClientFields)
  .partial()
  .extend({ version: z.number().int().positive() })
  .strict();
export type CreateIntegrationClient = z.infer<typeof CreateIntegrationClientSchema>;
export type UpdateIntegrationClient = z.infer<typeof UpdateIntegrationClientSchema>;

export const IntegrationClientSchema = z.object({
  id: Id,
  name: z.string(),
  product: IntegrationProduct,
  clientId: z.string(),
  scopes: z.array(IntegrationScope),
  role: z
    .object({
      id: Id,
      key: z.string(),
      name: z.object({ es: z.string(), en: z.string().optional() }),
    })
    .nullable(),
  status: z.enum(['active', 'revoked']),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  revokedAt: z.string().nullable(),
  webhooks: z.number().int(),
  version: z.number().int(),
});
export type IntegrationClientDto = z.infer<typeof IntegrationClientSchema>;

// ── Webhooks ─────────────────────────────────────────────────────────────────────

export const CreateWebhookSchema = z
  .object({
    clientId: Id,
    url: z.string().trim().url('invalid_url').max(2000),
    description: z.string().trim().max(200).nullable().default(null),
    events: z.array(IntegrationEventSchema).min(1).max(30),
  })
  .strict();
export const UpdateWebhookSchema = z
  .object({
    url: z.string().trim().url('invalid_url').max(2000),
    description: z.string().trim().max(200).nullable(),
    events: z.array(IntegrationEventSchema).min(1).max(30),
    status: z.enum(['active', 'paused']),
  })
  .partial()
  .extend({ version: z.number().int().positive() })
  .strict();
export type CreateWebhook = z.infer<typeof CreateWebhookSchema>;
export type UpdateWebhook = z.infer<typeof UpdateWebhookSchema>;

export const WebhookSchema = z.object({
  id: Id,
  url: z.string(),
  description: z.string().nullable(),
  events: z.array(IntegrationEventSchema),
  client: z.object({ id: Id, name: z.string(), status: z.enum(['active', 'revoked']) }),
  status: z.enum(['active', 'paused', 'disabled']),
  consecutiveFailures: z.number().int(),
  lastDeliveryAt: z.string().nullable(),
  disabledAt: z.string().nullable(),
  secretHint: z.string(),
  createdAt: z.string(),
  version: z.number().int(),
});
export type WebhookDto = z.infer<typeof WebhookSchema>;

export const WebhookDeliverySchema = z.object({
  id: Id,
  eventId: Id,
  eventType: z.string(),
  status: z.enum(['pending', 'succeeded', 'failed']),
  attempts: z.number().int(),
  responseStatus: z.number().int().nullable(),
  error: z.string().nullable(),
  durationMs: z.number().int().nullable(),
  createdAt: z.string(),
  deliveredAt: z.string().nullable(),
  nextAttemptAt: z.string().nullable(),
});
export type WebhookDeliveryDto = z.infer<typeof WebhookDeliverySchema>;

export const WebhookDeliveryQuerySchema = z
  .object({
    status: z.enum(['pending', 'succeeded', 'failed']).optional(),
    cursor: Id.optional(),
  })
  .strict();

/** Reenvía los eventos publicados desde una fecha (recuperación, 03 §14). */
export const ReplayWebhookSchema = z
  .object({ from: z.string().datetime({ offset: true }) })
  .strict();
export type ReplayWebhook = z.infer<typeof ReplayWebhookSchema>;

// ── Consola de eventos (trazabilidad y recuperación) ────────────────────────────

export const EventsConsoleSchema = z.object({
  outbox: z.object({
    pending: z.number().int(),
    oldestPendingAt: z.string().nullable(),
  }),
  /** Consumidores internos que agotaron sus reintentos. */
  failedJobs: z.array(
    z.object({
      jobId: z.string(),
      consumer: z.string(),
      eventId: z.string(),
      eventType: z.string().nullable(),
      error: z.string().nullable(),
      attempts: z.number().int(),
      failedAt: z.string().nullable(),
    }),
  ),
  webhooks: z.object({
    pending: z.number().int(),
    failed: z.number().int(),
    disabled: z.number().int(),
  }),
  /** Eventos recibidos de la plataforma que fallaron (C08). */
  platformEvents: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      receivedAt: z.string(),
      status: z.string(),
      attempts: z.number().int(),
      error: z.string().nullable(),
    }),
  ),
  /** Últimos eventos de dominio, con su correlación. */
  recent: z.array(
    z.object({
      id: Id,
      type: z.string(),
      entityType: z.string(),
      entityId: z.string(),
      occurredAt: z.string(),
      correlationId: z.string().nullable(),
      actorType: z.string(),
      dispatched: z.boolean(),
    }),
  ),
});
export type EventsConsoleDto = z.infer<typeof EventsConsoleSchema>;

export const EventsQuerySchema = z
  .object({ correlationId: z.string().trim().max(100).optional() })
  .strict();

// ── Plan y uso (C04) ─────────────────────────────────────────────────────────────

/** Límites que Commerce sabe aplicar. Si la plataforma no informa uno, no hay límite. */
export const PLAN_LIMITS = ['commerce.seats', 'commerce.branches'] as const;
export type PlanLimit = (typeof PLAN_LIMITS)[number];

export const PlanUsageSchema = z.object({
  plan: z.string().nullable(),
  features: z.array(z.string()),
  syncedAt: z.string().nullable(),
  limits: z.array(
    z.object({
      key: z.string(),
      limit: z.number().nullable(),
      used: z.number().int(),
    }),
  ),
});
export type PlanUsageDto = z.infer<typeof PlanUsageSchema>;

// ── Notificaciones (03 §12) ──────────────────────────────────────────────────────

export const NotificationType = z.enum([
  'obligation_due_soon',
  'obligation_overdue',
  'low_stock',
  'cash_difference_pending',
  'stock_approval_pending',
  'sale_draft_received',
  'webhook_disabled',
  'file_infected',
]);
export type NotificationType = z.infer<typeof NotificationType>;

export const NotificationSchema = z.object({
  id: Id,
  type: NotificationType,
  params: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
  href: z.string().nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});
export type NotificationDto = z.infer<typeof NotificationSchema>;
export const NotificationPageSchema = z.object({
  items: z.array(NotificationSchema),
  unread: z.number().int(),
  nextCursor: z.string().nullable(),
});
export type NotificationPage = z.infer<typeof NotificationPageSchema>;
export const NotificationQuerySchema = z
  .object({
    unread: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    cursor: Id.optional(),
  })
  .strict();
export const MarkNotificationsSchema = z
  .object({ ids: z.array(Id).max(200).optional(), all: z.boolean().optional() })
  .strict()
  .refine((v) => v.all || (v.ids && v.ids.length > 0), { message: 'required', path: ['ids'] });
export type MarkNotifications = z.infer<typeof MarkNotificationsSchema>;

// ── Archivos (03 §11) ────────────────────────────────────────────────────────────

export const FileOwnerType = z.enum(['purchase_invoice', 'expense', 'sale', 'customer', 'product']);
export type FileOwnerType = z.infer<typeof FileOwnerType>;
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
/** Tipos admitidos: comprobantes, imágenes y planillas. Nada ejecutable. */
export const FILE_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/xml',
  'text/xml',
] as const;

export const CreateFileSchema = z
  .object({
    ownerType: FileOwnerType,
    ownerId: Id,
    filename: z
      .string()
      .trim()
      .min(1)
      .max(255)
      // eslint-disable-next-line no-control-regex -- caracteres de control prohibidos en nombres
      .regex(/^[^\\/:*?"<>|\u0000-\u001f]+$/, 'invalid'),
    mimeType: z.enum(FILE_MIME_TYPES, { message: 'invalid_option' }),
    sizeBytes: z.number().int().positive().max(MAX_FILE_BYTES, 'too_big'),
  })
  .strict();
export type CreateFile = z.infer<typeof CreateFileSchema>;

export const FileSchema = z.object({
  id: Id,
  ownerType: FileOwnerType,
  ownerId: Id,
  filename: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  status: z.enum(['pending', 'uploaded', 'clean', 'infected']),
  uploadedBy: MemberRefSchema.nullable(),
  createdAt: z.string(),
  can: z.object({ download: z.boolean(), delete: z.boolean() }),
});
export type FileDto = z.infer<typeof FileSchema>;
export const FileUploadSchema = z.object({
  file: FileSchema,
  upload: z.object({ url: z.string(), headers: z.record(z.string(), z.string()) }),
});
export type FileUpload = z.infer<typeof FileUploadSchema>;
export const FileListQuerySchema = z.object({ ownerType: FileOwnerType, ownerId: Id }).strict();

// ── API de integración v1 (P06 y demás productos) ────────────────────────────────

export const IntegrationProductQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    /** Sólo los modificados desde (ISO 8601), para sincronizar una lista de lectura. */
    updatedSince: z.string().datetime({ offset: true }).optional(),
    cursor: Id.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

export const IntegrationProductSchema = z.object({
  id: Id,
  name: z.string(),
  status: z.string(),
  category: z.string().nullable(),
  brand: z.string().nullable(),
  ivaRate: z.string().nullable(),
  updatedAt: z.string(),
  variants: z.array(
    z.object({
      id: Id,
      label: z.string(),
      sku: z.string().nullable(),
      isActive: z.boolean(),
      presentations: z.array(
        z.object({
          id: Id,
          name: z.string(),
          factor: z.string(),
          barcode: z.string().nullable(),
          sellable: z.boolean(),
        }),
      ),
    }),
  ),
});
export type IntegrationProductDto = z.infer<typeof IntegrationProductSchema>;

const ExternalRef = {
  /** Id del registro en el otro producto (opaco). */
  externalId: z.string().trim().min(1).max(200),
  externalType: z.string().trim().max(40).nullable().default(null),
};

/** Cotización con las reglas de Commerce (listas, prioridades de P03, promociones e IVA). */
export const IntegrationQuoteSchema = z
  .object({
    customerId: Id.nullable().default(null),
    currency: Currency.nullable().default(null),
    /** Depósito para informar disponibilidad; por defecto, el primero habilitado para vender. */
    warehouseId: Id.nullable().default(null),
    lines: z
      .array(
        z
          .object({
            presentationId: Id,
            quantity: z.string().regex(/^\d{1,12}(\.\d{1,4})?$/, 'invalid_quantity'),
          })
          .strict(),
      )
      .min(1)
      .max(300),
  })
  .strict();
export type IntegrationQuote = z.infer<typeof IntegrationQuoteSchema>;

export const IntegrationCustomerSchema = z
  .object({
    ...ExternalRef,
    kind: z.enum(['person', 'company']).default('person'),
    name: z.string().trim().min(1).max(200),
    docType: z.enum(['cuit', 'cuil', 'dni', 'passport', 'other']).nullable().default(null),
    docNumber: z
      .string()
      .trim()
      .regex(/^[\dA-Za-z]{5,20}$/, 'invalid_tax_id')
      .nullable()
      .default(null),
    email: z.string().trim().email('invalid_email').max(200).nullable().default(null),
    phone: z.string().trim().max(40).nullable().default(null),
  })
  .strict();
export type IntegrationCustomer = z.infer<typeof IntegrationCustomerSchema>;

export const LinkCustomerSchema = z.object({ ...ExternalRef, customerId: Id }).strict();
export type LinkCustomer = z.infer<typeof LinkCustomerSchema>;

export const IntegrationCustomerSummarySchema = z.object({
  id: Id,
  name: z.string(),
  kind: z.string(),
  docType: z.string().nullable(),
  docNumber: z.string().nullable(),
  email: z.string().nullable(),
  isActive: z.boolean(),
  links: z.array(z.object({ product: z.string(), externalId: z.string() })),
  /** Resumen de compras de los últimos 12 meses (03 §9: sin detalle de transacciones). */
  purchases: z.array(
    z.object({ currency: z.string(), count: z.number().int(), total: z.string() }),
  ),
  lastPurchaseOn: z.string().nullable(),
});
export type IntegrationCustomerSummary = z.infer<typeof IntegrationCustomerSummarySchema>;

export const IntegrationDraftSchema = z
  .object({
    ...ExternalRef,
    /** Clave del cliente para no duplicar el borrador al reintentar. */
    idempotencyKey: Id,
    label: z.string().trim().max(200).nullable().default(null),
    customerId: Id.nullable().default(null),
    warehouseId: Id.nullable().default(null),
    currency: Currency.nullable().default(null),
    note: z.string().trim().max(1000).nullable().default(null),
    lines: z
      .array(
        z
          .object({
            presentationId: Id,
            quantity: z.string().regex(/^\d{1,12}(\.\d{1,4})?$/, 'invalid_quantity'),
            /** Precio acordado en la propuesta; null = el de Commerce. Se revisa al confirmar. */
            unitPrice: z
              .string()
              .regex(/^\d{1,14}(\.\d{1,4})?$/, 'invalid_money')
              .nullable()
              .default(null),
            discountPercent: z
              .string()
              .regex(/^\d{1,3}(\.\d{1,4})?$/, 'invalid_percent')
              .default('0'),
          })
          .strict(),
      )
      .min(1)
      .max(300),
  })
  .strict();
export type IntegrationDraft = z.infer<typeof IntegrationDraftSchema>;

export const IntegrationSaleSchema = z.object({
  id: Id,
  number: z.string().nullable(),
  orderNumber: z.string().nullable(),
  status: z.string(),
  origin: z.string().nullable(),
  customerId: Id.nullable(),
  currency: z.string(),
  total: z.string(),
  paymentStatus: z.string(),
  deliveryStatus: z.string(),
  createdAt: z.string(),
  confirmedAt: z.string().nullable(),
  links: z.array(z.object({ product: z.string(), externalId: z.string() })),
});
export type IntegrationSaleDto = z.infer<typeof IntegrationSaleSchema>;

export const IntegrationSaleQuerySchema = z
  .object({
    customerId: Id.optional(),
    /** Ventas vinculadas a un registro del producto que consulta. */
    externalId: z.string().trim().max(200).optional(),
    cursor: Id.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
