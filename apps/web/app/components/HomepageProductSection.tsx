import Image from 'next/image';
import Link from 'next/link';
import { imageUrl, type ProductListItem, type ProductDetail } from '@/lib/api';
import type { MotionSettings } from '@/lib/motion';
import ProductCard from '@/components/ui/ProductCard';
import AsymmetricProductGrid from './AsymmetricProductGrid';
import ProductRow from './ProductRow';
import ProductSpotlight from './ProductSpotlight';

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
  /** grid; asymmetric (one large + four); row (scrolls sideways);
   *  spotlight (the first product, large, with Add to Cart). */
  layout?: 'grid' | 'asymmetric' | 'row' | 'spotlight';
  /** Optional picture above the products. It carries the heading, the
   *  editorial text and a button to the View All link, so the picture and
   *  the products under it always point to the same place. */
  image_desktop?: string | null;
  text_side?: 'left' | 'right';
  /** Part of the picture kept in view when phones crop it. */
  image_focus?: 'left' | 'center' | 'right';
  cta_label?: string;
  // Legacy field kept for backward compat
  collection_slug?: string;
}

interface Props {
  payload: ProductSectionPayload;
  products: ProductListItem[];
  /** For the spotlight layout: its product in full, and the motion settings. */
  spotlight?: { product: ProductDetail; motion: MotionSettings } | null;
}

export default function HomepageProductSection({ payload, products, spotlight }: Props) {
  const { heading, editorial_text, view_all_url, show_view_all, collection_slug, tag_group, tag_value, layout } = payload;

  // Derive view-all URL: prefer explicit field, else derive from source
  const viewAllHref =
    view_all_url ||
    (collection_slug ? `/shop?collection=${collection_slug}` : null) ||
    (tag_group && tag_value ? `/shop?${tag_group}=${encodeURIComponent(tag_value)}` : null);

  const shouldShowViewAll = show_view_all !== false && !!viewAllHref;
  // The large-featured layout needs 5 products; with fewer it leaves gaps.
  const useAsymmetric = layout === 'asymmetric' && products.length >= 5;

  const grid = layout === 'spotlight' && spotlight ? (
    <ProductSpotlight product={spotlight.product} motion={spotlight.motion} />
  ) : layout === 'row' && products.length > 0 ? (
    <ProductRow products={products} />
  ) : useAsymmetric ? (
    <AsymmetricProductGrid products={products} />
  ) : products.length === 0 ? (
    <div className="text-center py-20 text-kb-muted">
      <p>Products coming soon.</p>
    </div>
  ) : (
    <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
      {products.map((product) => (
        <ProductCard key={product.id} product={product} />
      ))}
    </div>
  );

  if (payload.image_desktop) {
    const focus = { left: 'object-left', center: 'object-center', right: 'object-right' }[payload.image_focus ?? 'center'];
    const right = payload.text_side === 'right';
    const cta = shouldShowViewAll ? (
      <Link
        href={viewAllHref!}
        className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-kb-teal px-5 py-2.5 text-sm font-medium text-white hover:opacity-90 transition-opacity"
      >
        {payload.cta_label || 'Explore the collection'}
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        </svg>
      </Link>
    ) : null;
    const words = (
      <>
        <h2 className="font-display text-3xl lg:text-4xl font-semibold text-kb-charcoal leading-tight">{heading}</h2>
        {editorial_text && <p className="mt-2 text-sm lg:text-base text-kb-charcoal/80 leading-relaxed">{editorial_text}</p>}
        {cta}
      </>
    );
    return (
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-16">
        <div className="relative overflow-hidden rounded-2xl bg-kb-cream">
          <div className="relative h-52 sm:h-72 lg:h-[400px]">
            <Image
              src={imageUrl(payload.image_desktop)}
              alt={heading}
              fill
              sizes="(max-width: 1280px) 100vw, 1248px"
              className={`object-cover ${focus} lg:object-center`}
            />
          </div>
          {/* Wider screens: the words sit on the picture, in a soft panel
              that stays readable over any part of it. */}
          <div className={`hidden md:block absolute top-8 lg:top-10 ${right ? 'right-8 lg:right-10' : 'left-8 lg:left-10'} max-w-md rounded-xl bg-white/85 backdrop-blur-sm p-6 shadow-sm`}>
            {words}
          </div>
          {/* Phones: under the picture, which is too short to carry them. */}
          <div className="md:hidden p-5">{words}</div>
        </div>
        <div className="mt-8">{grid}</div>
      </section>
    );
  }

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

      {grid}
    </section>
  );
}
