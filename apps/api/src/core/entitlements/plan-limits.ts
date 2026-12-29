import { ErrorCode, PLAN_LIMITS, type PlanLimit, type PlanUsageDto } from '@commerce/contracts';
import { AppError } from '../errors/app-error';
import { currentOrganizationId, type Tx } from '../db/prisma.service';

interface StoredEntitlements {
  plan?: string | null;
  features?: string[];
  limits?: Record<string, number | null | undefined>;
}

/**
 * Límites del plan (C04). Commerce aplica sólo los que conoce; si la plataforma no informa uno, no
 * hay límite (no se inventan topes). El uso se cuenta sobre los datos de la organización:
 * - `commerce.seats`: miembros activos con rol de Commerce (las cuentas técnicas no ocupan puesto);
 * - `commerce.branches`: sucursales activas.
 */
export async function readEntitlements(tx: Tx): Promise<{
  plan: string | null;
  features: string[];
  limits: Record<string, number | null>;
  syncedAt: Date | null;
}> {
  const org = await tx.organizationRef.findFirstOrThrow({
    select: { entitlements: true, entitlementsSyncedAt: true },
  });
  const ent = (org.entitlements ?? {}) as StoredEntitlements;
  const limits: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(ent.limits ?? {})) {
    limits[k] = typeof v === 'number' && Number.isFinite(v) ? v : null;
  }
  return {
    plan: ent.plan ?? null,
    features: Array.isArray(ent.features) ? ent.features : [],
    limits,
    syncedAt: org.entitlementsSyncedAt,
  };
}

export function countUsage(tx: Tx, key: PlanLimit): Promise<number> {
  switch (key) {
    case 'commerce.seats':
      return tx.member.count({ where: { status: 'active', roleId: { not: null } } });
    case 'commerce.branches':
      return tx.branch.count({ where: { isActive: true } });
  }
}

/**
 * Falla con `plan_limit_reached` si sumar `adding` supera el límite. Serializa por organización y
 * límite con un lock de transacción, para que dos altas simultáneas no lo superen.
 */
export async function assertPlanLimit(tx: Tx, key: PlanLimit, adding = 1): Promise<void> {
  const { limits } = await readEntitlements(tx);
  const limit = limits[key];
  if (limit === undefined || limit === null) return;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${currentOrganizationId()}:${key}`}))`;
  const used = await countUsage(tx, key);
  if (used + adding > limit) {
    throw new AppError(ErrorCode.planLimitReached, `${key}: ${used}/${limit}`, [
      { path: key, code: 'plan_limit_reached' },
    ]);
  }
}

export async function planUsage(tx: Tx): Promise<PlanUsageDto> {
  const ent = await readEntitlements(tx);
  const limits = await Promise.all(
    PLAN_LIMITS.map(async (key) => ({
      key,
      limit: ent.limits[key] ?? null,
      used: await countUsage(tx, key),
    })),
  );
  return {
    plan: ent.plan,
    features: ent.features,
    syncedAt: ent.syncedAt?.toISOString() ?? null,
    limits,
  };
}
