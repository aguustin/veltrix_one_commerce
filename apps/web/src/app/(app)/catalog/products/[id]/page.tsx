import { getTranslations } from 'next-intl/server';
import { ProductDetailPage } from '@/components/catalog/product-detail';

export async function generateMetadata() {
  return { title: (await getTranslations('catalog'))('products.title') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ProductDetailPage key={id} id={id} />;
}
