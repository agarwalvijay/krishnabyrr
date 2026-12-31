import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { useDebounce } from '../../lib/hooks';
import { COURIERS, DEFAULT_COURIER, courierLink, downloadPdf } from '../../lib/shipping';

/** What the exchange panel knows, as GET /admin/orders/exchanges/:id gives it. */
export interface ShipExchange {
  id:                   string;
  exchange_number:      string;
  status:               string;
  order_id:             string;
  order_number:         string;
  created_at:           string;
  received_at:          string | null;
  shipped_at:           string | null;
  items:                Array<{ product_id: string; quantity: number }>;
  order_line_items:     Array<{ product_id: string; name: string; sku: string; quantity: number; line_total: number }>;
  stock:                Array<{ product_id: string; name: string; sku: string; stock_qty: number; status: string }>;
  replacement_items:    Array<{ product_id: string; name: string; sku: string; quantity: number }> | null;
  courier_name:         string | null;
  tracking_number:      string | null;
  tracking_url:         string | null;
  refund_amount:        string | number | null;
  order_payment_status: string;
  order_payment_method: string | null;
  order_subtotal:       string | number;
  order_discount:       string | number;
  order_refunded:       string | number;
  order_paid:           string | number;
}

const inputCls = 'w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:ring-2 focus:ring-kb-teal/30 focus:border-kb-teal outline-none';
const errMsg = (err: unknown, fallback: string) =>
  (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

// ── Steps ─────────────────────────────────────────────────────────────────────

/** Where the exchange is: requested → approved → item received → shipped. */
export function ExchangeSteps({ ex }: { ex: ShipExchange }) {
  if (ex.status === 'rejected') return null;
  const order = ['requested', 'approved', 'received', 'shipped'];
  const at = ex.status === 'completed' ? 3 : ex.status === 'refunded' ? -1 : order.indexOf(ex.status);
  const steps = [
    { label: 'Requested', when: day(ex.created_at) },
    { label: 'Approved', when: '' },
    { label: 'Item received', when: ex.received_at ? day(ex.received_at) : '' },
    { label: ex.status === 'refunded' ? 'Refunded' : 'Replacement shipped', when: ex.shipped_at ? day(ex.shipped_at) : '' },
  ];
  const doneUpTo = ex.status === 'refunded' ? (ex.received_at ? 2 : 1) : at;
  return (
    <ol className="flex items-start gap-1">
      {steps.map((s, i) => {
        const done = i <= doneUpTo || (ex.status === 'refunded' && i === 3);
        return (
          <li key={s.label} className="flex-1 min-w-0">
            <div className={`h-1.5 rounded-full ${done ? (ex.status === 'refunded' && i === 3 ? 'bg-purple-400' : 'bg-kb-teal') : 'bg-gray-100'}`} />
            <div className={`mt-1.5 text-[11px] leading-tight ${done ? 'text-kb-charcoal font-medium' : 'text-kb-muted'}`}>{s.label}</div>
            {s.when && <div className="text-[10px] text-kb-muted">{s.when}</div>}
          </li>
        );
      })}
    </ol>
  );
}

// ── Courier and tracking ─────────────────────────────────────────────────────

interface Tracking { courier: string; number: string; url: string }

/** Courier, tracking number and link, as on an order: the link fills itself in. */
function TrackingFields({ value, onChange }: { value: Tracking; onChange: (t: Tracking) => void }) {
  const [other, setOther]   = useState(!!value.courier && !COURIERS.some((c) => c.name === value.courier));
  const [byHand, setByHand] = useState(!!value.url && value.url !== courierLink(value.courier, value.number));
  const set = (patch: Partial<Tracking>) => {
    const next = { ...value, ...patch };
    if (!byHand && (patch.courier !== undefined || patch.number !== undefined)) next.url = courierLink(next.courier, next.number);
    onChange(next);
  };
  return (
    <div className="grid grid-cols-2 gap-2">
      <div>
        <label className="block text-xs text-kb-muted mb-1">Courier</label>
        <select value={other ? 'other' : value.courier}
          onChange={(e) => { const o = e.target.value === 'other'; setOther(o); set({ courier: o ? '' : e.target.value }); }}
          className={inputCls}>
          <option value="">Choose…</option>
          {COURIERS.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
          <option value="other">Other…</option>
        </select>
        {other && (
          <input value={value.courier} onChange={(e) => set({ courier: e.target.value })}
            placeholder="Courier name" aria-label="Courier name" className={`mt-2 ${inputCls}`} />
        )}
      </div>
      <div>
        <label className="block text-xs text-kb-muted mb-1">Tracking Number</label>
        <input value={value.number} onChange={(e) => set({ number: e.target.value })} className={inputCls} />
      </div>
      <div className="col-span-2">
        <label className="block text-xs text-kb-muted mb-1">
          Tracking link <span className="font-normal">(the customer sees it on their order)</span>
        </label>
        <div className="flex gap-2">
          <input value={value.url}
            onChange={(e) => { setByHand(e.target.value !== ''); onChange({ ...value, url: e.target.value }); }}
            placeholder={COURIERS.find((c) => c.name === value.courier && !c.link) ? 'No direct link for this courier' : 'Filled in from the courier and number'}
            className={`flex-1 min-w-0 ${inputCls}`} />
          {value.url && (
            <a href={value.url} target="_blank" rel="noopener noreferrer"
              className="px-3 py-2 rounded-md border border-gray-200 text-xs text-kb-teal hover:bg-gray-50 whitespace-nowrap self-center">
              Test ↗
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Replacement items ────────────────────────────────────────────────────────

interface Pick { product_id: string; name: string; sku: string; quantity: number; stock_qty: number }

interface ProductHit { id: string; name: string; sku: string; stock_qty: number; status: string }

/** Finds another product to send instead. */
function ProductSearch({ onPick, onCancel }: { onPick: (p: ProductHit) => void; onCancel: () => void }) {
  const [q, setQ] = useState('');
  const dq = useDebounce(q, 300);
  const { data, isFetching } = useQuery<{ data: ProductHit[] }>({
    queryKey: ['exchange-product-search', dq],
    queryFn: () => api.get(`/admin/products?${new URLSearchParams({ q: dq, limit: '8', status: 'all' })}`).then((r) => r.data),
    enabled: dq.trim().length >= 2,
  });
  return (
    <div className="mt-2 rounded-lg border border-gray-200 p-2 bg-white">
      <div className="flex gap-2">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or SKU…" className={inputCls} />
        <button onClick={onCancel} className="px-3 text-xs text-kb-muted hover:text-kb-charcoal">Cancel</button>
      </div>
      {isFetching && <p className="text-xs text-kb-muted mt-2 px-1">Searching…</p>}
      {(data?.data ?? []).map((p) => (
        <button key={p.id} onClick={() => onPick(p)}
          className="w-full flex items-center justify-between gap-3 text-left px-2 py-1.5 mt-1 rounded hover:bg-kb-cream/60 text-sm">
          <span className="min-w-0">
            <span className="block truncate text-kb-charcoal">{p.name}</span>
            <span className="block text-xs text-kb-muted">{p.sku}</span>
          </span>
          <span className={`text-xs whitespace-nowrap ${p.stock_qty > 0 ? 'text-kb-muted' : 'text-red-600'}`}>
            {p.stock_qty > 0 ? `${p.stock_qty} in stock` : 'Out of stock'}
          </span>
        </button>
      ))}
    </div>
  );
}

// ── Ship replacement ─────────────────────────────────────────────────────────

/** The order shipping flow, for the replacement: items, courier, label, ship. */
export function ShipReplacementPanel({ ex, onRefund }: { ex: ShipExchange; onRefund: () => void }) {
  const queryClient = useQueryClient();
  const [picks, setPicks] = useState<Pick[]>(() => ex.items.map((it) => {
    const st = ex.stock.find((s) => s.product_id === it.product_id);
    const li = ex.order_line_items.find((l) => l.product_id === it.product_id);
    return {
      product_id: it.product_id, quantity: it.quantity,
      name: st?.name ?? li?.name ?? '(removed product)', sku: st?.sku ?? li?.sku ?? '',
      stock_qty: st?.stock_qty ?? 0,
    };
  }));
  const [changing, setChanging] = useState<number | null>(null);
  const [tracking, setTracking] = useState<Tracking>({ courier: DEFAULT_COURIER, number: '', url: '' });

  const short = picks.filter((p) => p.stock_qty < p.quantity);
  const itemsQuery = picks.map((p) => `${p.product_id}:${p.quantity}`).join(',');

  const ship = useMutation({
    mutationFn: () => api.post(`/admin/orders/exchanges/${ex.id}/ship`, {
      items: picks.map((p) => ({ product_id: p.product_id, quantity: p.quantity })),
      courier_name: tracking.courier || null, tracking_number: tracking.number || null, tracking_url: tracking.url || null,
    }),
    onSuccess: () => {
      toast.success(tracking.number ? 'Replacement shipped. The customer has the tracking number.' : 'Replacement shipped');
      queryClient.invalidateQueries({ queryKey: ['admin-exchanges'] });
      queryClient.invalidateQueries({ queryKey: ['admin-exchange', ex.id] });
    },
    onError: (err) => toast.error(errMsg(err, 'Could not ship the replacement')),
  });

  return (
    <section className="border-t border-gray-100 pt-5 space-y-5">
      <div>
        <h3 className="text-sm font-semibold text-kb-charcoal">Ship the replacement</h3>
        <p className="text-xs text-kb-muted mt-0.5">
          Taken out of stock when you mark it shipped. The customer gets the WhatsApp shipping message with the tracking number.
        </p>
      </div>

      <div className="space-y-2">
        {picks.map((p, i) => (
          <div key={`${p.product_id}-${i}`} className="p-2.5 rounded-lg bg-kb-cream/50 text-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-kb-charcoal">{p.name}</div>
                <div className="text-xs text-kb-muted mt-0.5">
                  {p.sku && `${p.sku} · `}
                  <span className={p.stock_qty < p.quantity ? 'text-red-600 font-medium' : ''}>
                    {p.stock_qty > 0 ? `${p.stock_qty} in stock` : 'Out of stock'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-3 whitespace-nowrap">
                <span className="text-kb-muted">Qty {p.quantity}</span>
                <button onClick={() => setChanging(changing === i ? null : i)} className="text-xs text-kb-teal hover:underline">Change</button>
              </div>
            </div>
            {changing === i && (
              <ProductSearch onCancel={() => setChanging(null)} onPick={(hit) => {
                setPicks((all) => all.map((x, j) => j === i
                  ? { ...x, product_id: hit.id, name: hit.name, sku: hit.sku, stock_qty: hit.stock_qty } : x));
                setChanging(null);
              }} />
            )}
          </div>
        ))}
        {short.length > 0 && (
          <p className="text-xs text-red-600">
            Not enough in stock to send {short.map((p) => `"${p.name}"`).join(', ')}. Choose another item, or refund instead.
          </p>
        )}
      </div>

      <TrackingFields value={tracking} onChange={setTracking} />

      <div className="flex flex-wrap gap-2">
        <button onClick={() => ship.mutate()} disabled={ship.isPending || short.length > 0}
          className="px-4 py-2 rounded-md bg-kb-teal text-white text-sm font-medium hover:opacity-90 disabled:opacity-50">
          {ship.isPending ? 'Shipping…' : 'Mark shipped'}
        </button>
        <button onClick={() => downloadPdf(`/admin/orders/exchanges/${ex.id}/label?items=${encodeURIComponent(itemsQuery)}`,
          `label-${ex.exchange_number}.pdf`, 'Could not download shipping label')}
          className="px-4 py-2 rounded-md border border-kb-teal/30 bg-kb-teal/5 text-sm text-kb-teal font-medium hover:bg-kb-teal/10">
          Print shipping label
        </button>
        <button onClick={onRefund} className="ml-auto px-3 py-2 text-sm text-purple-700 hover:underline">
          No replacement: refund
        </button>
      </div>
      {!tracking.number && (
        <p className="text-xs text-kb-muted -mt-3">
          No tracking number yet? You can ship now and add it below afterwards; the message then says it will be shared shortly.
        </p>
      )}
    </section>
  );
}

// ── After shipping ───────────────────────────────────────────────────────────

/** What was sent, its label again, and a tracking fix without a new message. */
export function ShippedPanel({ ex }: { ex: ShipExchange }) {
  const queryClient = useQueryClient();
  const saved: Tracking = { courier: ex.courier_name ?? '', number: ex.tracking_number ?? '', url: ex.tracking_url ?? '' };
  const [tracking, setTracking] = useState<Tracking>(saved);
  useEffect(() => { setTracking(saved); }, [ex.courier_name, ex.tracking_number, ex.tracking_url]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = tracking.courier !== saved.courier || tracking.number !== saved.number || tracking.url !== saved.url;

  const save = useMutation({
    mutationFn: () => api.patch(`/admin/orders/exchanges/${ex.id}`, {
      courier_name: tracking.courier, tracking_number: tracking.number, tracking_url: tracking.url,
    }),
    onSuccess: () => {
      toast.success('Tracking saved');
      queryClient.invalidateQueries({ queryKey: ['admin-exchange', ex.id] });
    },
    onError: (err) => toast.error(errMsg(err, 'Could not save tracking')),
  });

  return (
    <section className="border-t border-gray-100 pt-5 space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-kb-charcoal">Replacement sent</h3>
        <ul className="mt-2 space-y-1">
          {(ex.replacement_items ?? []).map((it, i) => (
            <li key={i} className="flex justify-between text-sm p-2 rounded bg-kb-cream/50">
              <span className="text-kb-charcoal">{it.name} <span className="text-xs text-kb-muted">{it.sku}</span></span>
              <span className="text-kb-muted">Qty {it.quantity}</span>
            </li>
          ))}
        </ul>
      </div>
      <TrackingFields value={tracking} onChange={setTracking} />
      <div className="flex flex-wrap gap-2">
        <button onClick={() => save.mutate()} disabled={!changed || save.isPending}
          className="px-4 py-2 rounded-md border border-gray-200 text-sm text-kb-charcoal hover:bg-gray-50 disabled:opacity-50">
          {save.isPending ? 'Saving…' : 'Save tracking'}
        </button>
        <button onClick={() => downloadPdf(`/admin/orders/exchanges/${ex.id}/label`, `label-${ex.exchange_number}.pdf`, 'Could not download shipping label')}
          className="px-4 py-2 rounded-md border border-kb-teal/30 bg-kb-teal/5 text-sm text-kb-teal font-medium hover:bg-kb-teal/10">
          Print shipping label
        </button>
      </div>
      <p className="text-xs text-kb-muted">A tracking fix shows on the customer's order; no new message is sent.</p>
    </section>
  );
}

// ── Refund instead ───────────────────────────────────────────────────────────

/** What the exchanged items cost the customer, after their share of a coupon. */
function itemsPaid(ex: ShipExchange): number {
  const subtotal = Number(ex.order_subtotal) || 0;
  const discount = Number(ex.order_discount) || 0;
  const share = subtotal > 0 ? Math.max(0, subtotal - discount) / subtotal : 1;
  const sum = ex.items.reduce((s, it) => {
    const li = ex.order_line_items.find((l) => l.product_id === it.product_id);
    return li && li.quantity ? s + (Number(li.line_total) / li.quantity) * it.quantity : s;
  }, 0);
  const left = Math.max(0, Number(ex.order_paid) - Number(ex.order_refunded));
  return Math.round(Math.min(sum * share, left) * 100) / 100;
}

/** No replacement to send: refund what the items cost, as the policy says. */
export function RefundPanel({ ex, onCancel }: { ex: ShipExchange; onCancel: () => void }) {
  const queryClient = useQueryClient();
  const suggested = useMemo(() => itemsPaid(ex), [ex]);
  const [amount, setAmount] = useState(String(suggested));
  const viaRazorpay = ex.order_payment_method === 'razorpay' && ex.order_payment_status === 'paid';
  const value = Number(amount);

  const refund = useMutation({
    mutationFn: async () => {
      if (viaRazorpay) await api.post(`/admin/orders/${ex.order_id}/refund`, { amount: value });
      await api.patch(`/admin/orders/exchanges/${ex.id}`, {
        status: 'refunded', refund_amount: value, ...(viaRazorpay ? {} : { refunded_elsewhere: true }),
      });
    },
    onSuccess: () => {
      toast.success(`Refunded ${rupees(value)}. The customer has been told.`);
      queryClient.invalidateQueries({ queryKey: ['admin-exchanges'] });
      queryClient.invalidateQueries({ queryKey: ['admin-exchange', ex.id] });
      queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
    },
    onError: (err) => toast.error(errMsg(err, 'Refund failed')),
  });

  return (
    <section className="border-t border-gray-100 pt-5 space-y-3 bg-purple-50/40 -mx-5 px-5 py-5">
      <h3 className="text-sm font-semibold text-kb-charcoal">No replacement: refund instead</h3>
      <p className="text-xs text-kb-muted">
        {viaRazorpay
          ? `Refunds the amount below to the customer's card or UPI through Razorpay (5–7 business days), then tells them on WhatsApp. Suggested: what the item${ex.items.length > 1 ? 's' : ''} cost them, after any coupon.`
          : "This order wasn't paid through Razorpay, so refund the customer yourself first. This records the refund and tells them on WhatsApp."}
      </p>
      <div className="flex items-center gap-2">
        <span className="text-sm text-kb-muted">₹</span>
        <input type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)}
          aria-label="Refund amount" className={`w-40 ${inputCls}`} />
        {value !== suggested && (
          <button onClick={() => setAmount(String(suggested))} className="text-xs text-kb-teal hover:underline">
            Use {rupees(suggested)}
          </button>
        )}
      </div>
      <div className="flex gap-2">
        <button onClick={() => refund.mutate()} disabled={refund.isPending || !(value > 0)}
          className="px-4 py-2 rounded-md bg-purple-700 text-white text-sm font-medium hover:bg-purple-800 disabled:opacity-50">
          {refund.isPending ? 'Refunding…' : viaRazorpay ? `Refund ${value > 0 ? rupees(value) : ''}` : `Mark ${value > 0 ? rupees(value) : ''} refunded`}
        </button>
        <button onClick={onCancel} className="px-4 py-2 rounded-md border border-gray-200 text-sm text-kb-muted hover:bg-gray-50">
          Cancel
        </button>
      </div>
    </section>
  );
}
