'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useEffect, useMemo, useRef, useState } from 'react';
import { imageUrl, BANNER_HEIGHT_PX, type BannerHeight } from '@/lib/api';
import { savePromo, stillLive, withPromo, type LivePromoFields } from '@/lib/promo';
import Countdown from '@/components/promo/Countdown';

/** A banner's height; "strip" is a slim promotion line between sections. */
export type HomeBannerHeight = BannerHeight | 'strip';

export interface BannerSlide extends LivePromoFields {
  id?: string;
  heading: string;
  subheading?: string;
  cta_label?: string;
  cta_href?: string;
  image_desktop?: string;
  image_mobile?: string;
  /** @deprecated use image_desktop */
  image_url?: string;
  bg_color?: string;
}

export interface BannerPayload extends Partial<BannerSlide> {
  height?: HomeBannerHeight;
  rotate_seconds?: number;
  /** Slides showing now, as the API serves them. */
  slides?: BannerSlide[];
}

interface Props {
  payload: BannerPayload;
  priority?: boolean;
}

const STRIP_PX = 96;

/** One banner: a single picture, or slides that take turns. */
export default function HomepageBanner({ payload, priority = false }: Props) {
  const height = payload.height ?? 'lg';
  const all = useMemo<BannerSlide[]>(
    () => payload.slides ?? (payload.heading ? [payload as BannerSlide] : []),
    [payload],
  );

  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  // Slides whose offer ended since the page was made drop out here.
  const slides = useMemo(() => all.filter((s) => now === null || stillLive(s, now)), [all, now]);

  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = slides.length;
  const current = count ? index % count : 0;
  const seconds = Math.max(3, payload.rotate_seconds ?? 6);

  useEffect(() => {
    if (count < 2 || paused) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % count), seconds * 1000);
    return () => clearInterval(t);
  }, [count, paused, seconds]);

  const touchX = useRef<number | null>(null);
  const go = (d: number) => setIndex((i) => (i + d + count) % count);

  if (count === 0) return null;
  const minHeight = height === 'strip' ? STRIP_PX : BANNER_HEIGHT_PX[height];

  return (
    <section
      className="relative grid overflow-hidden"
      style={{ minHeight }}
      aria-roledescription={count > 1 ? 'carousel' : undefined}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        if (touchX.current === null || count < 2) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        touchX.current = null;
        if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
      }}
    >
      {slides.map((s, i) => (
        <div
          key={s.id ?? i}
          className="[grid-area:1/1] transition-opacity duration-700"
          style={{ opacity: i === current ? 1 : 0, pointerEvents: i === current ? 'auto' : 'none' }}
          aria-hidden={i !== current}
          aria-roledescription={count > 1 ? 'slide' : undefined}
        >
          <Slide slide={s} strip={height === 'strip'} minHeight={minHeight}
            priority={priority && i === 0} headingTag={priority && i === 0 ? 'h1' : 'h2'} />
        </div>
      ))}

      {count > 1 && (
        <>
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex gap-2">
            {slides.map((s, i) => (
              <button
                key={s.id ?? i}
                type="button"
                aria-label={`Show slide ${i + 1}`}
                aria-current={i === current}
                onClick={() => setIndex(i)}
                className={`h-2 rounded-full transition-all ${i === current ? 'w-6 bg-white' : 'w-2 bg-white/50 hover:bg-white/80'}`}
              />
            ))}
          </div>
          {height !== 'strip' && (
            <>
              <button type="button" aria-label="Previous slide" onClick={() => go(-1)}
                className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 items-center justify-center rounded-full bg-black/25 text-white hover:bg-black/40">‹</button>
              <button type="button" aria-label="Next slide" onClick={() => go(1)}
                className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 items-center justify-center rounded-full bg-black/25 text-white hover:bg-black/40">›</button>
            </>
          )}
        </>
      )}
    </section>
  );
}

function Slide({ slide, strip, minHeight, priority, headingTag }: {
  slide: BannerSlide;
  strip: boolean;
  minHeight: number;
  priority: boolean;
  headingTag: 'h1' | 'h2';
}) {
  const { heading, subheading, cta_label, cta_href, image_desktop, image_mobile, image_url, bg_color } = slide;
  const desktopSrc = (image_desktop || image_url) ? imageUrl(image_desktop ?? image_url) : null;
  const mobileSrc  = image_mobile ? imageUrl(image_mobile) : desktopSrc;
  const code = slide.coupon?.code ?? null;
  const Heading = headingTag;

  const cta = cta_label ? (
    <Link
      href={withPromo(cta_href, code)}
      className={`inline-flex items-center gap-2 bg-white text-kb-teal font-semibold rounded-full hover:shadow-lg transition-shadow ${strip ? 'px-5 py-2 text-xs' : 'mt-2 px-7 py-3.5 text-sm'}`}
    >
      {cta_label}
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
      </svg>
    </Link>
  ) : code ? (
    <button
      type="button"
      onClick={() => savePromo(code)}
      className={`inline-flex items-center bg-white text-kb-teal font-semibold rounded-full hover:shadow-lg ${strip ? 'px-5 py-2 text-xs' : 'mt-2 px-7 py-3.5 text-sm'}`}
    >
      Use code {code}
    </button>
  ) : null;

  const extras = (code && cta_label) || slide.countdown_until ? (
    <p className={`text-white/85 ${strip ? 'text-xs' : 'text-sm'} flex flex-wrap justify-center gap-x-3`}>
      {code && cta_label && <span>Code <strong>{code}</strong> applies at checkout</span>}
      {slide.countdown_until && <Countdown until={slide.countdown_until} className="tabular-nums" />}
    </p>
  ) : null;

  return (
    <div
      className="relative h-full flex items-center justify-center text-center px-4"
      style={{ minHeight, backgroundColor: bg_color ?? 'var(--kb-charcoal)' }}
    >
      {/* Background image — desktop and mobile served separately */}
      {desktopSrc && (
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="hidden sm:block absolute inset-0">
            <Image src={desktopSrc} alt={heading} fill priority={priority} className="object-cover" sizes="100vw" />
          </div>
          {mobileSrc && (
            <div className="sm:hidden absolute inset-0">
              <Image src={mobileSrc} alt={heading} fill priority={priority} className="object-cover" sizes="100vw" />
            </div>
          )}
          <div className="absolute inset-0 bg-kb-charcoal/45" />
        </div>
      )}

      {strip ? (
        <div className="relative z-10 max-w-5xl mx-auto py-4 flex flex-col sm:flex-row items-center justify-center gap-x-6 gap-y-2">
          <div>
            <Heading className="font-display text-xl sm:text-2xl font-semibold text-white">{heading}</Heading>
            {subheading && <p className="text-sm text-white/80">{subheading}</p>}
          </div>
          {cta}
          {extras}
        </div>
      ) : (
        <div className="relative z-10 space-y-4 max-w-2xl mx-auto py-6">
          <Heading className="font-display text-5xl sm:text-6xl font-semibold text-white tracking-tight">
            {heading}
          </Heading>
          {subheading && (
            <p className="text-lg sm:text-xl text-white/80 font-light">{subheading}</p>
          )}
          {cta}
          {extras}
        </div>
      )}
    </div>
  );
}
