import type { ReactNode } from 'react';
import { Gate } from '@/components/gate';
import { PaymentsNav } from '@/components/section-nav';

export default function PaymentsLayout({ children }: { children: ReactNode }) {
  return (
    <Gate anyOf={['payments.view', 'payments.providers.manage']}>
      <PaymentsNav />
      {children}
    </Gate>
  );
}
