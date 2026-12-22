import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import {
  AddProductCodeSchema,
  AdjustPricesSchema,
  CreateAttributeSchema,
  CreateAttributeValueSchema,
  CreateBrandSchema,
  CreateCategorySchema,
  CreatePresentationSchema,
  CreatePriceListSchema,
  CreateProductSchema,
  CreatePromotionSchema,
  GenerateVariantsSchema,
  ImportRequestSchema,
  PriceListRowsQuerySchema,
  ProductQuerySchema,
  SetPricesSchema,
  SimulatePricesSchema,
  UpdateAttributeSchema,
  UpdateAttributeValueSchema,
  UpdateBrandSchema,
  UpdateCategorySchema,
  UpdatePresentationSchema,
  UpdatePriceListSchema,
  UpdateProductSchema,
  UpdatePromotionSchema,
  UpdateVariantSchema,
  type AddProductCode,
  type AdjustPrices,
  type CreateAttribute,
  type CreateAttributeValue,
  type CreateBrand,
  type CreateCategory,
  type CreatePresentation,
  type CreatePriceList,
  type CreateProduct,
  type CreatePromotion,
  type GenerateVariants,
  type ImportRequest,
  type PriceListRowsQuery,
  type ProductQuery,
  type SetPrices,
  type SimulatePrices,
  type UpdateAttribute,
  type UpdateAttributeValue,
  type UpdateBrand,
  type UpdateCategory,
  type UpdatePresentation,
  type UpdatePriceList,
  type UpdateProduct,
  type UpdatePromotion,
  type UpdateVariant,
} from '@commerce/contracts';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { ImportExportService } from './import-export.service';
import { PriceListsService } from './price-lists.service';
import { ProductsService } from './products.service';
import { PromotionsService } from './promotions.service';
import { TaxonomyService } from './taxonomy.service';

const Id = new ZodPipe(z.string().uuid());
/** `purchase`: sólo presentaciones comprables de productos con stock (Compras). */
const SellablesQuery = new ZodPipe(
  z
    .object({
      q: z.string().trim().max(100).default(''),
      purpose: z.enum(['sale', 'purchase']).default('sale'),
    })
    .strict(),
);
const CodeQuery = new ZodPipe(z.object({ code: z.string().trim().min(1).max(48) }).strict());
const ExportQuery = new ZodPipe(z.object({ priceListId: z.string().uuid().optional() }).strict());
const body = <T extends z.ZodTypeAny>(schema: T) => Body(new ZodPipe(schema));

@Controller()
export class CatalogController {
  constructor(
    private readonly taxonomy: TaxonomyService,
    private readonly products: ProductsService,
    private readonly priceLists: PriceListsService,
    private readonly promotions: PromotionsService,
    private readonly exchange: ImportExportService,
  ) {}

  // ── Categorías, marcas y atributos ─────────────────────────
  @Get('categories')
  @RequirePermission('catalog.view')
  categories() {
    return this.taxonomy.listCategories();
  }

  @Post('categories')
  @RequirePermission('catalog.manage')
  createCategory(@body(CreateCategorySchema) input: CreateCategory) {
    return this.taxonomy.createCategory(input);
  }

  @Patch('categories/:id')
  @RequirePermission('catalog.manage')
  updateCategory(@Param('id', Id) id: string, @body(UpdateCategorySchema) input: UpdateCategory) {
    return this.taxonomy.updateCategory(id, input);
  }

  @Get('brands')
  @RequirePermission('catalog.view')
  brands() {
    return this.taxonomy.listBrands();
  }

  @Post('brands')
  @RequirePermission('catalog.manage')
  createBrand(@body(CreateBrandSchema) input: CreateBrand) {
    return this.taxonomy.createBrand(input);
  }

  @Patch('brands/:id')
  @RequirePermission('catalog.manage')
  updateBrand(@Param('id', Id) id: string, @body(UpdateBrandSchema) input: UpdateBrand) {
    return this.taxonomy.updateBrand(id, input);
  }

  @Get('attributes')
  @RequirePermission('catalog.view')
  attributes() {
    return this.taxonomy.listAttributes();
  }

  @Post('attributes')
  @RequirePermission('catalog.manage')
  createAttribute(@body(CreateAttributeSchema) input: CreateAttribute) {
    return this.taxonomy.createAttribute(input);
  }

  @Patch('attributes/:id')
  @RequirePermission('catalog.manage')
  updateAttribute(
    @Param('id', Id) id: string,
    @body(UpdateAttributeSchema) input: UpdateAttribute,
  ) {
    return this.taxonomy.updateAttribute(id, input);
  }

  @Post('attributes/:id/values')
  @RequirePermission('catalog.manage')
  addValue(
    @Param('id', Id) id: string,
    @body(CreateAttributeValueSchema) input: CreateAttributeValue,
  ) {
    return this.taxonomy.addAttributeValue(id, input);
  }

  @Patch('attribute-values/:id')
  @RequirePermission('catalog.manage')
  updateValue(
    @Param('id', Id) id: string,
    @body(UpdateAttributeValueSchema) input: UpdateAttributeValue,
  ) {
    return this.taxonomy.updateAttributeValue(id, input);
  }

  // ── Productos ──────────────────────────────────────────────
  @Get('products')
  @RequirePermission('catalog.view')
  list(@Query(new ZodPipe(ProductQuerySchema)) query: ProductQuery) {
    return this.products.list(query);
  }

  @Post('products')
  @RequirePermission('catalog.manage')
  create(@body(CreateProductSchema) input: CreateProduct) {
    return this.products.create(input);
  }

  @Get('products/:id')
  @RequirePermission('catalog.view')
  detail(@Param('id', Id) id: string) {
    return this.products.detail(id);
  }

  @Patch('products/:id')
  @RequirePermission('catalog.manage')
  update(@Param('id', Id) id: string, @body(UpdateProductSchema) input: UpdateProduct) {
    return this.products.update(id, input);
  }

  @Post('products/:id/variants/generate')
  @HttpCode(200)
  @RequirePermission('catalog.manage')
  generate(@Param('id', Id) id: string, @body(GenerateVariantsSchema) input: GenerateVariants) {
    return this.products.generateVariants(id, input);
  }

  @Get('products/:id/history')
  @RequirePermission('catalog.view')
  history(@Param('id', Id) id: string) {
    return this.products.history(id);
  }

  @Patch('variants/:id')
  @RequirePermission('catalog.manage')
  updateVariant(@Param('id', Id) id: string, @body(UpdateVariantSchema) input: UpdateVariant) {
    return this.products.updateVariant(id, input);
  }

  @Post('presentations')
  @RequirePermission('catalog.manage')
  createPresentation(@body(CreatePresentationSchema) input: CreatePresentation) {
    return this.products.createPresentation(input);
  }

  @Patch('presentations/:id')
  @RequirePermission('catalog.manage')
  updatePresentation(
    @Param('id', Id) id: string,
    @body(UpdatePresentationSchema) input: UpdatePresentation,
  ) {
    return this.products.updatePresentation(id, input);
  }

  @Get('presentations/:id/factor-history')
  @RequirePermission('catalog.view')
  factorHistory(@Param('id', Id) id: string) {
    return this.products.factorHistory(id);
  }

  @Post('product-codes')
  @RequirePermission('catalog.manage')
  addCode(@body(AddProductCodeSchema) input: AddProductCode) {
    return this.products.addCode(input);
  }

  @Delete('product-codes/:id')
  @RequirePermission('catalog.manage')
  removeCode(@Param('id', Id) id: string) {
    return this.products.removeCode(id);
  }

  /** Búsqueda de vendibles para ventas y POS (nombre, SKU o código). */
  @Get('catalog/sellables')
  @RequirePermission('catalog.view', 'sales.create', 'pos.use', 'inventory.view', 'purchasing.view')
  sellables(@Query(SellablesQuery) query: { q: string; purpose: 'sale' | 'purchase' }) {
    return this.products.sellables(query.q, 30, query.purpose);
  }

  /** Lectura exacta por código de barras, interno o SKU (escáner). */
  @Get('catalog/lookup')
  @RequirePermission('catalog.view', 'sales.create', 'pos.use')
  lookup(@Query(CodeQuery) query: { code: string }) {
    return this.products.lookup(query.code);
  }

  // ── Listas de precios ──────────────────────────────────────
  @Get('price-lists')
  @RequirePermission('catalog.view')
  priceListsIndex() {
    return this.priceLists.list();
  }

  @Post('price-lists')
  @RequirePermission('catalog.prices.manage')
  createList(@body(CreatePriceListSchema) input: CreatePriceList) {
    return this.priceLists.create(input);
  }

  @Get('price-lists/:id')
  @RequirePermission('catalog.view')
  getList(@Param('id', Id) id: string) {
    return this.priceLists.get(id);
  }

  @Patch('price-lists/:id')
  @RequirePermission('catalog.prices.manage')
  updateList(@Param('id', Id) id: string, @body(UpdatePriceListSchema) input: UpdatePriceList) {
    return this.priceLists.update(id, input);
  }

  @Get('price-lists/:id/items')
  @RequirePermission('catalog.view')
  rows(
    @Param('id', Id) id: string,
    @Query(new ZodPipe(PriceListRowsQuerySchema)) query: PriceListRowsQuery,
  ) {
    return this.priceLists.rows(id, query);
  }

  @Put('price-lists/:id/items')
  @RequirePermission('catalog.prices.manage')
  setPrices(@Param('id', Id) id: string, @body(SetPricesSchema) input: SetPrices) {
    return this.priceLists.setPrices(id, input);
  }

  @Post('price-lists/:id/adjust')
  @HttpCode(200)
  @RequirePermission('catalog.prices.manage')
  adjust(@Param('id', Id) id: string, @body(AdjustPricesSchema) input: AdjustPrices) {
    return this.priceLists.adjust(id, input);
  }

  @Post('catalog/prices/simulate')
  @HttpCode(200)
  @RequirePermission('catalog.view')
  simulate(@body(SimulatePricesSchema) input: SimulatePrices) {
    return this.priceLists.simulate(input);
  }

  // ── Promociones ────────────────────────────────────────────
  @Get('promotions')
  @RequirePermission('catalog.view')
  promotionsIndex() {
    return this.promotions.list();
  }

  @Post('promotions')
  @RequirePermission('catalog.promotions.manage')
  createPromotion(@body(CreatePromotionSchema) input: CreatePromotion) {
    return this.promotions.create(input);
  }

  @Patch('promotions/:id')
  @RequirePermission('catalog.promotions.manage')
  updatePromotion(
    @Param('id', Id) id: string,
    @body(UpdatePromotionSchema) input: UpdatePromotion,
  ) {
    return this.promotions.update(id, input);
  }

  // ── Importación y exportación ──────────────────────────────
  @Post('catalog/import/preview')
  @HttpCode(200)
  @RequirePermission('catalog.import')
  importPreview(@body(ImportRequestSchema) input: ImportRequest) {
    return this.exchange.preview(input);
  }

  @Post('catalog/import/commit')
  @HttpCode(200)
  @RequirePermission('catalog.import')
  importCommit(@body(ImportRequestSchema) input: ImportRequest) {
    return this.exchange.commit(input);
  }

  @Get('catalog/export')
  @RequirePermission('catalog.export')
  async export(
    @Query(ExportQuery) query: { priceListId?: string },
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const csv = await this.exchange.export(query.priceListId ?? null);
    void reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header(
        'content-disposition',
        `attachment; filename="catalogo-${new Date().toISOString().slice(0, 10)}.csv"`,
      );
    return csv;
  }
}
