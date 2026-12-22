import type { ReactNode } from 'react';
import { Gate } from '@/components/gate';
import { InventoryNav } from '@/components/inventory/inventory-nav';

export default function InventoryLayout({ children }: { children: ReactNode }) {
  return (
    <Gate anyOf={['inventory.view', 'settings.organization.manage']}>
      <InventoryNav />
      {children}
    </Gate>
  );
}
