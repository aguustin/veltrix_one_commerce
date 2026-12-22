import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type CreatePromotion,
  type PromotionDto,
  type PromotionTargetKind,
  type UpdatePromotion,
} from '@commerce/contracts';
import type { Prisma } from '@commerce/db';
import { newId } from '@commerce/shared';
import type { PromotionInput } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import {
  assertVersion,
  categoryPaths,
  dec,
  fromDay,
  invalid,
  notFound,
  orgContext,
  toFromDay,
  toUntilDay,
  untilDay,
  variantLabel,
  type Fields,
  type OrgContext,
} from './catalog-common';

const INCLUDE = {
  targets: true,
  comboItems: true,
  branches: { include: { branch: { select: { id: true, name: true } } } },
} satisfies Prisma.PromotionInclude;
type Row = Prisma.PromotionGetPayload<{ include: typeof INCLUDE }>;

const FIELD: Record<
  PromotionTargetKind,
  'productId' | 'variantId' | 'presentationId' | 'categoryId' | 'brandId'
> = {
  product: 'productId',
  variant: 'variantId',
  presentation: 'presentationId',
  category: 'categoryId',
  brand: 'brandId',
};

/** Promociones (02 §2). No se acumulan salvo que se marquen como acumulables. */
@Injectable()
export class PromotionsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  list(): Promise<{ items: PromotionDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const org = await orgContext(tx);
      const rows = await tx.promotion.findMany({
        include: INCLUDE,
        orderBy: [{ isActive: 'desc' }, { priority: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      });
      const labels = await this.labels(tx, rows);
      return { items: rows.map((r) => this.toDto(r, org, labels)) };
    });
  }

  create(input: CreatePromotion): Promise<PromotionDto> {
    return this.tenantDb.run(async (tx) => {
      const org = await orgContext(tx);
      await this.assertRefs(tx, input);
      const id = newId();
      await tx.promotion.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          ...this.columns(input, org),
          createdBy: this.actor(),
          updatedBy: this.actor(),
        },
      });
      await this.writeRelations(tx, id, input);
      await this.record(
        tx,
        DomainEventType.promotionCreated,
        id,
        diff<Fields>({}, this.auditable(input)),
      );
      return this.one(tx, id, org);
    });
  }

  update(id: string, input: UpdatePromotion): Promise<PromotionDto> {
    return this.tenantDb.run(async (tx) => {
      const org = await orgContext(tx);
      const row = await tx.promotion.findUnique({ where: { id }, include: INCLUDE });
      if (!row) throw notFound();
      assertVersion(row.version, input.version);
      await this.assertRefs(tx, input);
      const before = this.auditable({
        ...this.toDto(row, org, new Map()),
        branchIds: row.branches.map((b) => b.branchId),
        targets: row.targets.map((t) => this.targetOf(t)),
        comboItems: row.comboItems.map((c) => ({
          presentationId: c.presentationId,
          quantity: c.quantity.toFixed(),
        })),
      } as unknown as CreatePromotion);
      const changes = diff<Fields>(before, this.auditable(input));
      await tx.promotion.update({
        where: { id },
        data: { ...this.columns(input, org), updatedBy: this.actor(), version: { increment: 1 } },
      });
      await Promise.all([
        tx.promotionTarget.deleteMany({ where: { promotionId: id } }),
        tx.promotionComboItem.deleteMany({ where: { promotionId: id } }),
        tx.promotionBranch.deleteMany({ where: { promotionId: id } }),
      ]);
      await this.writeRelations(tx, id, input);
      if (Object.keys(changes).length > 0)
        await this.record(tx, DomainEventType.promotionUpdated, id, changes);
      return this.one(tx, id, org);
    });
  }

  /** Promociones activas en el formato del dominio puro. */
  async inputs(tx: Tx): Promise<PromotionInput[]> {
    const rows = await tx.promotion.findMany({ where: { isActive: true }, include: INCLUDE });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      isActive: r.isActive,
      stackable: r.stackable,
      priority: r.priority,
      validFrom: r.validFrom?.toISOString() ?? null,
      validTo: r.validTo?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      currency: r.currency,
      percent: dec(r.percent),
      amount: dec(r.amount),
      price: dec(r.price),
      minQuantity: dec(r.minQuantity),
      payQuantity: dec(r.payQuantity),
      targets: r.targets.map((t) => ({
        productId: t.productId,
        variantId: t.variantId,
        presentationId: t.presentationId,
        categoryId: t.categoryId,
        brandId: t.brandId,
      })),
      comboItems: r.comboItems.map((c) => ({
        presentationId: c.presentationId,
        quantity: c.quantity.toFixed(),
      })),
      branchIds: r.branches.map((b) => b.branchId),
      channels: r.channels,
    }));
  }

  private columns(input: CreatePromotion, org: OrgContext) {
    const only = <T>(types: CreatePromotion['type'][], value: T): T | null =>
      types.includes(input.type) ? value : null;
    return {
      name: input.name,
      type: input.type,
      isActive: input.isActive,
      stackable: input.stackable,
      priority: input.priority,
      validFrom: fromDay(input.validFrom, org.timezone),
      validTo: untilDay(input.validUntil, org.timezone),
      currency: only(['amount', 'promo_price', 'combo'], input.currency),
      percent: only(['percent', 'quantity'], input.percent),
      amount: only(['amount'], input.amount),
      price: only(['promo_price', 'combo'], input.price),
      minQuantity: only(['quantity'], input.minQuantity),
      payQuantity: only(['quantity'], input.payQuantity),
      channels: input.channels,
    };
  }

  private async writeRelations(tx: Tx, promotionId: string, input: CreatePromotion) {
    const organizationId = currentOrganizationId();
    if (input.type !== 'combo' && input.targets.length > 0) {
      const seen = new Set<string>();
      await tx.promotionTarget.createMany({
        data: input.targets
          .filter((t) => !seen.has(`${t.kind}:${t.id}`) && seen.add(`${t.kind}:${t.id}`))
          .map((t) => ({ id: newId(), organizationId, promotionId, [FIELD[t.kind]]: t.id })),
      });
    }
    if (input.type === 'combo' && input.comboItems.length > 0) {
      await tx.promotionComboItem.createMany({
        data: input.comboItems.map((c) => ({
          id: newId(),
          organizationId,
          promotionId,
          presentationId: c.presentationId,
          quantity: c.quantity,
        })),
      });
    }
    if (input.branchIds.length > 0) {
      await tx.promotionBranch.createMany({
        data: [...new Set(input.branchIds)].map((branchId) => ({
          organizationId,
          promotionId,
          branchId,
        })),
      });
    }
  }

  /** Destinos, presentaciones y sucursales existen en la organización. */
  private async assertRefs(tx: Tx, input: CreatePromotion) {
    const byKind = (k: PromotionTargetKind) => [
      ...new Set(input.targets.filter((t) => t.kind === k).map((t) => t.id)),
    ];
    const count = async (k: PromotionTargetKind, ids: string[]) => {
      if (ids.length === 0) return 0;
      const where = { where: { id: { in: ids } } };
      switch (k) {
        case 'product':
          return tx.product.count(where);
        case 'variant':
          return tx.variant.count(where);
        case 'presentation':
          return tx.presentation.count(where);
        case 'category':
          return tx.category.count(where);
        case 'brand':
          return tx.brand.count(where);
      }
    };
    for (const k of Object.keys(FIELD) as PromotionTargetKind[]) {
      const ids = byKind(k);
      if ((await count(k, ids)) !== ids.length) throw invalid('targets', 'not_found');
    }
    const combo = [...new Set(input.comboItems.map((c) => c.presentationId))];
    if (combo.length !== input.comboItems.length) throw invalid('comboItems', 'duplicated');
    if (
      combo.length &&
      (await tx.presentation.count({ where: { id: { in: combo } } })) !== combo.length
    )
      throw invalid('comboItems', 'not_found');
    const branches = [...new Set(input.branchIds)];
    if (
      branches.length &&
      (await tx.branch.count({ where: { id: { in: branches } } })) !== branches.length
    )
      throw invalid('branchIds', 'not_found');
  }

  private auditable(input: CreatePromotion): Record<string, unknown> {
    return {
      ...input,
      targets: input.targets
        .map((t) => `${t.kind}:${t.id}`)
        .sort()
        .join(','),
      comboItems: input.comboItems
        .map((c) => `${c.presentationId}×${Number(c.quantity)}`)
        .sort()
        .join(','),
      branchIds: [...input.branchIds].sort().join(','),
      channels: [...input.channels].sort().join(','),
    };
  }

  private targetOf(t: Row['targets'][number]): { kind: PromotionTargetKind; id: string } {
    for (const k of Object.keys(FIELD) as PromotionTargetKind[]) {
      const id = t[FIELD[k]];
      if (id) return { kind: k, id };
    }
    throw new Error('promotion_target sin destino');
  }

  /** Nombres legibles de destinos y presentaciones de combo. */
  private async labels(tx: Tx, rows: Row[]): Promise<Map<string, string>> {
    const all = rows.flatMap((r) => r.targets.map((t) => this.targetOf(t)));
    const ids = (k: PromotionTargetKind) => all.filter((t) => t.kind === k).map((t) => t.id);
    const presentationIds = [
      ...ids('presentation'),
      ...rows.flatMap((r) => r.comboItems.map((c) => c.presentationId)),
    ];
    const out = new Map<string, string>();
    const [products, variants, presentations, categories, brands] = await Promise.all([
      tx.product.findMany({
        where: { id: { in: ids('product') } },
        select: { id: true, name: true },
      }),
      tx.variant.findMany({
        where: { id: { in: ids('variant') } },
        include: {
          values: { include: { value: { select: { value: true } } } },
          product: {
            select: {
              name: true,
              attributes: { select: { attributeId: true }, orderBy: { position: 'asc' } },
            },
          },
        },
      }),
      tx.presentation.findMany({
        where: { id: { in: presentationIds } },
        include: {
          variant: {
            include: {
              values: { include: { value: { select: { value: true } } } },
              product: {
                select: {
                  name: true,
                  attributes: { select: { attributeId: true }, orderBy: { position: 'asc' } },
                },
              },
            },
          },
        },
      }),
      ids('category').length
        ? tx.category.findMany({ select: { id: true, parentId: true, name: true } })
        : [],
      tx.brand.findMany({ where: { id: { in: ids('brand') } }, select: { id: true, name: true } }),
    ]);
    for (const p of products) out.set(p.id, p.name);
    for (const v of variants)
      out.set(
        v.id,
        [
          v.product.name,
          variantLabel(
            v.values,
            v.product.attributes.map((a) => a.attributeId),
          ),
        ]
          .filter(Boolean)
          .join(' · '),
      );
    for (const p of presentations)
      out.set(
        p.id,
        [
          p.variant.product.name,
          variantLabel(
            p.variant.values,
            p.variant.product.attributes.map((a) => a.attributeId),
          ),
          p.name,
        ]
          .filter(Boolean)
          .join(' · '),
      );
    const { path } = categoryPaths(categories);
    for (const c of categories) out.set(c.id, path(c.id));
    for (const b of brands) out.set(b.id, b.name);
    return out;
  }

  private async one(tx: Tx, id: string, org: OrgContext): Promise<PromotionDto> {
    const row = await tx.promotion.findUnique({ where: { id }, include: INCLUDE });
    if (!row) throw notFound();
    return this.toDto(row, org, await this.labels(tx, [row]));
  }

  private toDto(r: Row, org: OrgContext, labels: Map<string, string>): PromotionDto {
    return {
      id: r.id,
      name: r.name,
      type: r.type,
      isActive: r.isActive,
      stackable: r.stackable,
      priority: r.priority,
      validFrom: toFromDay(r.validFrom, org.timezone),
      validUntil: toUntilDay(r.validTo, org.timezone),
      currency: r.currency,
      percent: dec(r.percent),
      amount: dec(r.amount),
      price: dec(r.price),
      minQuantity: dec(r.minQuantity),
      payQuantity: dec(r.payQuantity),
      channels: r.channels as PromotionDto['channels'],
      branches: r.branches.map((b) => b.branch),
      targets: r.targets.map((t) => {
        const { kind, id } = this.targetOf(t);
        return { kind, id, label: labels.get(id) ?? '' };
      }),
      comboItems: r.comboItems.map((c) => ({
        presentationId: c.presentationId,
        label: labels.get(c.presentationId) ?? '',
        quantity: c.quantity.toFixed(),
      })),
      version: r.version,
    };
  }

  private actor(): string | null {
    return this.access.current().memberId;
  }

  private async record(
    tx: Tx,
    eventType: DomainEventType,
    id: string,
    changes: Prisma.InputJsonObject,
  ) {
    await this.audit.record(tx, {
      category: 'data',
      action: eventType,
      entityType: 'promotion',
      entityId: id,
      changes,
    });
    await this.outbox.record(tx, {
      eventType,
      entityType: 'promotion',
      entityId: id,
      payload: { fields: Object.keys(changes) },
    });
  }
}
