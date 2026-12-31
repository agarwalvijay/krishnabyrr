'use client';

import { useEffect, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { PROMO_EVENT, savePromo } from '@/lib/promo';

/**
 * Picks up ?promo=CODE on any page (a banner, the announcement bar, or a link
 * shared on WhatsApp or Instagram), keeps the code for checkout and takes it
 * out of the address. Says so in a short note at the bottom of the screen.
 */
export default function PromoCatcher() {
  const params   = useSearchParams();
  const pathname = usePathname();
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const on = (e: Event) => {
      const { code, picked } = (e as CustomEvent<{ code: string | null; picked?: boolean }>).detail ?? {};
      if (!code || !picked) return;
      setNote(`Offer ${code} saved. It will be applied to your bag at checkout.`);
      clearTimeout(timer);
      timer = setTimeout(() => setNote(null), 5000);
    };
    window.addEventListener(PROMO_EVENT, on);
    return () => { window.removeEventListener(PROMO_EVENT, on); clearTimeout(timer); };
  }, []);

  useEffect(() => {
    const code = params.get('promo');
    if (!code) return;
    savePromo(code);
    const rest = new URLSearchParams(params.toString());
    rest.delete('promo');
    const q = rest.toString();
    // Without asking the server for the page again.
    window.history.replaceState(window.history.state, '', `${pathname}${q ? `?${q}` : ''}${window.location.hash}`);
  }, [params, pathname]);

  if (!note) return null;
  return (
    <div role="status" className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] px-4 py-3 rounded-xl shadow-lg text-sm text-white"
      style={{ background: 'var(--kb-charcoal)' }}>
      {note}
    </div>
  );
}
