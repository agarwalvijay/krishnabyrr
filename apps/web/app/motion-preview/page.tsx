import type { Metadata } from 'next';
import { serverFetch, type ProductDetail } from '@/lib/api';
import { parseMotionSettings, SPEEDUPS, SPEEDUP_LABELS, type MotionSettings } from '@/lib/motion';
import ProductMotion from '../product/[slug]/ProductMotion';

/**
 * Bare motion view for Admin → Settings → Product Motion, which shows it in an
 * iframe while the settings are being tuned (before they are saved).
 * Query: slug, zoom, seconds, speedup, hold, hold_multi, once_multi, once_single. Values
 * are clamped like saved settings, and it only shows a product the storefront
 * already shows publicly.
 * compare=zoom|seconds|speedup shows the options for one setting side by side,
 * all starting together, the other settings as given.
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Motion preview',
  robots: { index: false, follow: false },
};

type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

type Variant = { label: string; settings: MotionSettings };

function variants(compare: string | undefined, base: MotionSettings): Variant[] | null {
  switch (compare) {
    case 'zoom':
      return [25, 50, 100, 150].map(z => ({ label: `Zoom ${z}%`, settings: { ...base, zoomPct: z } }));
    case 'seconds':
      return [2, 4, 6, 9, 12].map(s => ({ label: `${s} s per photo`, settings: { ...base, seconds: s } }));
    case 'speedup':
      return SPEEDUPS.map(v => ({ label: SPEEDUP_LABELS[v], settings: { ...base, speedup: v } }));
    default:
      return null;
  }
}

export default async function MotionPreviewPage({ searchParams }: { searchParams: Query }) {
  const slug = one(searchParams.slug) ?? '';
  const settings = parseMotionSettings({
    motion_enabled:  true,
    motion_zoom_pct: one(searchParams.zoom),
    motion_seconds:  one(searchParams.seconds),
    motion_speedup:  one(searchParams.speedup),
    motion_single_hold: one(searchParams.hold),
    motion_multi_hold:  one(searchParams.hold_multi),
    motion_once_multi:  one(searchParams.once_multi),
    motion_once_single: one(searchParams.once_single),
  });

  const product = /^[a-z0-9-]{1,200}$/.test(slug)
    ? await serverFetch<ProductDetail>(`/api/products/${slug}`, { revalidate: 300 }).catch(() => null)
    : null;
  const images = product?.images ?? [];

  if (images.length === 0) {
    return (
      <div className="fixed inset-0 z-[1000] bg-white">
        <p className="h-full flex items-center justify-center text-sm text-gray-500 px-6 text-center">
          Pick a product with photos to preview.
        </p>
      </div>
    );
  }

  const compared = variants(one(searchParams.compare), settings);
  if (compared) {
    return (
      <div className="fixed inset-0 z-[1000] bg-white overflow-auto p-4">
        <p className="text-sm text-gray-600 mb-3">
          {product!.name} — all start together. Tap one to pause it.
        </p>
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
          {compared.map(v => (
            <figure key={v.label} className="m-0">
              <div className="relative w-full aspect-[3/4] overflow-hidden rounded-lg bg-gray-100">
                <ProductMotion images={images} productName={product!.name} settings={v.settings} />
              </div>
              <figcaption className="mt-1.5 text-sm font-medium text-gray-800 text-center">{v.label}</figcaption>
            </figure>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[1000] bg-white">
      {/* key: a settings change restarts the cycle from its first photo */}
      <ProductMotion
        key={JSON.stringify(settings)}
        images={images}
        productName={product!.name}
        settings={settings}
      />
    </div>
  );
}
