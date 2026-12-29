import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { PointOfSale } from '@/components/pos/pos';
import { PosFrame } from './pos-frame';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('nav');
  return { title: t('pos') };
}

/** Punto de venta (04 §8): experiencia propia, pensada para teclado, lector y pantalla táctil. */
export default function PosPage() {
  return (
    <PosFrame>
      <Gate anyOf={['pos.use']}>
        <PointOfSale />
      </Gate>
    </PosFrame>
  );
}
