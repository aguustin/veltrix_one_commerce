import { Controller, Get, Query } from '@nestjs/common';
import { ObligationQuerySchema, type ObligationQuery } from '@commerce/contracts';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { ObligationsService } from './obligations.service';

/** Finanzas (02 §9). En la Etapa 4, sólo la consulta de obligaciones (P01). */
@Controller('finance')
export class FinanceController {
  constructor(private readonly obligations: ObligationsService) {}

  @Get('obligations')
  @RequirePermission('finance.view')
  list(@Query(new ZodPipe(ObligationQuerySchema)) q: ObligationQuery) {
    return this.obligations.list(q);
  }

  @Get('obligations/summary')
  @RequirePermission('finance.view')
  summary() {
    return this.obligations.summary();
  }
}
