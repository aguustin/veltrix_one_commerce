/**
 * Importes y cantidades que se escriben a mano: "1.500,50", "1500.5" o "$ 1.500". Devuelve el texto
 * decimal que esperan los contratos ("1500.50") o null si no es un número válido.
 */
export function toDecimal(raw: string, maxDecimals = 4): string | null {
  let s = raw.replace(/[^\d.,]/g, '');
  if (!s) return null;
  const comma = s.lastIndexOf(',');
  const dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? ',' : '.';
    s = s
      .split(decimal === ',' ? '.' : ',')
      .join('')
      .replace(',', '.');
  } else if (comma >= 0) {
    s = s.split(',').length > 2 ? s.split(',').join('') : s.replace(',', '.');
  } else if (s.split('.').length > 2) {
    s = s.split('.').join('');
  } else if (dot >= 0 && s.length - dot - 1 === 3 && maxDecimals < 3) {
    // "1.500" en un importe es mil quinientos.
    s = s.replace('.', '');
  }
  const re = new RegExp(`^\\d{1,14}(\\.\\d{1,${maxDecimals}})?$`);
  return re.test(s) ? s.replace(/^0+(?=\d)/, '') : null;
}

/** Valor de un campo de texto: vacío → null; inválido → undefined. */
export const decimalField = (raw: string, maxDecimals = 4): string | null | undefined =>
  raw.trim() === '' ? null : (toDecimal(raw, maxDecimals) ?? undefined);

/** Texto decimal de la API listo para editar en el idioma de quien escribe ("3250,5" en español). */
export const editableDecimal = (value: string | null, locale: string): string =>
  value === null
    ? ''
    : Number(value).toLocaleString(locale, { useGrouping: false, maximumFractionDigits: 6 });
