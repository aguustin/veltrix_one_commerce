import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type ReplenishmentPage,
  type ReplenishmentQuery,
  type SetRules,
} from '@commerce/contracts';
import { newId, replenishmentSuggestion, stockLevels } from '@commerce/shared';
import { currentOrganizationId } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  categoryTree,
  invalid,
  missingItem,
  qty,
  refOf,
  stockItems,
  warehouseRefs,
} from './inventory-common';
import { OperationsService } from './operations.service';
import { StockEngine } from './stock-engine';
import { StockService } from './stock.service';

const encode = (n: number) => Buffer.from(`o:${n}`).toString('base64url');
const decode = (c: string | undefined) => {
  if (!c) return 0;
  const m = /^o:(\d+)$/.exec(Buffer.from(c, 'base64url').toString());
  return m ? Number(m[1]) : 0;
};

/**
 * Reposición (02 §3): mínimo y objetivo por artículo y depósito. La sugerencia es lo que falta
 * para llegar al objetivo cuando disponible + en camino queda debajo del mínimo; no compra ni
 * transfiere sola: la pantalla la usa para armar una transferencia (o, desde la Etapa 7, una compra).
 */
@Injectable()
export class ReplenishmentService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly operations: OperationsService,
    private readonly stock: StockService,
    private readonly engine: StockEngine,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  list(query: ReplenishmentQuery): Promise<ReplenishmentPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const [warehouseId] = await this.stock.visibleWarehouses(tx, ctx, query.warehouseId);
      const offset = decode(query.cursor);
      const rows = await this.stock.levels(tx, [warehouseId!], {
        q: query.q,
        categories: query.categoryId ? await categoryTree(tx, query.categoryId) : null,
        onlyRules: query.onlyBelow,
        belowMin: query.onlyBelow,
        limit: query.limit + 1,
        offset,
      });
      const page = rows.slice(0, query.limit);
      const [items, warehouses, rules] = await Promise.all([
        stockItems(
          tx,
          page.map((r) => r.variant_id),
        ),
        warehouseRefs(tx, [warehouseId!]),
        tx.replenishmentRule.findMany({
          where: { warehouseId, variantId: { in: page.map((r) => r.variant_id) } },
        }),
      ]);
      const byVariant = new Map(rules.map((r) => [r.variantId, r]));
      return {
        items: page.map((r) => {
          const rule = byVariant.get(r.variant_id);
          const { available } = stockLevels(r);
          return {
            item: items.get(r.variant_id) ?? missingItem(r.variant_id),
            warehouse: refOf(warehouses.get(warehouseId!), warehouseId!),
            ruleId: rule?.id ?? null,
            minQuantity: rule ? rule.minQuantity.toFixed() : null,
            targetQuantity: rule ? rule.targetQuantity.toFixed() : null,
            available,
            inTransit: qty(r.in_transit),
            suggested: rule
              ? replenishmentSuggestion({
                  available,
                  inbound: qty(r.in_transit),
                  minQuantity: rule.minQuantity.toFixed(),
                  targetQuantity: rule.targetQuantity.toFixed(),
                })
              : '0',
            version: rule?.version ?? null,
          };
        }),
        nextCursor: rows.length > query.limit ? encode(offset + query.limit) : null,
      };
    });
  }

  setRules(input: SetRules): Promise<{ updated: number }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const warehouse = await this.operations.warehouseFor(
        tx,
        ctx,
        input.warehouseId,
        'inventory.move',
      );
      const variants = await tx.variant.findMany({
        where: { id: { in: input.rules.map((r) => r.variantId) }, product: { tracksStock: true } },
        select: { id: true },
      });
      const known = new Set(variants.map((v) => v.id));
      input.rules.forEach((r, i) => {
        if (!known.has(r.variantId)) throw invalid(`rules.${i}.variantId`, 'not_found');
      });
      const organizationId = currentOrganizationId();
      for (const r of input.rules) {
        if (r.minQuantity === null) {
          await tx.replenishmentRule.deleteMany({
            where: { warehouseId: warehouse.id, variantId: r.variantId },
          });
          continue;
        }
        await tx.replenishmentRule.upsert({
          where: {
            organizationId_warehouseId_variantId: {
              organizationId,
              warehouseId: warehouse.id,
              variantId: r.variantId,
            },
          },
          create: {
            id: newId(),
            organizationId,
            warehouseId: warehouse.id,
            variantId: r.variantId,
            minQuantity: r.minQuantity,
            targetQuantity: r.targetQuantity!,
            updatedBy: ctx.memberId,
          },
          update: {
            minQuantity: r.minQuantity,
            targetQuantity: r.targetQuantity!,
            updatedBy: ctx.memberId,
            version: { increment: 1 },
          },
        });
      }
      await this.engine.refreshLowStock(
        tx,
        input.rules.map((r) => ({ warehouseId: warehouse.id, variantId: r.variantId })),
      );
      await this.audit.record(tx, {
        category: 'data',
        action: 'replenishment.rules_changed',
        entityType: 'warehouse',
        entityId: warehouse.id,
        branchId: warehouse.branchId,
        context: { rules: input.rules },
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.replenishmentRulesChanged,
        entityType: 'warehouse',
        entityId: warehouse.id,
        payload: { variants: input.rules.map((r) => r.variantId) },
      });
      return { updated: input.rules.length };
    });
  }
}
