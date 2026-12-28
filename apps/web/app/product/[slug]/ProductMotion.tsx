'use client';

import { useState } from 'react';
import Image from 'next/image';
import { imageUrl, type ProductImage } from '@/lib/api';
import { motionPlan, type MotionSettings } from '@/lib/motion';

/** More photos would mean more downloads up front for little gain. */
const MAX_PHOTOS = 6;

const PAUSE_CSS = `.kbm-paused *{animation-play-state:paused!important}`;

interface Props {
  images: ProductImage[];
  productName: string;
  settings: MotionSettings;
}

/**
 * Pan-and-zoom "motion" view built from the product's existing photos, in the
 * browser: no video file, nothing to store or encode. The gallery opens on it.
 *
 * It is pure CSS (see lib/motion.ts): the crossfades and push-ins are keyframes
 * in the server-rendered HTML, so the motion starts when the first photo is
 * painted and keeps exact time on the compositor however busy the main thread
 * is (third-party scripts can hold it for seconds on a phone). JavaScript only
 * toggles pause. Zoom, pace and speed-up come from Admin → Settings.
 */
export default function ProductMotion({ images, productName, settings }: Props) {
  const [paused, setPaused] = useState(false);
  const photos = images.slice(0, MAX_PHOTOS);
  const plan = motionPlan(photos.length, settings);

  return (
    <button
      type="button"
      onClick={() => setPaused(p => !p)}
      className={`absolute inset-0 w-full h-full overflow-hidden cursor-pointer${paused ? ' kbm-paused' : ''}`}
      aria-label={paused ? 'Play motion view' : 'Pause motion view'}
    >
      {/* Generated from settings numbers only (no free text), so raw is safe;
          a text child would have its quotes HTML-escaped and break the CSS. */}
      <style dangerouslySetInnerHTML={{ __html: plan.css + PAUSE_CSS }} />
      {photos.map((img, i) => (
        <div key={img.id} className={`absolute inset-0 ${plan.fadeClass(i)}`} aria-hidden={i > 0}>
          <div className={`absolute inset-0 will-change-transform ${plan.moveClass(i)}`}>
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
