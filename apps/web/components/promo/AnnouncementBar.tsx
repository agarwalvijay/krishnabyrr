'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { barLook, savePromo, stillLive, withPromo, type AnnouncementData } from '@/lib/promo';
import Countdown from './Countdown';

const CLOSED_KEY = 'kb_bar_closed';

/**
 * The strip above the menu on every page. Messages take turns; a message with
 * an offer applies its coupon at checkout when the shopper follows it or taps
 * "Use code". Closing the bar hides it until its messages change.
 */
export default function AnnouncementBar({ data }: { data: AnnouncementData | null }) {
  const [now, setNow]       = useState<number | null>(null);
  const [index, setIndex]   = useState(0);
  const [paused, setPaused] = useState(false);
  const [closed, setClosed] = useState(false);

  const signature = useMemo(
    () => (data?.messages ?? []).map((m) => `${m.id ?? ''}:${m.text}`).join('|'),
    [data],
  );

  useEffect(() => {
    setNow(Date.now());
    try { setClosed(localStorage.getItem(CLOSED_KEY) === signature); } catch { /* private mode */ }
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [signature]);

  // Messages whose offer ended since the page was made drop out here.
  const messages = useMemo(
    () => (data?.messages ?? []).filter((m) => now === null || stillLive(m, now)),
    [data, now],
  );

  const seconds = Math.max(3, data?.rotate_seconds ?? 5);
  useEffect(() => {
    if (messages.length < 2 || paused) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % messages.length), seconds * 1000);
    return () => clearInterval(t);
  }, [messages.length, paused, seconds]);

  if (!data || closed || messages.length === 0) return null;
  const m = messages[index % messages.length];
  const code = m.coupon?.code ?? null;
  const fg = data.text_color || '#ffffff';
  const step = (d: number) => setIndex((i) => (i + d + messages.length) % messages.length);

  const look = barLook(data.style);
  const text = (
    <span className={`${look.style.font === 'display' ? 'font-display' : ''} ${look.style.bold ? 'font-semibold' : 'font-normal'} ${look.style.italic ? 'italic' : ''}`}>
      {m.text}
    </span>
  );

  return (
    <div
      className="relative text-[length:var(--bar-fs-phone)] sm:text-[length:var(--bar-fs)]"
      style={{
        background: data.bg_color || 'var(--kb-teal)', color: fg,
        ['--bar-fs-phone' as string]: `${look.phonePx}px`, ['--bar-fs' as string]: `${look.computerPx}px`,
      }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      aria-label="Announcements"
      role="region"
    >
      <div style={{ minHeight: look.heightPx }} className={`max-w-7xl mx-auto py-1.5 flex items-center justify-center gap-x-3 gap-y-1 flex-wrap text-center ${messages.length > 1 ? 'pl-8 pr-16' : 'px-9'}`}>
        {m.link ? (
          <Link href={withPromo(m.link, code)} className="underline-offset-2 hover:underline">{text}</Link>
        ) : text}
        {code && !m.link && (
          <button
            type="button"
            onClick={() => savePromo(code)}
            className="px-2 py-0.5 rounded-full border text-[11px] sm:text-xs font-semibold tracking-wide hover:bg-white/10"
            style={{ borderColor: fg }}
          >
            Use code {code}
          </button>
        )}
        {code && m.link && <span className="opacity-80 text-[11px] sm:text-xs">Code {code} applies at checkout</span>}
        {m.countdown_until && <Countdown until={m.countdown_until} className="opacity-80 text-[11px] sm:text-xs tabular-nums" />}
      </div>

      {messages.length > 1 && (
        <>
          <button type="button" aria-label="Previous message" onClick={() => step(-1)}
            className="absolute left-1 top-1/2 -translate-y-1/2 px-2 py-1 opacity-70 hover:opacity-100">‹</button>
          <button type="button" aria-label="Next message" onClick={() => step(1)}
            className="absolute right-8 top-1/2 -translate-y-1/2 px-2 py-1 opacity-70 hover:opacity-100">›</button>
        </>
      )}
      <button
        type="button"
        aria-label="Close announcements"
        onClick={() => { setClosed(true); try { localStorage.setItem(CLOSED_KEY, signature); } catch { /* private mode */ } }}
        className="absolute right-1 top-1/2 -translate-y-1/2 px-2 py-1 opacity-70 hover:opacity-100"
      >
        ×
      </button>
    </div>
  );
}
