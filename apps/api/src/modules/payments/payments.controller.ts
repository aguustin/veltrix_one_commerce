import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  CancelSettlementSchema,
  ChargebackSchema,
  CreatePaymentConditionSchema,
  CreatePaymentProviderSchema,
  CreateSettlementSchema,
  CreditSettlementSchema,
  DecidePaymentSchema,
  ImportSettlementSchema,
  PAYMENT_INTEGRATIONS,
  PaymentQuerySchema,
  PaymentReversalQuerySchema,
  RefundPaymentSchema,
  ResolveChargebackSchema,
  ResolveSettlementSchema,
  SettlementQuerySchema,
  UpdatePaymentConditionSchema,
  UpdatePaymentProviderSchema,
  type CancelSettlement,
  type Chargeback,
  type CreatePaymentCondition,
  type CreatePaymentProvider,
  type CreateSettlement,
  type CreditSettlement,
  type DecidePayment,
  type ImportSettlement,
  type PaymentQuery,
  type PaymentReversalQuery,
  type RefundPayment,
  type ResolveChargeback,
  type ResolveSettlement,
  type SettlementQuery,
  type UpdatePaymentCondition,
  type UpdatePaymentProvider,
} from '@commerce/contracts';
import { z } from 'zod';
import { AnyMember, RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { PaymentsService } from './payments.service';
import { SettlementsService } from './settlements.service';

const Id = new ZodPipe(z.string().uuid());
const body = <T extends z.ZodTypeAny>(schema: T) => Body(new ZodPipe(schema));
const query = <T extends z.ZodTypeAny>(schema: T) => Query(new ZodPipe(schema));

/**
 * Pagos (02 §8): transacciones, reembolsos y contracargos, proveedores con sus condiciones y
 * liquidaciones con su conciliación. Los cobros nacen en cada operación (venta, cuenta corriente).
 */
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly settlements: SettlementsService,
  ) {}

  @Get()
  @RequirePermission('payments.view')
  list(@query(PaymentQuerySchema) q: PaymentQuery) {
    return this.payments.list(q);
  }

  // ── Proveedores (rutas fijas antes de `:id`) ─────────────────
  @Get('providers')
  @RequirePermission('payments.view', 'payments.providers.manage')
  async providers() {
    return { items: await this.settlements.providers() };
  }

  /** Para elegir proveedor al cobrar: cualquier miembro que cobra lo necesita. */
  @Get('providers/options')
  @AnyMember()
  async providerOptions() {
    return { items: await this.settlements.options() };
  }

  @Get('integrations')
  @RequirePermission('payments.providers.manage')
  integrations() {
    return {
      items: Object.entries(PAYMENT_INTEGRATIONS).map(([key, v]) => ({
        key,
        operations: [...v.operations],
      })),
    };
  }

  @Post('providers')
  @RequirePermission('payments.providers.manage')
  createProvider(@body(CreatePaymentProviderSchema) input: CreatePaymentProvider) {
    return this.settlements.createProvider(input);
  }

  @Patch('providers/:id')
  @RequirePermission('payments.providers.manage')
  updateProvider(
    @Param('id', Id) id: string,
    @body(UpdatePaymentProviderSchema) input: UpdatePaymentProvider,
  ) {
    return this.settlements.updateProvider(id, input);
  }

  @Post('providers/:id/conditions')
  @RequirePermission('payments.providers.manage')
  createCondition(
    @Param('id', Id) id: string,
    @body(CreatePaymentConditionSchema) input: CreatePaymentCondition,
  ) {
    return this.settlements.createCondition(id, input);
  }

  @Patch('conditions/:id')
  @RequirePermission('payments.providers.manage')
  updateCondition(
    @Param('id', Id) id: string,
    @body(UpdatePaymentConditionSchema) input: UpdatePaymentCondition,
  ) {
    return this.settlements.updateCondition(id, input);
  }

  // ── Liquidaciones ────────────────────────────────────────────
  @Get('settlements')
  @RequirePermission('payments.view')
  settlementList(@query(SettlementQuerySchema) q: SettlementQuery) {
    return this.settlements.list(q);
  }

  @Post('settlements')
  @RequirePermission('payments.reconcile')
  createSettlement(@body(CreateSettlementSchema) input: CreateSettlement) {
    return this.settlements.create(input);
  }

  @Post('settlements/import')
  @RequirePermission('payments.reconcile')
  importSettlement(@body(ImportSettlementSchema) input: ImportSettlement) {
    return this.settlements.import(input);
  }

  @Get('settlements/:id')
  @RequirePermission('payments.view')
  settlement(@Param('id', Id) id: string) {
    return this.settlements.detail(id);
  }

  @Post('settlements/:id/credits')
  @RequirePermission('payments.reconcile')
  credit(@Param('id', Id) id: string, @body(CreditSettlementSchema) input: CreditSettlement) {
    return this.settlements.credit(id, input);
  }

  @Post('settlements/:id/resolve')
  @RequirePermission('payments.reconcile')
  resolve(@Param('id', Id) id: string, @body(ResolveSettlementSchema) input: ResolveSettlement) {
    return this.settlements.resolve(id, input);
  }

  @Post('settlements/:id/cancel')
  @RequirePermission('payments.reconcile')
  cancelSettlement(
    @Param('id', Id) id: string,
    @body(CancelSettlementSchema) input: CancelSettlement,
  ) {
    return this.settlements.cancel(id, input);
  }

  // ── Reembolsos y contracargos ────────────────────────────────
  @Get('reversals')
  @RequirePermission('payments.view')
  reversals(@query(PaymentReversalQuerySchema) q: PaymentReversalQuery) {
    return this.payments.reversals(q);
  }

  @Post('reversals/:id/resolve')
  @RequirePermission('payments.refund')
  resolveChargeback(
    @Param('id', Id) id: string,
    @body(ResolveChargebackSchema) input: ResolveChargeback,
  ) {
    return this.payments.resolveChargeback(id, input);
  }

  // ── Transacción ──────────────────────────────────────────────
  @Get(':id')
  @RequirePermission('payments.view')
  detail(@Param('id', Id) id: string) {
    return this.payments.detail(id);
  }

  @Post(':id/confirm')
  @RequirePermission('payments.reconcile')
  confirm(@Param('id', Id) id: string, @body(DecidePaymentSchema) input: DecidePayment) {
    return this.payments.confirm(id, input);
  }

  @Post(':id/reject')
  @RequirePermission('payments.reconcile')
  reject(@Param('id', Id) id: string, @body(DecidePaymentSchema) input: DecidePayment) {
    return this.payments.reject(id, input);
  }

  @Post(':id/refund')
  @RequirePermission('payments.refund')
  refund(@Param('id', Id) id: string, @body(RefundPaymentSchema) input: RefundPayment) {
    return this.payments.refund(id, input);
  }

  @Post(':id/chargebacks')
  @RequirePermission('payments.refund')
  chargeback(@Param('id', Id) id: string, @body(ChargebackSchema) input: Chargeback) {
    return this.payments.chargeback(id, input);
  }
}
