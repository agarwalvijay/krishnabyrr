import Image from 'next/image';
import Link from 'next/link';
import { imageUrl, formatINR, discountPct, type ProductDetail } from '@/lib/api';
import type { MotionSettings } from '@/lib/motion';
import ProductMotion from '@/app/product/[slug]/ProductMotion';
import AddToCartButton from '@/components/cart/AddToCartButton';

const FACETS: Array<[string, string]> = [['fabric', 'Fabric'], ['weave', 'Weave'], ['occasion', 'Occasion'], ['includes', 'Includes']];

/**
 * One product, shown large: its photos in motion (as on its own page, when
 * motion is on in Settings), a few lines about it, and Add to Cart. Suits a
 * "piece of the week".
 */
export default function ProductSpotlight({ product, motion }: { product: ProductDetail; motion: MotionSettings }) {
  const mrp  = Number(product.mrp);
  const sale = product.sale_price != null ? Number(product.sale_price) : null;
  const hasSale = sale != null && sale < mrp;
  const photos = [...(product.images ?? [])].sort((a, b) => Number(!!b.is_primary) - Number(!!a.is_primary) || (a.display_order ?? 0) - (b.display_order ?? 0));
  const first = photos[0];
  const facets = FACETS
    .map(([key, label]) => [label, (product.tags?.[key] ?? []).map((t) => t.value).join(', ')] as const)
    .filter(([, v]) => v);
  const href = `/product/${product.slug}`;

  return (
    <div className="grid md:grid-cols-2 gap-6 md:gap-12 items-center">
      <div className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-gray-100">
        {motion.enabled && photos.length > 0 ? (
          <ProductMotion images={photos} productName={product.name} settings={motion} />
        ) : first ? (
          <Link href={href} className="absolute inset-0">
            <Image src={imageUrl(first.gcs_path)} alt={first.alt_text ?? product.name} fill
              sizes="(max-width: 768px) 100vw, 600px" className="object-cover" />
          </Link>
        ) : null}
      </div>

      <div className="max-w-md">
        <Link href={href} className="block">
          <h3 className="font-display text-3xl lg:text-4xl font-semibold text-kb-charcoal leading-tight hover:text-kb-teal transition-colors">
            {product.name}
          </h3>
        </Link>
        <div className="mt-3 flex items-baseline gap-2">
          {hasSale ? (
            <>
              <span className="text-2xl font-semibold text-kb-gold">{formatINR(sale!)}</span>
              <span className="text-sm text-kb-muted line-through">{formatINR(mrp)}</span>
              <span className="text-xs font-semibold px-1.5 py-0.5 rounded-full bg-kb-gold text-white">-{discountPct(mrp, sale!)}%</span>
            </>
          ) : (
            <span className="text-2xl font-semibold text-kb-charcoal">{formatINR(mrp)}</span>
          )}
        </div>
        {product.stock_qty > 0 && product.stock_qty <= 3 && (
          <p className="mt-1 text-sm text-kb-amber font-medium">Only {product.stock_qty} left</p>
        )}
        {product.short_desc && <p className="mt-4 text-kb-charcoal/80 leading-relaxed">{product.short_desc}</p>}
        {facets.length > 0 && (
          <dl className="mt-4 space-y-1 text-sm">
            {facets.map(([label, value]) => (
              <div key={label} className="flex gap-3">
                <dt className="text-kb-muted w-20 shrink-0">{label}</dt>
                <dd className="text-kb-charcoal">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="mt-6 flex flex-wrap gap-3">
          <div className="min-w-[180px]">
            <AddToCartButton productId={product.id} stockQty={product.stock_qty} fullWidth className="h-11 rounded-lg text-sm font-medium px-6" />
          </div>
          <Link href={href}
            className="inline-flex items-center gap-1 h-11 px-5 border border-kb-teal text-kb-teal font-medium rounded-lg hover:bg-kb-teal/5 transition-colors text-sm">
            See every detail
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </Link>
        </div>
      </div>
    </div>
  );
}
