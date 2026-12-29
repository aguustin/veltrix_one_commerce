import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type BranchDto,
  type CreateBranch,
  type CreateLocation,
  type CreateWarehouse,
  type LocationDto,
  type UpdateBranch,
  type UpdateLocation,
  type UpdateWarehouse,
  type WarehouseDto,
} from '@commerce/contracts';
import { Prisma, type Branch, type Location, type Warehouse } from '@commerce/db';
import { isValidTimeZone } from '@commerce/i18n';
import { newId } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import { assertPlanLimit } from '../../core/entitlements/plan-limits';

type Fields = Record<string, unknown>;
type BranchRow = Branch & { _count: { warehouses: number } };
type WarehouseRow = Warehouse & { _count: { locations: number } };

const duplicated = (path: string) =>
  new AppError(ErrorCode.conflict, undefined, [{ path, code: 'duplicated' }]);
const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

/** Traduce la violación de una clave única de código a un error de campo. */
async function uniqueCode<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw duplicated('code');
    }
    throw err;
  }
}

const toBranch = (b: BranchRow): BranchDto => ({
  id: b.id,
  code: b.code,
  name: b.name,
  address: b.address,
  phone: b.phone,
  timezone: b.timezone,
  isActive: b.isActive,
  warehouseCount: b._count.warehouses,
  version: b.version,
});
const toWarehouse = (w: WarehouseRow): WarehouseDto => ({
  id: w.id,
  branchId: w.branchId,
  code: w.code,
  name: w.name,
  kind: w.kind,
  isDefault: w.isDefault,
  allowsSales: w.allowsSales,
  isActive: w.isActive,
  locationCount: w._count.locations,
  version: w.version,
});
const toLocation = (l: Location): LocationDto => ({
  id: l.id,
  warehouseId: l.warehouseId,
  code: l.code,
  name: l.name,
  isActive: l.isActive,
  version: l.version,
});

const BRANCH_COUNT = { _count: { select: { warehouses: true } } } as const;
const WAREHOUSE_COUNT = { _count: { select: { locations: true } } } as const;

/**
 * Sucursales, depósitos y ubicaciones (02 §11, 03 §5). Se desactivan, nunca se eliminan: las
 * operaciones confirmadas los referencian. Toda modificación se audita y publica en el outbox.
 */
@Injectable()
export class StructureService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  // ── Consulta ─────────────────────────────────────────────────
  /** Sucursales en las que el miembro puede trabajar: las asignadas, o todas si administra. */
  myBranches(): Promise<{ items: BranchDto[]; defaultBranchId: string | null }> {
    const ctx = this.access.current();
    const all = ctx.role?.isLocked || this.access.has(ctx, 'settings.branches.manage');
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.branch.findMany({
        where: { isActive: true, ...(all ? {} : { id: { in: [...ctx.branchIds] } }) },
        include: BRANCH_COUNT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
      const items = rows.map(toBranch);
      const fallback = items[0]?.id ?? null;
      const preferred = items.some((b) => b.id === ctx.defaultBranchId)
        ? ctx.defaultBranchId
        : null;
      return { items, defaultBranchId: preferred ?? fallback };
    });
  }

  listBranches(): Promise<{ items: BranchDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.branch.findMany({
        include: BRANCH_COUNT,
        orderBy: [{ isActive: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      });
      return { items: rows.map(toBranch) };
    });
  }

  listWarehouses(branchId?: string): Promise<{ items: WarehouseDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.warehouse.findMany({
        where: branchId ? { branchId } : {},
        include: WAREHOUSE_COUNT,
        orderBy: [{ isActive: 'desc' }, { isDefault: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      });
      return { items: rows.map(toWarehouse) };
    });
  }

  listLocations(warehouseId: string): Promise<{ items: LocationDto[] }> {
    return this.tenantDb.run(async (tx) => {
      await this.findWarehouse(tx, warehouseId);
      const rows = await tx.location.findMany({
        where: { warehouseId },
        orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
      });
      return { items: rows.map(toLocation) };
    });
  }

  // ── Sucursales ───────────────────────────────────────────────
  createBranch(input: CreateBranch): Promise<BranchDto> {
    this.assertTimezone(input.timezone);
    return this.tenantDb.run((tx) =>
      uniqueCode(async () => {
        const actor = this.actor();
        await assertPlanLimit(tx, 'commerce.branches');
        const id = newId();
        const data = {
          code: input.code,
          name: input.name,
          address: input.address ?? null,
          phone: input.phone ?? null,
          timezone: input.timezone ?? null,
        };
        await tx.branch.create({
          data: {
            id,
            organizationId: currentOrganizationId(),
            ...data,
            createdBy: actor,
            updatedBy: actor,
          },
        });
        await this.record(
          tx,
          DomainEventType.branchCreated,
          'branch',
          id,
          id,
          diff<Fields>({}, data),
        );
        if (input.createDefaultWarehouse) {
          await this.insertWarehouse(tx, {
            branchId: id,
            code: `${input.code}-01`.slice(0, 20),
            name: 'Depósito principal',
            kind: 'storage',
            isDefault: true,
            allowsSales: true,
          });
        }
        return toBranch(await this.findBranch(tx, id));
      }),
    );
  }

  updateBranch(id: string, input: UpdateBranch): Promise<BranchDto> {
    this.assertTimezone(input.timezone);
    return this.tenantDb.run((tx) =>
      uniqueCode(async () => {
        const branch = await this.findBranch(tx, id);
        if (branch.version !== input.version) throw new AppError(ErrorCode.versionConflict);
        const { version: _v, ...rest } = input;
        const fields = Object.fromEntries(
          Object.entries(rest).filter(([, v]) => v !== undefined),
        ) as Partial<Omit<UpdateBranch, 'version'>>;
        if (fields.isActive === false && branch.isActive) {
          const others = await tx.branch.count({ where: { isActive: true, id: { not: id } } });
          if (others === 0) {
            throw new AppError(ErrorCode.conflict, undefined, [
              { path: 'isActive', code: 'last_active_branch' },
            ]);
          }
        }
        if (fields.isActive === true && !branch.isActive) {
          await assertPlanLimit(tx, 'commerce.branches');
        }
        const changes = diff<Fields>(branch, fields);
        if (Object.keys(changes).length === 0) return toBranch(branch);
        await tx.branch.update({
          where: { id },
          data: { ...fields, updatedBy: this.actor(), version: { increment: 1 } },
        });
        await this.record(tx, DomainEventType.branchUpdated, 'branch', id, id, changes);
        return toBranch(await this.findBranch(tx, id));
      }),
    );
  }

  // ── Depósitos ────────────────────────────────────────────────
  createWarehouse(input: CreateWarehouse): Promise<WarehouseDto> {
    return this.tenantDb.run((tx) =>
      uniqueCode(async () => {
        const branch = await this.findBranch(tx, input.branchId);
        if (!branch.isActive) throw invalid('branchId', 'inactive_branch');
        // El primer depósito de una sucursal es el predeterminado.
        const isFirst = (await tx.warehouse.count({ where: { branchId: branch.id } })) === 0;
        const id = await this.insertWarehouse(tx, {
          ...input,
          isDefault: input.isDefault || isFirst,
        });
        return toWarehouse(await this.findWarehouse(tx, id));
      }),
    );
  }

  updateWarehouse(id: string, input: UpdateWarehouse): Promise<WarehouseDto> {
    return this.tenantDb.run((tx) =>
      uniqueCode(async () => {
        const wh = await this.findWarehouse(tx, id);
        if (wh.version !== input.version) throw new AppError(ErrorCode.versionConflict);
        const { version: _v, ...rest } = input;
        const fields = Object.fromEntries(
          Object.entries(rest).filter(([, v]) => v !== undefined),
        ) as Partial<Omit<UpdateWarehouse, 'version'>>;
        const deactivating = fields.isActive === false && wh.isActive;
        if (deactivating && (wh.isDefault || fields.isDefault)) {
          // La sucursal siempre conserva un depósito predeterminado activo.
          throw new AppError(ErrorCode.conflict, undefined, [
            { path: 'isActive', code: 'default_warehouse' },
          ]);
        }
        if (fields.isDefault && !wh.isActive && fields.isActive !== true) {
          throw invalid('isDefault', 'inactive_warehouse');
        }
        const changes = diff<Fields>(wh, fields);
        if (Object.keys(changes).length === 0) return toWarehouse(wh);
        if (fields.isDefault && !wh.isDefault) {
          await tx.warehouse.updateMany({
            where: { branchId: wh.branchId, isDefault: true },
            data: { isDefault: false, version: { increment: 1 } },
          });
        }
        await tx.warehouse.update({
          where: { id },
          data: { ...fields, updatedBy: this.actor(), version: { increment: 1 } },
        });
        await this.record(
          tx,
          DomainEventType.warehouseUpdated,
          'warehouse',
          id,
          wh.branchId,
          changes,
        );
        return toWarehouse(await this.findWarehouse(tx, id));
      }),
    );
  }

  // ── Ubicaciones ──────────────────────────────────────────────
  createLocation(input: CreateLocation): Promise<LocationDto> {
    return this.tenantDb.run(async (tx) => {
      const wh = await this.findWarehouse(tx, input.warehouseId);
      if (!wh.isActive) throw invalid('warehouseId', 'inactive_warehouse');
      return uniqueCode(async () => {
        const actor = this.actor();
        const id = newId();
        const data = { code: input.code, name: input.name ?? null };
        await tx.location.create({
          data: {
            id,
            organizationId: currentOrganizationId(),
            warehouseId: wh.id,
            ...data,
            createdBy: actor,
            updatedBy: actor,
          },
        });
        await this.record(
          tx,
          DomainEventType.locationCreated,
          'location',
          id,
          wh.branchId,
          diff<Fields>({}, data),
        );
        return toLocation(await tx.location.findFirstOrThrow({ where: { id } }));
      });
    });
  }

  updateLocation(id: string, input: UpdateLocation): Promise<LocationDto> {
    return this.tenantDb.run(async (tx) => {
      const loc = await tx.location.findFirst({ where: { id }, include: { warehouse: true } });
      if (!loc) throw new AppError(ErrorCode.notFound);
      if (loc.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const { version: _v, ...rest } = input;
      const fields = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
      const changes = diff<Fields>(loc, fields);
      if (Object.keys(changes).length === 0) return toLocation(loc);
      return uniqueCode(async () => {
        await tx.location.update({
          where: { id },
          data: { ...fields, updatedBy: this.actor(), version: { increment: 1 } },
        });
        await this.record(
          tx,
          DomainEventType.locationUpdated,
          'location',
          id,
          loc.warehouse.branchId,
          changes,
        );
        return toLocation(await tx.location.findFirstOrThrow({ where: { id } }));
      });
    });
  }

  // ── Internos ─────────────────────────────────────────────────
  private async insertWarehouse(
    tx: Tx,
    input: Omit<CreateWarehouse, 'kind' | 'isDefault' | 'allowsSales'> &
      Pick<WarehouseDto, 'kind' | 'isDefault' | 'allowsSales'>,
  ): Promise<string> {
    const actor = this.actor();
    const id = newId();
    if (input.isDefault) {
      await tx.warehouse.updateMany({
        where: { branchId: input.branchId, isDefault: true },
        data: { isDefault: false, version: { increment: 1 } },
      });
    }
    const data = {
      code: input.code,
      name: input.name,
      kind: input.kind,
      isDefault: input.isDefault,
      allowsSales: input.allowsSales,
    };
    await tx.warehouse.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        branchId: input.branchId,
        ...data,
        createdBy: actor,
        updatedBy: actor,
      },
    });
    await this.record(
      tx,
      DomainEventType.warehouseCreated,
      'warehouse',
      id,
      input.branchId,
      diff<Fields>({}, data),
    );
    return id;
  }

  private async findBranch(tx: Tx, id: string): Promise<BranchRow> {
    const row = await tx.branch.findFirst({ where: { id }, include: BRANCH_COUNT });
    if (!row) throw new AppError(ErrorCode.notFound);
    return row;
  }

  private async findWarehouse(tx: Tx, id: string): Promise<WarehouseRow> {
    const row = await tx.warehouse.findFirst({ where: { id }, include: WAREHOUSE_COUNT });
    if (!row) throw new AppError(ErrorCode.notFound);
    return row;
  }

  private assertTimezone(tz: string | null | undefined): void {
    if (tz && !isValidTimeZone(tz)) throw invalid('timezone', 'invalid_timezone');
  }

  private actor(): string {
    return this.access.current().memberId;
  }

  private async record(
    tx: Tx,
    eventType: DomainEventType,
    entityType: 'branch' | 'warehouse' | 'location',
    entityId: string,
    branchId: string,
    changes: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'administration',
      action: eventType,
      entityType,
      entityId,
      branchId,
      changes,
    });
    await this.outbox.record(tx, {
      eventType,
      entityType,
      entityId,
      payload: { branchId, fields: Object.keys(changes) },
    });
  }
}
