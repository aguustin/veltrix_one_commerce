import { EmptyState } from '@commerce/ui';
import type { Metadata } from 'next';
import { ShoppingCart } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { PosFrame } from './pos-frame';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('nav');
  return { title: t('pos') };
}

/** Lugar reservado del POS. La venta se construye en la Etapa 5. */
export default async function PosPage() {
  const t = await getTranslations('pos');
  return (
    <PosFrame>
      <Gate anyOf={['pos.use']}>
        <EmptyState icon={ShoppingCart} title={t('emptyTitle')} description={t('emptyBody')} />
      </Gate>
    </PosFrame>
  );
}
