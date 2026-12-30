import { z } from 'zod';

// Reportes (02 §10). Sólo leen lo que registran los módulos: no son dueños de ninguna operación.
// Cada indicador tiene una definición única (ver doc 08 §26): venta ≠ cobro ≠ acreditación ≠
// facturación. Los importes se informan en una moneda por vez o, con `convert`, todo convertido a la
// moneda base con las cotizaciones (P07, D108).

const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid_date');
const Currency = z.string().regex(/^[A-Z]{3}$/);

export const ReportArea = z.enum([
  'dashboard',
  'sales',
  'products',
  'inventory',
  'purchasing',
  'customers',
  'cash',
  'finance',
]);
export type ReportArea = z.infer<typeof ReportArea>;

/** Alcance mínimo de `reports.view` que necesita cada área. */
export const REPORT_MIN_SCOPE: Record<ReportArea, 'own' | 'branch' | 'org'> = {
  dashboard: 'own',
  sales: 'own',
  products: 'own',
  customers: 'own',
  inventory: 'branch',
  purchasing: 'branch',
  cash: 'branch',
  finance: 'org',
};

export const ReportCompare = z.enum(['none', 'previous', 'year']);
export const ReportGroupBy = z.enum(['day', 'week', 'month']);
export type ReportCompare = z.infer<typeof ReportCompare>;
export type ReportGroupBy = z.infer<typeof ReportGroupBy>;

export const ReportQuerySchema = z
  .object({
    from: Day,
    to: Day,
    branchId: Id.optional(),
    currency: Currency.optional(),
    /** Convertir todo a la moneda base con las cotizaciones (P07). Ignora `currency`. */
    convert: z.enum(['true', 'false']).optional(),
    compare: ReportCompare.default('previous'),
    groupBy: ReportGroupBy.optional(),
    /** Productos: orden del ranking. */
    sort: z.enum(['amount', 'units', 'margin']).default('amount'),
    /** Inventario: depósito y días sin venta para considerar inmovilizado. */
    warehouseId: Id.optional(),
    idleDays: z.coerce.number().int().min(15).max(730).default(90),
  })
  .strict()
  .refine((v) => v.from <= v.to, { message: 'invalid_range', path: ['to'] });
export type ReportQuery = z.infer<typeof ReportQuerySchema>;

export const ExportFormat = z.enum(['csv', 'xlsx', 'pdf']);
export type ExportFormat = z.infer<typeof ExportFormat>;
export const ReportExportQuerySchema = z
  .object({
    from: Day,
    to: Day,
    branchId: Id.optional(),
    currency: Currency.optional(),
    /** Convertir todo a la moneda base con las cotizaciones (P07). Ignora `currency`. */
    convert: z.enum(['true', 'false']).optional(),
    compare: ReportCompare.default('previous'),
    groupBy: ReportGroupBy.optional(),
    sort: z.enum(['amount', 'units', 'margin']).default('amount'),
    warehouseId: Id.optional(),
    idleDays: z.coerce.number().int().min(15).max(730).default(90),
    format: ExportFormat,
  })
  .strict()
  .refine((v) => v.from <= v.to, { message: 'invalid_range', path: ['to'] });
export type ReportExportQuery = z.infer<typeof ReportExportQuerySchema>;

const Ref = z.object({ id: Id, name: z.string() });

/** Valor del período, del período de comparación y su variación (null si no aplica). */
export const KpiSchema = z.object({
  value: z.string(),
  previous: z.string().nullable(),
  /** Variación relativa: 0.12 = +12 %. Null sin comparación o con base cero. */
  change: z.number().nullable(),
});
export type Kpi = z.infer<typeof KpiSchema>;

export const ReportMetaSchema = z.object({
  from: Day,
  to: Day,
  compareFrom: Day.nullable(),
  compareTo: Day.nullable(),
  groupBy: ReportGroupBy,
  currency: z.string().nullable(),
  baseCurrency: z.string().nullable(),
  /** Monedas con operaciones en el período, para elegir. */
  currencies: z.array(z.string()),
  /** Importes convertidos a la moneda base (P07). */
  converted: z.boolean(),
  /**
   * Con conversión: por cada otra moneda del período, desde qué fecha hay cotización (lo anterior
   * no se puede convertir y queda afuera) y la cotización vigente con la que se convierten saldos.
   */
  conversion: z.array(
    z.object({
      currency: z.string(),
      firstRateDate: Day.nullable(),
      rate: z.string().nullable(),
      rateDate: Day.nullable(),
    }),
  ),
  branch: Ref.nullable(),
  /** Alcance efectivo: `own` limita a las ventas propias, `branch` a las sucursales asignadas. */
  scope: z.enum(['own', 'branch', 'org']),
  generatedAt: z.string(),
});
export type ReportMeta = z.infer<typeof ReportMetaSchema>;

const Point = z.object({
  /** Inicio del período (día, lunes de la semana o día 1 del mes). */
  period: Day,
  value: z.string(),
  compare: z.string().nullable(),
});

// ── Ventas ────────────────────────────────────────────────────────────────────────

export const SalesReportSchema = z.object({
  meta: ReportMetaSchema,
  kpis: z.object({
    /** Ventas confirmadas, con impuestos. */
    total: KpiSchema,
    /** Sin impuestos. */
    net: KpiSchema,
    count: KpiSchema,
    averageTicket: KpiSchema,
    units: KpiSchema,
    discounts: KpiSchema,
    returns: KpiSchema,
    /** Total menos devoluciones. */
    netOfReturns: KpiSchema,
  }),
  series: z.array(Point.extend({ count: z.number().int(), returns: z.string() })),
  byBranch: z.array(Ref.extend({ count: z.number().int(), total: z.string(), share: z.number() })),
  byChannel: z.array(
    z.object({
      channel: z.string(),
      count: z.number().int(),
      total: z.string(),
      share: z.number(),
    }),
  ),
  bySeller: z.array(
    z.object({
      id: Id.nullable(),
      name: z.string(),
      count: z.number().int(),
      total: z.string(),
      averageTicket: z.string(),
    }),
  ),
});
export type SalesReport = z.infer<typeof SalesReportSchema>;

// ── Productos ─────────────────────────────────────────────────────────────────────

export const ProductReportRowSchema = z.object({
  variantId: Id,
  productId: Id,
  name: z.string(),
  sku: z.string().nullable(),
  category: z.string().nullable(),
  units: z.string(),
  returnedUnits: z.string(),
  /** Vendido sin impuestos, menos devoluciones. */
  net: z.string(),
  /** Costo de lo vendido con el promedio ponderado (P05). Null si falta costo o es otra moneda. */
  cost: z.string().nullable(),
  margin: z.string().nullable(),
  marginPercent: z.number().nullable(),
  onHand: z.string(),
  /** Días que cubre la existencia al ritmo de venta del período. */
  coverageDays: z.number().nullable(),
});
export const ProductsReportSchema = z.object({
  meta: ReportMetaSchema,
  totals: z.object({
    units: z.string(),
    net: z.string(),
    cost: z.string().nullable(),
    margin: z.string().nullable(),
    marginPercent: z.number().nullable(),
    /** Vendido sin costo conocido (no entra en el margen). */
    netWithoutCost: z.string(),
  }),
  items: z.array(ProductReportRowSchema),
  byCategory: z.array(
    z.object({
      id: Id.nullable(),
      name: z.string(),
      units: z.string(),
      net: z.string(),
      margin: z.string().nullable(),
    }),
  ),
});
export type ProductReportRow = z.infer<typeof ProductReportRowSchema>;
export type ProductsReport = z.infer<typeof ProductsReportSchema>;

// ── Inventario ────────────────────────────────────────────────────────────────────

const StockItem = z.object({
  variantId: Id,
  productId: Id,
  name: z.string(),
  sku: z.string().nullable(),
  onHand: z.string(),
  available: z.string(),
  averageCost: z.string().nullable(),
  value: z.string().nullable(),
});
export const InventoryReportSchema = z.object({
  meta: ReportMetaSchema,
  totals: z.object({
    items: z.number().int(),
    units: z.string(),
    /** Existencia × costo promedio, en moneda base. */
    value: z.string(),
    withoutCost: z.number().int(),
    idleValue: z.string(),
    shortages: z.number().int(),
  }),
  byWarehouse: z.array(Ref.extend({ units: z.string(), value: z.string() })),
  byCategory: z.array(
    z.object({ id: Id.nullable(), name: z.string(), units: z.string(), value: z.string() }),
  ),
  /** Los de mayor valor. */
  top: z.array(StockItem),
  shortages: z.array(
    StockItem.extend({
      warehouse: Ref,
      minQuantity: z.string(),
      targetQuantity: z.string(),
    }),
  ),
  idle: z.array(StockItem.extend({ lastSaleOn: Day.nullable() })),
});
export type InventoryReport = z.infer<typeof InventoryReportSchema>;

// ── Compras ───────────────────────────────────────────────────────────────────────

export const PurchasingReportSchema = z.object({
  meta: ReportMetaSchema,
  kpis: z.object({
    /** Comprobantes de proveedor (las notas de crédito restan), sin impuestos. */
    net: KpiSchema,
    total: KpiSchema,
    invoices: KpiSchema,
    receipts: KpiSchema,
  }),
  series: z.array(Point),
  bySupplier: z.array(
    Ref.extend({ count: z.number().int(), total: z.string(), share: z.number() }),
  ),
  /** Costo unitario en moneda base: primero y último ingreso del período. */
  costChanges: z.array(
    z.object({
      variantId: Id,
      productId: Id,
      name: z.string(),
      sku: z.string().nullable(),
      receipts: z.number().int(),
      firstCost: z.string(),
      lastCost: z.string(),
      change: z.number().nullable(),
    }),
  ),
});
export type PurchasingReport = z.infer<typeof PurchasingReportSchema>;

// ── Clientes ──────────────────────────────────────────────────────────────────────

export const CustomersReportSchema = z.object({
  meta: ReportMetaSchema,
  kpis: z.object({
    /** Clientes identificados con al menos una venta. */
    active: KpiSchema,
    /** Su primera venta fue en el período. */
    new: KpiSchema,
    /** Con dos o más ventas en el período. */
    recurring: KpiSchema,
    /** Ventas por cliente activo. */
    frequency: KpiSchema,
    /** Total vendido por cliente activo. */
    averageValue: KpiSchema,
    /** Parte de las ventas sin cliente identificado. */
    anonymousShare: KpiSchema,
  }),
  top: z.array(Ref.extend({ count: z.number().int(), total: z.string(), lastOn: Day.nullable() })),
  /** Saldo deudor de cuenta corriente; sólo con alcance de toda la organización. */
  debt: z
    .object({
      total: z.string(),
      overdue: z.string(),
      customers: z.array(
        Ref.extend({ balance: z.string(), overdue: z.string(), oldestDueOn: Day.nullable() }),
      ),
    })
    .nullable(),
});
export type CustomersReport = z.infer<typeof CustomersReportSchema>;

// ── Caja y pagos ──────────────────────────────────────────────────────────────────

export const CashReportSchema = z.object({
  meta: ReportMetaSchema,
  cash: z.object({
    byKind: z.array(z.object({ kind: z.string(), count: z.number().int(), amount: z.string() })),
    shifts: z.number().int(),
    withDifference: z.number().int(),
    /** Suma con signo de las diferencias de cierre. */
    difference: z.string(),
    pendingApproval: z.number().int(),
  }),
  payments: z.object({
    /** Cobros confirmados (no reembolsos). */
    total: KpiSchema,
    fees: KpiSchema,
    netExpected: KpiSchema,
    refunds: z.string(),
    byMethod: z.array(
      z.object({
        method: z.string(),
        count: z.number().int(),
        amount: z.string(),
        fees: z.string(),
        net: z.string(),
        share: z.number(),
      }),
    ),
    /** Acreditaciones de liquidaciones en el período (sólo con alcance de toda la organización). */
    credited: z.string().nullable(),
    /** Neto esperado de cobros sin acreditar todavía (ídem). */
    pendingCredit: z.string().nullable(),
  }),
});
export type CashReport = z.infer<typeof CashReportSchema>;

// ── Finanzas ──────────────────────────────────────────────────────────────────────

export const FinanceReportSchema = z.object({
  meta: ReportMetaSchema,
  kpis: z.object({
    expenses: KpiSchema,
    /** Ingresos extraordinarios (no ventas). */
    incomes: KpiSchema,
    /** Pagos de obligaciones registrados en el período. */
    paid: KpiSchema,
  }),
  expensesByCategory: z.array(
    z.object({ id: Id.nullable(), name: z.string(), amount: z.string(), share: z.number() }),
  ),
  incomesByCategory: z.array(
    z.object({ id: Id.nullable(), name: z.string(), amount: z.string(), share: z.number() }),
  ),
  obligations: z.object({
    payable: z.string(),
    payableOverdue: z.string(),
    receivable: z.string(),
    receivableOverdue: z.string(),
  }),
  series: z.array(
    z.object({ period: Day, expenses: z.string(), incomes: z.string(), paid: z.string() }),
  ),
});
export type FinanceReport = z.infer<typeof FinanceReportSchema>;

// ── Dashboard ─────────────────────────────────────────────────────────────────────

export const DashboardWidget = z.enum([
  'sales',
  'tickets',
  'average_ticket',
  'units',
  'collections',
  'margin',
  'stock_value',
  'sales_trend',
  'top_products',
  'payment_methods',
  'alerts',
]);
export type DashboardWidget = z.infer<typeof DashboardWidget>;
export const DEFAULT_DASHBOARD: DashboardWidget[] = [
  'sales',
  'tickets',
  'average_ticket',
  'collections',
  'sales_trend',
  'top_products',
  'payment_methods',
  'alerts',
];

export const DashboardSchema = z.object({
  meta: ReportMetaSchema,
  /** Widgets que puede ver (según el alcance) en el orden elegido. */
  widgets: z.array(DashboardWidget),
  available: z.array(DashboardWidget),
  kpis: z.object({
    sales: KpiSchema,
    tickets: KpiSchema,
    averageTicket: KpiSchema,
    units: KpiSchema,
    collections: KpiSchema.nullable(),
    margin: KpiSchema.nullable(),
    stockValue: z.string().nullable(),
  }),
  series: z.array(Point),
  topProducts: z.array(
    z.object({
      variantId: Id,
      productId: Id,
      name: z.string(),
      units: z.string(),
      net: z.string(),
    }),
  ),
  paymentMethods: z.array(z.object({ method: z.string(), amount: z.string(), share: z.number() })),
  alerts: z.array(
    z.object({
      type: z.enum([
        'low_stock',
        'payable_overdue',
        'receivable_overdue',
        'cash_differences',
        'pending_payments',
        'statement_unmatched',
      ]),
      count: z.number().int(),
      href: z.string(),
    }),
  ),
});
export type DashboardDto = z.infer<typeof DashboardSchema>;

export const UpdateDashboardSchema = z
  .object({ widgets: z.array(DashboardWidget).max(20) })
  .strict()
  .refine((v) => new Set(v.widgets).size === v.widgets.length, 'duplicated');
export type UpdateDashboard = z.infer<typeof UpdateDashboardSchema>;

// ── Integraciones (Administración) ────────────────────────────────────────────────

export const IntegrationStatus = z.enum(['active', 'simulated', 'not_configured', 'planned']);
export const IntegrationsSchema = z.object({
  items: z.array(
    z.object({
      id: z.enum([
        'platform',
        'arca',
        'payment_providers',
        'mail',
        'storage',
        'crm',
        'projects',
        'desk',
        'flow',
      ]),
      status: IntegrationStatus,
      /** Detalle sin secretos (entorno, cantidad de proveedores, etc.). */
      detail: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
      href: z.string().nullable(),
    }),
  ),
});
export type IntegrationsDto = z.infer<typeof IntegrationsSchema>;
