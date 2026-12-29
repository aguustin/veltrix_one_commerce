import { toDecimal } from './decimal';

/** "dd/mm/aaaa" o "aaaa-mm-dd" → "aaaa-mm-dd". */
export const parseDate = (v: string): string | null => {
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s);
  if (!m) return null;
  const y = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
  return `${y}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
};

/** Importe con signo; acepta "-1.234,56" y "(1234.56)". */
export const parseMoney = (v: string): string | null => {
  const neg = v.trim().startsWith('-') || /^\(.*\)$/.test(v.trim());
  const d = toDecimal(v.replace(/[-()]/g, ''), 2);
  return d === null ? null : neg && Number(d) ? `-${d}` : d;
};

/** Filas de un CSV con encabezados, separado por coma o punto y coma. */
export function csvRows(text: string): { header: string[]; rows: string[][] } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { header: [], rows: [] };
  const sep =
    (lines[0]!.match(/;/g)?.length ?? 0) >= (lines[0]!.match(/,/g)?.length ?? 0) ? ';' : ',';
  const split = (l: string) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
  return {
    header: split(lines[0]!).map((c) => c.toLowerCase()),
    rows: lines.slice(1).map(split),
  };
}
