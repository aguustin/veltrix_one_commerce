import type { ReactNode } from 'react';
import { Gate } from '@/components/gate';
import { SalesNav } from '@/components/sales/sales-nav';

export default function SalesLayout({ children }: { children: ReactNode }) {
  return (
    <Gate anyOf={['sales.view', 'settings.organization.manage']}>
      <SalesNav />
      {children}
    </Gate>
  );
}
