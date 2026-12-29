import type { ReactNode } from 'react';
import { Gate } from '@/components/gate';
import { CashNav } from '@/components/section-nav';

export default function CashLayout({ children }: { children: ReactNode }) {
  return (
    <Gate anyOf={['cash.view']}>
      <CashNav />
      {children}
    </Gate>
  );
}
