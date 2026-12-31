import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { PromoFieldsEditor, StatusChip, inputCls, promoStatus, useCoupons, type CouponOption, type PromoFieldValues } from './PromoFields';
import { FieldGroup, ScaledFrame, ShopHeader, ThreePane, WideEditor, displayFont, type Device } from './WideEditor';

// The strip above the menu on every page of the shop: short messages that
// take turns, each optionally with a link, an offer and dates.

interface Message extends PromoFieldValues {
  id: string;
  text: string;
  link?: string | null;
}

/** How the bar's text looks. A copy of the shop's (apps/web/lib/promo.ts): change both. */
interface BarStyle {
  font:   'sans' | 'display';
  size:   'small' | 'medium' | 'large';
  bold:   boolean;
  italic: boolean;
  height: 'slim' | 'regular' | 'tall';
}
const BAR_STYLE_DEFAULT: BarStyle = { font: 'sans', size: 'medium', bold: true, italic: false, height: 'regular' };

/** Text size in px on a phone and on a computer; the elegant font reads small, so it gets 2px more. */
const BAR_SIZES   = { small: [12, 13], medium: [13, 15], large: [15, 17] } as const;
/** Lowest height of the bar in px. */
const BAR_HEIGHTS = { slim: 36, regular: 44, tall: 54 } as const;

/** Text size (phone, computer) and height of the bar, in px, for a style. */
function barLook(style: Partial<BarStyle> | null | undefined) {
  const s = { ...BAR_STYLE_DEFAULT, ...(style ?? {}) };
  const extra = s.font === 'display' ? 2 : 0;
  const [phone, computer] = BAR_SIZES[s.size] ?? BAR_SIZES.medium;
  return {
    style: s,
    phonePx:    phone + extra,
    computerPx: computer + extra,
    heightPx:   BAR_HEIGHTS[s.height] ?? BAR_HEIGHTS.regular,
  };
}

interface Bar {
  enabled: boolean;
  rotate_seconds?: number;
  bg_color?: string;
  text_color?: string;
  style?: Partial<BarStyle>;
  messages: Message[];
}

function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void;
}) {
  return (
    <div>
      <p className="block text-xs text-kb-muted mb-1.5">{label}</p>
      <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5">
        {options.map(([v, l]) => (
          <button key={v} type="button" onClick={() => onChange(v)} aria-pressed={value === v}
            className={`px-3 py-1 text-xs rounded-md ${value === v ? 'bg-kb-teal text-white' : 'text-kb-charcoal hover:bg-gray-50'}`}>{l}</button>
        ))}
      </div>
    </div>
  );
}

const EMPTY: Bar = { enabled: false, rotate_seconds: 5, bg_color: '#1A6B6B', text_color: '#ffffff', messages: [] };
const newId = () => Math.random().toString(36).slice(2, 10);
const COLORS = ['#1A6B6B', '#1E3F8B', '#12192E', '#1C1C1C', '#B8860B', '#8B1E3F'];

function useBar() {
  return useQuery({
    queryKey: ['admin-announcement-bar'],
    queryFn: () => api.get<{ data: Record<string, unknown> }>('/admin/settings')
      .then((r) => ({ ...EMPTY, ...((r.data.data.announcement_bar as Bar | undefined) ?? {}) })),
  });
}

/** The card at the top of the Homepage screen. */
export default function AnnouncementBarCard() {
  const { data: bar } = useBar();
  const { data: coupons } = useCoupons();
  const [editing, setEditing] = useState(false);
  const qc = useQueryClient();
  const live = (bar?.messages ?? []).filter((m) => m.text.trim() && promoStatus(m, coupons).tone === 'live');

  const toggle = async () => {
    if (!bar) return;
    try {
      await api.put('/admin/settings', { announcement_bar: { ...bar, enabled: !bar.enabled } });
      qc.invalidateQueries({ queryKey: ['admin-announcement-bar'] });
    } catch { toast.error('Update failed'); }
  };

  return (
    <>
      <div className={`flex items-center gap-3 bg-white border rounded-xl p-3 mb-5 ${bar?.enabled ? 'border-gray-100' : 'border-gray-100 opacity-70'}`}>
        <div className="flex-shrink-0 w-20 h-12 rounded-md flex items-center justify-center text-[10px] text-white px-1 text-center leading-tight"
          style={{ background: bar?.bg_color ?? '#1A6B6B', color: bar?.text_color ?? '#fff' }}>
          Announcement
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-kb-charcoal">Announcement bar <span className="text-xs font-normal text-kb-muted">· above the menu on every page</span></p>
          <p className="text-xs text-kb-muted mt-0.5 truncate">
            {!bar ? 'Loading…'
              : !bar.messages.length ? 'No messages yet'
              : !bar.enabled ? `Off · ${bar.messages.length} message${bar.messages.length > 1 ? 's' : ''}`
              : live.length ? `Showing ${live.length}: ${live.map((m) => m.text).join(' · ')}`
              : 'On, but no message is showing now (check dates and offers)'}
          </p>
        </div>
        <div className="flex-shrink-0 flex items-center gap-2">
          {bar && bar.messages.length > 0 && (
            <button onClick={toggle}
              className={`text-xs px-2 py-1 rounded-md border ${bar.enabled ? 'border-gray-200 text-kb-muted hover:text-kb-error' : 'border-green-200 text-green-700 hover:bg-green-50'}`}>
              {bar.enabled ? 'Hide' : 'Show'}
            </button>
          )}
          <button onClick={() => setEditing(true)} className="text-xs text-kb-teal hover:underline">Edit</button>
        </div>
      </div>
      {editing && bar && <BarEditor bar={bar} onClose={() => setEditing(false)} />}
    </>
  );
}

function BarEditor({ bar, onClose }: { bar: Bar; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: coupons } = useCoupons();
  const [draft, setDraft] = useState<Bar>(() => ({
    ...bar,
    messages: bar.messages.length ? bar.messages.map((m) => ({ ...m, id: m.id || newId() })) : [{ id: newId(), text: '' }],
  }));
  const [selected, setSelected] = useState<string>(draft.messages[0].id);
  const [saving, setSaving] = useState(false);
  const initial = useRef(JSON.stringify(draft));

  const current = draft.messages.find((m) => m.id === selected) ?? draft.messages[0];
  const look = barLook(draft.style);
  const setStyle = (next: Partial<BarStyle>) => setDraft((d) => ({ ...d, style: { ...barLook(d.style).style, ...next } }));
  const setMsg = (next: Message) => setDraft((d) => ({ ...d, messages: d.messages.map((m) => (m.id === next.id ? next : m)) }));
  const move = (i: number, dir: number) => setDraft((d) => {
    const j = i + dir;
    if (j < 0 || j >= d.messages.length) return d;
    const ms = [...d.messages];
    [ms[i], ms[j]] = [ms[j], ms[i]];
    return { ...d, messages: ms };
  });
  const remove = (id: string) => setDraft((d) => {
    const ms = d.messages.filter((x) => x.id !== id);
    const next = ms.length ? ms : [{ id: newId(), text: '' }];
    if (id === selected) setSelected(next[0].id);
    return { ...d, messages: next };
  });
  const add = () => { const n = { id: newId(), text: '' }; setDraft((d) => ({ ...d, messages: [...d.messages, n] })); setSelected(n.id); };

  const close = () => {
    if (JSON.stringify(draft) !== initial.current && !confirm('Discard your changes to the announcement bar?')) return;
    onClose();
  };
  const save = async () => {
    setSaving(true);
    try {
      const messages = draft.messages.filter((m) => m.text.trim());
      await api.put('/admin/settings', { announcement_bar: { ...draft, messages, enabled: draft.enabled && messages.length > 0 } });
      toast.success('Announcement bar saved');
      qc.invalidateQueries({ queryKey: ['admin-announcement-bar'] });
      onClose();
    } catch {
      toast.error('Save failed');
    } finally {
      setSaving(false);
    }
  };

  const list = (
    <div>
      <p className="text-xs font-semibold text-kb-charcoal mb-1">Messages</p>
      <p className="text-[11px] text-kb-muted mb-3 leading-snug">They take turns in this order, every {draft.rotate_seconds ?? 5} seconds.</p>
      <div className="space-y-2">
        {draft.messages.map((m, i) => (
          <div key={m.id} onClick={() => setSelected(m.id)}
            className={`rounded-lg border p-2 cursor-pointer bg-white ${m.id === current.id ? 'border-kb-teal shadow-sm' : 'border-gray-200 hover:border-gray-300'}`}>
            <p className="text-xs text-kb-charcoal truncate">{m.text || <em className="text-kb-muted">New message</em>}</p>
            <div className="mt-1 flex items-center gap-1.5">
              <StatusChip status={promoStatus(m, coupons)} />
              {m.coupon_code && <span className="text-[10px] text-kb-teal font-semibold">{m.coupon_code}</span>}
            </div>
            <div className="flex items-center justify-end gap-2 mt-1 text-[11px]">
              <button type="button" onClick={(e) => { e.stopPropagation(); move(i, -1); }} disabled={i === 0} className="text-kb-muted disabled:opacity-30" title="Move up">↑</button>
              <button type="button" onClick={(e) => { e.stopPropagation(); move(i, 1); }} disabled={i === draft.messages.length - 1} className="text-kb-muted disabled:opacity-30" title="Move down">↓</button>
              <button type="button" onClick={(e) => { e.stopPropagation(); remove(m.id); }} className="text-kb-error hover:underline">Remove</button>
            </div>
          </div>
        ))}
      </div>
      {draft.messages.length < 5 && (
        <button type="button" onClick={add} className="mt-3 w-full py-2 text-xs rounded-lg border border-dashed border-gray-300 text-kb-teal hover:border-kb-teal bg-white">
          + Add message
        </button>
      )}
    </div>
  );

  const fields = (
    <div key={current.id}>
      <FieldGroup title="Message">
        <div>
          <label className="block text-xs text-kb-muted mb-1">Text *</label>
          <input value={current.text} maxLength={120} onChange={(e) => setMsg({ ...current, text: e.target.value })} className={inputCls}
            placeholder="Free shipping on orders over ₹2,999" />
          <p className={`text-[11px] mt-1 ${current.text.length > 45 ? 'text-amber-700' : 'text-kb-muted'}`}>
            {current.text.length} characters{current.text.length > 45 ? ': takes two lines on a phone' : ' · fits one line on a phone up to about 45'}
          </p>
        </div>
        <div>
          <label className="block text-xs text-kb-muted mb-1">Link (optional)</label>
          <input value={current.link ?? ''} onChange={(e) => setMsg({ ...current, link: e.target.value || null })} className={inputCls}
            placeholder="/shop?on_sale=true" />
        </div>
      </FieldGroup>
      <FieldGroup title="Offer & dates">
        <PromoFieldsEditor value={current} onChange={(v) => setMsg({ ...current, ...v })} coupons={coupons} />
      </FieldGroup>
      <FieldGroup title="Text and size">
        <Choice label="Font" value={look.style.font} onChange={(font) => setStyle({ font })}
          options={[['sans', 'Clean'], ['display', 'Elegant']]} />
        <Choice label="Text size" value={look.style.size} onChange={(size) => setStyle({ size })}
          options={[['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']]} />
        <div>
          <p className="block text-xs text-kb-muted mb-1.5">Style</p>
          <div className="flex gap-1.5">
            <button type="button" aria-pressed={look.style.bold} onClick={() => setStyle({ bold: !look.style.bold })}
              className={`w-9 h-8 rounded-md border text-sm font-bold ${look.style.bold ? 'bg-kb-teal text-white border-kb-teal' : 'bg-white border-gray-200 text-kb-charcoal'}`}>B</button>
            <button type="button" aria-pressed={look.style.italic} onClick={() => setStyle({ italic: !look.style.italic })}
              className={`w-9 h-8 rounded-md border text-sm italic font-serif ${look.style.italic ? 'bg-kb-teal text-white border-kb-teal' : 'bg-white border-gray-200 text-kb-charcoal'}`}>I</button>
            <span className="text-[11px] text-kb-muted self-center ml-1">{look.style.bold || look.style.italic ? [look.style.bold && 'Bold', look.style.italic && 'Italic'].filter(Boolean).join(' and ') : 'Normal'}</span>
          </div>
        </div>
        <Choice label="Bar height" value={look.style.height} onChange={(height) => setStyle({ height })}
          options={[['slim', 'Slim'], ['regular', 'Regular'], ['tall', 'Tall']]} />
      </FieldGroup>
      <FieldGroup title="The whole bar">
        <label className="flex items-center gap-2 text-sm text-kb-charcoal">
          <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />
          Show the bar on the shop
        </label>
        <div>
          <label className="block text-xs text-kb-muted mb-1.5">Colour</label>
          <div className="flex flex-wrap gap-1.5">
            {COLORS.map((c) => (
              <button key={c} type="button" onClick={() => setDraft({ ...draft, bg_color: c })}
                className={`w-7 h-7 rounded-full border-2 ${draft.bg_color === c ? 'border-kb-gold scale-110' : 'border-transparent'}`}
                style={{ background: c }} aria-label={c} />
            ))}
          </div>
        </div>
        <label className="flex items-center gap-1.5 text-xs text-kb-muted">
          Next message every
          <input type="number" min={3} max={30} value={draft.rotate_seconds ?? 5}
            onChange={(e) => setDraft({ ...draft, rotate_seconds: Math.min(30, Math.max(3, Number(e.target.value) || 5)) })}
            className="w-14 border border-gray-200 rounded px-2 py-0.5 text-sm" /> seconds
        </label>
      </FieldGroup>
    </div>
  );

  const preview = (
    <div className="space-y-5">
      {(['desktop', 'phone'] as Device[]).map((d) => (
        <div key={d}>
          <p className="text-xs font-semibold text-kb-charcoal mb-2">{d === 'desktop' ? 'Computer' : 'Phone'}</p>
          <ScaledFrame device={d}>
            <BarPreview bar={draft} message={current} device={d} coupons={coupons} />
            <ShopHeader device={d} />
            <div className="h-40 bg-[#e9e4da]" />
          </ScaledFrame>
        </div>
      ))}
      {!draft.enabled && <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">The bar is off: tick "Show the bar on the shop" to put it on the site.</p>}
    </div>
  );

  return (
    <WideEditor
      title="Announcement bar"
      subtitle="Above the menu on every page of the shop."
      onClose={close}
      footer={(
        <>
          <button type="button" onClick={close} className="px-4 py-2 text-sm rounded-lg border border-gray-200 text-kb-muted hover:border-gray-300">Cancel</button>
          <button type="button" onClick={save} disabled={saving}
            className="px-5 py-2 bg-kb-teal text-white text-sm font-medium rounded-lg hover:opacity-90 disabled:opacity-50">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </>
      )}
    >
      <ThreePane list={list} fields={fields} preview={preview} />
    </WideEditor>
  );
}

/** The bar as the shop draws it (AnnouncementBar on the storefront). */
function BarPreview({ bar, message, device, coupons }: { bar: Bar; message: Message; device: Device; coupons: CouponOption[] | undefined }) {
  const phone = device === 'phone';
  const fg = bar.text_color || '#ffffff';
  const coupon = coupons?.find((c) => c.code.toUpperCase() === (message.coupon_code ?? '').toUpperCase());
  const code = message.coupon_code ? (coupon?.code ?? message.coupon_code) : null;
  const many = bar.messages.filter((m) => m.text.trim()).length > 1;
  const small = phone ? 'text-[11px]' : 'text-xs';
  const look = barLook(bar.style);
  return (
    <div className="relative" style={{ background: bar.bg_color || '#1A6B6B', color: fg, fontSize: phone ? look.phonePx : look.computerPx }}>
      <div style={{ minHeight: look.heightPx }} className={`py-1.5 flex items-center justify-center gap-x-3 gap-y-1 flex-wrap text-center ${many ? 'pl-8 pr-16' : 'px-9'}`}>
        <span className={`${look.style.bold ? 'font-semibold' : 'font-normal'} ${look.style.italic ? 'italic' : ''}`}
          style={look.style.font === 'display' ? displayFont : undefined}>{message.text || 'Your message here'}</span>
        {code && !message.link && (
          <span className={`px-2 py-0.5 rounded-full border font-semibold tracking-wide ${small}`} style={{ borderColor: fg }}>Use code {code}</span>
        )}
        {code && message.link && <span className={`opacity-80 ${small}`}>Code {code} applies at checkout</span>}
      </div>
      {many && (
        <>
          <span className="absolute left-1 top-1/2 -translate-y-1/2 px-2 py-1 opacity-70">‹</span>
          <span className="absolute right-8 top-1/2 -translate-y-1/2 px-2 py-1 opacity-70">›</span>
        </>
      )}
      <span className="absolute right-1 top-1/2 -translate-y-1/2 px-2 py-1 opacity-70">×</span>
    </div>
  );
}
