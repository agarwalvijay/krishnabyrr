'use client';

import { useEffect, useState } from 'react';
import { apiClient, formatINR } from '@/lib/api';

interface Exchange {
  id:                string;
  exchange_number:   string;
  status:            string;
  order_number:      string;
  created_at:        string;
  shipped_at:        string | null;
  courier_name:      string | null;
  tracking_number:   string | null;
  tracking_url:      string | null;
  refund_amount:     string | number | null;
  replacement_items: Array<{ name: string; quantity: number }> | null;
}

/** Where the exchange is, in the customer's words. */
const STEP: Record<string, string> = {
  requested: 'Request received. We will review it within 24–48 hours.',
  approved:  'Approved. Please send the item back to us.',
  received:  'We have your item. Your replacement is being prepared.',
  shipped:   'Your replacement is on its way.',
  completed: 'Completed. Your replacement was sent.',
  refunded:  'No replacement was available, so we refunded you.',
  rejected:  'This request was not approved.',
};

function dateOf(iso: string) {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** The order's exchange requests, with the replacement's tracking once sent. */
export default function OrderExchanges({ orderNumber }: { orderNumber: string }) {
  const [list, setList] = useState<Exchange[]>([]);

  useEffect(() => {
    apiClient.get<{ data: Exchange[] }>('/exchanges')
      .then((r) => setList((r.data.data ?? []).filter((e) => e.order_number === orderNumber)))
      .catch(() => {});
  }, [orderNumber]);

  if (list.length === 0) return null;

  return (
    <div className="bg-white rounded-2xl p-5 shadow-sm space-y-4">
      <h2 className="font-semibold text-sm" style={{ color: 'var(--kb-charcoal)' }}>Exchanges</h2>
      {list.map((e) => (
        <div key={e.id} className="text-sm space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-xs" style={{ color: 'var(--kb-teal)' }}>{e.exchange_number}</span>
            <span className="text-xs" style={{ color: 'var(--kb-muted)' }}>Requested {dateOf(e.created_at)}</span>
          </div>
          <p style={{ color: 'var(--kb-charcoal)' }}>
            {STEP[e.status] ?? e.status}
            {e.status === 'refunded' && e.refund_amount ? ` ${formatINR(Number(e.refund_amount))} is on its way back to you.` : ''}
          </p>
          {e.replacement_items && e.replacement_items.length > 0 && (
            <p className="text-xs" style={{ color: 'var(--kb-muted)' }}>
              Replacement: {e.replacement_items.map((it) => `${it.name}${it.quantity > 1 ? ` × ${it.quantity}` : ''}`).join(', ')}
            </p>
          )}
          {e.status === 'shipped' && (e.courier_name || e.tracking_number) && (
            <p className="text-xs" style={{ color: 'var(--kb-muted)' }}>
              {e.courier_name ?? 'Courier'}{e.tracking_number ? ` · ${e.tracking_number}` : ''}
              {e.shipped_at ? ` · sent ${dateOf(e.shipped_at)}` : ''}
              {e.tracking_url && (
                <>
                  {' · '}
                  <a href={e.tracking_url} target="_blank" rel="noopener noreferrer" className="underline" style={{ color: 'var(--kb-teal)' }}>
                    Track
                  </a>
                </>
              )}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
