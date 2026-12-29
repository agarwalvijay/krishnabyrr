'use client';

import { useEffect, useRef, useState } from 'react';
import type { ProductListItem } from '@/lib/api';
import ProductCard from '@/components/ui/ProductCard';

/**
 * One row of product cards that scrolls sideways: swiped on phones, with
 * arrow buttons on wider screens. Holds many products in the height of one
 * row, and looks the same with 3 products as with 30.
 */
export default function ProductRow({ products }: { products: ProductListItem[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [canBack, setCanBack] = useState(false);
  const [canFwd, setCanFwd]   = useState(false);

  const measure = () => {
    const el = ref.current;
    if (!el) return;
    setCanBack(el.scrollLeft > 4);
    setCanFwd(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };
  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [products.length]);

  // About one screenful at a time, so a card is never skipped.
  const scrollBy = (dir: 1 | -1) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior: 'smooth' });
  };

  const arrow = (dir: 1 | -1, on: boolean) => (
    <button
      type="button"
      onClick={() => scrollBy(dir)}
      aria-label={dir === 1 ? 'Show more products' : 'Show previous products'}
      className={`hidden md:flex absolute top-[38%] -translate-y-1/2 ${dir === 1 ? '-right-4' : '-left-4'} z-10 w-10 h-10 items-center justify-center rounded-full bg-white shadow-md border border-gray-100 text-kb-charcoal hover:text-kb-teal transition-opacity ${on ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
    >
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={dir === 1 ? 'M9 5l7 7-7 7' : 'M15 19l-7-7 7-7'} />
      </svg>
    </button>
  );

  return (
    <div className="relative">
      {arrow(-1, canBack)}
      <div
        ref={ref}
        onScroll={measure}
        className="flex gap-4 overflow-x-auto snap-x snap-mandatory scroll-smooth scroll-px-4 sm:scroll-px-0 pb-2 -mx-4 px-4 sm:mx-0 sm:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {products.map((p) => (
          <div key={p.id} className="snap-start shrink-0 w-[46%] sm:w-[31%] lg:w-[23.5%]">
            <ProductCard product={p} />
          </div>
        ))}
      </div>
      {arrow(1, canFwd)}
    </div>
  );
}
