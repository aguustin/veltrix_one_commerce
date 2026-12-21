import { z } from 'zod';

/**
 * Estructura operativa de Commerce (02 §11, 03 §5): sucursales, depósitos y ubicaciones.
 * Pertenecen a Commerce; la plataforma no los conoce. Se desactivan, nunca se eliminan:
 * las operaciones confirmadas los referencian.
 */
const Id = z.string().uuid();
const Code = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[A-Za-z0-9_-]+$/, { message: 'Only letters, digits, - and _' });
const Name = z.string().trim().min(1).max(120);
const Optional = (max: number) => z.string().trim().max(max).nullish();

export const BranchSchema = z.object({
  id: Id,
  code: z.string(),
  name: z.string(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  /** null = la de la organización. */
  timezone: z.string().nullable(),
  isActive: z.boolean(),
  warehouseCount: z.number().int(),
  version: z.number().int(),
});

export const CreateBranchSchema = z
  .object({
    code: Code,
    name: Name,
    address: Optional(300),
    phone: Optional(40),
    timezone: z.string().min(1).max(64).nullish(),
    /** Alta rápida: crea también el depósito principal de la sucursal (04 §6). */
    createDefaultWarehouse: z.boolean().default(true),
  })
  .strict();

export const UpdateBranchSchema = z
  .object({
    code: Code.optional(),
    name: Name.optional(),
    address: Optional(300),
    phone: Optional(40),
    timezone: z.string().min(1).max(64).nullable().optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export const WarehouseKind = z.enum(['sales_floor', 'storage', 'transit', 'quarantine']);
export type WarehouseKind = z.infer<typeof WarehouseKind>;

export const WarehouseSchema = z.object({
  id: Id,
  branchId: Id,
  code: z.string(),
  name: z.string(),
  kind: WarehouseKind,
  /** Depósito que usan por defecto las operaciones de la sucursal. Uno por sucursal. */
  isDefault: z.boolean(),
  /** Admite ventas desde este depósito. */
  allowsSales: z.boolean(),
  isActive: z.boolean(),
  locationCount: z.number().int(),
  version: z.number().int(),
});

export const CreateWarehouseSchema = z
  .object({
    branchId: Id,
    code: Code,
    name: Name,
    kind: WarehouseKind.default('storage'),
    isDefault: z.boolean().default(false),
    allowsSales: z.boolean().default(true),
  })
  .strict();

export const UpdateWarehouseSchema = z
  .object({
    code: Code.optional(),
    name: Name.optional(),
    kind: WarehouseKind.optional(),
    isDefault: z.literal(true).optional(),
    allowsSales: z.boolean().optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

/** Ubicación interna opcional de un depósito (pasillo, estante, bin). */
export const LocationSchema = z.object({
  id: Id,
  warehouseId: Id,
  code: z.string(),
  name: z.string().nullable(),
  isActive: z.boolean(),
  version: z.number().int(),
});

export const CreateLocationSchema = z
  .object({ warehouseId: Id, code: Code, name: Optional(120) })
  .strict();

export const UpdateLocationSchema = z
  .object({
    code: Code.optional(),
    name: Optional(120),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export type BranchDto = z.infer<typeof BranchSchema>;
export type CreateBranch = z.infer<typeof CreateBranchSchema>;
export type UpdateBranch = z.infer<typeof UpdateBranchSchema>;
export type WarehouseDto = z.infer<typeof WarehouseSchema>;
export type CreateWarehouse = z.infer<typeof CreateWarehouseSchema>;
export type UpdateWarehouse = z.infer<typeof UpdateWarehouseSchema>;
export type LocationDto = z.infer<typeof LocationSchema>;
export type CreateLocation = z.infer<typeof CreateLocationSchema>;
export type UpdateLocation = z.infer<typeof UpdateLocationSchema>;
