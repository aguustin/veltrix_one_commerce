import { getTranslations } from 'next-intl/server';
import { ProductsPage } from '@/components/catalog/products';

export async function generateMetadata() {
  return { title: (await getTranslations('catalog'))('products.title') };
}

export default function Page() {
  return <ProductsPage />;
}
