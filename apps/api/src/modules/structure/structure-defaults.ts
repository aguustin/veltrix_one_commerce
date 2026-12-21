import { newId } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';

/**
 * Sucursal y depósito iniciales al aprovisionar la organización: permiten operar desde el primer
 * ingreso sin pasar por el onboarding (01 §6). Ambos son editables. Idempotente.
 */
export async function ensureInitialBranch(
  tx: Tx,
  options: { timezone: string | null },
): Promise<void> {
  if ((await tx.branch.count()) > 0) return;
  const organizationId = currentOrganizationId();
  const branchId = newId();
  await tx.branch.create({
    data: {
      id: branchId,
      organizationId,
      code: 'CENTRAL',
      name: 'Casa central',
      timezone: options.timezone,
    },
  });
  await tx.warehouse.create({
    data: {
      id: newId(),
      organizationId,
      branchId,
      code: 'CENTRAL-01',
      name: 'Depósito principal',
      kind: 'storage',
      isDefault: true,
      allowsSales: true,
    },
  });
}
