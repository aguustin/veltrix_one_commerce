import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import {
  CloseTransferSchema,
  CountQuerySchema,
  CreateCountSchema,
  CreateOperationSchema,
  CreateReservationSchema,
  CreateTransferSchema,
  DecideOperationSchema,
  DispatchTransferSchema,
  MovementQuerySchema,
  OperationQuerySchema,
  ReceiveTransferSchema,
  ReleaseReservationSchema,
  ReplenishmentQuerySchema,
  ReservationQuerySchema,
  ReverseOperationSchema,
  SetCountLinesSchema,
  SetRulesSchema,
  StockQuerySchema,
  SubmitCountSchema,
  TransferQuerySchema,
  UpdateInventorySettingsSchema,
  UpdateTransferSchema,
  VersionOnlySchema,
  type CloseTransfer,
  type CountQuery,
  type CreateCount,
  type CreateOperation,
  type CreateReservation,
  type CreateTransfer,
  type DecideOperation,
  type DispatchTransfer,
  type MovementQuery,
  type OperationQuery,
  type ReceiveTransfer,
  type ReleaseReservation,
  type ReplenishmentQuery,
  type ReservationQuery,
  type ReverseOperation,
  type SetCountLines,
  type SetRules,
  type StockQuery,
  type SubmitCount,
  type TransferQuery,
  type UpdateInventorySettings,
  type UpdateTransfer,
  type VersionOnly,
} from '@commerce/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { CountsService } from './counts.service';
import { OperationsService } from './operations.service';
import { ReplenishmentService } from './replenishment.service';
import { ReservationsService } from './reservations.service';
import { StockService } from './stock.service';
import { TransfersService } from './transfers.service';

const Id = new ZodPipe(z.string().uuid());
const LotsQuery = new ZodPipe(
  z.object({ variantId: z.string().uuid(), warehouseId: z.string().uuid().optional() }).strict(),
);
const body = <T extends z.ZodTypeAny>(schema: T) => Body(new ZodPipe(schema));
const query = <T extends z.ZodTypeAny>(schema: T) => Query(new ZodPipe(schema));

/** Inventario (02 §3, Etapa 3). Las sucursales se validan en cada servicio. */
@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly stock: StockService,
    private readonly operations: OperationsService,
    private readonly reservations: ReservationsService,
    private readonly transfers: TransfersService,
    private readonly counts: CountsService,
    private readonly replenishment: ReplenishmentService,
  ) {}

  // ── Existencias ────────────────────────────────────────────
  @Get('warehouses')
  @RequirePermission('inventory.view')
  warehouses() {
    return this.stock.warehouses();
  }

  @Get('stock')
  @RequirePermission('inventory.view')
  list(@query(StockQuerySchema) q: StockQuery) {
    return this.stock.list(q);
  }

  @Get('stock/:variantId')
  @RequirePermission('inventory.view')
  detail(@Param('variantId', Id) variantId: string) {
    return this.stock.detail(variantId);
  }

  @Get('lots')
  @RequirePermission('inventory.view')
  lots(@Query(LotsQuery) q: { variantId: string; warehouseId?: string }) {
    return this.stock.lots(q.variantId, q.warehouseId);
  }

  // ── Operaciones y movimientos ──────────────────────────────
  @Get('operations')
  @RequirePermission('inventory.view')
  operationList(@query(OperationQuerySchema) q: OperationQuery) {
    return this.operations.list(q);
  }

  @Post('operations')
  @RequirePermission('inventory.move')
  createOperation(@body(CreateOperationSchema) input: CreateOperation) {
    return this.operations.create(input);
  }

  @Get('operations/:id')
  @RequirePermission('inventory.view')
  operation(@Param('id', Id) id: string) {
    return this.operations.detail(id);
  }

  @Post('operations/:id/approve')
  @HttpCode(200)
  @RequirePermission('inventory.adjust.approve')
  approve(@Param('id', Id) id: string, @body(DecideOperationSchema) input: DecideOperation) {
    return this.operations.approve(id, input);
  }

  @Post('operations/:id/reject')
  @HttpCode(200)
  @RequirePermission('inventory.adjust.approve')
  reject(@Param('id', Id) id: string, @body(DecideOperationSchema) input: DecideOperation) {
    return this.operations.reject(id, input);
  }

  @Post('operations/:id/reverse')
  @HttpCode(200)
  @RequirePermission('inventory.adjust.approve')
  reverse(@Param('id', Id) id: string, @body(ReverseOperationSchema) input: ReverseOperation) {
    return this.operations.reverse(id, input);
  }

  @Get('movements')
  @RequirePermission('inventory.view')
  movements(@query(MovementQuerySchema) q: MovementQuery) {
    return this.operations.movements(q);
  }

  // ── Reservas ───────────────────────────────────────────────
  @Get('reservations')
  @RequirePermission('inventory.view')
  reservationList(@query(ReservationQuerySchema) q: ReservationQuery) {
    return this.reservations.list(q);
  }

  @Post('reservations')
  @RequirePermission('inventory.move')
  reserve(@body(CreateReservationSchema) input: CreateReservation) {
    return this.reservations.create(input);
  }

  @Post('reservations/:id/release')
  @HttpCode(200)
  @RequirePermission('inventory.move')
  release(@Param('id', Id) id: string, @body(ReleaseReservationSchema) input: ReleaseReservation) {
    return this.reservations.release(id, input);
  }

  // ── Transferencias ─────────────────────────────────────────
  @Get('transfers')
  @RequirePermission('inventory.view')
  transferList(@query(TransferQuerySchema) q: TransferQuery) {
    return this.transfers.list(q);
  }

  @Post('transfers')
  @RequirePermission('inventory.transfer')
  createTransfer(@body(CreateTransferSchema) input: CreateTransfer) {
    return this.transfers.create(input);
  }

  @Get('transfers/:id')
  @RequirePermission('inventory.view')
  transfer(@Param('id', Id) id: string) {
    return this.transfers.detail(id);
  }

  @Patch('transfers/:id')
  @RequirePermission('inventory.transfer')
  updateTransfer(@Param('id', Id) id: string, @body(UpdateTransferSchema) input: UpdateTransfer) {
    return this.transfers.update(id, input);
  }

  @Post('transfers/:id/dispatch')
  @HttpCode(200)
  @RequirePermission('inventory.transfer')
  dispatch(@Param('id', Id) id: string, @body(DispatchTransferSchema) input: DispatchTransfer) {
    return this.transfers.dispatch(id, input);
  }

  @Post('transfers/:id/receive')
  @HttpCode(200)
  @RequirePermission('inventory.transfer')
  receive(@Param('id', Id) id: string, @body(ReceiveTransferSchema) input: ReceiveTransfer) {
    return this.transfers.receive(id, input);
  }

  @Post('transfers/:id/close')
  @HttpCode(200)
  @RequirePermission('inventory.transfer')
  close(@Param('id', Id) id: string, @body(CloseTransferSchema) input: CloseTransfer) {
    return this.transfers.close(id, input);
  }

  @Post('transfers/:id/cancel')
  @HttpCode(200)
  @RequirePermission('inventory.transfer')
  cancelTransfer(@Param('id', Id) id: string, @body(VersionOnlySchema) input: VersionOnly) {
    return this.transfers.cancel(id, input);
  }

  // ── Recuentos ──────────────────────────────────────────────
  @Get('counts')
  @RequirePermission('inventory.view')
  countList(@query(CountQuerySchema) q: CountQuery) {
    return this.counts.list(q);
  }

  @Post('counts')
  @RequirePermission('inventory.count')
  createCount(@body(CreateCountSchema) input: CreateCount) {
    return this.counts.create(input);
  }

  @Get('counts/:id')
  @RequirePermission('inventory.view')
  count(@Param('id', Id) id: string) {
    return this.counts.detail(id);
  }

  @Put('counts/:id/lines')
  @RequirePermission('inventory.count')
  countLines(@Param('id', Id) id: string, @body(SetCountLinesSchema) input: SetCountLines) {
    return this.counts.setLines(id, input);
  }

  @Post('counts/:id/submit')
  @HttpCode(200)
  @RequirePermission('inventory.count')
  submit(@Param('id', Id) id: string, @body(SubmitCountSchema) input: SubmitCount) {
    return this.counts.submit(id, input);
  }

  @Post('counts/:id/cancel')
  @HttpCode(200)
  @RequirePermission('inventory.count')
  cancelCount(@Param('id', Id) id: string, @body(VersionOnlySchema) input: VersionOnly) {
    return this.counts.cancel(id, input);
  }

  // ── Reposición y configuración ─────────────────────────────
  @Get('replenishment')
  @RequirePermission('inventory.view')
  suggestions(@query(ReplenishmentQuerySchema) q: ReplenishmentQuery) {
    return this.replenishment.list(q);
  }

  @Put('replenishment/rules')
  @RequirePermission('inventory.move')
  rules(@body(SetRulesSchema) input: SetRules) {
    return this.replenishment.setRules(input);
  }

  @Get('settings')
  @RequirePermission('inventory.view', 'settings.organization.manage')
  settings() {
    return this.stock.settings();
  }

  @Patch('settings')
  @RequirePermission('settings.organization.manage')
  updateSettings(@body(UpdateInventorySettingsSchema) input: UpdateInventorySettings) {
    return this.stock.updateSettings(input);
  }
}
