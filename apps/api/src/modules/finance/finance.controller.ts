import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  ApplyFinancePaymentSchema,
  CancelExpenseSchema,
  CancelFinancePaymentSchema,
  CancelObligationSchema,
  CashFlowQuerySchema,
  CreateCompensationSchema,
  CreateExpenseCategorySchema,
  CreateExpenseSchema,
  CreateFinanceAccountSchema,
  CreateFinanceMovementSchema,
  CreateFinancePaymentSchema,
  CreateFinanceTransferSchema,
  CreateObligationSchema,
  ExpenseCategoryQuerySchema,
  ExpenseQuerySchema,
  FinanceMovementQuerySchema,
  FinancePaymentQuerySchema,
  IgnoreStatementLineSchema,
  ImportStatementSchema,
  MatchStatementLineSchema,
  ObligationQuerySchema,
  ReconcileMovementSchema,
  ReverseFinanceMovementSchema,
  StatementQuerySchema,
  UpdateExpenseCategorySchema,
  UpdateFinanceAccountSchema,
  UpdateFinanceSettingsSchema,
  type ApplyFinancePayment,
  type CancelExpense,
  type CashFlowQuery,
  type CreateCompensation,
  type CreateExpense,
  type CreateExpenseCategory,
  type CreateFinanceAccount,
  type CreateFinanceMovement,
  type CreateFinancePayment,
  type CreateFinanceTransfer,
  type CreateObligation,
  type ExpenseQuery,
  type FinanceMovementQuery,
  type FinancePaymentQuery,
  type ImportStatement,
  type ObligationQuery,
  type StatementQuery,
  type UpdateExpenseCategory,
  type UpdateFinanceAccount,
  type UpdateFinanceSettings,
  CreateExchangeRateSchema,
  DeleteExchangeRateSchema,
  ExchangeRateLookupQuerySchema,
  ExchangeRateQuerySchema,
  UpdateExchangeRateSchema,
  type CreateExchangeRate,
  type ExchangeRateLookupQuery,
  type ExchangeRateQuery,
  type UpdateExchangeRate,
} from '@commerce/contracts';
import { z } from 'zod';
import { AnyMember, RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { AccountsService } from './accounts.service';
import { CashFlowService } from './cash-flow.service';
import { ExchangeRatesService } from './exchange-rates.service';
import { ExpensesService } from './expenses.service';
import { FinancePaymentsService } from './finance-payments.service';
import { ObligationsService } from './obligations.service';
import { ReconciliationService } from './reconciliation.service';

const Id = new ZodPipe(z.string().uuid());
const body = <T extends z.ZodTypeAny>(schema: T) => Body(new ZodPipe(schema));
const query = <T extends z.ZodTypeAny>(schema: T) => Query(new ZodPipe(schema));

/**
 * Finanzas (02 §9): obligaciones, gastos, ingresos, cuentas, movimientos, pagos de obligaciones,
 * conciliación bancaria, flujo de fondos y alertas.
 */
@Controller('finance')
export class FinanceController {
  constructor(
    private readonly obligations: ObligationsService,
    private readonly expenses: ExpensesService,
    private readonly accounts: AccountsService,
    private readonly payments: FinancePaymentsService,
    private readonly reconciliation: ReconciliationService,
    private readonly flow: CashFlowService,
    private readonly rates: ExchangeRatesService,
  ) {}

  // ── Cotizaciones (P07) ───────────────────────────────────────
  @Get('exchange-rates')
  @RequirePermission('finance.view')
  listRates(@query(ExchangeRateQuerySchema) q: ExchangeRateQuery) {
    return this.rates.list(q);
  }

  /** Cotización que se propone al cargar un documento: la lee cualquier miembro. */
  @Get('exchange-rates/lookup')
  @AnyMember()
  lookupRate(@query(ExchangeRateLookupQuerySchema) q: ExchangeRateLookupQuery) {
    return this.rates.lookup(q.currency, q.on);
  }

  @Post('exchange-rates')
  @RequirePermission('finance.rates.manage')
  createRate(@body(CreateExchangeRateSchema) input: CreateExchangeRate) {
    return this.rates.create(input);
  }

  @Patch('exchange-rates/:id')
  @RequirePermission('finance.rates.manage')
  updateRate(
    @Param('id', Id) id: string,
    @body(UpdateExchangeRateSchema) input: UpdateExchangeRate,
  ) {
    return this.rates.update(id, input);
  }

  @Delete('exchange-rates/:id')
  @RequirePermission('finance.rates.manage')
  removeRate(
    @Param('id', Id) id: string,
    @body(DeleteExchangeRateSchema) input: { version: number },
  ) {
    return this.rates.remove(id, input.version);
  }

  // ── Obligaciones ─────────────────────────────────────────────
  @Get('obligations')
  @RequirePermission('finance.view')
  list(@query(ObligationQuerySchema) q: ObligationQuery) {
    return this.obligations.list(q);
  }

  @Get('obligations/summary')
  @RequirePermission('finance.view')
  summary() {
    return this.obligations.summary();
  }

  @Get('obligations/:id')
  @RequirePermission('finance.view')
  obligation(@Param('id', Id) id: string) {
    return this.obligations.detail(id);
  }

  @Post('obligations')
  @RequirePermission('finance.manage')
  createObligation(@body(CreateObligationSchema) input: CreateObligation) {
    return this.obligations.create(input);
  }

  @Post('obligations/:id/cancel')
  @RequirePermission('finance.manage')
  cancelObligation(
    @Param('id', Id) id: string,
    @body(CancelObligationSchema) input: { reason: string; version: number },
  ) {
    return this.obligations.cancel(id, input.reason, input.version);
  }

  // ── Gastos ───────────────────────────────────────────────────
  @Get('expenses')
  @RequirePermission('finance.view')
  expenseList(@query(ExpenseQuerySchema) q: ExpenseQuery) {
    return this.expenses.list(q);
  }

  @Post('expenses')
  @RequirePermission('finance.manage')
  createExpense(@body(CreateExpenseSchema) input: CreateExpense) {
    return this.expenses.create(input);
  }

  @Post('expenses/:id/cancel')
  @RequirePermission('finance.manage')
  cancelExpense(@Param('id', Id) id: string, @body(CancelExpenseSchema) input: CancelExpense) {
    return this.expenses.cancel(id, input);
  }

  /** Las categorías de gasto se leen también desde Caja, al registrar un gasto. */
  @Get('expense-categories')
  @RequirePermission('finance.view', 'cash.operate')
  async categories(@query(ExpenseCategoryQuerySchema) q: { kind: 'expense' | 'income' }) {
    return { items: await this.expenses.categories(q.kind) };
  }

  @Post('expense-categories')
  @RequirePermission('finance.manage')
  createCategory(@body(CreateExpenseCategorySchema) input: CreateExpenseCategory) {
    return this.expenses.createCategory(input);
  }

  @Patch('expense-categories/:id')
  @RequirePermission('finance.manage')
  updateCategory(
    @Param('id', Id) id: string,
    @body(UpdateExpenseCategorySchema) input: UpdateExpenseCategory,
  ) {
    return this.expenses.updateCategory(id, input);
  }

  // ── Cuentas y movimientos ────────────────────────────────────
  @Get('accounts')
  @RequirePermission('finance.view')
  accountList() {
    return this.accounts.list();
  }

  /** Para elegir cuenta al depositar efectivo o registrar una acreditación. */
  @Get('accounts/options')
  @RequirePermission(
    'finance.view',
    'cash.operate',
    'payments.reconcile',
    'payments.providers.manage',
  )
  accountOptions() {
    return this.accounts.options();
  }

  @Post('accounts')
  @RequirePermission('finance.accounts.manage')
  createAccount(@body(CreateFinanceAccountSchema) input: CreateFinanceAccount) {
    return this.accounts.createAccount(input);
  }

  @Patch('accounts/:id')
  @RequirePermission('finance.accounts.manage')
  updateAccount(
    @Param('id', Id) id: string,
    @body(UpdateFinanceAccountSchema) input: UpdateFinanceAccount,
  ) {
    return this.accounts.updateAccount(id, input);
  }

  @Get('movements')
  @RequirePermission('finance.view')
  movements(@query(FinanceMovementQuerySchema) q: FinanceMovementQuery) {
    return this.accounts.movements(q);
  }

  @Get('movements/:id')
  @RequirePermission('finance.view')
  movement(@Param('id', Id) id: string) {
    return this.accounts.movement(id);
  }

  @Post('movements')
  @RequirePermission('finance.manage')
  createMovement(@body(CreateFinanceMovementSchema) input: CreateFinanceMovement) {
    return this.accounts.createMovement(input);
  }

  /** Movimientos propios: `finance.manage`; transferencias: `finance.pay` (se valida adentro). */
  @Post('movements/:id/reverse')
  @RequirePermission('finance.manage', 'finance.pay')
  reverse(
    @Param('id', Id) id: string,
    @body(ReverseFinanceMovementSchema) input: { reason: string },
  ) {
    return this.accounts.reverse(id, input.reason);
  }

  @Post('movements/:id/reconcile')
  @RequirePermission('finance.reconcile')
  reconcile(
    @Param('id', Id) id: string,
    @body(ReconcileMovementSchema) input: { reconciled: boolean },
  ) {
    return this.accounts.reconcile(id, input.reconciled);
  }

  @Post('transfers')
  @RequirePermission('finance.pay')
  transfer(@body(CreateFinanceTransferSchema) input: CreateFinanceTransfer) {
    return this.accounts.transfer(input);
  }

  // ── Pagos de obligaciones ────────────────────────────────────
  @Get('payments')
  @RequirePermission('finance.view')
  paymentList(@query(FinancePaymentQuerySchema) q: FinancePaymentQuery) {
    return this.payments.list(q);
  }

  @Get('payments/:id')
  @RequirePermission('finance.view')
  payment(@Param('id', Id) id: string) {
    return this.payments.detail(id);
  }

  @Post('payments')
  @RequirePermission('finance.pay')
  pay(@body(CreateFinancePaymentSchema) input: CreateFinancePayment) {
    return this.payments.create(input);
  }

  @Post('compensations')
  @RequirePermission('finance.pay')
  compensate(@body(CreateCompensationSchema) input: CreateCompensation) {
    return this.payments.compensate(input);
  }

  @Post('payments/:id/apply')
  @RequirePermission('finance.pay')
  apply(@Param('id', Id) id: string, @body(ApplyFinancePaymentSchema) input: ApplyFinancePayment) {
    return this.payments.apply(id, input);
  }

  @Post('payments/:id/cancel')
  @RequirePermission('finance.pay')
  cancelPayment(
    @Param('id', Id) id: string,
    @body(CancelFinancePaymentSchema) input: { reason: string; version: number },
  ) {
    return this.payments.cancel(id, input.reason, input.version);
  }

  // ── Conciliación bancaria ────────────────────────────────────
  @Get('statements')
  @RequirePermission('finance.view')
  statements(@query(StatementQuerySchema) q: StatementQuery) {
    return this.reconciliation.list(q);
  }

  @Get('statements/:id')
  @RequirePermission('finance.view')
  statement(@Param('id', Id) id: string) {
    return this.reconciliation.detail(id);
  }

  @Post('statements')
  @RequirePermission('finance.reconcile')
  importStatement(@body(ImportStatementSchema) input: ImportStatement) {
    return this.reconciliation.import(input);
  }

  @Get('statement-lines/:id/candidates')
  @RequirePermission('finance.reconcile')
  candidates(@Param('id', Id) id: string) {
    return this.reconciliation.candidates(id);
  }

  @Post('statement-lines/:id/match')
  @RequirePermission('finance.reconcile')
  match(
    @Param('id', Id) id: string,
    @body(MatchStatementLineSchema) input: { movementId: string },
  ) {
    return this.reconciliation.match(id, input.movementId);
  }

  @Post('statement-lines/:id/unmatch')
  @RequirePermission('finance.reconcile')
  unmatch(@Param('id', Id) id: string) {
    return this.reconciliation.unmatch(id);
  }

  @Post('statement-lines/:id/ignore')
  @RequirePermission('finance.reconcile')
  ignore(
    @Param('id', Id) id: string,
    @body(IgnoreStatementLineSchema) input: { ignored: boolean },
  ) {
    return this.reconciliation.ignore(id, input.ignored);
  }

  // ── Flujo de fondos, alertas y configuración ─────────────────
  @Get('cash-flow')
  @RequirePermission('finance.view')
  cashFlow(@query(CashFlowQuerySchema) q: CashFlowQuery) {
    return this.flow.cashFlow(q.days);
  }

  @Get('alerts')
  @RequirePermission('finance.view')
  alerts() {
    return this.flow.alerts();
  }

  @Get('settings')
  @RequirePermission('finance.view')
  settings() {
    return this.flow.settings();
  }

  @Patch('settings')
  @RequirePermission('finance.manage')
  updateSettings(@body(UpdateFinanceSettingsSchema) input: UpdateFinanceSettings) {
    return this.flow.updateSettings(input);
  }
}
