'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { imageUrl, type ProductImage } from '@/lib/api';

/** How long each photo is the main one, and the crossfade into the next. */
const HOLD_MS = 4200;
const FADE_MS = 1200;

/**
 * Camera moves, used in turn: slow push-ins and drifts in different
 * directions, so consecutive photos never move the same way. Scale stays
 * at 1.06 or more at every point, so a drift never reveals an edge.
 */
const MOVES: Array<[from: string, to: string]> = [
  ['scale(1.06) translate(0%, -2%)',  'scale(1.18) translate(0%, 3%)'],    // push in, drift down
  ['scale(1.18) translate(-3%, 0%)',  'scale(1.08) translate(3%, 0%)'],    // pull back, drift right
  ['scale(1.08) translate(2%, 2%)',   'scale(1.20) translate(-2%, -2%)'],  // push in toward top-left
  ['scale(1.16) translate(2%, -2%)',  'scale(1.06) translate(-1%, 2%)'],   // pull back, drift down-left
];

interface Props {
  images: ProductImage[];
  productName: string;
}

/**
 * Pan-and-zoom "motion" view built from the product's existing photos, in the
 * browser: no video file, nothing to store or encode. The gallery opens on it;
 * it plays only while it is the slide on screen.
 */
export default function ProductMotion({ images, productName }: Props) {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(false);
  // Photos are mounted (and so downloaded) one step ahead of the one showing,
  // not all at once: this view is what the page opens on.
  const [mounted, setMounted] = useState(Math.min(2, images.length));
  const layers = useRef<Array<HTMLDivElement | null>>([]);
  const anims  = useRef<Array<Animation | undefined>>([]);
  const reduceMotion = useRef(false);

  useEffect(() => {
    reduceMotion.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const onVisibility = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const stopped = paused || hidden;

  // Advance to the next photo while playing and the tab is visible.
  useEffect(() => {
    if (stopped) return;
    const t = setTimeout(() => setActive(i => (i + 1) % images.length), HOLD_MS);
    return () => clearTimeout(t);
  }, [active, stopped, images.length]);

  useEffect(() => {
    setMounted(n => Math.max(n, Math.min(active + 2, images.length)));
  }, [active, images.length]);

  // Start the camera move on the photo that just became active. The outgoing
  // photo's move is left running through the crossfade, so motion never stops.
  useEffect(() => {
    const el = layers.current[active];
    if (!el || reduceMotion.current || typeof el.animate !== 'function') return;
    anims.current[active]?.cancel();
    const [from, to] = MOVES[active % MOVES.length];
    anims.current[active] = el.animate(
      [{ transform: from }, { transform: to }],
      { duration: HOLD_MS + FADE_MS * 2, easing: 'linear', fill: 'both' },
    );
  }, [active]);

  // Pause and resume in place, rather than restarting the move.
  useEffect(() => {
    for (const a of anims.current) {
      if (!a || a.playState === 'finished') continue;
      if (stopped) a.pause(); else a.play();
    }
  }, [stopped, active]);

  useEffect(() => () => { anims.current.forEach(a => a?.cancel()); }, []);

  return (
    <button
      type="button"
      onClick={() => setPaused(p => !p)}
      className="absolute inset-0 w-full h-full overflow-hidden cursor-pointer"
      aria-label={paused ? 'Play motion view' : 'Pause motion view'}
    >
      {images.slice(0, mounted).map((img, i) => (
        <div
          key={img.id}
          className="absolute inset-0"
          style={{
            opacity: i === active ? 1 : 0,
            transition: `opacity ${FADE_MS}ms ease-in-out`,
          }}
          aria-hidden={i !== active}
        >
          <div
            ref={el => { layers.current[i] = el; }}
            className="absolute inset-0 will-change-transform"
            style={{ transform: MOVES[i % MOVES.length][0] }}
          >
            <Image
              src={imageUrl(img.gcs_path)}
              alt={img.alt_text ?? `${productName} ${i + 1}`}
              fill
              priority={i === 0}
              sizes="(max-width: 1024px) 100vw, 50vw"
              className="object-cover"
            />
          </div>
        </div>
      ))}

      {paused && (
        <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/45 text-white text-xs backdrop-blur">
          Paused · tap to play
        </span>
      )}
    </button>
  );
}
