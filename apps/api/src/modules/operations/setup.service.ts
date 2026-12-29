import { Injectable } from '@nestjs/common';
import type { SetupProgress, SetupStepId } from '@commerce/contracts';
import { TenantDb } from '../../core/db/tenant-db';
import { FiscalService } from '../fiscal/fiscal.service';

const STEPS: { id: SetupStepId; required: boolean; href: string }[] = [
  { id: 'organization', required: true, href: '/settings/organization' },
  { id: 'branches', required: true, href: '/settings/branches' },
  { id: 'catalog', required: true, href: '/catalog' },
  { id: 'prices', required: true, href: '/catalog/price-lists' },
  { id: 'stock', required: true, href: '/inventory' },
  { id: 'cash', required: true, href: '/cash/settings' },
  { id: 'payments', required: false, href: '/payments/providers' },
  { id: 'fiscal', required: false, href: '/sales/fiscal' },
  { id: 'team', required: false, href: '/settings/users' },
  { id: 'firstSale', required: true, href: '/pos' },
];

type Flags = Record<Exclude<SetupStepId, 'fiscal'>, boolean>;

/**
 * Primeros pasos para empezar a operar (01 §6). Se calcula con los datos existentes, así que una
 * organización que ya opera los ve hechos sin haber pasado por ningún asistente.
 */
@Injectable()
export class SetupService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly fiscal: FiscalService,
  ) {}

  async progress(): Promise<SetupProgress> {
    const flags = await this.tenantDb.run(async (tx) => {
      const [row] = await tx.$queryRaw<Flags[]>`
        SELECT
          EXISTS (SELECT 1 FROM org_settings
                   WHERE onboarding_completed_at IS NOT NULL AND base_currency IS NOT NULL)
            AS organization,
          EXISTS (SELECT 1 FROM branch b JOIN warehouse w ON w.branch_id = b.id
                   WHERE b.is_active AND w.is_active) AS branches,
          EXISTS (SELECT 1 FROM product WHERE status = 'active') AS catalog,
          EXISTS (SELECT 1 FROM price_list l JOIN price_list_item i ON i.price_list_id = l.id
                   WHERE l.is_active) AS prices,
          EXISTS (SELECT 1 FROM stock_movement WHERE quantity > 0) AS stock,
          EXISTS (SELECT 1 FROM cash_register WHERE is_active) AS cash,
          EXISTS (SELECT 1 FROM payment_condition WHERE is_active) AS payments,
          (SELECT count(*) FROM member
            WHERE status = 'active' AND role_id IS NOT NULL) > 1 AS team,
          EXISTS (SELECT 1 FROM sale WHERE status NOT IN ('draft', 'cancelled')) AS "firstSale"`;
      return row!;
    });
    const fiscal = await this.fiscal.settings();
    const done = { ...flags, fiscal: fiscal.enabled && fiscal.ready };
    const steps = STEPS.map((s) => ({ ...s, done: Boolean(done[s.id]) }));
    return { steps, completed: steps.every((s) => s.done || !s.required) };
  }
}
