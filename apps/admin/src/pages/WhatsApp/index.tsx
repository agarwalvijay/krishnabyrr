import { useState } from 'react';
import AdminLayout from '../../components/Layout/AdminLayout';
import { WaMessageItem, useWaMessages } from '../../components/WhatsAppMessages';
import { useDebounce } from '../../lib/hooks';

// Every WhatsApp message the shop sent: to customers, and the alerts to you.

const PAGE = 50;

export default function WhatsAppPage() {
  const [status, setStatus] = useState('');
  const [template, setTemplate] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const q = useDebounce(search, 300);
  const { data, isLoading, isFetching } = useWaMessages({ status, template, q }, PAGE, page * PAGE);
  const rows = data?.data ?? [];
  const meta = data?.meta;
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0); };

  return (
    <AdminLayout title="WhatsApp messages">
      <div className="max-w-4xl space-y-4">
        {meta && !meta.receipts && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <strong>Delivered and read are not coming through.</strong> WhatsApp reports them only once its webhook is set up
            in the Meta app (WhatsApp → Configuration → Webhook). Until then a message shows "Sent" even after it is read;
            "Failed" is still reported.
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-[auto_220px_minmax(0,1fr)] items-center gap-2">
          <div className="flex w-max rounded-lg border border-gray-200 bg-white p-0.5">
            {[['', 'All'], ['failed', 'Failed'], ['sent', 'Sent'], ['delivered', 'Delivered'], ['read', 'Read']].map(([v, label]) => (
              <button key={v} type="button" onClick={() => reset(setStatus)(v)}
                className={`px-3 py-1.5 text-xs rounded-md ${status === v ? 'bg-kb-teal text-white font-medium' : 'text-kb-muted hover:text-kb-charcoal'}`}>
                {label}
              </button>
            ))}
          </div>
          <select value={template} onChange={(e) => reset(setTemplate)(e.target.value)} aria-label="Message"
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white">
            <option value="">Every message</option>
            <optgroup label="To customers">
              {meta?.templates.filter((t) => t.to === 'customer').map((t) => <option key={t.name} value={t.name}>{t.label}</option>)}
            </optgroup>
            <optgroup label="To you">
              {meta?.templates.filter((t) => t.to === 'owner').map((t) => <option key={t.name} value={t.name}>{t.label}</option>)}
            </optgroup>
          </select>
          <input value={search} onChange={(e) => reset(setSearch)(e.target.value)} placeholder="Name, phone or order number"
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white" />
        </div>

        <div className="bg-white rounded-xl border border-gray-100 px-5">
          {isLoading ? (
            <p className="py-10 text-center text-sm text-kb-muted">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-kb-muted">No messages match.</p>
          ) : (
            <ul className={`divide-y divide-gray-100 ${isFetching ? 'opacity-60' : ''}`}>
              {rows.map((m) => <WaMessageItem key={m.id} m={m} showWho />)}
            </ul>
          )}
        </div>

        {meta && meta.total > PAGE && (
          <div className="flex items-center justify-between text-sm text-kb-muted">
            <span>{page * PAGE + 1}–{Math.min((page + 1) * PAGE, meta.total)} of {meta.total}</span>
            <span className="flex gap-2">
              <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)}
                className="px-3 py-1.5 rounded-md border border-gray-200 disabled:opacity-40">Newer</button>
              <button type="button" disabled={(page + 1) * PAGE >= meta.total} onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 rounded-md border border-gray-200 disabled:opacity-40">Older</button>
            </span>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
