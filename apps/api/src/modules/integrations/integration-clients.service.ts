import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  MAX_INTEGRATION_CLIENTS,
  type CreateIntegrationClient,
  type IntegrationClientDto,
  type UpdateIntegrationClient,
} from '@commerce/contracts';
import { newId, type Clock } from '@commerce/shared';
import { Prisma } from '@commerce/db';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import { memberOf, memberRefs } from '../inventory/inventory-common';
import { IntegrationClientChanges } from '../../core/security/integration-client-changes';

type RoleName = { es: string; en?: string };
const INCLUDE = {
  _count: { select: { webhooks: true } },
} as const;

/**
 * Clientes de integración (C09): cada producto Veltrix que llama a Commerce se registra con el
 * `client_id` que le emitió la plataforma. Commerce no emite ni guarda secretos de clientes.
 * Cada cliente actúa como una cuenta técnica (miembro con estado `integration`) con un rol de
 * Commerce: los alcances filtran rutas y el rol filtra datos, como para cualquier usuario.
 */
@Injectable()
export class IntegrationClientsService {
  constructor(
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly clientChanges: IntegrationClientChanges,
  ) {}

  list(): Promise<{ items: IntegrationClientDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.integrationClient.findMany({
        include: INCLUDE,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      });
      return { items: await this.toDto(tx, rows) };
    });
  }

  create(input: CreateIntegrationClient): Promise<IntegrationClientDto> {
    const actor = requestContext.require().memberId ?? null;
    return this.mutate(async (tx) => {
      const active = await tx.integrationClient.count({ where: { status: 'active' } });
      if (active >= MAX_INTEGRATION_CLIENTS) {
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'clientId', code: 'too_many' }]);
      }
      const previous = await tx.integrationClient.findFirst({
        where: { clientId: input.clientId },
      });
      if (previous?.status === 'active') {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'clientId', code: 'duplicate' },
        ]);
      }
      const role = await this.role(tx, input.roleId);
      if (previous) {
        // Registrar de nuevo un cliente revocado lo reactiva con su misma cuenta técnica.
        if (previous.product !== input.product) {
          throw new AppError(ErrorCode.conflict, undefined, [
            { path: 'clientId', code: 'duplicate' },
          ]);
        }
        await tx.integrationClient.update({
          where: { id: previous.id },
          data: {
            name: input.name,
            scopes: [...new Set(input.scopes)],
            status: 'active',
            revokedAt: null,
            revokedBy: null,
            version: { increment: 1 },
          },
        });
        await tx.member.update({
          where: { id: previous.memberId },
          data: { displayName: input.name, roleId: role.id, version: { increment: 1 } },
        });
        await this.grantBranches(tx, previous.memberId);
        await this.audit.record(tx, {
          category: 'security',
          action: 'integration_client.reactivated',
          entityType: 'integration_client',
          entityId: previous.id,
          changes: { status: { from: 'revoked', to: 'active' } },
        });
        return previous.id;
      }
      const now = this.clock.now();
      const memberId = newId();
      const clientRowId = newId();
      await tx.member.create({
        data: {
          id: memberId,
          organizationId: currentOrganizationId(),
          platformUserId: `client:${input.clientId}`,
          displayName: input.name,
          // Dominio reservado (RFC 2606): la cuenta técnica nunca recibe correo.
          email: `${memberId}@integration.invalid`,
          status: 'integration',
          roleId: role.id,
          syncedAt: now,
        },
      });
      await this.grantBranches(tx, memberId);
      await tx.integrationClient.create({
        data: {
          id: clientRowId,
          organizationId: currentOrganizationId(),
          memberId,
          name: input.name,
          product: input.product,
          clientId: input.clientId,
          scopes: [...new Set(input.scopes)],
          createdBy: actor,
          createdAt: now,
        },
      });
      await this.audit.record(tx, {
        category: 'security',
        action: 'integration_client.created',
        entityType: 'integration_client',
        entityId: clientRowId,
        changes: diff(
          {},
          {
            name: input.name,
            product: input.product,
            clientId: input.clientId,
            scopes: input.scopes.join(','),
            roleId: role.id,
          },
        ),
      });
      return clientRowId;
    });
  }

  update(id: string, input: UpdateIntegrationClient): Promise<IntegrationClientDto> {
    return this.mutate(async (tx) => {
      const client = await this.find(tx, id);
      if (client.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      if (client.status !== 'active') throw new AppError(ErrorCode.conflict, 'revoked');
      const member = await tx.member.findFirstOrThrow({ where: { id: client.memberId } });
      const next = {
        name: input.name ?? client.name,
        scopes: input.scopes ? [...new Set(input.scopes)].join(',') : client.scopes.join(','),
        roleId: input.roleId ?? member.roleId,
      };
      const changes = diff(
        { name: client.name, scopes: client.scopes.join(','), roleId: member.roleId },
        next,
      );
      if (Object.keys(changes).length === 0) return id;
      if (input.roleId) await this.role(tx, input.roleId);
      await tx.integrationClient.update({
        where: { id },
        data: {
          name: next.name,
          ...(input.scopes ? { scopes: [...new Set(input.scopes)] } : {}),
          version: { increment: 1 },
        },
      });
      await tx.member.update({
        where: { id: member.id },
        data: { displayName: next.name, roleId: next.roleId, version: { increment: 1 } },
      });
      await this.grantBranches(tx, member.id);
      await this.audit.record(tx, {
        category: 'security',
        action: 'integration_client.updated',
        entityType: 'integration_client',
        entityId: id,
        changes,
      });
      return id;
    });
  }

  revoke(id: string): Promise<IntegrationClientDto> {
    const actor = requestContext.require().memberId ?? null;
    return this.mutate(async (tx) => {
      const client = await this.find(tx, id);
      if (client.status === 'revoked') return id;
      const now = this.clock.now();
      await tx.integrationClient.update({
        where: { id },
        data: { status: 'revoked', revokedAt: now, revokedBy: actor, version: { increment: 1 } },
      });
      // Las suscripciones quedan pausadas: un cliente revocado no recibe eventos.
      await tx.webhookSubscription.updateMany({
        where: { clientId: id, status: 'active' },
        data: { status: 'paused', version: { increment: 1 } },
      });
      await tx.webhookDelivery.updateMany({
        where: { status: 'pending', subscription: { clientId: id } },
        data: { status: 'failed', error: 'client_revoked', nextAttemptAt: null },
      });
      await this.audit.record(tx, {
        category: 'security',
        action: 'integration_client.revoked',
        entityType: 'integration_client',
        entityId: id,
        changes: { status: { from: 'active', to: 'revoked' } },
      });
      return id;
    });
  }

  /**
   * La cuenta técnica trabaja en todas las sucursales activas: lo que puede ver lo decide el
   * alcance de su rol. Se recalcula al editar el cliente.
   */
  private async grantBranches(tx: Tx, memberId: string): Promise<void> {
    const branches = await tx.branch.findMany({ where: { isActive: true }, select: { id: true } });
    await tx.memberBranch.deleteMany({ where: { memberId } });
    if (branches.length) {
      await tx.memberBranch.createMany({
        data: branches.map((b) => ({
          organizationId: currentOrganizationId(),
          memberId,
          branchId: b.id,
        })),
      });
    }
  }

  /** El rol de administración no se asigna a cuentas técnicas: menor privilegio (03 §8). */
  private async role(tx: Tx, roleId: string) {
    const role = await tx.role.findFirst({ where: { id: roleId } });
    if (!role) {
      throw new AppError(ErrorCode.validationFailed, undefined, [
        { path: 'roleId', code: 'not_found' },
      ]);
    }
    if (role.isLocked) {
      throw new AppError(ErrorCode.validationFailed, undefined, [
        { path: 'roleId', code: 'admin_role_not_allowed' },
      ]);
    }
    return role;
  }

  private async find(tx: Tx, id: string) {
    const client = await tx.integrationClient.findFirst({ where: { id } });
    if (!client) throw new AppError(ErrorCode.notFound);
    return client;
  }

  private async mutate(fn: (tx: Tx) => Promise<string>): Promise<IntegrationClientDto> {
    try {
      return await this.tenantDb.run(async (tx) => {
        const id = await fn(tx);
        const organizationId = currentOrganizationId();
        const row = await tx.integrationClient.findFirstOrThrow({
          where: { id },
          include: INCLUDE,
        });
        onCommit(() => {
          this.clientChanges.changed(organizationId, row.clientId);
          this.access.invalidate();
        });
        return (await this.toDto(tx, [row]))[0]!;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'clientId', code: 'duplicate' },
        ]);
      }
      throw e;
    }
  }

  private async toDto(
    tx: Tx,
    rows: Prisma.IntegrationClientGetPayload<{ include: typeof INCLUDE }>[],
  ): Promise<IntegrationClientDto[]> {
    const members = await tx.member.findMany({
      where: { id: { in: rows.map((r) => r.memberId) } },
      select: { id: true, role: { select: { id: true, key: true, name: true } } },
    });
    const roles = new Map(members.map((m) => [m.id, m.role]));
    const refs = await memberRefs(
      tx,
      rows.map((r) => r.createdBy),
    );
    return rows.map((r) => {
      const role = roles.get(r.memberId);
      return {
        id: r.id,
        name: r.name,
        product: r.product as IntegrationClientDto['product'],
        clientId: r.clientId,
        scopes: r.scopes as IntegrationClientDto['scopes'],
        role: role ? { id: role.id, key: role.key, name: role.name as RoleName } : null,
        status: r.status,
        lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        createdBy: memberOf(refs, r.createdBy),
        revokedAt: r.revokedAt?.toISOString() ?? null,
        webhooks: r._count.webhooks,
        version: r.version,
      };
    });
  }
}
