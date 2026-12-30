import type {
  CashReport,
  CustomersReport,
  ExportFormat,
  FinanceReport,
  InventoryReport,
  Kpi,
  ProductsReport,
  PurchasingReport,
  ReportArea,
  ReportMeta,
  SalesReport,
} from '@commerce/contracts';
import { messages, type Locale } from '@commerce/i18n';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

type Cell = string | number | null;
export type ColType = 'text' | 'money' | 'qty' | 'int' | 'percent' | 'date';
export interface Sheet {
  title: string;
  columns: { label: string; type: ColType }[];
  rows: Cell[][];
}

export type ExportableArea = Exclude<ReportArea, 'dashboard'>;
export type AreaReport = {
  sales: SalesReport;
  products: ProductsReport;
  inventory: InventoryReport;
  purchasing: PurchasingReport;
  customers: CustomersReport;
  cash: CashReport;
  finance: FinanceReport;
};

/** Traductor mínimo sobre los catálogos compartidos (claves con puntos; sin ICU). */
export function translator(locale: Locale) {
  const root = messages[locale] as unknown as Record<string, unknown>;
  return (key: string, fallback?: string): string => {
    let node: unknown = root;
    for (const part of key.split('.')) {
      if (node && typeof node === 'object' && part in (node as object)) {
        node = (node as Record<string, unknown>)[part];
      } else {
        return fallback ?? key.split('.').at(-1)!;
      }
    }
    return typeof node === 'string' ? node : (fallback ?? key);
  };
}
type T = ReturnType<typeof translator>;

const n = (v: string | null | undefined): number | null =>
  v === null || v === undefined ? null : Number(v);

/** Filas "indicador · período · comparación · variación" de un grupo de KPIs. */
const kpiSheet = (t: T, area: string, kpis: Record<string, Kpi | null>): Sheet => ({
  title: t('reports.sections.summary'),
  columns: [
    { label: t('reports.columns.indicator'), type: 'text' },
    { label: t('reports.columns.value'), type: 'qty' },
    { label: t('reports.columns.previous'), type: 'qty' },
    { label: t('reports.columns.change'), type: 'percent' },
  ],
  rows: Object.entries(kpis)
    .filter((e): e is [string, Kpi] => e[1] !== null)
    .map(([k, v]) => [t(`reports.kpis.${area}.${k}`), n(v.value), n(v.previous), v.change]),
});

const col = (t: T, key: string, type: ColType) => ({ label: t(`reports.columns.${key}`), type });

/** Secciones de cada reporte, listas para escribir en cualquier formato. */
export function sheetsFor<A extends ExportableArea>(area: A, report: AreaReport[A], t: T): Sheet[] {
  switch (area) {
    case 'sales': {
      const r = report as SalesReport;
      return [
        kpiSheet(t, 'sales', r.kpis),
        {
          title: t('reports.sections.series'),
          columns: [
            col(t, 'period', 'date'),
            col(t, 'total', 'money'),
            col(t, 'count', 'int'),
            col(t, 'returns', 'money'),
            col(t, 'compare', 'money'),
          ],
          rows: r.series.map((p) => [p.period, n(p.value), p.count, n(p.returns), n(p.compare)]),
        },
        {
          title: t('reports.sections.byBranch'),
          columns: [
            col(t, 'branch', 'text'),
            col(t, 'count', 'int'),
            col(t, 'total', 'money'),
            col(t, 'share', 'percent'),
          ],
          rows: r.byBranch.map((b) => [b.name, b.count, n(b.total), b.share]),
        },
        {
          title: t('reports.sections.byChannel'),
          columns: [
            col(t, 'channel', 'text'),
            col(t, 'count', 'int'),
            col(t, 'total', 'money'),
            col(t, 'share', 'percent'),
          ],
          rows: r.byChannel.map((c) => [
            t(`organization.channels.${c.channel}`, c.channel),
            c.count,
            n(c.total),
            c.share,
          ]),
        },
        {
          title: t('reports.sections.bySeller'),
          columns: [
            col(t, 'seller', 'text'),
            col(t, 'count', 'int'),
            col(t, 'total', 'money'),
            col(t, 'averageTicket', 'money'),
          ],
          rows: r.bySeller.map((s) => [s.name, s.count, n(s.total), n(s.averageTicket)]),
        },
      ];
    }
    case 'products': {
      const r = report as ProductsReport;
      return [
        {
          title: t('reports.sections.products'),
          columns: [
            col(t, 'product', 'text'),
            col(t, 'sku', 'text'),
            col(t, 'category', 'text'),
            col(t, 'units', 'qty'),
            col(t, 'returnedUnits', 'qty'),
            col(t, 'net', 'money'),
            col(t, 'cost', 'money'),
            col(t, 'margin', 'money'),
            col(t, 'marginPercent', 'percent'),
            col(t, 'onHand', 'qty'),
            col(t, 'coverageDays', 'qty'),
          ],
          rows: r.items.map((x) => [
            x.name,
            x.sku,
            x.category,
            n(x.units),
            n(x.returnedUnits),
            n(x.net),
            n(x.cost),
            n(x.margin),
            x.marginPercent,
            n(x.onHand),
            x.coverageDays,
          ]),
        },
        {
          title: t('reports.sections.byCategory'),
          columns: [
            col(t, 'category', 'text'),
            col(t, 'units', 'qty'),
            col(t, 'net', 'money'),
            col(t, 'margin', 'money'),
          ],
          rows: r.byCategory.map((c) => [c.name, n(c.units), n(c.net), n(c.margin)]),
        },
      ];
    }
    case 'inventory': {
      const r = report as InventoryReport;
      const stock = [
        col(t, 'product', 'text'),
        col(t, 'sku', 'text'),
        col(t, 'onHand', 'qty'),
        col(t, 'available', 'qty'),
        col(t, 'averageCost', 'money'),
        col(t, 'value', 'money'),
      ];
      const row = (x: InventoryReport['top'][number]): Cell[] => [
        x.name,
        x.sku,
        n(x.onHand),
        n(x.available),
        n(x.averageCost),
        n(x.value),
      ];
      return [
        {
          title: t('reports.sections.byWarehouse'),
          columns: [col(t, 'warehouse', 'text'), col(t, 'units', 'qty'), col(t, 'value', 'money')],
          rows: r.byWarehouse.map((w) => [w.name, n(w.units), n(w.value)]),
        },
        {
          title: t('reports.sections.byCategory'),
          columns: [col(t, 'category', 'text'), col(t, 'units', 'qty'), col(t, 'value', 'money')],
          rows: r.byCategory.map((c) => [c.name, n(c.units), n(c.value)]),
        },
        { title: t('reports.sections.valuation'), columns: stock, rows: r.top.map(row) },
        {
          title: t('reports.sections.shortages'),
          columns: [
            ...stock,
            col(t, 'warehouse', 'text'),
            col(t, 'minQuantity', 'qty'),
            col(t, 'targetQuantity', 'qty'),
          ],
          rows: r.shortages.map((x) => [
            ...row(x),
            x.warehouse.name,
            n(x.minQuantity),
            n(x.targetQuantity),
          ]),
        },
        {
          title: t('reports.sections.idle'),
          columns: [...stock, col(t, 'lastSaleOn', 'date')],
          rows: r.idle.map((x) => [...row(x), x.lastSaleOn]),
        },
      ];
    }
    case 'purchasing': {
      const r = report as PurchasingReport;
      return [
        kpiSheet(t, 'purchasing', r.kpis),
        {
          title: t('reports.sections.series'),
          columns: [col(t, 'period', 'date'), col(t, 'total', 'money'), col(t, 'compare', 'money')],
          rows: r.series.map((p) => [p.period, n(p.value), n(p.compare)]),
        },
        {
          title: t('reports.sections.bySupplier'),
          columns: [
            col(t, 'supplier', 'text'),
            col(t, 'count', 'int'),
            col(t, 'total', 'money'),
            col(t, 'share', 'percent'),
          ],
          rows: r.bySupplier.map((s) => [s.name, s.count, n(s.total), s.share]),
        },
        {
          title: t('reports.sections.costChanges'),
          columns: [
            col(t, 'product', 'text'),
            col(t, 'sku', 'text'),
            col(t, 'receipts', 'int'),
            col(t, 'firstCost', 'money'),
            col(t, 'lastCost', 'money'),
            col(t, 'change', 'percent'),
          ],
          rows: r.costChanges.map((c) => [
            c.name,
            c.sku,
            c.receipts,
            n(c.firstCost),
            n(c.lastCost),
            c.change,
          ]),
        },
      ];
    }
    case 'customers': {
      const r = report as CustomersReport;
      return [
        kpiSheet(t, 'customers', r.kpis),
        {
          title: t('reports.sections.topCustomers'),
          columns: [
            col(t, 'customer', 'text'),
            col(t, 'count', 'int'),
            col(t, 'total', 'money'),
            col(t, 'lastOn', 'date'),
          ],
          rows: r.top.map((c) => [c.name, c.count, n(c.total), c.lastOn]),
        },
        ...(r.debt
          ? [
              {
                title: t('reports.sections.debt'),
                columns: [
                  col(t, 'customer', 'text'),
                  col(t, 'balance', 'money'),
                  col(t, 'overdue', 'money'),
                  col(t, 'oldestDueOn', 'date'),
                ],
                rows: r.debt.customers.map(
                  (c) => [c.name, n(c.balance), n(c.overdue), c.oldestDueOn] as Cell[],
                ),
              },
            ]
          : []),
      ];
    }
    case 'cash': {
      const r = report as CashReport;
      return [
        kpiSheet(t, 'cash', {
          total: r.payments.total,
          fees: r.payments.fees,
          netExpected: r.payments.netExpected,
        }),
        {
          title: t('reports.sections.byMethod'),
          columns: [
            col(t, 'method', 'text'),
            col(t, 'count', 'int'),
            col(t, 'amount', 'money'),
            col(t, 'fees', 'money'),
            col(t, 'net', 'money'),
            col(t, 'share', 'percent'),
          ],
          rows: r.payments.byMethod.map((m) => [
            t(`payments.methods.${m.method}`, m.method),
            m.count,
            n(m.amount),
            n(m.fees),
            n(m.net),
            m.share,
          ]),
        },
        {
          title: t('reports.sections.cashMovements'),
          columns: [col(t, 'kind', 'text'), col(t, 'count', 'int'), col(t, 'amount', 'money')],
          rows: r.cash.byKind.map((k) => [t(`cash.kinds.${k.kind}`, k.kind), k.count, n(k.amount)]),
        },
        {
          title: t('reports.sections.shifts'),
          columns: [col(t, 'indicator', 'text'), col(t, 'value', 'money')],
          rows: [
            [t('reports.kpis.cash.shifts'), r.cash.shifts],
            [t('reports.kpis.cash.withDifference'), r.cash.withDifference],
            [t('reports.kpis.cash.difference'), n(r.cash.difference)],
            [t('reports.kpis.cash.pendingApproval'), r.cash.pendingApproval],
            [t('reports.kpis.cash.refunds'), n(r.payments.refunds)],
            ...(r.payments.credited !== null
              ? [[t('reports.kpis.cash.credited'), n(r.payments.credited)] as Cell[]]
              : []),
            ...(r.payments.pendingCredit !== null
              ? [[t('reports.kpis.cash.pendingCredit'), n(r.payments.pendingCredit)] as Cell[]]
              : []),
          ],
        },
      ];
    }
    case 'finance': {
      const r = report as FinanceReport;
      const cats = (rows: FinanceReport['expensesByCategory']) =>
        rows.map((c) => [c.name, n(c.amount), c.share] as Cell[]);
      const catCols = [
        col(t, 'category', 'text'),
        col(t, 'amount', 'money'),
        col(t, 'share', 'percent'),
      ];
      return [
        kpiSheet(t, 'finance', r.kpis),
        {
          title: t('reports.sections.expensesByCategory'),
          columns: catCols,
          rows: cats(r.expensesByCategory),
        },
        {
          title: t('reports.sections.incomesByCategory'),
          columns: catCols,
          rows: cats(r.incomesByCategory),
        },
        {
          title: t('reports.sections.obligations'),
          columns: [col(t, 'indicator', 'text'), col(t, 'amount', 'money')],
          rows: (['payable', 'payableOverdue', 'receivable', 'receivableOverdue'] as const).map(
            (k) => [t(`reports.kpis.finance.${k}`), n(r.obligations[k])],
          ),
        },
        {
          title: t('reports.sections.series'),
          columns: [
            col(t, 'period', 'date'),
            col(t, 'expenses', 'money'),
            col(t, 'incomes', 'money'),
            col(t, 'paid', 'money'),
          ],
          rows: r.series.map((p) => [p.period, n(p.expenses), n(p.incomes), n(p.paid)]),
        },
      ];
    }
  }
  return [];
}

// ── Escritura ─────────────────────────────────────────────────────────────────────

export interface ExportFile {
  body: Buffer | string;
  contentType: string;
  extension: string;
}

const intlLocale = (l: Locale) => (l === 'es' ? 'es-AR' : 'en-US');

export async function writeExport(
  format: ExportFormat,
  sheets: Sheet[],
  header: { title: string; lines: string[] },
  locale: Locale,
): Promise<ExportFile> {
  if (format === 'csv')
    return {
      body: toCsv(sheets, header),
      contentType: 'text/csv; charset=utf-8',
      extension: 'csv',
    };
  if (format === 'xlsx') {
    return {
      body: await toXlsx(sheets, header),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      extension: 'xlsx',
    };
  }
  return {
    body: await toPdf(sheets, header, locale),
    contentType: 'application/pdf',
    extension: 'pdf',
  };
}

/** CSV con BOM (Excel reconoce UTF-8), coma como separador y punto decimal. */
function toCsv(sheets: Sheet[], header: { title: string; lines: string[] }): string {
  const esc = (v: Cell) => {
    if (v === null) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const out: string[] = [esc(header.title), ...header.lines.map(esc), ''];
  for (const sh of sheets) {
    out.push(esc(sh.title));
    out.push(sh.columns.map((c) => esc(c.label)).join(','));
    for (const row of sh.rows) {
      out.push(
        row
          .map((v, i) =>
            esc(
              sh.columns[i]?.type === 'percent' && typeof v === 'number'
                ? Number((v * 100).toFixed(2))
                : v,
            ),
          )
          .join(','),
      );
    }
    out.push('');
  }
  return `\uFEFF${out.join('\r\n')}`;
}

const XLSX_FORMAT: Record<ColType, string | undefined> = {
  text: undefined,
  money: '#,##0.00',
  qty: '#,##0.####',
  int: '0',
  percent: '0.0%',
  date: undefined,
};

async function toXlsx(
  sheets: Sheet[],
  header: { title: string; lines: string[] },
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Veltrix One Commerce';
  const used = new Set<string>();
  for (const sh of sheets) {
    let name = sh.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Hoja';
    for (let i = 2; used.has(name); i++) name = `${sh.title.slice(0, 28)} ${i}`;
    used.add(name);
    const ws = wb.addWorksheet(name);
    ws.addRow([header.title]).font = { bold: true, size: 13 };
    for (const l of header.lines) ws.addRow([l]).font = { color: { argb: 'FF666666' } };
    ws.addRow([]);
    const head = ws.addRow(sh.columns.map((c) => c.label));
    head.font = { bold: true };
    head.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F8F0' } };
    });
    for (const row of sh.rows) ws.addRow(row);
    sh.columns.forEach((c, i) => {
      const column = ws.getColumn(i + 1);
      const fmt = XLSX_FORMAT[c.type];
      if (fmt) column.numFmt = fmt;
      column.width = Math.min(
        48,
        Math.max(10, c.label.length + 2, ...sh.rows.map((r) => String(r[i] ?? '').length + 2)),
      );
    });
  }
  if (!sheets.length) wb.addWorksheet('—').addRow([header.title]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function toPdf(
  sheets: Sheet[],
  header: { title: string; lines: string[] },
  locale: Locale,
): Promise<Buffer> {
  const nf = new Intl.NumberFormat(intlLocale(locale), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const qf = new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 4 });
  const pf = new Intl.NumberFormat(intlLocale(locale), {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  const fmt = (v: Cell, type: ColType): string => {
    if (v === null || v === '') return '—';
    if (typeof v === 'number') {
      if (type === 'money') return nf.format(v);
      if (type === 'percent') return pf.format(v);
      if (type === 'qty' || type === 'int') return qf.format(v);
    }
    return String(v);
  };
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve) => doc.on('end', () => resolve()));
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom - 16;

  doc.font('Helvetica-Bold').fontSize(15).fillColor('#111111').text(header.title, left, doc.y);
  doc.font('Helvetica').fontSize(9).fillColor('#555555');
  for (const l of header.lines) doc.text(l);
  doc.moveDown();

  for (const sh of sheets) {
    if (doc.y > bottom() - 60) doc.addPage();
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#111111').text(sh.title, left, doc.y);
    doc.moveDown(0.3);
    const first =
      sh.columns.length > 1
        ? Math.min(width * 0.34, Math.max(width / sh.columns.length, 120))
        : width;
    const rest = sh.columns.length > 1 ? (width - first) / (sh.columns.length - 1) : 0;
    const widths = sh.columns.map((_, i) => (i === 0 ? first : rest));
    const drawRow = (cells: string[], bold: boolean) => {
      doc
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(8)
        .fillColor(bold ? '#111111' : '#222222');
      const heights = cells.map((c, i) => doc.heightOfString(c, { width: widths[i]! - 6 }));
      const h = Math.max(12, ...heights) + 4;
      if (doc.y + h > bottom()) doc.addPage();
      const y = doc.y;
      let x = left;
      cells.forEach((c, i) => {
        const numeric = i > 0 && sh.columns[i]?.type !== 'text' && sh.columns[i]?.type !== 'date';
        doc.text(c, x + 3, y + 2, { width: widths[i]! - 6, align: numeric ? 'right' : 'left' });
        x += widths[i]!;
      });
      doc
        .moveTo(left, y + h)
        .lineTo(left + width, y + h)
        .lineWidth(0.4)
        .strokeColor(bold ? '#999999' : '#dddddd')
        .stroke();
      doc.x = left;
      doc.y = y + h;
    };
    drawRow(
      sh.columns.map((c) => c.label),
      true,
    );
    if (!sh.rows.length) drawRow(['—', ...sh.columns.slice(1).map(() => '')], false);
    for (const row of sh.rows)
      drawRow(
        row.map((v, i) => fmt(v, sh.columns[i]?.type ?? 'text')),
        false,
      );
    doc.moveDown();
  }
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc
      .font('Helvetica')
      .fontSize(7)
      .fillColor('#888888')
      .text(
        `${header.title} · ${i + 1}/${range.count}`,
        left,
        doc.page.height - doc.page.margins.bottom - 8,
        { width, align: 'right', lineBreak: false },
      );
  }
  doc.end();
  await done;
  return Buffer.concat(chunks);
}

export const metaLines = (m: ReportMeta, t: T, locale: Locale): string[] => {
  const d = (s: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(`${s}T00:00:00Z`),
    );
  return [
    `${t('reports.export.period')}: ${d(m.from)} – ${d(m.to)}`,
    ...(m.compareFrom && m.compareTo
      ? [`${t('reports.export.compare')}: ${d(m.compareFrom)} – ${d(m.compareTo)}`]
      : []),
    ...(m.currency
      ? [
          `${t('reports.export.currency')}: ${m.currency}${m.converted ? ` (${t('reports.export.converted')})` : ''}`,
        ]
      : []),
    // Con conversión: qué monedas no se pudieron convertir en todo el período (P07).
    ...m.conversion
      .filter((c) => !c.firstRateDate || c.firstRateDate > m.from)
      .map((c) =>
        c.firstRateDate
          ? `${c.currency}: ${t('reports.export.noRateBefore')} ${d(c.firstRateDate)}`
          : `${c.currency}: ${t('reports.export.noRate')}`,
      ),
    `${t('reports.export.branch')}: ${m.branch?.name ?? t('reports.export.allBranches')}`,
    `${t('reports.export.generated')}: ${new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(m.generatedAt))}`,
  ];
};
