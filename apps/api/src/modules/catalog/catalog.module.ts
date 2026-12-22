import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { CatalogController } from './catalog.controller';
import { ImportExportService } from './import-export.service';
import { PriceListsService } from './price-lists.service';
import { ProductsService } from './products.service';
import { PromotionsService } from './promotions.service';
import { TaxonomyService } from './taxonomy.service';

/** Catálogo y precios (02 §2, Etapa 2). */
@Module({
  imports: [AuditModule, AccessModule],
  controllers: [CatalogController],
  providers: [
    TaxonomyService,
    ProductsService,
    PriceListsService,
    PromotionsService,
    ImportExportService,
  ],
  exports: [ProductsService, PriceListsService, PromotionsService],
})
export class CatalogModule {}
