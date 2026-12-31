'use client';

import { useEffect, useState } from 'react';
import { timeLeft } from '@/lib/promo';

/** "Ends in 2d 4h". Shown only in the browser, so the page and the clock agree. */
export default function Countdown({ until, className, style }: {
  until: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (now === null) return null;
  const left = timeLeft(until, now);
  if (!left) return null;
  return <span className={className} style={style} suppressHydrationWarning>Ends in {left}</span>;
}
