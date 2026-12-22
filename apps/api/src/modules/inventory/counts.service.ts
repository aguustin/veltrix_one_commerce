import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type CountDto,
  type CountPage,
  type CountQuery,
  type CreateCount,
  type SetCountLines,
  type SubmitCount,
  type VersionOnly,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { unique } from '../catalog/catalog-common';
import {
  assertVersion,
  branchesWith,
  branchFilter,
  canInBranch,
  categoryTree,
  conflict,
  invalid,
  lockStock,
  memberOf,
  memberRefs,
  missingItem,
  nextNumber,
  notFound,
  refOf,
  stockItems,
  warehouseRefs,
} from './inventory-common';
import { OperationsService } from './operations.service';
import { StockEngine, type Draft } from './stock-engine';

const D = Prisma.Decimal;
const MAX_LINES = 5000;

/**
 * Recuentos físicos (02 §3) del stock vendible de un depósito. Al enviarlos se compara lo contado
 * con el saldo de ese momento y la diferencia se registra como una operación de recuento, que se
 * aprueba con la misma regla que los ajustes.
 */
@Injectable()
export class CountsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly operations: OperationsService,
    private readonly engine: StockEngine,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  create(input: CreateCount): Promise<CountDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        const warehouse = await this.operations.warehouseFor(
          tx,
          ctx,
          input.warehouseId,
          'inventory.count',
        );
        const categories = input.categoryId ? await categoryTree(tx, input.categoryId) : null;
        if (
          input.categoryId &&
          !(await tx.category.findUnique({ where: { id: input.categoryId } }))
        ) {
          throw invalid('categoryId', 'not_found');
        }
        const product = {
          tracksStock: true,
          ...(categories ? { categoryId: { in: categories } } : {}),
        };
        // Artículos: los pedidos; si no, los de la categoría; si no, los que tienen stock o regla.
        let variantIds: string[];
        if (input.variantIds.length) {
          const rows = await tx.variant.findMany({
            where: { id: { in: input.variantIds }, product },
            select: { id: true },
          });
          if (rows.length !== new Set(input.variantIds).size)
            throw invalid('variantIds', 'not_found');
          variantIds = rows.map((r) => r.id);
        } else if (categories) {
          const rows = await tx.variant.findMany({
            where: { isActive: true, product },
            select: { id: true },
          });
          variantIds = rows.map((r) => r.id);
        } else {
          variantIds = [];
        }
        const balances = await tx.stockBalance.findMany({
          where: {
            warehouseId: warehouse.id,
            status: 'sellable',
            quantity: { not: 0 },
            ...(input.variantIds.length || categories ? { variantId: { in: variantIds } } : {}),
          },
          select: { variantId: true, locationId: true, lotId: true },
        });
        if (!input.variantIds.length && !categories) {
          const rules = await tx.replenishmentRule.findMany({
            where: { warehouseId: warehouse.id },
            select: { variantId: true },
          });
          variantIds = [
            ...new Set([...balances.map((b) => b.variantId), ...rules.map((r) => r.variantId)]),
          ];
        }
        const keys = new Map<
          string,
          { variantId: string; locationId: string | null; lotId: string | null }
        >();
        for (const b of balances) keys.set(`${b.variantId}:${b.locationId}:${b.lotId}`, b);
        for (const v of variantIds) {
          if (![...keys.values()].some((k) => k.variantId === v))
            keys.set(`${v}:null:null`, { variantId: v, locationId: null, lotId: null });
        }
        if (!keys.size) throw invalid('variantIds', 'nothing_to_count');
        if (keys.size > MAX_LINES) throw invalid('variantIds', 'too_many_lines');

        const id = newId();
        const organizationId = currentOrganizationId();
        await tx.stockCount.create({
          data: {
            id,
            organizationId,
            number: await nextNumber(tx, 'stock_count', 'RC'),
            branchId: warehouse.branchId,
            warehouseId: warehouse.id,
            status: 'open',
            blind: input.blind,
            categoryId: input.categoryId,
            note: input.note,
            createdBy: ctx.memberId,
          },
        });
        await tx.stockCountLine.createMany({
          data: [...keys.values()].map((k) => ({ id: newId(), organizationId, countId: id, ...k })),
        });
        await this.audit.record(tx, {
          category: 'operations',
          action: 'stock_count.created',
          entityType: 'stock_count',
          entityId: id,
          branchId: warehouse.branchId,
          context: { warehouseId: warehouse.id, lines: keys.size, blind: input.blind },
        });
        await this.outbox.record(tx, {
          eventType: DomainEventType.stockCountCreated,
          entityType: 'stock_count',
          entityId: id,
          payload: { warehouseId: warehouse.id, lines: keys.size },
        });
        return this.detailOf(tx, ctx, id);
      },
      { timeoutMs: 30_000 },
    );
  }

  /** Carga cantidades contadas o agrega líneas (otro lote, otra ubicación, un artículo nuevo). */
  setLines(id: string, input: SetCountLines): Promise<CountDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) =>
      unique(
        async () => {
          const count = await this.load(tx, ctx, id);
          this.access.assertBranch(ctx, 'inventory.count', count.branchId);
          if (count.status !== 'open') throw conflict('status', 'not_open');
          const now = this.clock.now();
          for (const [i, l] of input.lines.entries()) {
            const counted = {
              countedQuantity: l.countedQuantity,
              countedAt: l.countedQuantity === null ? null : now,
              countedBy: l.countedQuantity === null ? null : ctx.memberId,
            };
            if (l.lineId) {
              const { count: n } = await tx.stockCountLine.updateMany({
                where: { id: l.lineId, countId: id },
                data: counted,
              });
              if (!n) throw invalid(`lines.${i}.lineId`, 'not_found');
              continue;
            }
            const variant = await tx.variant.findUnique({
              where: { id: l.variantId! },
              include: { product: true },
            });
            if (!variant || !variant.product.tracksStock)
              throw invalid(`lines.${i}.variantId`, 'not_found');
            if (l.locationId)
              await this.engine.assertLocation(tx, count.warehouseId, l.locationId, `lines.${i}`);
            if (l.lotId) {
              const lot = await tx.stockLot.findUnique({ where: { id: l.lotId } });
              if (!lot || lot.variantId !== variant.id)
                throw invalid(`lines.${i}.lotId`, 'not_found');
            } else if (variant.product.tracksLots) {
              throw invalid(`lines.${i}.lotId`, 'lot_required');
            }
            await tx.stockCountLine.create({
              data: {
                id: newId(),
                organizationId: currentOrganizationId(),
                countId: id,
                variantId: variant.id,
                locationId: l.locationId,
                lotId: l.lotId,
                ...counted,
              },
            });
          }
          await tx.stockCount.update({ where: { id }, data: { version: { increment: 1 } } });
          return this.detailOf(tx, ctx, id);
        },
        () => 'lines',
      ),
    );
  }

  /**
   * Envío: diferencia = contado − saldo actual de cada línea. Sin diferencias, el recuento queda
   * confirmado sin movimientos.
   */
  submit(id: string, input: SubmitCount): Promise<CountDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        const count = await this.load(tx, ctx, id);
        this.access.assertBranch(ctx, 'inventory.count', count.branchId);
        assertVersion(count.version, input.version);
        if (count.status !== 'open') throw conflict('status', 'not_open');
        const lines = count.lines.filter(
          (l) => l.countedQuantity !== null || input.uncountedAsZero,
        );
        if (!lines.length) throw invalid('lines', 'nothing_counted');
        await lockStock(
          tx,
          lines.map((l) => ({ warehouseId: count.warehouseId, variantId: l.variantId })),
        );
        const items = await stockItems(
          tx,
          lines.map((l) => l.variantId),
        );
        const drafts: Draft[] = [];
        const now = this.clock.now();
        for (const l of lines) {
          const balance = await tx.stockBalance.findFirst({
            where: {
              warehouseId: count.warehouseId,
              variantId: l.variantId,
              locationId: l.locationId,
              lotId: l.lotId,
              status: 'sellable',
            },
          });
          const system = balance?.quantity ?? new D(0);
          const counted = l.countedQuantity ?? new D(0);
          const diff = counted.minus(system);
          await tx.stockCountLine.update({
            where: { id: l.id },
            data: {
              systemQuantity: system,
              ...(l.countedQuantity === null
                ? { countedQuantity: 0, countedAt: now, countedBy: ctx.memberId }
                : {}),
            },
          });
          if (diff.isZero()) continue;
          if (items.get(l.variantId)?.tracksSerials)
            throw invalid(`lines.${l.id}`, 'serials_required');
          drafts.push({
            line: null,
            warehouseId: count.warehouseId,
            locationId: l.locationId,
            variantId: l.variantId,
            lotId: l.lotId,
            status: 'sellable',
            quantity: diff.toFixed(),
            presentation: null,
            serialIds: [],
          });
        }

        let operationId: string | null = null;
        let status: 'posted' | 'pending_approval' = 'posted';
        if (drafts.length) {
          const settings = await tx.inventorySettings.findFirst();
          const threshold = settings?.adjustmentApprovalUnits ?? new D(0);
          const needsApproval =
            !canInBranch(ctx, 'inventory.adjust.approve', count.branchId) &&
            drafts.some((d) => new D(d.quantity).abs().gt(threshold));
          status = needsApproval ? 'pending_approval' : 'posted';
          operationId = await this.engine.record(
            tx,
            {
              kind: 'count',
              status,
              warehouseId: count.warehouseId,
              branchId: count.branchId,
              reason: 'correction',
              note: count.note,
              countId: count.id,
            },
            drafts,
            ctx.memberId,
          );
        }
        await tx.stockCount.update({
          where: { id },
          data: {
            status,
            operationId,
            submittedAt: now,
            submittedBy: ctx.memberId,
            version: { increment: 1 },
          },
        });
        await this.audit.record(tx, {
          category: 'operations',
          action: 'stock_count.submitted',
          entityType: 'stock_count',
          entityId: id,
          branchId: count.branchId,
          context: { operationId, differences: drafts.length, status },
        });
        await this.outbox.record(tx, {
          eventType: DomainEventType.stockCountSubmitted,
          entityType: 'stock_count',
          entityId: id,
          payload: { operationId, differences: drafts.length, status },
        });
        return this.detailOf(tx, ctx, id);
      },
      { timeoutMs: 30_000 },
    );
  }

  cancel(id: string, input: VersionOnly): Promise<CountDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const count = await this.load(tx, ctx, id);
      this.access.assertBranch(ctx, 'inventory.count', count.branchId);
      assertVersion(count.version, input.version);
      if (count.status !== 'open') throw conflict('status', 'not_open');
      await tx.stockCount.update({
        where: { id },
        data: { status: 'cancelled', version: { increment: 1 } },
      });
      await this.audit.record(tx, {
        category: 'operations',
        action: 'stock_count.cancelled',
        entityType: 'stock_count',
        entityId: id,
        branchId: count.branchId,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.stockCountCancelled,
        entityType: 'stock_count',
        entityId: id,
        payload: { number: count.number },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  list(query: CountQuery): Promise<CountPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.stockCount.findMany({
        where: {
          AND: [
            branchFilter(branchesWith(ctx, 'inventory.view')),
            query.status ? { status: query.status } : {},
            query.warehouseId ? { warehouseId: query.warehouseId } : {},
            page.where ?? {},
          ],
        },
        include: { lines: { select: { countedQuantity: true } } },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      const headers = await this.headers(tx, result.items);
      return { items: result.items.map((c) => headers.get(c.id)!), nextCursor: result.nextCursor };
    });
  }

  detail(id: string): Promise<CountDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.detailOf(tx, ctx, id));
  }

  private async load(tx: Tx, ctx: AccessContext, id: string) {
    const count = await tx.stockCount.findUnique({ where: { id }, include: { lines: true } });
    if (!count) throw notFound();
    this.operations.assertVisible(ctx, count.branchId);
    return count;
  }

  private async detailOf(tx: Tx, ctx: AccessContext, id: string): Promise<CountDto> {
    const count = await this.load(tx, ctx, id);
    const [headers, items, locations, lots, members, balances] = await Promise.all([
      this.headers(tx, [count]),
      stockItems(
        tx,
        count.lines.map((l) => l.variantId),
      ),
      tx.location.findMany({
        where: { warehouseId: count.warehouseId },
        select: { id: true, code: true },
      }),
      tx.stockLot.findMany({
        where: { id: { in: count.lines.map((l) => l.lotId).filter((x): x is string => !!x) } },
        select: { id: true, code: true },
      }),
      memberRefs(
        tx,
        count.lines.map((l) => l.countedBy),
      ),
      count.status === 'open' && !count.blind
        ? tx.stockBalance.findMany({
            where: {
              warehouseId: count.warehouseId,
              status: 'sellable',
              variantId: { in: count.lines.map((l) => l.variantId) },
            },
          })
        : Promise.resolve([]),
    ]);
    const loc = new Map(locations.map((l) => [l.id, l]));
    const lot = new Map(lots.map((l) => [l.id, l]));
    const live = (l: (typeof count.lines)[number]) =>
      balances.find(
        (b) => b.variantId === l.variantId && b.locationId === l.locationId && b.lotId === l.lotId,
      )?.quantity ?? new D(0);
    const lines = count.lines
      .map((l) => {
        const expected =
          count.status === 'open' ? (count.blind ? null : live(l)) : l.systemQuantity;
        return {
          id: l.id,
          item: items.get(l.variantId) ?? missingItem(l.variantId),
          location: l.locationId
            ? (loc.get(l.locationId) ?? { id: l.locationId, code: '—' })
            : null,
          lot: l.lotId ? (lot.get(l.lotId) ?? null) : null,
          expectedQuantity: expected === null ? null : expected.toFixed(),
          countedQuantity: l.countedQuantity?.toFixed() ?? null,
          difference:
            expected !== null && l.countedQuantity !== null
              ? l.countedQuantity.minus(expected).toFixed()
              : null,
          countedAt: l.countedAt?.toISOString() ?? null,
          countedBy: memberOf(members, l.countedBy),
        };
      })
      .sort(
        (a, b) =>
          a.item.productName.localeCompare(b.item.productName) ||
          a.item.variantLabel.localeCompare(b.item.variantLabel) ||
          (a.location?.code ?? '').localeCompare(b.location?.code ?? '') ||
          (a.lot?.code ?? '').localeCompare(b.lot?.code ?? ''),
      );
    const canCount = canInBranch(ctx, 'inventory.count', count.branchId);
    return {
      ...headers.get(count.id)!,
      lines,
      can: {
        count: count.status === 'open' && canCount,
        approve:
          count.status === 'pending_approval' &&
          canInBranch(ctx, 'inventory.adjust.approve', count.branchId),
      },
    };
  }

  private async headers(
    tx: Tx,
    rows: (Prisma.StockCountGetPayload<object> & {
      lines: { countedQuantity: Prisma.Decimal | null }[];
    })[],
  ) {
    const [warehouses, members, categories, operations] = await Promise.all([
      warehouseRefs(
        tx,
        rows.map((c) => c.warehouseId),
      ),
      memberRefs(
        tx,
        rows.map((c) => c.createdBy),
      ),
      tx.category.findMany({
        where: { id: { in: rows.map((c) => c.categoryId).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      }),
      tx.stockOperation.findMany({
        where: { id: { in: rows.map((c) => c.operationId).filter((x): x is string => !!x) } },
        select: { id: true, number: true, status: true, version: true },
      }),
    ]);
    const cat = new Map(categories.map((c) => [c.id, c]));
    const ops = new Map(operations.map((o) => [o.id, o]));
    return new Map(
      rows.map((c) => {
        const w = warehouses.get(c.warehouseId);
        return [
          c.id,
          {
            id: c.id,
            number: c.number,
            status: c.status,
            warehouse: refOf(w, c.warehouseId),
            branch: w ? w.branch : { id: c.branchId, name: '—' },
            blind: c.blind,
            category: c.categoryId ? (cat.get(c.categoryId) ?? null) : null,
            note: c.note,
            createdAt: c.createdAt.toISOString(),
            createdBy: memberOf(members, c.createdBy),
            submittedAt: c.submittedAt?.toISOString() ?? null,
            operation: c.operationId ? (ops.get(c.operationId) ?? null) : null,
            progress: {
              counted: c.lines.filter((l) => l.countedQuantity !== null).length,
              total: c.lines.length,
            },
            version: c.version,
          },
        ];
      }),
    );
  }
}
