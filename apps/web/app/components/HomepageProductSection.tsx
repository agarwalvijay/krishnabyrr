import Link from 'next/link';
import type { ProductListItem } from '@/lib/api';
import ProductCard from '@/components/ui/ProductCard';
import AsymmetricProductGrid from './AsymmetricProductGrid';

/** Within one kind any may match; across kinds all must (like the shop filters). */
export interface SectionFilter {
  categories?: string[];   // slugs; subcategories included
  collections?: string[];  // slugs
  tags?: string[];         // tag ids, any group
  badges?: string[];       // badge names
  on_sale?: boolean;
  in_stock?: boolean;
}

/** Query for /api/products that gives a 'filter' section's products. */
export function sectionFilterQuery(f: SectionFilter = {}, sort = 'newest'): URLSearchParams {
  const q = new URLSearchParams({ sort });
  if (f.categories?.length)  q.set('category', f.categories.join(','));
  if (f.collections?.length) q.set('collection', f.collections.join(','));
  if (f.tags?.length)        q.set('tags', f.tags.join(','));
  if (f.badges?.length)      q.set('badge', f.badges.join(','));
  if (f.on_sale)             q.set('on_sale', 'true');
  if (f.in_stock)            q.set('in_stock', 'true');
  return q;
}

export interface ProductSectionPayload {
  heading: string;
  // New schema fields
  // 'filter': products matching any mix of categories, collections, tags and
  // badges; 'picked': products chosen one by one, in that order.
  source_type?: 'filter' | 'picked' | 'collection' | 'tag_filter' | 'latest';
  filter?: SectionFilter;
  sort?: string;
  product_ids?: string[];
  source_id?: string;
  tag_group?: string;
  tag_value?: string;
  editorial_text?: string;
  view_all_url?: string;
  show_view_all?: boolean;
  limit?: number;
  layout?: 'grid' | 'asymmetric';
  // Legacy field kept for backward compat
  collection_slug?: string;
}

interface Props {
  payload: ProductSectionPayload;
  products: ProductListItem[];
}

export default function HomepageProductSection({ payload, products }: Props) {
  const { heading, editorial_text, view_all_url, show_view_all, collection_slug, tag_group, tag_value, layout } = payload;

  // Derive view-all URL: prefer explicit field, else derive from source
  const viewAllHref =
    view_all_url ||
    (collection_slug ? `/shop?collection=${collection_slug}` : null) ||
    (tag_group && tag_value ? `/shop?${tag_group}=${encodeURIComponent(tag_value)}` : null);

  const shouldShowViewAll = show_view_all !== false && !!viewAllHref;

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-16">
      <div className="flex items-end justify-between mb-4">
        <h2 className="font-display text-3xl font-semibold text-kb-charcoal">{heading}</h2>
        {shouldShowViewAll && (
          <Link
            href={viewAllHref!}
            className="text-sm font-medium text-kb-teal hover:underline flex items-center gap-1 flex-shrink-0"
          >
            View All
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </Link>
        )}
      </div>

      {editorial_text && (
        <p className="text-sm text-kb-muted mb-8 max-w-xl">{editorial_text}</p>
      )}

      {layout === 'asymmetric' ? (
        <AsymmetricProductGrid products={products} />
      ) : (
        products.length === 0 ? (
          <div className="text-center py-20 text-kb-muted">
            <p>Products coming soon.</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        )
      )}
    </section>
  );
}
