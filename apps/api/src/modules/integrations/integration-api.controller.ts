import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  IntegrationCustomerSchema,
  IntegrationDraftSchema,
  IntegrationProductQuerySchema,
  IntegrationQuoteSchema,
  IntegrationSaleQuerySchema,
  LinkCustomerSchema,
  type IntegrationCustomer,
  type IntegrationDraft,
  type IntegrationQuote,
  type LinkCustomer,
} from '@commerce/contracts';
import { z } from 'zod';
import { RequireScope } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';

import { IntegrationApiService } from './integration-api.service';

/** Los ids son UUID v7: ParseUUIDPipe sólo acepta v1–v5. */
const Id = new ZodPipe(z.string().uuid());

/**
 * API de integración v1 para otros productos Veltrix. Sólo la usan clientes de integración (token
 * de servicio, C09); cada ruta exige su alcance y los datos se filtran con el rol de la cuenta
 * técnica. Contrato propio de Commerce, documentado en /api/v1/openapi.json.
 */
@Controller('integration')
export class IntegrationApiController {
  constructor(private readonly api: IntegrationApiService) {}

  @Get('catalog/products')
  @RequireScope('catalog.read')
  products(
    @Query(new ZodPipe(IntegrationProductQuerySchema))
    query: z.infer<typeof IntegrationProductQuerySchema>,
  ) {
    return this.api.products(query);
  }

  @Get('catalog/products/:id')
  @RequireScope('catalog.read')
  product(@Param('id', Id) id: string) {
    return this.api.product(id);
  }

  @Post('quote')
  @RequireScope('prices.read')
  quote(@Body(new ZodPipe(IntegrationQuoteSchema)) body: IntegrationQuote) {
    return this.api.quote(body);
  }

  @Post('customers')
  @RequireScope('customers.write')
  createCustomer(@Body(new ZodPipe(IntegrationCustomerSchema)) body: IntegrationCustomer) {
    return this.api.createCustomer(body);
  }

  @Post('customers/link')
  @RequireScope('customers.write')
  linkCustomer(@Body(new ZodPipe(LinkCustomerSchema)) body: LinkCustomer) {
    return this.api.linkCustomer(body);
  }

  @Get('customers/by-external/:externalId')
  @RequireScope('customers.read')
  customerByExternal(@Param('externalId') externalId: string) {
    return this.api.customerByExternal(z.string().min(1).max(200).parse(externalId));
  }

  @Get('customers/:id')
  @RequireScope('customers.read')
  customer(@Param('id', Id) id: string) {
    return this.api.customerSummary(id);
  }

  @Get('sales')
  @RequireScope('sales.read')
  sales(
    @Query(new ZodPipe(IntegrationSaleQuerySchema))
    query: z.infer<typeof IntegrationSaleQuerySchema>,
  ) {
    return this.api.listSales(query);
  }

  @Get('sales/:id')
  @RequireScope('sales.read')
  sale(@Param('id', Id) id: string) {
    return this.api.sale(id);
  }

  @Post('sale-drafts')
  @RequireScope('sales.drafts')
  draft(@Body(new ZodPipe(IntegrationDraftSchema)) body: IntegrationDraft) {
    return this.api.createDraft(body);
  }
}
