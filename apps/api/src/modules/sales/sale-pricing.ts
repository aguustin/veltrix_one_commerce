import { Injectable } from '@nestjs/common';
import type {
  CreditInfo,
  IvaRate,
  Quote,
  QuoteLine,
  SaleItem,
  SaleLineInput,
  SalesChannel,
  TaxCondition,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import {
  chainedPercent,
  saleLineAmounts,
  saleTotals,
  STOCK_SCALE,
  type SaleLineAmounts,
} from '@commerce/shared';
import type { Tx } from '../../core/db/prisma.service';
import type { AccessContext } from '../access/access.service';
import { AccessService } from '../access/access.service';
import { variantLabel } from '../catalog/catalog-common';
import { PriceListsService } from '../catalog/price-lists.service';
import { AccountService } from '../customers/account.service';
import { CustomersService } from '../customers/customers.service';
import { StockEngine } from '../inventory/stock-engine';
import { D, invalid, orgContext, ZERO, amount } from '../ops/ops-common';

export interface PricingInput {
  warehouseId: string;
  channel: SalesChannel;
  customerId: string | null;
  currency: string | null;
  globalDiscountPercent: string;
  lines: SaleLineInput[];
}

const ITEM_INCLUDE = {
  variant: {
    include: {
      values: { include: { value: { select: { value: true } } } },
      product: {
        include: {
          attributes: { select: { attributeId: true }, orderBy: { position: 'asc' as const } },
        },
      },
    },
  },
} satisfies Prisma.PresentationInclude;
type PresentationRow = Prisma.PresentationGetPayload<{ include: typeof ITEM_INCLUDE }>;

export interface PricedLine extends QuoteLine {
  amounts: SaleLineAmounts;
  input: SaleLineInput;
  presentation: PresentationRow;
  factorVersion: number;
  ivaRate: IvaRate | null;
}

export interface Priced {
  currency: string;
  branchId: string;
  warehouse: Prisma.WarehouseGetPayload<object>;
  customer: Prisma.CustomerGetPayload<object> | null;
  customerDiscount: string | null;
  lines: PricedLine[];
  quote: Quote;
}

export const saleItem = (p: PresentationRow): SaleItem => ({
  variantId: p.variantId,
  productId: p.variant.product.id,
  presentationId: p.id,
  productName: p.variant.product.name,
  variantLabel: variantLabel(
    p.variant.values,
    p.variant.product.attributes.map((a) => a.attributeId),
  ),
  presentationName: p.name,
  factor: p.factor.toFixed(),
  baseUnit: p.variant.product.baseUnit,
  sku: p.variant.sku,
  tracksStock: p.variant.product.tracksStock,
  tracksLots: p.variant.product.tracksLots,
  tracksSerials: p.variant.product.tracksSerials,
});

/**
 * Cotización de una venta (02 §2 y §5): precio resuelto (cliente > grupo > canal > sucursal >
 * general), promociones, condición comercial del cliente, descuentos manuales e IVA. La usan la
 * cotización, los borradores y la confirmación, así el total que ve quien cobra es el que se guarda.
 */
@Injectable()
export class SalePricing {
  constructor(
    private readonly access: AccessService,
    private readonly prices: PriceListsService,
    private readonly customers: CustomersService,
    private readonly account: AccountService,
    private readonly engine: StockEngine,
  ) {}

  async price(
    tx: Tx,
    ctx: AccessContext,
    input: PricingInput,
    extraCredit = ZERO,
  ): Promise<Priced> {
    const warehouse = await tx.warehouse.findUnique({ where: { id: input.warehouseId } });
    if (!warehouse) throw invalid('warehouseId', 'not_found');
    this.access.assertBranch(ctx, 'sales.create', warehouse.branchId);
    if (!warehouse.isActive) throw invalid('warehouseId', 'inactive_warehouse');
    if (!warehouse.allowsSales) throw invalid('warehouseId', 'not_for_sales');

    const { baseCurrency } = await orgContext(tx);
    const currency = input.currency ?? baseCurrency;
    if (!currency) throw invalid('currency', 'base_currency_missing');

    const customer = input.customerId ? await this.customers.forSale(tx, input.customerId) : null;
    const pricing = customer ? await this.customers.pricingOf(tx, customer) : null;
    const customerDiscount = pricing?.discountPercent?.toFixed() ?? null;

    const presentations = await tx.presentation.findMany({
      where: { id: { in: input.lines.map((l) => l.presentationId) } },
      include: ITEM_INCLUDE,
    });
    const byId = new Map(presentations.map((p) => [p.id, p]));
    for (const [i, l] of input.lines.entries()) {
      if (!byId.has(l.presentationId)) throw invalid(`lines.${i}.presentationId`, 'not_found');
    }
    const cart = await this.prices.cartPrices(tx, {
      currency,
      branchId: warehouse.branchId,
      channel: input.channel,
      customerListIds: pricing?.listIds ?? [],
      lines: input.lines.map((l) => ({
        presentationId: l.presentationId,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
      })),
    });

    const settings = await tx.salesSettings.findFirst();
    const maxDiscount = settings?.maxDiscountPercent ?? new D(10);
    // La condición comercial del cliente no cuenta como descuento manual.
    const allowed = Prisma.Decimal.max(maxDiscount, new D(customerDiscount ?? 0));
    let discountException = false;
    let priceException = false;

    const lines: PricedLine[] = [];
    for (const [i, l] of input.lines.entries()) {
      const p = byId.get(l.presentationId)!;
      const c = cart[i]!;
      const product = p.variant.product;
      const warnings: QuoteLine['warnings'] = [];
      if (!p.isActive || !p.variant.isActive || product.status === 'inactive')
        warnings.push('inactive');
      if (!product.isSellable || !p.isSellable) warnings.push('not_sellable');
      if (c.unitPrice === null) warnings.push('no_price');
      const overridden = l.unitPrice !== null && l.unitPrice !== c.listPrice;
      if (overridden) priceException = true;
      if (new D(chainedPercent(l.discountPercent, input.globalDiscountPercent)).gt(allowed)) {
        discountException = true;
      }
      let available: string | null = null;
      if (product.tracksStock) {
        const a = await this.engine.available(tx, warehouse.id, p.variantId);
        available = a.toFixed();
        const need = new D(l.quantity).times(p.factor).toDecimalPlaces(STOCK_SCALE);
        if (a.lt(need)) warnings.push('no_stock');
      }
      const amounts = saleLineAmounts(
        {
          quantity: l.quantity,
          unitPrice: c.unitPrice ?? '0',
          taxIncluded: c.taxIncluded,
          ivaRate: product.ivaRate,
          promotionDiscount: c.promotionDiscount,
          discountPercent: l.discountPercent,
          globalDiscountPercent: input.globalDiscountPercent,
        },
        currency,
      );
      lines.push({
        presentationId: p.id,
        item: saleItem(p),
        quantity: l.quantity,
        listPrice: c.listPrice,
        priceList: c.priceList,
        taxIncluded: c.taxIncluded,
        ivaRate: product.ivaRate,
        unitPrice: c.unitPrice,
        priceOverridden: overridden,
        promotionDiscount: amounts.promotionDiscount,
        promotions: c.promotions,
        discountPercent: l.discountPercent,
        gross: amounts.gross,
        discountAmount: amounts.discountAmount,
        net: amounts.net,
        tax: amounts.tax,
        total: amounts.total,
        available,
        warnings,
        amounts,
        input: l,
        presentation: p,
        factorVersion: p.factorVersion,
      });
    }
    const totals = saleTotals(
      lines.map((l) => l.amounts),
      currency,
    );
    let credit: CreditInfo | null = null;
    if (customer) credit = await this.account.creditInfo(tx, customer, extraCredit);
    const listName = pricing?.listIds.length
      ? await tx.priceList.findUnique({
          where: { id: pricing.listIds[0] },
          select: { id: true, name: true },
        })
      : null;
    return {
      currency,
      branchId: warehouse.branchId,
      warehouse,
      customer,
      customerDiscount,
      lines,
      quote: {
        currency,
        lines: lines.map(
          ({ amounts: _a, input: _i, presentation: _p, factorVersion: _f, ...q }) => q,
        ),
        totals,
        maxDiscountPercent: maxDiscount.toFixed(),
        needs: {
          discountException: discountException && !this.access.has(ctx, 'sales.discount.exceed'),
          priceException: priceException && !this.access.has(ctx, 'sales.price.override'),
        },
        customer: customer
          ? {
              id: customer.id,
              name: customer.tradeName ?? customer.name,
              taxCondition: customer.taxCondition as TaxCondition | null,
              discountPercent: customerDiscount,
              priceList: listName,
              credit: credit!,
            }
          : null,
      },
    };
  }

  /**
   * Exige los permisos que la venta necesita: descuento manual (`sales.discount`), superar el
   * máximo (`sales.discount.exceed`) y cambiar el precio (`sales.price.override`). Devuelve las
   * excepciones usadas, para auditarlas.
   */
  assertPermissions(ctx: AccessContext, priced: Priced, globalDiscount: string): string[] {
    const used: string[] = [];
    const manual =
      new D(globalDiscount).gt(0) || priced.lines.some((l) => new D(l.input.discountPercent).gt(0));
    const fromCustomer = new D(priced.customerDiscount ?? 0);
    if (
      manual &&
      !(
        new D(globalDiscount).lte(fromCustomer) &&
        priced.lines.every((l) => new D(l.input.discountPercent).isZero())
      )
    ) {
      this.access.assert(ctx, 'sales.discount');
    }
    const exceeds = priced.lines.some((l) =>
      new D(chainedPercent(l.input.discountPercent, globalDiscount)).gt(
        Prisma.Decimal.max(new D(priced.quote.maxDiscountPercent), fromCustomer),
      ),
    );
    if (exceeds) {
      this.access.assert(ctx, 'sales.discount.exceed');
      used.push('sales.discount.exceed');
    }
    if (priced.lines.some((l) => l.priceOverridden)) {
      this.access.assert(ctx, 'sales.price.override');
      used.push('sales.price.override');
    }
    return used;
  }

  /** Para confirmar: todas las líneas con precio, activas y vendibles. */
  assertSellable(priced: Priced) {
    if (!priced.lines.length) throw invalid('lines', 'required');
    for (const [i, l] of priced.lines.entries()) {
      const blocking = l.warnings.find((w) => w !== 'no_stock');
      if (blocking) throw invalid(`lines.${i}.presentationId`, blocking);
    }
  }
}

export const toBase = (quantity: Prisma.Decimal | string, factor: Prisma.Decimal | string) =>
  new D(quantity).times(factor).toDecimalPlaces(STOCK_SCALE);

export { amount };
