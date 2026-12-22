import type { TestingModule } from '@nestjs/testing';
import type { PrismaClient } from '@commerce/db';
import { newId } from '@commerce/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AppError } from '../../src/core/errors/app-error';
import { lockStock } from '../../src/modules/inventory/inventory-common';
import { StockEngine } from '../../src/modules/inventory/stock-engine';
import { adminClient, createCoreTestingModule, seedOrganization } from './helpers';

/**
 * Concurrencia y consistencia de inventario (05 §15: riesgo alto). Salidas simultáneas sobre el
 * mismo artículo no pueden vender dos veces la misma unidad, y los saldos son siempre la suma de
 * los movimientos confirmados.
 */
describe('existencias: concurrencia y consistencia', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let tenantDb: TenantDb;
  let engine: StockEngine;
  let org: { orgId: string; memberId: string; branchId: string };
  const warehouseId = newId();
  const variantId = newId();
  const presentationId = newId();

  beforeAll(async () => {
    admin = adminClient();
    org = await seedOrganization(admin, 'stock');
    const productId = newId();
    await admin.warehouse.create({
      data: {
        id: warehouseId,
        organizationId: org.orgId,
        branchId: org.branchId,
        code: 'DEP',
        name: 'Depósito',
      },
    });
    await admin.product.create({
      data: { id: productId, organizationId: org.orgId, name: 'Arroz' },
    });
    await admin.variant.create({ data: { id: variantId, organizationId: org.orgId, productId } });
    await admin.presentation.create({
      data: {
        id: presentationId,
        organizationId: org.orgId,
        variantId,
        name: 'Unidad',
        factor: 1,
        isBase: true,
      },
    });
    moduleRef = await createCoreTestingModule({ providers: [StockEngine] });
    tenantDb = moduleRef.get(TenantDb);
    engine = moduleRef.get(StockEngine);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  const move = (direction: 'in' | 'out', quantity: string) =>
    tenantDb.run(
      async (tx) => {
        const resolved = await engine.resolve(tx, presentationId, 0);
        await lockStock(tx, [{ warehouseId, variantId }]);
        const drafts = await engine.buildDrafts(
          tx,
          { warehouseId, allowNegative: false },
          [
            {
              line: 0,
              presentationId,
              quantity,
              direction,
              status: 'sellable',
              locationId: null,
              serials: [],
            },
          ],
          new Map([[0, resolved]]),
        );
        return engine.record(
          tx,
          {
            kind: direction === 'in' ? 'receipt' : 'issue',
            status: 'posted',
            warehouseId,
            branchId: org.branchId,
          },
          drafts,
          org.memberId,
        );
      },
      { organizationId: org.orgId, timeoutMs: 30_000 },
    );

  const balance = async () => {
    const [row] = await admin.$queryRaw<{ balance: string | null; ledger: string | null }[]>`
      SELECT (SELECT sum(quantity)::text FROM stock_balance WHERE variant_id = ${variantId}::uuid) AS balance,
             (SELECT sum(m.quantity)::text FROM stock_movement m JOIN stock_operation o ON o.id = m.operation_id
               WHERE m.variant_id = ${variantId}::uuid AND o.status IN ('posted', 'reversed')) AS ledger`;
    return row!;
  };

  it('20 salidas simultáneas de 1 con stock 10: salen exactamente 10', async () => {
    await move('in', '10');
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => move('out', '1')));
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(ok).toBe(10);
    for (const r of rejected) {
      const error = (r as PromiseRejectedResult).reason;
      expect(error).toBeInstanceOf(AppError);
      expect(JSON.stringify((error as AppError).fieldErrors)).toContain('insufficient_stock');
    }
    const { balance: b, ledger } = await balance();
    expect(Number(b)).toBe(0);
    expect(Number(ledger)).toBe(0);
  });

  it('entradas y salidas mezcladas en paralelo: el saldo es la suma del libro y nunca negativo', async () => {
    const ops = Array.from({ length: 30 }, (_, i) =>
      i % 3 === 0 ? move('in', '2') : move('out', '1'),
    );
    await Promise.allSettled(ops);
    const { balance: b, ledger } = await balance();
    expect(Number(b)).toBe(Number(ledger));
    expect(Number(b)).toBeGreaterThanOrEqual(0);
    const negatives = await admin.stockBalance.count({ where: { variantId, quantity: { lt: 0 } } });
    expect(negatives).toBe(0);
  });

  it('el libro de movimientos es inmutable para la aplicación y para el dueño del esquema', async () => {
    await expect(
      tenantDb.run((tx) => tx.$executeRaw`UPDATE stock_movement SET quantity = 0`, {
        organizationId: org.orgId,
      }),
    ).rejects.toThrow();
    await expect(admin.$executeRaw`DELETE FROM stock_movement`).rejects.toThrow();
  });
});
