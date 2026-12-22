import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  DomainEventType,
  type CreateReservation,
  type ReleaseReservation,
  type ReservationDto,
  type ReservationPage,
  type ReservationQuery,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId, STOCK_SCALE, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  assertVersion,
  branchesWith,
  branchFilter,
  conflict,
  invalid,
  lockIdempotency,
  lockStock,
  memberOf,
  memberRefs,
  missingItem,
  notFound,
  refOf,
  stockItems,
  warehouseRefs,
} from './inventory-common';
import { OperationsService } from './operations.service';
import { StockEngine } from './stock-engine';

const EXPIRE_ALL_JOB = 'inventory.expire-reservations-all';
const EXPIRE_ORG_JOB = 'inventory.expire-reservations';
const EXPIRE_BATCH = 500;

/**
 * Reservas de stock por depósito (02 §3). Bajan el disponible sin mover el físico; vencen solas
 * según la configuración. Ventas y pedidos (etapas 4 y 6) las consumirán.
 */
@Injectable()
export class ReservationsService implements OnModuleInit {
  private readonly logger = new Logger(ReservationsService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly operations: OperationsService,
    private readonly engine: StockEngine,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly jobs: JobRegistry,
    private readonly scheduler: Scheduler,
    private readonly queues: QueueService,
    private readonly systemDb: SystemDb,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      id: 'inventory-expire-reservations',
      queue: QueueName.maintenance,
      jobName: EXPIRE_ALL_JOB,
      everyMs: 60_000,
    });
    this.jobs.register(QueueName.maintenance, EXPIRE_ALL_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues
        .get(QueueName.maintenance)
        .addBulk(orgs.map((o) => ({ name: EXPIRE_ORG_JOB, data: { organizationId: o.id } })));
      return { organizations: orgs.length };
    });
    this.jobs.register(QueueName.maintenance, EXPIRE_ORG_JOB, (job) => {
      const { organizationId } = job.data as { organizationId: string };
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId },
        () => this.expire(organizationId),
      );
    });
  }

  /** Vence las reservas activas cuyo plazo pasó. Idempotente: se puede repetir sin efecto. */
  async expire(organizationId: string): Promise<{ expired: number }> {
    return this.tenantDb.run(
      async (tx) => {
        const now = this.clock.now();
        const due = await tx.stockReservation.findMany({
          where: { status: 'active', expiresAt: { lte: now } },
          orderBy: { expiresAt: 'asc' },
          take: EXPIRE_BATCH,
        });
        for (const r of due) {
          const { count } = await tx.stockReservation.updateMany({
            where: { id: r.id, status: 'active' },
            data: { status: 'expired', closedAt: now, version: { increment: 1 } },
          });
          if (!count) continue;
          await this.outbox.record(tx, {
            eventType: DomainEventType.stockReservationExpired,
            entityType: 'stock_reservation',
            entityId: r.id,
            payload: {
              warehouseId: r.warehouseId,
              variantId: r.variantId,
              quantity: r.quantity.toFixed(),
            },
          });
        }
        if (due.length) {
          await this.engine.refreshLowStock(
            tx,
            due.map((r) => ({ warehouseId: r.warehouseId, variantId: r.variantId })),
          );
          this.logger.log({ organizationId, expired: due.length }, 'Reservas vencidas');
        }
        return { expired: due.length };
      },
      { organizationId, timeoutMs: 30_000 },
    );
  }

  create(input: CreateReservation): Promise<ReservationDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const repeated = await tx.stockReservation.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (repeated) return this.toDto(tx, ctx, repeated.id);

      const warehouse = await this.operations.warehouseFor(
        tx,
        ctx,
        input.warehouseId,
        'inventory.move',
      );
      const r = await this.engine.resolve(tx, input.presentationId, 0);
      const base = new Prisma.Decimal(input.quantity).times(r.factor).toDecimalPlaces(STOCK_SCALE);
      if (base.lte(0)) throw invalid('quantity', 'invalid_quantity');
      await lockStock(tx, [{ warehouseId: warehouse.id, variantId: r.variantId }]);
      const available = await this.engine.available(tx, warehouse.id, r.variantId);
      if (available.lt(base)) throw conflict('quantity', 'insufficient_available');

      const settings = await tx.inventorySettings.findFirst();
      const hours = settings ? settings.reservationHours : 72;
      const now = this.clock.now();
      const expiresAt =
        input.expiresAt !== undefined
          ? input.expiresAt && new Date(input.expiresAt)
          : hours
            ? new Date(now.getTime() + hours * 3_600_000)
            : null;
      if (expiresAt && expiresAt <= now) throw invalid('expiresAt', 'in_the_past');

      const id = newId();
      await tx.stockReservation.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          branchId: warehouse.branchId,
          warehouseId: warehouse.id,
          variantId: r.variantId,
          quantity: base.toFixed(),
          status: 'active',
          expiresAt: expiresAt || null,
          note: input.note,
          sourceType: 'manual',
          presentationId: r.presentationId,
          presentationQuantity: input.quantity,
          factor: r.factor,
          factorVersion: r.factorVersion,
          idempotencyKey: input.idempotencyKey,
          createdBy: ctx.memberId,
        },
      });
      await this.audit.record(tx, {
        category: 'operations',
        action: 'stock_reservation.created',
        entityType: 'stock_reservation',
        entityId: id,
        branchId: warehouse.branchId,
        context: { warehouseId: warehouse.id, variantId: r.variantId, quantity: base.toFixed() },
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.stockReservationCreated,
        entityType: 'stock_reservation',
        entityId: id,
        payload: { warehouseId: warehouse.id, variantId: r.variantId, quantity: base.toFixed() },
      });
      await this.engine.refreshLowStock(tx, [
        { warehouseId: warehouse.id, variantId: r.variantId },
      ]);
      return this.toDto(tx, ctx, id);
    });
  }

  release(id: string, input: ReleaseReservation): Promise<ReservationDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const r = await tx.stockReservation.findUnique({ where: { id } });
      if (!r) throw notFound();
      this.operations.assertVisible(ctx, r.branchId);
      this.access.assertBranch(ctx, 'inventory.move', r.branchId);
      assertVersion(r.version, input.version);
      if (r.status !== 'active') throw conflict('status', 'not_active');
      await tx.stockReservation.update({
        where: { id },
        data: {
          status: 'released',
          closedAt: this.clock.now(),
          closedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await this.audit.record(tx, {
        category: 'operations',
        action: 'stock_reservation.released',
        entityType: 'stock_reservation',
        entityId: id,
        branchId: r.branchId,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.stockReservationReleased,
        entityType: 'stock_reservation',
        entityId: id,
        payload: {
          warehouseId: r.warehouseId,
          variantId: r.variantId,
          quantity: r.quantity.toFixed(),
        },
      });
      await this.engine.refreshLowStock(tx, [
        { warehouseId: r.warehouseId, variantId: r.variantId },
      ]);
      return this.toDto(tx, ctx, id);
    });
  }

  list(query: ReservationQuery): Promise<ReservationPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.stockReservation.findMany({
        where: {
          AND: [
            branchFilter(branchesWith(ctx, 'inventory.view')),
            query.warehouseId ? { warehouseId: query.warehouseId } : {},
            query.variantId ? { variantId: query.variantId } : {},
            query.status ? { status: query.status } : {},
            page.where ?? {},
          ],
        },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      return { items: await this.dtos(tx, result.items), nextCursor: result.nextCursor };
    });
  }

  private async toDto(tx: Tx, ctx: AccessContext, id: string): Promise<ReservationDto> {
    const row = await tx.stockReservation.findUniqueOrThrow({ where: { id } });
    this.operations.assertVisible(ctx, row.branchId);
    return (await this.dtos(tx, [row]))[0]!;
  }

  private async dtos(
    tx: Tx,
    rows: Prisma.StockReservationGetPayload<object>[],
  ): Promise<ReservationDto[]> {
    const [items, warehouses, members, presentations] = await Promise.all([
      stockItems(
        tx,
        rows.map((r) => r.variantId),
      ),
      warehouseRefs(
        tx,
        rows.map((r) => r.warehouseId),
      ),
      memberRefs(
        tx,
        rows.map((r) => r.createdBy),
      ),
      tx.presentation.findMany({
        where: { id: { in: rows.map((r) => r.presentationId).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      }),
    ]);
    const pres = new Map(presentations.map((p) => [p.id, p.name]));
    return rows.map((r) => {
      const w = warehouses.get(r.warehouseId);
      return {
        id: r.id,
        item: items.get(r.variantId) ?? missingItem(r.variantId),
        warehouse: refOf(w, r.warehouseId),
        branch: w ? w.branch : { id: r.branchId, name: '—' },
        quantity: r.quantity.toFixed(),
        presentation:
          r.presentationId && r.presentationQuantity
            ? {
                id: r.presentationId,
                name: pres.get(r.presentationId) ?? '—',
                quantity: r.presentationQuantity.toFixed(),
              }
            : null,
        status: r.status,
        expiresAt: r.expiresAt?.toISOString() ?? null,
        note: r.note,
        createdAt: r.createdAt.toISOString(),
        createdBy: memberOf(members, r.createdBy),
        closedAt: r.closedAt?.toISOString() ?? null,
        version: r.version,
      };
    });
  }
}
