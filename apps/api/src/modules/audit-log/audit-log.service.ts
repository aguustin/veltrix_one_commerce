import { Injectable } from '@nestjs/common';
import type { AuditFilters, AuditPage, AuditQuery, AuditRow, MemberRef } from '@commerce/contracts';
import type { AuditLog, Prisma } from '@commerce/db';
import { startOfDay } from '@commerce/shared';
import { keyset } from '../../core/db/keyset';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AccessService, type AccessContext } from '../access/access.service';

type Json = Record<string, unknown>;

/** Consulta de la auditoría (02 §12). Solo lectura: la tabla no admite cambios ni borrados. */
@Injectable()
export class AuditLogService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
  ) {}

  query(query: AuditQuery): Promise<AuditPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
      const where = this.where(query, timezone);
      const page = keyset(
        [{ field: 'occurredAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.auditLog.findMany({
        where: page.where ? { AND: [where, page.where as Prisma.AuditLogWhereInput] } : where,
        orderBy: page.orderBy as Prisma.AuditLogOrderByWithRelationInput[],
        take: page.take,
      });
      const { items, nextCursor } = page.page(rows);
      return { items: await this.rows(tx, ctx, items), nextCursor };
    });
  }

  /** Filas para mostrar o exportar. */
  async rows(tx: Tx, _ctx: AccessContext, rows: AuditLog[]): Promise<AuditRow[]> {
    const members = await memberRefs(
      tx,
      rows.filter((r) => r.actorType === 'member').map((r) => r.actorId),
    );
    return rows.map((r) => ({
      id: r.id,
      occurredAt: r.occurredAt.toISOString(),
      actorType: r.actorType,
      actor: members.get(r.actorId ?? '') ?? null,
      category: r.category,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      branchId: r.branchId,
      changes: (r.changes ?? {}) as Json,
      context: (r.context as Json | null) ?? null,
      requestId: r.requestId,
      ip: r.ip,
      userAgent: r.userAgent,
    }));
  }

  where(query: AuditFilters, timezone: string): Prisma.AuditLogWhereInput {
    return {
      AND: [
        query.view === 'security' ? { category: { in: ['security', 'permissions'] } } : {},
        query.from ? { occurredAt: { gte: startOfDay(query.from, timezone) } } : {},
        query.to ? { occurredAt: { lt: startOfDay(query.to, timezone, 1) } } : {},
        query.actorType ? { actorType: query.actorType } : {},
        query.actorId ? { actorId: query.actorId } : {},
        query.category ? { category: query.category } : {},
        query.entityType ? { entityType: query.entityType } : {},
        query.entityId ? { entityId: query.entityId } : {},
        query.branchId ? { branchId: query.branchId } : {},
        query.action ? { action: { startsWith: query.action } } : {},
      ],
    };
  }

}

/** Referencias de miembros para mostrar actores. */
async function memberRefs(tx: Tx, ids: Iterable<string | null | undefined>) {
  const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return new Map<string, MemberRef>();
  const rows = await tx.member.findMany({
    where: { id: { in: wanted } },
    select: { id: true, displayName: true, avatarUrl: true, status: true },
  });
  return new Map<string, MemberRef>(
    rows.map((m) => [
      m.id,
      { id: m.id, name: m.displayName, avatarUrl: m.avatarUrl, isActive: m.status === 'active' },
    ]),
  );
}
