import { Injectable } from '@nestjs/common';
import {
  CATEGORY_MAX_DEPTH,
  DomainEventType,
  type AttributeDto,
  type BrandDto,
  type CategoryDto,
  type CreateAttribute,
  type CreateAttributeValue,
  type CreateBrand,
  type CreateCategory,
  type UpdateAttribute,
  type UpdateAttributeValue,
  type UpdateBrand,
  type UpdateCategory,
} from '@commerce/contracts';
import type { Prisma } from '@commerce/db';
import { newId } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import {
  assertVersion,
  categoryPaths,
  conflict,
  defined,
  invalid,
  notFound,
  unique,
  type Fields,
} from './catalog-common';

const byName = (target: string) => (target.toLowerCase().includes('value') ? 'value' : 'name');

/** Categorías, marcas y atributos (02 §2). Se desactivan; nunca se eliminan. */
@Injectable()
export class TaxonomyService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  // ── Categorías ───────────────────────────────────────────────
  listCategories(): Promise<{ items: CategoryDto[] }> {
    return this.tenantDb.run(async (tx) => ({ items: await this.categories(tx) }));
  }

  private async categories(tx: Tx): Promise<CategoryDto[]> {
    const rows = await tx.category.findMany({
      include: { _count: { select: { products: true } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const { chain, path } = categoryPaths(rows);
    return rows
      .map((c) => ({
        id: c.id,
        parentId: c.parentId,
        name: c.name,
        path: path(c.id),
        depth: (chain.get(c.id)?.length ?? 1) - 1,
        isActive: c.isActive,
        productCount: c._count.products,
        version: c.version,
      }))
      .sort((a, b) => a.path.localeCompare(b.path, 'es'));
  }

  createCategory(input: CreateCategory): Promise<CategoryDto> {
    return this.tenantDb.run((tx) =>
      unique(async () => {
        if (input.parentId) await this.assertParent(tx, null, input.parentId);
        const id = newId();
        await tx.category.create({
          data: {
            id,
            organizationId: currentOrganizationId(),
            name: input.name,
            parentId: input.parentId,
            createdBy: this.actor(),
            updatedBy: this.actor(),
          },
        });
        await this.record(
          tx,
          DomainEventType.categoryCreated,
          'category',
          id,
          diff<Fields>({}, input),
        );
        return this.categoryOf(tx, id);
      }, byName),
    );
  }

  updateCategory(id: string, input: UpdateCategory): Promise<CategoryDto> {
    return this.tenantDb.run((tx) =>
      unique(async () => {
        const row = await tx.category.findUnique({ where: { id } });
        if (!row) throw notFound();
        assertVersion(row.version, input.version);
        const { version: _v, ...rest } = input;
        const fields = defined(rest);
        if (fields.parentId) await this.assertParent(tx, id, fields.parentId);
        const changes = diff<Fields>(row, fields);
        if (Object.keys(changes).length > 0) {
          await tx.category.update({
            where: { id },
            data: { ...fields, updatedBy: this.actor(), version: { increment: 1 } },
          });
          await this.record(tx, DomainEventType.categoryUpdated, 'category', id, changes);
        }
        return this.categoryOf(tx, id);
      }, byName),
    );
  }

  /** La categoría padre existe, no es la propia ni una descendiente y no supera la profundidad. */
  private async assertParent(tx: Tx, id: string | null, parentId: string): Promise<void> {
    const rows = await tx.category.findMany({ select: { id: true, parentId: true, name: true } });
    const { chain } = categoryPaths(rows);
    const ancestors = chain.get(parentId);
    if (!ancestors) throw invalid('parentId', 'not_found');
    if (id && ancestors.includes(id)) throw invalid('parentId', 'cycle');
    // Profundidad del subárbol que se mueve.
    let below = 0;
    if (id) {
      for (const [, ids] of chain) {
        const at = ids.indexOf(id);
        if (at > 0) below = Math.max(below, at);
      }
    }
    if (ancestors.length + 1 + below > CATEGORY_MAX_DEPTH) throw invalid('parentId', 'too_deep');
  }

  private async categoryOf(tx: Tx, id: string): Promise<CategoryDto> {
    const found = (await this.categories(tx)).find((c) => c.id === id);
    if (!found) throw notFound();
    return found;
  }

  // ── Marcas ───────────────────────────────────────────────────
  listBrands(): Promise<{ items: BrandDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.brand.findMany({
        include: { _count: { select: { products: true } } },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
      return { items: rows.map((b) => this.toBrand(b)) };
    });
  }

  createBrand(input: CreateBrand): Promise<BrandDto> {
    return this.tenantDb.run((tx) =>
      unique(async () => {
        const id = newId();
        const row = await tx.brand.create({
          data: {
            id,
            organizationId: currentOrganizationId(),
            name: input.name,
            createdBy: this.actor(),
            updatedBy: this.actor(),
          },
          include: { _count: { select: { products: true } } },
        });
        await this.record(tx, DomainEventType.brandCreated, 'brand', id, diff<Fields>({}, input));
        return this.toBrand(row);
      }, byName),
    );
  }

  updateBrand(id: string, input: UpdateBrand): Promise<BrandDto> {
    return this.tenantDb.run((tx) =>
      unique(async () => {
        const row = await tx.brand.findUnique({ where: { id } });
        if (!row) throw notFound();
        assertVersion(row.version, input.version);
        const { version: _v, ...rest } = input;
        const fields = defined(rest);
        const changes = diff<Fields>(row, fields);
        if (Object.keys(changes).length > 0) {
          await tx.brand.update({
            where: { id },
            data: { ...fields, updatedBy: this.actor(), version: { increment: 1 } },
          });
          await this.record(tx, DomainEventType.brandUpdated, 'brand', id, changes);
        }
        const updated = await tx.brand.findUniqueOrThrow({
          where: { id },
          include: { _count: { select: { products: true } } },
        });
        return this.toBrand(updated);
      }, byName),
    );
  }

  private toBrand(b: {
    id: string;
    name: string;
    isActive: boolean;
    version: number;
    _count: { products: number };
  }): BrandDto {
    return {
      id: b.id,
      name: b.name,
      isActive: b.isActive,
      productCount: b._count.products,
      version: b.version,
    };
  }

  // ── Atributos ────────────────────────────────────────────────
  listAttributes(): Promise<{ items: AttributeDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.attribute.findMany({
        include: { values: { orderBy: [{ sortOrder: 'asc' }, { value: 'asc' }] } },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
      return { items: rows.map((a) => this.toAttribute(a)) };
    });
  }

  createAttribute(input: CreateAttribute): Promise<AttributeDto> {
    return this.tenantDb.run((tx) =>
      unique(async () => {
        const id = newId();
        const organizationId = currentOrganizationId();
        await tx.attribute.create({
          data: {
            id,
            organizationId,
            name: input.name,
            createdBy: this.actor(),
            updatedBy: this.actor(),
          },
        });
        if (input.values.length > 0) {
          await tx.attributeValue.createMany({
            data: input.values.map((value, i) => ({
              id: newId(),
              organizationId,
              attributeId: id,
              value,
              sortOrder: i,
            })),
          });
        }
        await this.record(
          tx,
          DomainEventType.attributeCreated,
          'attribute',
          id,
          diff<Fields>({}, input),
        );
        return this.attributeOf(tx, id);
      }, byName),
    );
  }

  updateAttribute(id: string, input: UpdateAttribute): Promise<AttributeDto> {
    return this.tenantDb.run((tx) =>
      unique(async () => {
        const row = await tx.attribute.findUnique({ where: { id } });
        if (!row) throw notFound();
        assertVersion(row.version, input.version);
        const { version: _v, ...rest } = input;
        const fields = defined(rest);
        const changes = diff<Fields>(row, fields);
        if (Object.keys(changes).length > 0) {
          await tx.attribute.update({
            where: { id },
            data: { ...fields, updatedBy: this.actor(), version: { increment: 1 } },
          });
          await this.record(tx, DomainEventType.attributeUpdated, 'attribute', id, changes);
        }
        return this.attributeOf(tx, id);
      }, byName),
    );
  }

  addAttributeValue(attributeId: string, input: CreateAttributeValue): Promise<AttributeDto> {
    return this.tenantDb.run((tx) =>
      unique(async () => {
        const attribute = await tx.attribute.findUnique({ where: { id: attributeId } });
        if (!attribute) throw notFound();
        const last = await tx.attributeValue.aggregate({
          where: { attributeId },
          _max: { sortOrder: true },
        });
        await tx.attributeValue.create({
          data: {
            id: newId(),
            organizationId: currentOrganizationId(),
            attributeId,
            value: input.value,
            sortOrder: (last._max.sortOrder ?? -1) + 1,
          },
        });
        await this.record(tx, DomainEventType.attributeUpdated, 'attribute', attributeId, {
          values: { from: null, to: input.value },
        });
        return this.attributeOf(tx, attributeId);
      }, byName),
    );
  }

  updateAttributeValue(valueId: string, input: UpdateAttributeValue): Promise<AttributeDto> {
    return this.tenantDb.run((tx) =>
      unique(async () => {
        const row = await tx.attributeValue.findUnique({ where: { id: valueId } });
        if (!row) throw notFound();
        assertVersion(row.version, input.version);
        const { version: _v, ...rest } = input;
        const fields = defined(rest);
        if (fields.isActive === false && row.isActive) {
          const inUse = await tx.variantAttributeValue.count({
            where: { valueId, variant: { isActive: true } },
          });
          if (inUse > 0) throw conflict('isActive', 'in_use');
        }
        const changes = diff<Fields>(row, fields);
        if (Object.keys(changes).length > 0) {
          await tx.attributeValue.update({
            where: { id: valueId },
            data: { ...fields, version: { increment: 1 } },
          });
          await this.record(tx, DomainEventType.attributeUpdated, 'attribute', row.attributeId, {
            [`value:${row.value}`]: changes,
          });
        }
        return this.attributeOf(tx, row.attributeId);
      }, byName),
    );
  }

  private async attributeOf(tx: Tx, id: string): Promise<AttributeDto> {
    const row = await tx.attribute.findUnique({
      where: { id },
      include: { values: { orderBy: [{ sortOrder: 'asc' }, { value: 'asc' }] } },
    });
    if (!row) throw notFound();
    return this.toAttribute(row);
  }

  private toAttribute(a: Prisma.AttributeGetPayload<{ include: { values: true } }>): AttributeDto {
    return {
      id: a.id,
      name: a.name,
      isActive: a.isActive,
      version: a.version,
      values: a.values.map((v) => ({
        id: v.id,
        value: v.value,
        sortOrder: v.sortOrder,
        isActive: v.isActive,
        version: v.version,
      })),
    };
  }

  // ── Comunes ──────────────────────────────────────────────────
  private actor(): string | null {
    return this.access.current().memberId;
  }

  private async record(
    tx: Tx,
    eventType: DomainEventType,
    entityType: string,
    entityId: string,
    changes: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'data',
      action: eventType,
      entityType,
      entityId,
      changes,
    });
    await this.outbox.record(tx, {
      eventType,
      entityType,
      entityId,
      payload: { fields: Object.keys(changes) },
    });
  }
}
