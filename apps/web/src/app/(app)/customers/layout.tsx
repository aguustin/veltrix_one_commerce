import type { ReactNode } from 'react';
import { Gate } from '@/components/gate';
import { CustomersNav } from '@/components/sales/sales-nav';

export default function CustomersLayout({ children }: { children: ReactNode }) {
  return (
    <Gate anyOf={['customers.view']}>
      <CustomersNav />
      {children}
    </Gate>
  );
}
