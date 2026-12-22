import type { ReactNode } from 'react';
import { CatalogNav } from '@/components/catalog/catalog-nav';
import { Gate } from '@/components/gate';

export default function CatalogLayout({ children }: { children: ReactNode }) {
  return (
    <Gate anyOf={['catalog.view']}>
      <CatalogNav />
      {children}
    </Gate>
  );
}
