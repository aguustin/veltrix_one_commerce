import { monitorEventLoopDelay } from 'node:perf_hooks';

type Labels = Record<string, string>;

/** Límites del histograma de duración de requests, en segundos. */
const BUCKETS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

interface Histogram {
  buckets: number[];
  sum: number;
  count: number;
}

const key = (labels: Labels) =>
  Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}="${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`)
    .join(',');

/**
 * Métricas del proceso en formato de texto de Prometheus, sin dependencias. Las series se
 * etiquetan con la plantilla de la ruta (nunca con ids ni datos de una organización) para que la
 * cardinalidad quede acotada.
 */
export class Metrics {
  private readonly counters = new Map<string, Map<string, number>>();
  private readonly histograms = new Map<string, Map<string, Histogram>>();
  private readonly help = new Map<string, { type: string; text: string }>();
  private readonly loop = monitorEventLoopDelay({ resolution: 20 });

  constructor() {
    this.loop.enable();
    this.describe('commerce_http_requests_total', 'counter', 'Requests HTTP atendidos');
    this.describe(
      'commerce_http_request_duration_seconds',
      'histogram',
      'Duración de los requests HTTP',
    );
    this.describe('commerce_db_slow_queries_total', 'counter', 'Consultas por encima del umbral');
    this.describe('commerce_errors_total', 'counter', 'Errores no esperados informados');
  }

  describe(name: string, type: 'counter' | 'gauge' | 'histogram', text: string): void {
    this.help.set(name, { type, text });
  }

  inc(name: string, labels: Labels = {}, by = 1): void {
    let series = this.counters.get(name);
    if (!series) this.counters.set(name, (series = new Map()));
    const k = key(labels);
    series.set(k, (series.get(k) ?? 0) + by);
  }

  observe(name: string, labels: Labels, seconds: number): void {
    let series = this.histograms.get(name);
    if (!series) this.histograms.set(name, (series = new Map()));
    const k = key(labels);
    let h = series.get(k);
    if (!h) series.set(k, (h = { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 }));
    BUCKETS.forEach((b, i) => {
      if (seconds <= b) h.buckets[i]! += 1;
    });
    h.sum += seconds;
    h.count += 1;
  }

  /** Registra un request terminado. `route` es la plantilla (p. ej. /api/v1/sales/:id). */
  request(method: string, route: string, status: number, seconds: number): void {
    const labels = { method, route, status: String(status) };
    this.inc('commerce_http_requests_total', labels);
    this.observe(
      'commerce_http_request_duration_seconds',
      { method, route, class: `${Math.floor(status / 100)}xx` },
      seconds,
    );
  }

  /** Texto de exposición. `gauges` son valores tomados en el momento (colas, pendientes). */
  render(gauges: { name: string; help: string; labels?: Labels; value: number }[] = []): string {
    const out: string[] = [];
    const header = (name: string, type: string, text: string) =>
      out.push(`# HELP ${name} ${text}`, `# TYPE ${name} ${type}`);

    for (const [name, series] of this.counters) {
      const h = this.help.get(name);
      header(name, 'counter', h?.text ?? name);
      for (const [k, v] of series) out.push(`${name}${k ? `{${k}}` : ''} ${v}`);
    }
    for (const [name, series] of this.histograms) {
      const h = this.help.get(name);
      header(name, 'histogram', h?.text ?? name);
      for (const [k, hist] of series) {
        const sep = k ? ',' : '';
        BUCKETS.forEach((b, i) =>
          out.push(`${name}_bucket{${k}${sep}le="${b}"} ${hist.buckets[i]}`),
        );
        out.push(`${name}_bucket{${k}${sep}le="+Inf"} ${hist.count}`);
        out.push(`${name}_sum${k ? `{${k}}` : ''} ${hist.sum}`);
        out.push(`${name}_count${k ? `{${k}}` : ''} ${hist.count}`);
      }
    }

    const mem = process.memoryUsage();
    const process_ = [
      { name: 'process_resident_memory_bytes', help: 'Memoria residente', value: mem.rss },
      { name: 'nodejs_heap_used_bytes', help: 'Heap en uso', value: mem.heapUsed },
      { name: 'process_uptime_seconds', help: 'Tiempo desde el inicio', value: process.uptime() },
      {
        name: 'nodejs_eventloop_lag_p99_seconds',
        help: 'Demora del event loop (p99)',
        value: this.loop.percentile(99) / 1e9,
      },
    ];
    const seen = new Set<string>();
    for (const g of [...process_, ...gauges]) {
      if (!seen.has(g.name)) {
        header(g.name, 'gauge', g.help);
        seen.add(g.name);
      }
      const k = key((g as { labels?: Labels }).labels ?? {});
      out.push(`${g.name}${k ? `{${k}}` : ''} ${Number.isFinite(g.value) ? g.value : 0}`);
    }
    return `${out.join('\n')}\n`;
  }
}

/** Una sola instancia por proceso (la usan también Prisma y el reportador de errores). */
export const metrics = new Metrics();
