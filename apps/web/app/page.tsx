import { serverFetchList, serverFetch, type ProductListItem, type ProductDetail, type PublicSettings } from '@/lib/api';
import { parseMotionSettings, type MotionSettings } from '@/lib/motion';
import HomepageBanner, { type BannerPayload } from './components/HomepageBanner';
import HomepageProductSection, { type ProductSectionPayload, sectionFilterQuery } from './components/HomepageProductSection';
import { FabricTiles, OccasionTiles, type FabricTilesPayload, type OccasionTilesPayload, type Tile } from './components/HomepageTiles';
import { resolveFabricTiles, resolveOccasionTiles } from '@/lib/homepage-tiles';

// Cache homepage for 5 minutes (matches Redis TTL on API side)
// ISR: render once, cache for 5 minutes. Redis caches the underlying API
// calls so revalidation is fast. The deploy script removes the build-time
// pre-render (which has no data) before pushing so the first real render
// is triggered by the warming step with live API data.
export const revalidate = 300;

export const metadata = {
  title: "Krishna's Bliss — Handcrafted Indian Ethnic Wear",
  description: "Timeless weaves and authentic craftsmanship. Shop handwoven silks, handlooms, and heritage fabrics.",
};

interface HomepageBlock {
  id: string;
  type: 'banner' | 'product_section' | 'fabric_tiles' | 'occasion_tiles';
  display_order: number;
  is_active: boolean;
  payload: BannerPayload | ProductSectionPayload | FabricTilesPayload | OccasionTilesPayload;
}

export default async function HomePage() {
  // Fetch homepage blocks (cached at API layer via Redis)
  const blocks = await serverFetch<HomepageBlock[]>('/api/homepage/blocks', { revalidate: 300 })
    .catch(() => [] as HomepageBlock[]);

  const activeBlocks = Array.isArray(blocks) ? blocks.filter((b) => b.is_active) : [];

  // "Shop by fabric" and "Shop by occasion" tiles, keyed by block ID
  const tilesByBlockId: Record<string, Tile[]> = {};
  await Promise.all(activeBlocks.map(async (b) => {
    if (b.type === 'fabric_tiles') tilesByBlockId[b.id] = await resolveFabricTiles(b.payload as FabricTilesPayload);
    if (b.type === 'occasion_tiles') tilesByBlockId[b.id] = await resolveOccasionTiles(b.payload as OccasionTilesPayload);
  }));

  // Fetch products for all product sections in parallel (keyed by block ID)
  const productsByBlockId: Record<string, ProductListItem[]> = {};
  const productSectionBlocks = activeBlocks.filter((b) => b.type === 'product_section');

  if (productSectionBlocks.length > 0) {
    await Promise.all(
      productSectionBlocks.map(async (block) => {
        const p = block.payload as ProductSectionPayload;
        const limit = p.limit ?? 8;

        // Build products URL based on source type
        let productUrl: string;
        if (p.source_type === 'picked') {
          const ids = (p.product_ids ?? []).slice(0, 50);
          if (ids.length === 0) { productsByBlockId[block.id] = []; return; }
          const picked = await serverFetchList<ProductListItem>(`/api/products?ids=${ids.join(',')}`, { revalidate: 300 })
            .catch(() => ({ data: [] as ProductListItem[] }));
          // In the order they were picked; ones no longer live drop out.
          const byId = new Map(picked.data.map((x) => [x.id, x]));
          productsByBlockId[block.id] = ids.map((id) => byId.get(id)).filter((x): x is ProductListItem => !!x).slice(0, limit);
          return;
        } else if (p.source_type === 'filter') {
          const q = sectionFilterQuery(p.filter, p.sort ?? 'newest');
          q.set('limit', String(limit));
          productUrl = `/api/products?${q}`;
        } else if (p.source_type === 'latest') {
          productUrl = `/api/products?sort=newest&limit=${limit}`;
        } else if (p.source_type === 'tag_filter' && p.tag_group && p.tag_value) {
          productUrl = `/api/products?${p.tag_group}=${encodeURIComponent(p.tag_value)}&limit=${limit}&sort=newest`;
        } else {
          const slug = p.collection_slug ?? '';
          productUrl = `/api/products?collection=${slug}&limit=${limit}&sort=newest`;
        }

        const result = await serverFetchList<ProductListItem>(productUrl, { revalidate: 300 })
          .catch(() => ({ data: [] as ProductListItem[], meta: { total: 0, page: 1, limit, pages: 0 } }));

        productsByBlockId[block.id] = result.data;
      })
    );
  }

  // Spotlight sections show their first product in full, photos in motion.
  const spotlights: Record<string, { product: ProductDetail; motion: MotionSettings } | null> = {};
  const spotlightBlocks = productSectionBlocks.filter(
    (b) => (b.payload as ProductSectionPayload).layout === 'spotlight' && productsByBlockId[b.id]?.length);
  if (spotlightBlocks.length > 0) {
    const settings = await serverFetch<PublicSettings>('/api/settings/public', { revalidate: 300 })
      .catch(() => ({} as PublicSettings));
    const motion = parseMotionSettings(settings as Record<string, unknown>);
    await Promise.all(spotlightBlocks.map(async (b) => {
      const slug = productsByBlockId[b.id][0].slug;
      const product = await serverFetch<ProductDetail>(`/api/products/${slug}`, { revalidate: 300 }).catch(() => null);
      spotlights[b.id] = product ? { product, motion } : null;
    }));
  }

  // Fallback: if no blocks configured, show static hero + new arrivals
  if (activeBlocks.length === 0) {
    const { data: products } = await serverFetchList<ProductListItem>(
      '/api/products?sort=newest&limit=8',
      { revalidate: 300 }
    ).catch(() => ({ data: [] as ProductListItem[], meta: { total: 0, page: 1, limit: 8, pages: 0 } }));

    return (
      <>
        <HomepageBanner
          priority
          payload={{
            heading: "Krishna's Bliss",
            subheading: 'Handcrafted Indian Ethnic Wear',
            cta_label: 'Shop Now',
            cta_href: '/shop',
            bg_color: '#1a6b6b',
          }}
        />
        <HomepageProductSection
          payload={{ heading: 'New Arrivals', collection_slug: 'new-arrivals', limit: 8 }}
          products={products}
        />
        <ValueProps />
      </>
    );
  }

  return (
    <>
      {activeBlocks.map((block, i) => {
        if (block.type === 'banner') {
          return (
            <HomepageBanner
              key={block.id}
              payload={block.payload as BannerPayload}
              priority={i === 0}
            />
          );
        }
        if (block.type === 'product_section') {
          const p = block.payload as ProductSectionPayload;
          return (
            <HomepageProductSection
              key={block.id}
              payload={p}
              products={productsByBlockId[block.id] ?? []}
              spotlight={spotlights[block.id]}
            />
          );
        }
        if (block.type === 'fabric_tiles') {
          return <FabricTiles key={block.id} payload={block.payload as FabricTilesPayload} tiles={tilesByBlockId[block.id] ?? []} />;
        }
        if (block.type === 'occasion_tiles') {
          return <OccasionTiles key={block.id} payload={block.payload as OccasionTilesPayload} tiles={tilesByBlockId[block.id] ?? []} />;
        }
        return null;
      })}
      <ValueProps />
    </>
  );
}

async function ValueProps() {
  const settings = await serverFetch<PublicSettings>('/api/settings/public', { revalidate: 300 }).catch(() => null);
  const days = settings?.exchange_text?.days ?? (Number(settings?.exchange_window_days) || 7);
  return (
    <section className="bg-white border-t border-gray-100">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-8 text-center">
          {[
            {
              icon: '🪡',
              title: 'Handwoven Fabrics',
              desc: 'Every piece woven by skilled artisans using traditional techniques',
            },
            {
              icon: '🇮🇳',
              title: 'Ships Across India',
              desc: 'Delhi NCR in 2–3 days · Rest of India in 5–7 days',
            },
            {
              icon: '🔄',
              title: 'Exchanges for Defects',
              desc: `A defect or the wrong item? We exchange it within ${days} days of delivery`,
            },
          ].map((item) => (
            <div key={item.title} className="space-y-2">
              <div className="text-3xl">{item.icon}</div>
              <h3 className="font-semibold text-kb-charcoal">{item.title}</h3>
              <p className="text-sm text-kb-muted">{item.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
