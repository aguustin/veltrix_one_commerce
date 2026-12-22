import { ErrorCode } from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { localDate, startOfDay } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';

export type Fields = Record<string, unknown>;

export const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);
export const conflict = (path: string, code: string) =>
  new AppError(ErrorCode.conflict, undefined, [{ path, code }]);
export const notFound = () => new AppError(ErrorCode.notFound);

/** Traduce la violación de una clave única al campo que la provoca. */
export async function unique<T>(
  fn: () => Promise<T>,
  fieldOf: (target: string) => string,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      // Con el adaptador de PostgreSQL `meta.target` llega vacío: el modelo indica el campo.
      const target = `${String(err.meta?.modelName ?? '')} ${JSON.stringify(err.meta?.target ?? '')}`;
      throw conflict(fieldOf(target), 'duplicated');
    }
    throw err;
  }
}

export const assertVersion = (current: number, expected: number) => {
  if (current !== expected) throw new AppError(ErrorCode.versionConflict);
};

/** Quita las claves `undefined` (campos que no se enviaron). */
export const defined = <T extends Fields>(input: T): Partial<T> =>
  Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Partial<T>;

export const dec = (v: Prisma.Decimal | null | undefined): string | null =>
  v === null || v === undefined ? null : v.toFixed();

export interface OrgContext {
  timezone: string;
  baseCurrency: string | null;
}

export async function orgContext(tx: Tx): Promise<OrgContext> {
  const s = await tx.orgSettings.findUnique({
    where: { organizationId: currentOrganizationId() },
    select: { timezone: true, baseCurrency: true },
  });
  return { timezone: s?.timezone ?? 'UTC', baseCurrency: s?.baseCurrency ?? null };
}

/** Días de vigencia (ambos incluidos, zona de la organización) ↔ instantes [desde, hasta). */
export const fromDay = (day: string | null, tz: string): Date | null =>
  day ? startOfDay(day, tz) : null;
export const untilDay = (day: string | null, tz: string): Date | null =>
  day ? startOfDay(day, tz, 1) : null;
export const toFromDay = (at: Date | null, tz: string): string | null =>
  at ? localDate(at, tz) : null;
export const toUntilDay = (at: Date | null, tz: string): string | null =>
  at ? localDate(new Date(at.getTime() - 1), tz) : null;

/** Ruta legible de cada categoría ("Bebidas › Gaseosas") y su cadena de ancestros. */
export function categoryPaths(rows: { id: string; parentId: string | null; name: string }[]) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const chain = new Map<string, string[]>();
  for (const r of rows) {
    const ids: string[] = [];
    let at: string | null = r.id;
    while (at && !ids.includes(at) && byId.has(at)) {
      ids.push(at);
      at = byId.get(at)!.parentId;
    }
    chain.set(r.id, ids);
  }
  const path = (id: string) =>
    (chain.get(id) ?? [])
      .map((x) => byId.get(x)!.name)
      .reverse()
      .join(' › ');
  return { chain, path };
}

/** Etiqueta de una variante a partir de sus valores ("Rojo / M"). */
export const variantLabel = (
  values: { value: { value: string }; attributeId: string }[],
  order: string[],
): string =>
  [...values]
    .sort((a, b) => order.indexOf(a.attributeId) - order.indexOf(b.attributeId))
    .map((v) => v.value.value)
    .join(' / ');
