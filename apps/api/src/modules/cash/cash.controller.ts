import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  CancelCashTransferSchema,
  CashShiftQuerySchema,
  CashTransferQuerySchema,
  CloseShiftSchema,
  CorrectClosureSchema,
  CreateCashAuditSchema,
  CreateCashMovementSchema,
  CreateCashRegisterSchema,
  CreateCashTransferSchema,
  DecideCashDifferenceSchema,
  OpenShiftSchema,
  ReceiveCashTransferSchema,
  UpdateCashRegisterSchema,
  UpdateCashSettingsSchema,
  type CancelCashTransfer,
  type CashShiftQuery,
  type CashTransferQuery,
  type CloseShift,
  type CorrectClosure,
  type CreateCashAudit,
  type CreateCashMovement,
  type CreateCashRegister,
  type CreateCashTransfer,
  type DecideCashDifference,
  type OpenShift,
  type ReceiveCashTransfer,
  type UpdateCashRegister,
  type UpdateCashSettings,
} from '@commerce/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { CashService } from './cash.service';
import { TreasuryService } from './treasury.service';

const Id = new ZodPipe(z.string().uuid());
const body = <T extends z.ZodTypeAny>(schema: T) => Body(new ZodPipe(schema));
const query = <T extends z.ZodTypeAny>(schema: T) => Query(new ZodPipe(schema));

/** Caja y tesorería (02 §7). Sucursal y responsable se validan en los servicios. */
@Controller('cash')
export class CashController {
  constructor(
    private readonly cash: CashService,
    private readonly treasury: TreasuryService,
  ) {}

  @Get('registers')
  @RequirePermission('cash.view')
  async registers() {
    return { items: await this.cash.registers() };
  }

  @Post('registers')
  @RequirePermission('cash.treasury.manage')
  createRegister(@body(CreateCashRegisterSchema) input: CreateCashRegister) {
    return this.cash.createRegister(input);
  }

  @Patch('registers/:id')
  @RequirePermission('cash.treasury.manage')
  updateRegister(
    @Param('id', Id) id: string,
    @body(UpdateCashRegisterSchema) input: UpdateCashRegister,
  ) {
    return this.cash.updateRegister(id, input);
  }

  @Get('registers/:id/current')
  @RequirePermission('cash.view')
  async current(@Param('id', Id) id: string) {
    return { shift: await this.cash.current(id) };
  }

  @Get('registers/:id/opening')
  @RequirePermission('cash.view')
  opening(@Param('id', Id) id: string) {
    return this.cash.suggestion(id);
  }

  @Get('shifts')
  @RequirePermission('cash.view')
  shifts(@query(CashShiftQuerySchema) q: CashShiftQuery) {
    return this.cash.list(q);
  }

  @Post('shifts')
  @RequirePermission('cash.operate')
  open(@body(OpenShiftSchema) input: OpenShift) {
    return this.cash.open(input);
  }

  @Get('shifts/:id')
  @RequirePermission('cash.view')
  shift(@Param('id', Id) id: string) {
    return this.cash.detail(id);
  }

  @Post('shifts/:id/close')
  @RequirePermission('cash.operate')
  close(@Param('id', Id) id: string, @body(CloseShiftSchema) input: CloseShift) {
    return this.cash.close(id, input);
  }

  @Post('shifts/:id/movements')
  @RequirePermission('cash.operate')
  move(@Param('id', Id) id: string, @body(CreateCashMovementSchema) input: CreateCashMovement) {
    return this.cash.move(id, input);
  }

  @Post('shifts/:id/audits')
  @RequirePermission('cash.operate')
  audit(@Param('id', Id) id: string, @body(CreateCashAuditSchema) input: CreateCashAudit) {
    return this.treasury.createAudit(id, input);
  }

  @Post('shifts/:id/difference/approve')
  @RequirePermission('cash.difference.approve')
  approveShift(
    @Param('id', Id) id: string,
    @body(DecideCashDifferenceSchema) input: DecideCashDifference,
  ) {
    return this.treasury.decideShift(id, input, 'approved');
  }

  @Post('shifts/:id/difference/reject')
  @RequirePermission('cash.difference.approve')
  rejectShift(
    @Param('id', Id) id: string,
    @body(DecideCashDifferenceSchema) input: DecideCashDifference,
  ) {
    return this.treasury.decideShift(id, input, 'rejected');
  }

  @Post('shifts/:id/corrections')
  @RequirePermission('cash.closure.correct')
  correct(@Param('id', Id) id: string, @body(CorrectClosureSchema) input: CorrectClosure) {
    return this.treasury.correct(id, input);
  }

  @Post('audits/:id/approve')
  @RequirePermission('cash.difference.approve')
  approveAudit(
    @Param('id', Id) id: string,
    @body(DecideCashDifferenceSchema) input: DecideCashDifference,
  ) {
    return this.treasury.decideAudit(id, input, 'approved');
  }

  @Post('audits/:id/reject')
  @RequirePermission('cash.difference.approve')
  rejectAudit(
    @Param('id', Id) id: string,
    @body(DecideCashDifferenceSchema) input: DecideCashDifference,
  ) {
    return this.treasury.decideAudit(id, input, 'rejected');
  }

  @Get('transfers')
  @RequirePermission('cash.view')
  transfers(@query(CashTransferQuerySchema) q: CashTransferQuery) {
    return this.treasury.transfers(q);
  }

  @Post('transfers')
  @RequirePermission('cash.operate')
  send(@body(CreateCashTransferSchema) input: CreateCashTransfer) {
    return this.treasury.send(input);
  }

  @Post('transfers/:id/receive')
  @RequirePermission('cash.operate')
  receive(
    @Param('id', Id) id: string,
    @body(ReceiveCashTransferSchema) input: ReceiveCashTransfer,
  ) {
    return this.treasury.receive(id, input);
  }

  @Post('transfers/:id/cancel')
  @RequirePermission('cash.operate')
  cancelTransfer(
    @Param('id', Id) id: string,
    @body(CancelCashTransferSchema) input: CancelCashTransfer,
  ) {
    return this.treasury.cancel(id, input);
  }

  @Get('treasury')
  @RequirePermission('cash.view')
  treasuryView() {
    return this.treasury.treasury();
  }

  @Get('settings')
  @RequirePermission('cash.view')
  settings() {
    return this.treasury.settings();
  }

  @Patch('settings')
  @RequirePermission('cash.treasury.manage')
  updateSettings(@body(UpdateCashSettingsSchema) input: UpdateCashSettings) {
    return this.treasury.updateSettings(input);
  }
}
