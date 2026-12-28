import type { Metadata } from 'next';
import { serverFetch, type ProductDetail } from '@/lib/api';
import { parseMotionSettings } from '@/lib/motion';
import ProductMotion from '../product/[slug]/ProductMotion';

/**
 * Bare motion view for Admin → Settings → Product Motion, which shows it in an
 * iframe while the settings are being tuned (before they are saved).
 * Query: slug, zoom, seconds, speedup, hold. Values are clamped like saved settings,
 * and it only shows a product the storefront already shows publicly.
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Motion preview',
  robots: { index: false, follow: false },
};

type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function MotionPreviewPage({ searchParams }: { searchParams: Query }) {
  const slug = one(searchParams.slug) ?? '';
  const settings = parseMotionSettings({
    motion_enabled:  true,
    motion_zoom_pct: one(searchParams.zoom),
    motion_seconds:  one(searchParams.seconds),
    motion_speedup:  one(searchParams.speedup),
    motion_single_hold: one(searchParams.hold),
  });

  const product = /^[a-z0-9-]{1,200}$/.test(slug)
    ? await serverFetch<ProductDetail>(`/api/products/${slug}`, { revalidate: 300 }).catch(() => null)
    : null;
  const images = product?.images ?? [];

  return (
    <div className="fixed inset-0 z-[1000] bg-white">
      {images.length > 0 ? (
        // key: a settings change restarts the cycle from its first photo
        <ProductMotion
          key={JSON.stringify(settings)}
          images={images}
          productName={product!.name}
          settings={settings}
        />
      ) : (
        <p className="h-full flex items-center justify-center text-sm text-gray-500 px-6 text-center">
          Pick a product with photos to preview.
        </p>
      )}
    </div>
  );
}
