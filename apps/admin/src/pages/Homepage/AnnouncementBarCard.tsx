import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { PromoFieldsEditor, StatusChip, inputCls, promoStatus, useCoupons, type PromoFieldValues } from './PromoFields';

// The strip above the menu on every page of the shop: short messages that
// take turns, each optionally with a link, an offer and dates.

interface Message extends PromoFieldValues {
  id: string;
  text: string;
  link?: string | null;
}

interface Bar {
  enabled: boolean;
  rotate_seconds?: number;
  bg_color?: string;
  text_color?: string;
  messages: Message[];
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
  const [open, setOpen] = useState<string | null>(draft.messages.length === 1 ? draft.messages[0].id : null);
  const [saving, setSaving] = useState(false);

  const setMsg = (id: string, next: Message) => setDraft((d) => ({ ...d, messages: d.messages.map((m) => (m.id === id ? next : m)) }));
  const move = (i: number, dir: number) => setDraft((d) => {
    const j = i + dir;
    if (j < 0 || j >= d.messages.length) return d;
    const ms = [...d.messages];
    [ms[i], ms[j]] = [ms[j], ms[i]];
    return { ...d, messages: ms };
  });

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

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className="relative z-50 w-full max-w-md bg-white shadow-xl flex flex-col overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 sticky top-0 bg-white z-10">
          <h2 className="font-semibold text-kb-charcoal text-base">Announcement bar</h2>
          <button onClick={onClose} className="p-2 rounded-md hover:bg-gray-50 text-kb-muted" aria-label="Close">✕</button>
        </div>

        <div className="flex-1 px-5 py-5 space-y-5">
          {/* Preview */}
          <div className="rounded-md px-3 py-2 text-xs text-center" style={{ background: draft.bg_color, color: draft.text_color }}>
            {draft.messages.find((m) => m.text.trim())?.text || 'Your message here'}
          </div>

          <label className="flex items-center gap-2 text-sm text-kb-charcoal">
            <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />
            Show the bar on the shop
          </label>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-kb-muted mb-1.5">Colour</label>
              <div className="flex flex-wrap gap-1.5">
                {COLORS.map((c) => (
                  <button key={c} type="button" onClick={() => setDraft({ ...draft, bg_color: c })}
                    className={`w-6 h-6 rounded-full border-2 ${draft.bg_color === c ? 'border-kb-gold scale-110' : 'border-transparent'}`}
                    style={{ background: c }} aria-label={c} />
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs text-kb-muted mb-1.5">Change every</label>
              <div className="flex items-center gap-1.5 text-xs text-kb-muted">
                <input type="number" min={3} max={30} value={draft.rotate_seconds ?? 5}
                  onChange={(e) => setDraft({ ...draft, rotate_seconds: Math.min(30, Math.max(3, Number(e.target.value) || 5)) })}
                  className="w-16 border border-gray-200 rounded px-2 py-1 text-sm" /> seconds
              </div>
            </div>
          </div>

          <div>
            <label className="text-sm font-semibold text-kb-charcoal">Messages</label>
            <p className="text-[11px] text-kb-muted mb-2">Keep each short: one line on a phone is about 45 characters.</p>
            <div className="space-y-2">
              {draft.messages.map((m, i) => (
                <div key={m.id} className="border border-gray-200 rounded-lg">
                  <div className="flex items-center gap-2 px-3 py-2">
                    <div className="flex flex-col">
                      <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="text-[10px] leading-none px-1 text-kb-muted disabled:opacity-30">▲</button>
                      <button type="button" onClick={() => move(i, 1)} disabled={i === draft.messages.length - 1} className="text-[10px] leading-none px-1 text-kb-muted disabled:opacity-30">▼</button>
                    </div>
                    <button type="button" onClick={() => setOpen(open === m.id ? null : m.id)} className="flex-1 min-w-0 text-left">
                      <span className="block text-sm text-kb-charcoal truncate">{m.text || <em className="text-kb-muted">New message</em>}</span>
                      <span className="flex items-center gap-1.5 mt-0.5">
                        <StatusChip status={promoStatus(m, coupons)} />
                        {m.coupon_code && <span className="text-[11px] text-kb-teal font-medium">{m.coupon_code}</span>}
                      </span>
                    </button>
                    <button type="button" onClick={() => setOpen(open === m.id ? null : m.id)} className="text-xs text-kb-teal hover:underline">{open === m.id ? 'Close' : 'Edit'}</button>
                    <button type="button" onClick={() => setDraft((d) => ({ ...d, messages: d.messages.filter((x) => x.id !== m.id) }))} className="text-xs text-kb-error hover:underline">Remove</button>
                  </div>
                  {open === m.id && (
                    <div className="border-t border-gray-100 px-3 py-3 space-y-3">
                      <div>
                        <label className="block text-xs text-kb-muted mb-1">Message *</label>
                        <input value={m.text} maxLength={120} onChange={(e) => setMsg(m.id, { ...m, text: e.target.value })} className={inputCls}
                          placeholder="Free shipping on orders over ₹2,999" />
                        <p className={`text-[11px] mt-1 ${m.text.length > 45 ? 'text-amber-700' : 'text-kb-muted'}`}>{m.text.length} characters{m.text.length > 45 ? ': may take two lines on a phone' : ''}</p>
                      </div>
                      <div>
                        <label className="block text-xs text-kb-muted mb-1">Link (optional)</label>
                        <input value={m.link ?? ''} onChange={(e) => setMsg(m.id, { ...m, link: e.target.value || null })} className={inputCls}
                          placeholder="/shop?on_sale=true" />
                      </div>
                      <PromoFieldsEditor value={m} onChange={(v) => setMsg(m.id, { ...m, ...v })} coupons={coupons} />
                    </div>
                  )}
                </div>
              ))}
            </div>
            {draft.messages.length < 5 && (
              <button type="button" onClick={() => { const n = { id: newId(), text: '' }; setDraft((d) => ({ ...d, messages: [...d.messages, n] })); setOpen(n.id); }}
                className="mt-2 w-full py-2 text-sm rounded-lg border border-dashed border-gray-300 text-kb-teal hover:border-kb-teal">
                + Add message
              </button>
            )}
          </div>

          <button type="button" onClick={save} disabled={saving}
            className="w-full px-4 py-2.5 bg-kb-teal text-white text-sm font-medium rounded-lg hover:opacity-90 disabled:opacity-50">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
