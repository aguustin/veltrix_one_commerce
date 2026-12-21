import {
  isPermissionKey,
  isReadPermission,
  isScopeAllowed,
  maxScope,
  minScope,
  PERMISSION_KEYS,
  PERMISSIONS,
  SCOPE_RANK,
  type PermissionKey,
  type PermissionScope,
} from '@commerce/contracts';

export interface OverrideInput {
  permissionKey: string;
  effect: 'grant' | 'restrict';
  scope: PermissionScope;
  expiresAt: Date | null;
}

export interface EvaluationInput {
  /** null = sin rol: no tiene ningún permiso, aunque existan excepciones. */
  role: {
    isLocked: boolean;
    grants: readonly { permissionKey: string; scope: PermissionScope }[];
  } | null;
  overrides: readonly OverrideInput[];
  /** Funcionalidades del plan; 'all' ignora el plan (para comparar autoridad entre miembros). */
  features: ReadonlySet<string> | 'all';
  now: Date;
}

export interface EvaluatedPermission {
  scope: PermissionScope;
  roleScope: PermissionScope;
  limitedBy: ('override' | 'requires' | 'plan')[];
}

export type Evaluation = Record<PermissionKey, EvaluatedPermission>;

/**
 * Permisos efectivos (03 §6): rol → excepciones → plan → permiso requerido.
 * Función pura y cerrada por defecto: lo que no está concedido explícitamente es `none`.
 */
export function evaluatePermissions(input: EvaluationInput): Evaluation {
  const { role, features, now } = input;
  const fromRole = new Map<PermissionKey, PermissionScope>();
  for (const g of role?.grants ?? []) {
    // Claves retiradas del catálogo o alcances inválidos no conceden nada.
    if (isPermissionKey(g.permissionKey) && isScopeAllowed(g.permissionKey, g.scope)) {
      fromRole.set(g.permissionKey, g.scope);
    }
  }
  // El rol bloqueado (administrador) no admite excepciones: así no puede quedar inutilizado.
  const active =
    role && !role.isLocked
      ? input.overrides.filter((o) => !o.expiresAt || o.expiresAt.getTime() > now.getTime())
      : [];

  const out: Partial<Evaluation> = {};
  const resolve = (key: PermissionKey): EvaluatedPermission => {
    const done = out[key];
    if (done) return done;
    const def = PERMISSIONS[key];
    const roleScope: PermissionScope = role?.isLocked ? 'org' : (fromRole.get(key) ?? 'none');
    const limitedBy: EvaluatedPermission['limitedBy'] = [];
    let scope = roleScope;

    const own = active.filter((o) => o.permissionKey === key && isScopeAllowed(key, o.scope));
    for (const o of own) if (o.effect === 'grant') scope = maxScope(scope, o.scope);
    // La restricción prevalece sobre la concesión: se aplica siempre después.
    for (const o of own) if (o.effect === 'restrict') scope = minScope(scope, o.scope);
    if (scope !== roleScope) limitedBy.push('override');

    const planAllows = !def.feature || features === 'all' || features.has(def.feature);
    if (!planAllows && !isReadPermission(key) && scope !== 'none') {
      scope = 'none';
      limitedBy.push('plan');
    }

    if (def.requires && scope !== 'none') {
      const base = resolve(def.requires as PermissionKey).scope;
      const capped = def.kind === 'scoped' ? minScope(scope, base) : base === 'none' ? base : scope;
      if (capped !== scope) {
        scope = capped;
        limitedBy.push('requires');
      }
    }
    return (out[key] = { scope, roleScope, limitedBy });
  };
  for (const key of PERMISSION_KEYS) resolve(key);
  return out as Evaluation;
}

/** Registro operativo visto por la autorización. */
export interface RecordAccess {
  /** Miembro que lo registró o lo tiene a cargo (alcance `own`). */
  ownerId: string | null;
  /** Sucursal del registro (alcance `branch`). null: el registro no depende de una sucursal. */
  branchId: string | null;
}

export interface Principal {
  memberId: string;
  /** Sucursales asignadas al miembro. */
  branchIds: readonly string[];
}

/** Semántica de alcances (03 §6). Debe coincidir con `scopeWhere`. */
export function isWithinScope(scope: PermissionScope, who: Principal, r: RecordAccess): boolean {
  if (scope === 'none') return false;
  if (scope === 'org') return true;
  if (r.ownerId !== null && r.ownerId === who.memberId) return true;
  if (scope === 'own') return false;
  return r.branchId !== null && who.branchIds.includes(r.branchId);
}

export interface ScopeWhere {
  OR?: ({ ownerId: { in: string[] } } | { branchId: { in: string[] } })[];
  /** Condición imposible: sin alcance no se devuelve ninguna fila. */
  id?: { in: string[] };
}

/** Fragmento `where` de Prisma equivalente a `isWithinScope` para listados y conteos. */
export function scopeWhere(scope: PermissionScope, who: Principal): ScopeWhere {
  if (scope === 'none') return { id: { in: [] } };
  if (scope === 'org') return {};
  if (scope === 'own') return { OR: [{ ownerId: { in: [who.memberId] } }] };
  return {
    OR: [{ ownerId: { in: [who.memberId] } }, { branchId: { in: [...who.branchIds] } }],
  };
}

/**
 * Sucursales en las que el miembro puede registrar operaciones nuevas con el permiso.
 * `own` y `branch` operan sólo en las sucursales asignadas (difieren en qué registros existentes
 * alcanzan); `org`, en todas.
 */
export function branchesFor(scope: PermissionScope, who: Principal): readonly string[] | 'all' {
  if (scope === 'org') return 'all';
  if (scope === 'none') return [];
  return who.branchIds;
}

/** true si `actor` tiene al menos el alcance pedido en cada permiso. */
export function covers(
  actor: Evaluation,
  wanted: Iterable<readonly [PermissionKey, PermissionScope]>,
): boolean {
  for (const [key, scope] of wanted) {
    if (SCOPE_RANK[actor[key].scope] < SCOPE_RANK[scope]) return false;
  }
  return true;
}
