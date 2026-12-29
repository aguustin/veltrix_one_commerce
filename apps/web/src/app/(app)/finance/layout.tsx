import type { ReactNode } from 'react';
import { Gate } from '@/components/gate';
import { FinanceNav } from '@/components/section-nav';

export default function FinanceLayout({ children }: { children: ReactNode }) {
  return (
    <Gate anyOf={['finance.view']}>
      <FinanceNav />
      {children}
    </Gate>
  );
}
