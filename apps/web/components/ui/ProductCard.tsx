'use client';

import Image from 'next/image';
import Link from 'next/link';
import { imageUrl, formatINR, discountPct, getStockStatus, lowStockAt, type ProductListItem } from '@/lib/api';
import { useSiteSettings } from '@/contexts/SiteSettingsContext';
import { useWishlist } from '@/contexts/WishlistContext';

// ── Product Card ──────────────────────────────────────────────────────────────

interface ProductCardProps {
  product: ProductListItem;
}

export default function ProductCard({ product }: ProductCardProps) {
  const { isWishlisted, toggle: wishlistToggle } = useWishlist();

  const { newBadgeDays, lowStockLabels } = useSiteSettings();
  const hasSale   = product.sale_price != null && product.sale_price < product.mrp;
  const pct       = hasSale ? discountPct(product.mrp, product.sale_price!) : 0;
  const status    = getStockStatus(product.stock_qty, lowStockAt(product.low_stock_threshold, lowStockLabels));
  const isNew     = !hasSale && newBadgeDays > 0 &&
    (Date.now() - new Date(product.created_at).getTime()) / 86_400_000 <= newBadgeDays;
  const primarySrc  = product.primary_image ? imageUrl(product.primary_image.gcs_path, 'tile') : '';
  const secondarySrc = product.second_image  ? imageUrl(product.second_image.gcs_path, 'tile')  : '';

  // Fabric + color tags for subtitle
  const fabric = product.tags.find(t => t.group_name === 'fabric')?.value;
  const color  = product.tags.find(t => t.group_name === 'color')?.value;
  const subtitle = [fabric, color].filter(Boolean).join(' · ');

  const toggleWishlist = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    wishlistToggle(product.id);
  };

  return (
    <>
      <article className="group">
        {/* Image area */}
        <Link href={`/product/${product.slug}`} tabIndex={-1} aria-hidden="true">
        <div className="product-card-image rounded-xl overflow-hidden bg-gray-100 aspect-[3/4] relative">
          {/* Primary image */}
          {primarySrc ? (
            <Image
              src={primarySrc}
              alt={product.primary_image?.alt_text ?? product.name}
              fill
              sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
              className="primary-img object-cover"
              priority={false}
            />
          ) : (
            <div className="absolute inset-0 bg-gray-100 flex items-center justify-center">
              <svg className="w-10 h-10 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
            </div>
          )}

          {/* Secondary image (crossfade on hover) */}
          {secondarySrc && (
            <Image
              src={secondarySrc}
              alt={product.second_image?.alt_text ?? product.name}
              fill
              sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
              className="secondary-img object-cover absolute inset-0 opacity-0 transition-opacity duration-400"
              aria-hidden="true"
            />
          )}

          {/* Top badges */}
          <div className="absolute top-2 left-2 flex flex-col gap-1">
            {/* Custom admin badges (always shown, even on sale/out-of-stock) */}
            {product.badges?.map((b) => (
              <span
                key={b.id}
                className="text-xs font-semibold px-2 py-0.5 rounded-full"
                style={{ backgroundColor: b.hex_color, color: b.text_color }}
              >
                {b.name}
              </span>
            ))}
            {/* Automatic SALE / NEW badges (below custom ones) */}
            {status !== 'out_of_stock' && !product.badges?.length && hasSale ? (
              <span className="badge-sale text-white text-xs font-semibold px-2 py-0.5 rounded-full">
                SALE -{pct}%
              </span>
            ) : status !== 'out_of_stock' && !product.badges?.length && isNew ? (
              <span className="badge-new text-white text-xs font-semibold px-2 py-0.5 rounded-full">
                NEW
              </span>
            ) : null}
          </div>

          {/* Wishlist heart */}
          <button
            onClick={toggleWishlist}
            aria-label={isWishlisted(product.id) ? 'Remove from wishlist' : 'Add to wishlist'}
            className="absolute top-2 right-2 w-8 h-8 flex items-center justify-center rounded-full bg-white/80 backdrop-blur-sm hover:bg-white transition-colors shadow-sm"
          >
            {isWishlisted(product.id) ? (
              <svg className="w-4 h-4 text-kb-error fill-kb-error" viewBox="0 0 24 24">
                <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
              </svg>
            ) : (
              <svg className="w-4 h-4 text-kb-charcoal" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
              </svg>
            )}
          </button>

          {/* Sold Out overlay */}
          {status === 'out_of_stock' && (
            <div className="absolute inset-0 bg-black/50 flex items-center justify-center rounded-xl">
              <span className="text-white font-semibold text-sm tracking-wide uppercase px-3 py-1.5 border border-white/60 rounded-full">
                Sold Out
              </span>
            </div>
          )}

          {/* Low stock pill (inside image, bottom-left) */}
          {status === 'low_stock' && (
            <div className="absolute bottom-2 left-2">
              <span className="text-xs font-medium px-2 py-0.5 rounded-full badge-stock-low">
                Only {product.stock_qty} left!
              </span>
            </div>
          )}

        </div>
        </Link>

        {/* Card body */}
        <Link href={`/product/${product.slug}`} className="block mt-3 group/link">
          {subtitle && (
            <p className="text-xs text-kb-muted uppercase tracking-widest mb-1 truncate">
              {subtitle}
            </p>
          )}
          <h3 className="text-sm font-medium text-kb-charcoal line-clamp-2 leading-snug group-hover/link:text-kb-teal transition-colors">
            {product.name}
          </h3>
          <div className="mt-1.5">
            {hasSale ? (
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className="text-sm font-semibold text-kb-gold">{formatINR(product.sale_price!)}</span>
                <span className="text-xs text-kb-muted line-through">{formatINR(product.mrp)}</span>
              </div>
            ) : (
              <span className="text-sm font-semibold text-kb-charcoal">{formatINR(product.mrp)}</span>
            )}
          </div>
        </Link>
      </article>
    </>
  );
}
