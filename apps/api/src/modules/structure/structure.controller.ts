import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  CreateBranchSchema,
  CreateLocationSchema,
  CreateWarehouseSchema,
  UpdateBranchSchema,
  UpdateLocationSchema,
  UpdateWarehouseSchema,
  type CreateBranch,
  type CreateLocation,
  type CreateWarehouse,
  type UpdateBranch,
  type UpdateLocation,
  type UpdateWarehouse,
} from '@commerce/contracts';
import { z } from 'zod';
import { AnyMember, RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { StructureService } from './structure.service';

const Id = new ZodPipe(z.string().uuid());
const WarehouseQuery = new ZodPipe(z.object({ branchId: z.string().uuid().optional() }).strict());

@Controller()
export class StructureController {
  constructor(private readonly structure: StructureService) {}

  /** Sucursales disponibles para el selector del usuario (04 §4). */
  @Get('me/branches')
  @AnyMember()
  mine() {
    return this.structure.myBranches();
  }

  @Get('branches')
  @RequirePermission('settings.branches.manage', 'members.manage')
  branches() {
    return this.structure.listBranches();
  }

  @Post('branches')
  @RequirePermission('settings.branches.manage')
  createBranch(@Body(new ZodPipe(CreateBranchSchema)) body: CreateBranch) {
    return this.structure.createBranch(body);
  }

  @Patch('branches/:id')
  @RequirePermission('settings.branches.manage')
  updateBranch(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateBranchSchema)) body: UpdateBranch,
  ) {
    return this.structure.updateBranch(id, body);
  }

  @Get('warehouses')
  @RequirePermission('settings.branches.manage')
  warehouses(@Query(WarehouseQuery) query: { branchId?: string }) {
    return this.structure.listWarehouses(query.branchId);
  }

  @Post('warehouses')
  @RequirePermission('settings.branches.manage')
  createWarehouse(@Body(new ZodPipe(CreateWarehouseSchema)) body: CreateWarehouse) {
    return this.structure.createWarehouse(body);
  }

  @Patch('warehouses/:id')
  @RequirePermission('settings.branches.manage')
  updateWarehouse(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateWarehouseSchema)) body: UpdateWarehouse,
  ) {
    return this.structure.updateWarehouse(id, body);
  }

  @Get('warehouses/:id/locations')
  @RequirePermission('settings.branches.manage')
  locations(@Param('id', Id) id: string) {
    return this.structure.listLocations(id);
  }

  @Post('locations')
  @RequirePermission('settings.branches.manage')
  createLocation(@Body(new ZodPipe(CreateLocationSchema)) body: CreateLocation) {
    return this.structure.createLocation(body);
  }

  @Patch('locations/:id')
  @RequirePermission('settings.branches.manage')
  updateLocation(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateLocationSchema)) body: UpdateLocation,
  ) {
    return this.structure.updateLocation(id, body);
  }
}
