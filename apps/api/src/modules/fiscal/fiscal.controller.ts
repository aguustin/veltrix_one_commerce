import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  CreatePointOfSaleSchema,
  FiscalDocumentQuerySchema,
  UpdateFiscalSettingsSchema,
  UpdatePointOfSaleSchema,
  UploadCertificateSchema,
  type CreatePointOfSale,
  type FiscalDocumentQuery,
  type UpdateFiscalSettings,
  type UpdatePointOfSale,
  type UploadCertificate,
} from '@commerce/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { FiscalService } from './fiscal.service';

const Id = new ZodPipe(z.string().uuid());
const body = <T extends z.ZodTypeAny>(schema: T) => Body(new ZodPipe(schema));
const query = <T extends z.ZodTypeAny>(schema: T) => Query(new ZodPipe(schema));

/** Facturación electrónica (P02): configuración del emisor y comprobantes emitidos. */
@Controller('fiscal')
export class FiscalController {
  constructor(private readonly fiscal: FiscalService) {}

  @Get('settings')
  @RequirePermission('settings.organization.manage')
  settings() {
    return this.fiscal.settings();
  }

  @Patch('settings')
  @RequirePermission('settings.organization.manage')
  updateSettings(@body(UpdateFiscalSettingsSchema) input: UpdateFiscalSettings) {
    return this.fiscal.updateSettings(input);
  }

  @Post('settings/certificate')
  @RequirePermission('settings.organization.manage')
  certificate(@body(UploadCertificateSchema) input: UploadCertificate) {
    return this.fiscal.uploadCertificate(input);
  }

  @Post('settings/test')
  @RequirePermission('settings.organization.manage')
  test() {
    return this.fiscal.test();
  }

  @Post('points-of-sale')
  @RequirePermission('settings.organization.manage')
  createPoint(@body(CreatePointOfSaleSchema) input: CreatePointOfSale) {
    return this.fiscal.createPointOfSale(input);
  }

  @Patch('points-of-sale/:id')
  @RequirePermission('settings.organization.manage')
  updatePoint(
    @Param('id', Id) id: string,
    @body(UpdatePointOfSaleSchema) input: UpdatePointOfSale,
  ) {
    return this.fiscal.updatePointOfSale(id, input);
  }

  @Get('documents')
  @RequirePermission('sales.view')
  documents(@query(FiscalDocumentQuerySchema) q: FiscalDocumentQuery) {
    return this.fiscal.list(q);
  }

  @Get('documents/:id')
  @RequirePermission('sales.view')
  document(@Param('id', Id) id: string) {
    return this.fiscal.detail(id);
  }

  @Post('documents/:id/retry')
  @RequirePermission('sales.create')
  retry(@Param('id', Id) id: string) {
    return this.fiscal.retry(id);
  }
}
