import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ADMIN_ROLE_KEY,
  DomainEventType,
  ErrorCode,
  isPermissionKey,
  ROLE_TEMPLATES,
  type AccessMemberDto,
  type AssignRole,
  type CreateOverride,
  type CreateRole,
  type EffectivePermissions,
  type MyPermissions,
  type OverrideDto,
  type PermissionGrants,
  type PermissionKey,
  type PermissionScope,
  type RoleDto,
  type SetMemberBranches,
  type UpdateRole,
} from '@commerce/contracts';
import type { Member, Prisma } from '@commerce/db';
import { newId, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService, diff } from '../audit/audit.service';
import { AccessService, type AccessContext } from './access.service';
import { covers } from './evaluate';
import { assertPlanLimit } from '../../core/entitlements/plan-limits';

type RoleName = { es: string; en?: string };
type Fields = Record<string, unknown>;

const ROLE_INCLUDE = { permissions: true, _count: { select: { members: true } } } as const;
type RoleRow = Prisma.RoleGetPayload<{ include: typeof ROLE_INCLUDE }>;

const toPairs = (grants: PermissionGrants) =>
  Object.entries(grants).filter(([, s]) => s !== 'none') as [PermissionKey, PermissionScope][];
const fromList = (
  list: readonly { permission: PermissionKey; scope: PermissionScope }[],
): PermissionGrants =>
  Object.fromEntries(list.filter((g) => g.scope !== 'none').map((g) => [g.permission, g.scope]));
/** Claves ordenadas, para que la auditoría sólo registre diferencias reales. */
const sorted = <T>(entries: Iterable<readonly [string, T]>): Record<string, T> =>
  Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b)));
const grantsOf = (role: RoleRow): PermissionGrants =>
  Object.fromEntries(
    role.permissions
      .filter((p) => isPermissionKey(p.permissionKey))
      .map((p) => [p.permissionKey, p.scope]),
  );
const roleRef = (r: { id: string; key: string; name: unknown }) => ({
  id: r.id,
  key: r.key,
  name: r.name as RoleName,
});

/**
 * Administración de roles, excepciones y sucursales asignadas. Invariantes (todas dentro de la transacción):
 *  1. Nadie concede, quita ni edita permisos por encima de los propios.
 *  2. Un cambio de rol no puede dejar la organización sin un administrador de Commerce activo.
 *  3. El rol "Administrador de Commerce" no se edita ni se elimina, y sólo lo asigna otro administrador.
 *  4. Nadie asigna una sucursal que no tiene asignada, salvo quien administra sucursales.
 *  5. Todo cambio se audita (categoría permissions o security).
 */
@Injectable()
export class AccessAdminService {
  private readonly logger = new Logger(AccessAdminService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ── Consulta ─────────────────────────────────────────────────
  async mine(): Promise<MyPermissions> {
    const ctx = this.access.current();
    const canRecoverAdmin = ctx.role?.isLocked
      ? false
      : await this.tenantDb.run(async (tx) => {
          const me = await this.findMember(tx, ctx.memberId);
          return this.isPlatformAdmin(me) && (await this.countAdmins(tx)) === 0;
        });
    return {
      role: ctx.role && roleRef(ctx.role),
      permissions: this.access.granted(ctx),
      branchIds: [...ctx.branchIds],
      defaultBranchId: ctx.defaultBranchId,
      canRecoverAdmin,
    };
  }

  listRoles(): Promise<{ items: RoleDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.role.findMany({ include: ROLE_INCLUDE, orderBy: { id: 'asc' } });
      return { items: rows.map((r) => this.toRole(r)) };
    });
  }

  listMembers(query: {
    cursor?: string;
    limit: number;
    q?: string;
    filter?: 'active' | 'pending_role' | 'no_access';
  }): Promise<{ items: AccessMemberDto[]; nextCursor: string | null }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.member.findMany({
        where: {
          // Las cuentas técnicas de integración se administran en Integraciones.
          AND: [{ status: { not: 'integration' as const } }],
          ...(query.cursor ? { id: { gt: query.cursor } } : {}),
          ...(query.q
            ? {
                OR: [
                  { displayName: { contains: query.q, mode: 'insensitive' as const } },
                  { email: { contains: query.q, mode: 'insensitive' as const } },
                ],
              }
            : {}),
          ...(query.filter === 'active' ? { status: 'active' as const } : {}),
          ...(query.filter === 'pending_role' ? { status: 'active' as const, roleId: null } : {}),
          ...(query.filter === 'no_access' ? { status: { not: 'active' as const } } : {}),
        },
        include: { role: true, branches: { include: { branch: { select: { name: true } } } } },
        orderBy: { id: 'asc' },
        take: query.limit + 1,
      });
      const page = rows.slice(0, query.limit);
      return {
        items: page.map((m) => ({
          id: m.id,
          displayName: m.displayName,
          email: m.email,
          status: m.status as AccessMemberDto['status'],
          platformRoles: m.platformRoles,
          role: m.role && roleRef(m.role),
          branches: m.branches.map((b) => ({ id: b.branchId, name: b.branch.name })),
          defaultBranchId: m.defaultBranchId,
          lastSeenAt: m.lastSeenAt?.toISOString() ?? null,
          version: m.version,
        })),
        nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  effective(memberId: string): Promise<EffectivePermissions> {
    return this.tenantDb.run(async (tx) => {
      await this.findMember(tx, memberId);
      const ctx = await this.access.load(tx, memberId);
      return {
        memberId,
        role: ctx.role && roleRef(ctx.role),
        permissions: Object.entries(ctx.permissions).map(([permission, p]) => ({
          permission,
          ...p,
        })),
      };
    });
  }

  listOverrides(memberId: string): Promise<{ items: OverrideDto[] }> {
    return this.tenantDb.run(async (tx) => {
      await this.findMember(tx, memberId);
      const rows = await tx.permissionOverride.findMany({
        where: { memberId },
        orderBy: { id: 'asc' },
      });
      return {
        items: rows.map((o) => ({
          id: o.id,
          permission: o.permissionKey,
          effect: o.effect,
          scope: o.scope,
          expiresAt: o.expiresAt?.toISOString() ?? null,
          reason: o.reason,
          grantedBy: o.grantedBy,
          createdAt: o.createdAt.toISOString(),
        })),
      };
    });
  }

  // ── Roles ────────────────────────────────────────────────────
  createRole(input: CreateRole): Promise<RoleDto> {
    return this.mutate('roles.manage', async (tx, actor) => {
      const grants = fromList(input.grants);
      this.assertAuthority(actor, grants);
      const id = newId();
      await tx.role.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          key: `custom_${id}`,
          name: input.name,
          description: input.description ?? null,
          createdBy: actor.memberId,
          updatedBy: actor.memberId,
        },
      });
      await this.writeGrants(tx, id, grants);
      await this.record(tx, DomainEventType.roleCreated, 'role', id, {
        changes: diff<Fields>({}, { name: input.name, grants: sorted(toPairs(grants)) }),
      });
      return this.toRole(await this.findRole(tx, id));
    });
  }

  updateRole(id: string, input: UpdateRole): Promise<RoleDto> {
    return this.mutate('roles.manage', async (tx, actor) => {
      const role = await this.findRole(tx, id);
      if (role.isLocked) throw new AppError(ErrorCode.roleLocked);
      if (role.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const before = grantsOf(role);
      const after = input.grants ? fromList(input.grants) : before;
      // Tampoco se puede tocar un rol con más permisos que los propios.
      this.assertAuthority(actor, before);
      this.assertAuthority(actor, after);

      const name = input.name ?? (role.name as RoleName);
      const description = input.description === undefined ? role.description : input.description;
      await tx.role.update({
        where: { id },
        data: { name, description, updatedBy: actor.memberId, version: { increment: 1 } },
      });
      if (input.grants) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        await this.writeGrants(tx, id, after);
      }
      await this.record(tx, DomainEventType.roleUpdated, 'role', id, {
        changes: diff<Fields>(
          { name: role.name, description: role.description, grants: sorted(toPairs(before)) },
          { name, description, grants: sorted(toPairs(after)) },
        ),
      });
      return this.toRole(await this.findRole(tx, id));
    });
  }

  deleteRole(id: string): Promise<void> {
    return this.mutate('roles.manage', async (tx, actor) => {
      const role = await this.findRole(tx, id);
      if (role.isLocked) throw new AppError(ErrorCode.roleLocked);
      if (role._count.members > 0) throw new AppError(ErrorCode.roleInUse);
      const grants = grantsOf(role);
      this.assertAuthority(actor, grants);
      await tx.role.delete({ where: { id } });
      await this.record(tx, DomainEventType.roleDeleted, 'role', id, {
        changes: diff<Fields>(
          { name: role.name, grants: sorted(toPairs(grants)) },
          { name: null, grants: null },
        ),
      });
    });
  }

  // ── Miembros ─────────────────────────────────────────────────
  assignRole(memberId: string, input: AssignRole): Promise<void> {
    return this.mutate('members.manage', async (tx, actor) => {
      const member = await this.findMember(tx, memberId);
      if (member.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      if (member.status !== 'active') {
        throw new AppError(ErrorCode.conflict, 'El usuario no tiene acceso activo a Commerce');
      }
      const next = await this.findRole(tx, input.roleId);
      if (member.roleId === next.id) return;
      // Un miembro sin rol todavía no ocupa puesto: recibirlo sí (C04).
      if (!member.roleId) await assertPlanLimit(tx, 'commerce.seats');
      const previous = member.roleId ? await this.findRole(tx, member.roleId) : null;
      if (previous) this.assertRoleAuthority(actor, previous);
      this.assertRoleAuthority(actor, next);

      await this.setRole(tx, member, next.id);
      if (previous?.isLocked && (await this.countAdmins(tx)) === 0) {
        throw new AppError(ErrorCode.lastAdmin);
      }
    });
  }

  addOverride(memberId: string, input: CreateOverride): Promise<void> {
    return this.mutate('roles.manage', async (tx, actor) => {
      await this.assertOverridable(tx, actor, memberId);
      if (input.effect === 'grant') {
        this.assertAuthority(actor, { [input.permission]: input.scope });
      }
      const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
      if (expiresAt && expiresAt <= this.clock.now()) {
        throw new AppError(ErrorCode.validationFailed, undefined, [
          { path: 'expiresAt', code: 'must_be_future' },
        ]);
      }
      const where = { memberId, permissionKey: input.permission, effect: input.effect };
      const replaced = await tx.permissionOverride.findFirst({ where });
      // Reemplazar una restricción por otra más amplia equivale a levantarla.
      if (replaced?.effect === 'restrict' && actor.memberId === memberId) {
        throw new AppError(ErrorCode.permissionEscalation);
      }
      await tx.permissionOverride.deleteMany({ where });
      await tx.permissionOverride.create({
        data: {
          ...where,
          id: newId(),
          organizationId: currentOrganizationId(),
          scope: input.scope,
          expiresAt,
          reason: input.reason,
          grantedBy: actor.memberId,
        },
      });
      await this.record(tx, DomainEventType.memberPermissionsChanged, 'member', memberId, {
        changes: {
          [`override.${input.effect}.${input.permission}`]: {
            from: replaced?.scope ?? null,
            to: input.scope,
          },
        },
        context: { reason: input.reason, expiresAt: expiresAt?.toISOString() ?? null },
      });
    });
  }

  removeOverride(memberId: string, overrideId: string): Promise<void> {
    return this.mutate('roles.manage', async (tx, actor) => {
      await this.assertOverridable(tx, actor, memberId);
      const override = await tx.permissionOverride.findFirst({
        where: { id: overrideId, memberId },
      });
      if (!override) throw new AppError(ErrorCode.notFound);
      // Nadie levanta una restricción impuesta sobre sí mismo.
      if (override.effect === 'restrict' && actor.memberId === memberId) {
        throw new AppError(ErrorCode.permissionEscalation);
      }
      await tx.permissionOverride.deleteMany({ where: { id: overrideId } });
      await this.record(tx, DomainEventType.memberPermissionsChanged, 'member', memberId, {
        changes: {
          [`override.${override.effect}.${override.permissionKey}`]: {
            from: override.scope,
            to: null,
          },
        },
      });
    });
  }

  // ── Sucursales asignadas (alcance `branch`) ──────────────────
  setMemberBranches(memberId: string, input: SetMemberBranches): Promise<void> {
    return this.mutate('members.manage', async (tx, actor) => {
      const member = await tx.member.findFirst({
        where: { id: memberId },
        include: { branches: true },
      });
      if (!member) throw new AppError(ErrorCode.notFound);
      if (member.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const wanted = [...new Set(input.branchIds)];
      const found = await tx.branch.count({ where: { id: { in: wanted } } });
      if (found !== wanted.length) {
        throw new AppError(ErrorCode.validationFailed, undefined, [
          { path: 'branchIds', code: 'unknown_branch' },
        ]);
      }
      const before = member.branches.map((b) => b.branchId);
      const added = wanted.filter((id) => !before.includes(id));
      const removed = before.filter((id) => !wanted.includes(id));
      // Invariante 4: ampliar el alcance de otro no puede exceder el propio.
      const managesAll = actor.role?.isLocked || this.access.has(actor, 'settings.branches.manage');
      const touched = [...added, ...removed];
      if (!managesAll && touched.some((id) => !actor.branchIds.includes(id))) {
        throw new AppError(ErrorCode.permissionEscalation);
      }
      if (member.roleId) {
        this.assertRoleAuthority(actor, await this.findRole(tx, member.roleId));
      }
      await tx.member.update({
        where: { id: memberId },
        data: { defaultBranchId: null },
      });
      if (removed.length) {
        await tx.memberBranch.deleteMany({ where: { memberId, branchId: { in: removed } } });
      }
      if (added.length) {
        await tx.memberBranch.createMany({
          data: added.map((branchId) => ({
            organizationId: currentOrganizationId(),
            memberId,
            branchId,
          })),
        });
      }
      await tx.member.update({
        where: { id: memberId },
        data: { defaultBranchId: input.defaultBranchId, version: { increment: 1 } },
      });
      await this.record(tx, DomainEventType.memberBranchesChanged, 'member', memberId, {
        changes: diff<Fields>(
          { branchIds: [...before].sort(), defaultBranchId: member.defaultBranchId },
          { branchIds: [...wanted].sort(), defaultBranchId: input.defaultBranchId },
        ),
      });
    });
  }

  // ── Arranque y recuperación (D37, D38) ───────────────────────
  /** Crea las plantillas que falten. Idempotente; parte del aprovisionamiento del tenant. */
  async ensureTemplates(tx: Tx): Promise<void> {
    const existing = new Set((await tx.role.findMany({ select: { key: true } })).map((r) => r.key));
    for (const t of ROLE_TEMPLATES) {
      if (existing.has(t.key)) continue;
      const id = newId();
      await tx.role.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          key: t.key,
          name: t.name,
          isTemplateDerived: true,
          isLocked: t.locked ?? false,
        },
      });
      await this.writeGrants(tx, id, t.grants);
    }
  }

  /**
   * Al sincronizar un miembro: si estaba en la lista de propietarios tomada al habilitar el
   * producto, recibe "Administrador de Commerce" una única vez. Ser propietario más tarde no lo otorga.
   */
  async bootstrapMember(
    tx: Tx,
    member: Pick<Member, 'id' | 'platformUserId' | 'status' | 'roleId'>,
  ): Promise<void> {
    if (member.status !== 'active') return;
    const isPending = await tx.orgSettings.count({
      where: { bootstrapAdminIds: { has: member.platformUserId } },
    });
    if (isPending === 0) return;
    const { bootstrapAdminIds } = await this.bumpVersion(tx); // bloquea: una sola ejecución gana
    if (!bootstrapAdminIds.includes(member.platformUserId)) return;
    await tx.orgSettings.update({
      where: { organizationId: currentOrganizationId() },
      data: { bootstrapAdminIds: bootstrapAdminIds.filter((u) => u !== member.platformUserId) },
    });
    if (member.roleId) return; // ya recibió un rol por otra vía: se respeta
    await this.setRole(tx, member, await this.adminRoleId(tx), {
      category: 'security',
      action: 'access.admin_bootstrapped',
    });
  }

  /** Si no queda ningún administrador activo, un rol global de administración lo reasigna (D37). */
  recoverAdmin(memberId?: string): Promise<void> {
    const actorId = requestContext.require().memberId as string;
    return this.change(async (tx) => {
      const actor = await this.findMember(tx, actorId);
      if (actor.status !== 'active' || !this.isPlatformAdmin(actor)) {
        throw new AppError(ErrorCode.forbidden);
      }
      if ((await this.countAdmins(tx)) > 0) throw new AppError(ErrorCode.forbidden);
      const target = memberId ? await this.findMember(tx, memberId) : actor;
      if (target.status !== 'active') throw new AppError(ErrorCode.conflict);
      await this.ensureTemplates(tx);
      await this.setRole(tx, target, await this.adminRoleId(tx), {
        category: 'security',
        action: 'access.admin_recovered',
      });
      this.logger.warn(
        { memberId: target.id, by: actorId },
        'Administrador de Commerce recuperado',
      );
    });
  }

  // ── Internos ─────────────────────────────────────────────────
  /**
   * Serializa los cambios de acceso de la organización (el UPDATE bloquea la fila de configuración)
   * y vuelve a leer los permisos del actor, sin caché, después de obtener el bloqueo.
   */
  private mutate<T>(
    permission: PermissionKey,
    fn: (tx: Tx, actor: AccessContext) => Promise<T>,
  ): Promise<T> {
    const actorId = requestContext.require().memberId as string;
    return this.change(async (tx) => {
      const actor = await this.access.load(tx, actorId);
      this.access.assert(actor, permission);
      return fn(tx, actor);
    });
  }

  private async change<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const result = await this.tenantDb.run(async (tx) => {
      await this.bumpVersion(tx);
      return fn(tx);
    });
    this.access.invalidate();
    return result;
  }

  private bumpVersion(tx: Tx) {
    return tx.orgSettings.update({
      where: { organizationId: currentOrganizationId() },
      data: { permissionVersion: { increment: 1 } },
    });
  }

  private assertAuthority(actor: AccessContext, wanted: PermissionGrants): void {
    if (!covers(actor.authority, toPairs(wanted))) {
      throw new AppError(ErrorCode.permissionEscalation);
    }
  }

  private assertRoleAuthority(actor: AccessContext, role: RoleRow): void {
    if (role.isLocked && !actor.role?.isLocked) throw new AppError(ErrorCode.permissionEscalation);
    this.assertAuthority(actor, grantsOf(role));
  }

  private async assertOverridable(tx: Tx, actor: AccessContext, memberId: string): Promise<void> {
    const member = await this.findMember(tx, memberId);
    if (!member.roleId)
      throw new AppError(ErrorCode.conflict, 'El usuario no tiene rol de Commerce');
    const role = await this.findRole(tx, member.roleId);
    // El administrador no admite excepciones: quedaría inutilizado.
    if (role.isLocked) throw new AppError(ErrorCode.roleLocked);
    this.assertRoleAuthority(actor, role);
  }

  private async setRole(
    tx: Tx,
    member: Pick<Member, 'id' | 'roleId'>,
    roleId: string,
    audit: { category: 'permissions' | 'security'; action: string } = {
      category: 'permissions',
      action: DomainEventType.memberRoleAssigned,
    },
  ): Promise<void> {
    await tx.member.update({
      where: { id: member.id },
      data: { roleId, version: { increment: 1 } },
    });
    await this.audit.record(tx, {
      ...audit,
      entityType: 'member',
      entityId: member.id,
      changes: diff<Fields>({ roleId: member.roleId }, { roleId }),
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.memberRoleAssigned,
      entityType: 'member',
      entityId: member.id,
      payload: { roleId, previousRoleId: member.roleId },
    });
  }

  private async record(
    tx: Tx,
    eventType: DomainEventType,
    entityType: 'role' | 'member',
    entityId: string,
    detail: { changes: Prisma.InputJsonObject; context?: Prisma.InputJsonObject },
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'permissions',
      action: eventType,
      entityType,
      entityId,
      ...detail,
    });
    await this.outbox.record(tx, {
      eventType,
      entityType,
      entityId,
      payload: { fields: Object.keys(detail.changes) },
    });
  }

  private isPlatformAdmin(member: Member): boolean {
    return member.platformRoles.some((r) => this.env.PLATFORM_ADMIN_ROLES.includes(r));
  }

  private countAdmins(tx: Tx): Promise<number> {
    return tx.member.count({ where: { status: 'active', role: { isLocked: true } } });
  }

  private async adminRoleId(tx: Tx): Promise<string> {
    const role = await tx.role.findFirstOrThrow({
      where: { key: ADMIN_ROLE_KEY, isLocked: true },
      select: { id: true },
    });
    return role.id;
  }

  private async writeGrants(tx: Tx, roleId: string, grants: PermissionGrants): Promise<void> {
    await tx.rolePermission.createMany({
      data: toPairs(grants).map(([permissionKey, scope]) => ({
        organizationId: currentOrganizationId(),
        roleId,
        permissionKey,
        scope,
      })),
    });
  }

  private async findMember(tx: Tx, id: string): Promise<Member> {
    const member = await tx.member.findFirst({ where: { id } });
    if (!member) throw new AppError(ErrorCode.notFound);
    return member;
  }

  private async findRole(tx: Tx, id: string): Promise<RoleRow> {
    const role = await tx.role.findFirst({ where: { id }, include: ROLE_INCLUDE });
    if (!role) throw new AppError(ErrorCode.notFound);
    return role;
  }

  private toRole(r: RoleRow): RoleDto {
    return {
      ...roleRef(r),
      description: r.description,
      isLocked: r.isLocked,
      isTemplateDerived: r.isTemplateDerived,
      memberCount: r._count.members,
      grants: sorted(toPairs(grantsOf(r))),
      version: r.version,
    };
  }
}
