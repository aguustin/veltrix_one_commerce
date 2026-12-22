import type { ReactNode } from 'react';
import { Gate } from '@/components/gate';
import { PurchasingNav } from '@/components/purchasing/purchasing-nav';

export default function PurchasingLayout({ children }: { children: ReactNode }) {
  return (
    <Gate anyOf={['purchasing.view', 'settings.organization.manage']}>
      <PurchasingNav />
      {children}
    </Gate>
  );
}
