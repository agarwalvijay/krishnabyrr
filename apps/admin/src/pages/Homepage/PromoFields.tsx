import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';

// Shared by banner slides and announcement bar messages: an optional offer
// (coupon), when it shows, and whether it counts down.

export interface PromoFieldValues {
  coupon_code?:    string | null;
  starts_at?:      string | null;
  ends_at?:        string | null;
  show_countdown?: boolean;
}

export interface CouponOption {
  id: string;
  code: string;
  description: string | null;
  is_active: boolean;
  valid_from: string | null;
  valid_until: string | null;
  max_uses_total: number | null;
  current_use_count: number | null;
}

export const inputCls = 'w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:ring-2 focus:ring-kb-teal/30 focus:border-kb-teal outline-none';

export function useCoupons() {
  return useQuery({
    queryKey: ['admin-coupons-for-promos'],
    queryFn: () => api.get<{ data: CouponOption[] }>('/admin/coupons?limit=100').then((r) => r.data.data),
    staleTime: 60 * 1000,
  });
}

/** Whether a shopper can use the coupon now. */
export function couponUsable(c: CouponOption | undefined, now = Date.now()): 'live' | 'upcoming' | 'ended' {
  if (!c || !c.is_active) return 'ended';
  if (c.valid_until && Date.parse(c.valid_until) <= now) return 'ended';
  if (c.max_uses_total != null && (c.current_use_count ?? 0) >= c.max_uses_total) return 'ended';
  if (c.valid_from && Date.parse(c.valid_from) > now) return 'upcoming';
  return 'live';
}

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** What a shopper sees of it now, in a few words, with a colour. */
export function promoStatus(p: PromoFieldValues, coupons: CouponOption[] | undefined, now = Date.now()): { label: string; tone: 'live' | 'later' | 'off' } {
  if (p.ends_at && Date.parse(p.ends_at) <= now) return { label: 'Ended', tone: 'off' };
  if (p.coupon_code) {
    const c = coupons?.find((x) => x.code.toUpperCase() === p.coupon_code!.toUpperCase());
    const state = coupons ? couponUsable(c, now) : 'live';
    if (state === 'ended') return { label: 'Hidden: offer ended', tone: 'off' };
    if (state === 'upcoming' && c?.valid_from) return { label: `Starts ${when(c.valid_from)}`, tone: 'later' };
  }
  if (p.starts_at && Date.parse(p.starts_at) > now) return { label: `Starts ${when(p.starts_at)}`, tone: 'later' };
  return { label: p.ends_at ? `Live until ${when(p.ends_at)}` : 'Live', tone: 'live' };
}

export function StatusChip({ status }: { status: ReturnType<typeof promoStatus> }) {
  const cls = status.tone === 'live' ? 'bg-green-50 text-green-700 border-green-200'
    : status.tone === 'later' ? 'bg-amber-50 text-amber-700 border-amber-200'
    : 'bg-gray-50 text-gray-500 border-gray-200';
  return <span className={`text-[11px] px-1.5 py-0.5 rounded border whitespace-nowrap ${cls}`}>{status.label}</span>;
}

// <input type="datetime-local"> works in local time without a zone.
function toLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocalInput(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function PromoFieldsEditor({ value, onChange, coupons }: {
  value: PromoFieldValues;
  onChange: (next: PromoFieldValues) => void;
  coupons: CouponOption[] | undefined;
}) {
  const set = (patch: Partial<PromoFieldValues>) => onChange({ ...value, ...patch });
  const chosen = coupons?.find((c) => c.code.toUpperCase() === (value.coupon_code ?? '').toUpperCase());
  const state = value.coupon_code ? couponUsable(chosen) : null;

  return (
    <div className="space-y-3 rounded-lg bg-gray-50/70 border border-gray-100 p-3">
      <div>
        <label className="block text-xs text-kb-muted mb-1">Offer (optional)</label>
        <select value={value.coupon_code ?? ''} onChange={(e) => set({ coupon_code: e.target.value || null })} className={inputCls}>
          <option value="">No offer</option>
          {(coupons ?? []).map((c) => {
            const s = couponUsable(c);
            return (
              <option key={c.id} value={c.code}>
                {c.code}{c.description ? ` · ${c.description}` : ''}{s === 'ended' ? ' (ended)' : s === 'upcoming' ? ' (not started)' : ''}
              </option>
            );
          })}
        </select>
        <p className="text-[11px] text-kb-muted mt-1 leading-snug">
          {value.coupon_code
            ? state === 'ended'
              ? 'This coupon can no longer be used, so this is hidden on the shop.'
              : 'Shoppers who follow it get this coupon applied at checkout. It comes down by itself when the coupon ends.'
            : 'Pick a coupon to apply it at checkout for shoppers who follow this.'}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-xs text-kb-muted mb-1">Show from</label>
          <input type="datetime-local" value={toLocalInput(value.starts_at)}
            onChange={(e) => set({ starts_at: fromLocalInput(e.target.value) })} className={inputCls} />
        </div>
        <div>
          <label className="block text-xs text-kb-muted mb-1">Show until</label>
          <input type="datetime-local" value={toLocalInput(value.ends_at)}
            onChange={(e) => set({ ends_at: fromLocalInput(e.target.value) })} className={inputCls} />
        </div>
      </div>
      <p className="text-[11px] text-kb-muted -mt-1">Leave blank to show it now and until you take it down. It changes on the shop within about 5 minutes of these times.</p>

      <label className="flex items-center gap-2 text-sm text-kb-charcoal">
        <input type="checkbox" checked={!!value.show_countdown} onChange={(e) => set({ show_countdown: e.target.checked })} />
        Show a countdown <span className="text-xs text-kb-muted">("Ends in 2d 4h", to the end date or the coupon's expiry)</span>
      </label>
      {value.show_countdown && !value.ends_at && !chosen?.valid_until && (
        <p className="text-[11px] text-amber-700 -mt-2">Needs a "Show until" date or a coupon with an end date.</p>
      )}
    </div>
  );
}
