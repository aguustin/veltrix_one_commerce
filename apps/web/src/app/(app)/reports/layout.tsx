import type { ReactNode } from 'react';
import { Gate } from '@/components/gate';
import { ReportsNav } from '@/components/reports/common';

export default function ReportsLayout({ children }: { children: ReactNode }) {
  return (
    <Gate anyOf={['reports.view']}>
      <ReportsNav />
      {children}
    </Gate>
  );
}
