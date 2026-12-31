import { useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { api } from '../lib/api';

// WhatsApp messages the shop sent (GET /admin/whatsapp-messages), for the
// customer and order screens and the WhatsApp page.

export interface WaMessage {
  id: string;
  phone: string;
  to: 'customer' | 'owner';
  template_name: string;
  label: string;
  text: string | null;
  link_button: string | null;
  status: 'queued' | 'sent' | 'delivered' | 'read' | 'failed';
  error_msg: string | null;
  exchange_number: string | null;
  order_number: string | null;
  order_id: string | null;
  customer_id: string | null;
  customer_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface WaMeta {
  total: number;
  limit: number;
  offset: number;
  receipts: boolean;
  templates: Array<{ name: string; label: string; to: 'customer' | 'owner' }>;
}

export type WaFilter = Partial<Record<'customer_id' | 'order_number' | 'status' | 'template' | 'q', string>>;

export function useWaMessages(filter: WaFilter, limit = 50, offset = 0) {
  const params = Object.fromEntries(Object.entries(filter).filter(([, v]) => v));
  return useQuery<{ data: WaMessage[]; meta: WaMeta }>({
    queryKey: ['admin-wa-messages', params, limit, offset],
    queryFn: () => api.get('/admin/whatsapp-messages', { params: { ...params, limit, offset } }).then((r) => r.data),
    placeholderData: keepPreviousData,
    staleTime: 30 * 1000,
  });
}

const STATUS: Record<WaMessage['status'], { label: string; cls: string }> = {
  queued:    { label: 'Sending',   cls: 'bg-gray-100 text-gray-600' },
  sent:      { label: 'Sent',      cls: 'bg-blue-50 text-blue-700' },
  delivered: { label: 'Delivered', cls: 'bg-emerald-50 text-emerald-700' },
  read:      { label: 'Read',      cls: 'bg-emerald-100 text-emerald-800' },
  failed:    { label: 'Failed',    cls: 'bg-red-50 text-red-700' },
};

export function WaStatus({ status }: { status: WaMessage['status'] }) {
  const s = STATUS[status] ?? { label: status, cls: 'bg-gray-100 text-gray-600' };
  return <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${s.cls}`}>{s.label}</span>;
}

export const waWhen = (iso: string) => new Date(iso).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
}).replace(/\s?(am|pm)$/i, (m) => m.toLowerCase());

/** Meta error codes, said plainly where we know them. */
function plainError(e: string): string {
  const code = e.split(':')[0];
  const known: Record<string, string> = {
    '131026': 'This number is not on WhatsApp, or could not receive the message.',
    '131047': 'More than 24 hours since the customer last wrote, so only approved templates can be sent.',
    '131049': 'WhatsApp held it back to protect the customer from too many business messages.',
    '132001': 'The message template is missing or not approved in Meta.',
    '190':    'The WhatsApp access token had expired (Settings → WhatsApp).',
  };
  return known[code] ? `${known[code]} (${e})` : e;
}

/** One message: what it was, when, how it went, and its wording. */
export function WaMessageItem({ m, showWho = false }: { m: WaMessage; showWho?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-medium text-kb-charcoal">{m.label}</span>
        {m.to === 'owner' && <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800">To you</span>}
        <WaStatus status={m.status} />
        <span className="text-xs text-kb-muted">{waWhen(m.created_at)}</span>
        {(m.exchange_number || m.order_number) && (
          m.order_id
            ? <a href={`/orders?open=${m.order_id}`} className="text-xs font-mono text-kb-teal hover:underline">{m.exchange_number ?? m.order_number}</a>
            : <span className="text-xs font-mono text-kb-muted">{m.exchange_number ?? m.order_number}</span>
        )}
        {showWho && (
          <span className="text-xs text-kb-muted ml-auto">
            {m.to === 'owner' ? 'You' : m.customer_name ?? 'Guest'} · +{m.phone}
          </span>
        )}
      </div>
      {m.status === 'failed' && m.error_msg && <p className="mt-1 text-xs text-red-700">{plainError(m.error_msg)}</p>}
      {m.text ? (
        <button type="button" onClick={() => setOpen((o) => !o)} className="mt-1.5 block w-full text-left">
          <p className={`text-[13px] leading-snug text-kb-charcoal bg-[#E7F8E2] rounded-lg rounded-tl-none px-3 py-2 ${open ? 'whitespace-pre-line' : 'line-clamp-2'}`}
            title={open ? undefined : 'Show the whole message'}>
            {/* WhatsApp's *bold* marks dropped; closed, the line breaks run together. */}
            {open ? m.text.replace(/\*([^*]+)\*/g, '$1') : m.text.replace(/\*([^*]+)\*/g, '$1').replace(/\s*\n+\s*/g, ' · ')}
            {m.link_button && open && <span className="block mt-1.5 text-kb-teal">[{m.link_button} button: link not kept]</span>}
          </p>
        </button>
      ) : (
        <p className="mt-1 text-xs text-kb-muted italic">Wording not kept: sent before messages were saved in full.</p>
      )}
    </li>
  );
}

/** A short list for the customer and order screens. */
export function WaMessageList({ filter, empty = 'No WhatsApp messages yet.' }: { filter: WaFilter; empty?: string }) {
  const [limit, setLimit] = useState(10);
  const { data, isLoading } = useWaMessages(filter, limit);
  if (isLoading) return <p className="text-xs text-kb-muted">Loading messages…</p>;
  const rows = data?.data ?? [];
  if (rows.length === 0) return <p className="text-sm text-kb-muted">{empty}</p>;
  return (
    <>
      <ul className="divide-y divide-gray-100">
        {rows.map((m) => <WaMessageItem key={m.id} m={m} />)}
      </ul>
      {data && data.meta.total > rows.length && (
        <button type="button" onClick={() => setLimit((l) => l + 20)} className="mt-1 text-xs text-kb-teal hover:underline">
          Show more ({data.meta.total - rows.length})
        </button>
      )}
    </>
  );
}
