import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import RichText, { RichInline } from '../../components/RichText';
import { EditorButtons, WideEditor, displayFont } from '../Homepage/WideEditor';
import type { ExchangeReason } from '../../lib/exchangeReasons';

// Settings → Exchange: the window and on/off switch, and every piece of
// exchange wording the shop shows (GET /admin/settings/exchange-text).

const inputCls = 'w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:ring-2 focus:ring-kb-teal/30 focus:border-kb-teal outline-none';

interface Wording { policy: string; policy_updated_at: string | null; ack: string; product_line: string; reasons: ExchangeReason[] }
interface ExchangeTextData {
  text: Wording;
  defaults: Omit<Wording, 'policy_updated_at'>;
  vars: { days: number; store: string; whatsapp: { display: string; url: string } | null };
}

/** {days}, {store} and {whatsapp} as the shop fills them in (as the API does). */
function fill(t: string, vars: ExchangeTextData['vars'], days: number) {
  return t
    .replace(/\{days\}/g, String(days))
    .replace(/\{store\}/g, vars.store)
    .replace(/\{whatsapp\}/g, vars.whatsapp ? `[${vars.whatsapp.display}](${vars.whatsapp.url})` : 'WhatsApp');
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'reason';

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="bg-white rounded-xl border border-gray-100 p-5 space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-kb-charcoal">{title}</h3>
        {hint && <p className="text-xs text-kb-muted mt-0.5">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function Placeholders({ vars, days }: { vars: ExchangeTextData['vars']; days: number }) {
  return (
    <p className="text-[11px] text-kb-muted">
      Fill-ins: <code>{'{days}'}</code> → {days} · <code>{'{store}'}</code> → {vars.store} · <code>{'{whatsapp}'}</code> → {vars.whatsapp?.display ?? 'your WhatsApp number (Settings → Store)'}.
      Formatting: <code>**bold**</code>, <code>[words](/link)</code>.
    </p>
  );
}

export default function ExchangeTab({ settings }: { settings: Record<string, unknown> }) {
  const queryClient = useQueryClient();
  const [windowDays, setWindowDays] = useState(Number(settings.exchange_window_days ?? 7));
  const [isActive, setIsActive]     = useState(Boolean(settings.exchange_active ?? true));

  const { data } = useQuery<ExchangeTextData>({
    queryKey: ['admin-exchange-text'],
    queryFn: () => api.get('/admin/settings/exchange-text').then((r) => r.data.data),
  });

  const [ack, setAck]                 = useState('');
  const [productLine, setProductLine] = useState('');
  const [reasons, setReasons]         = useState<ExchangeReason[]>([]);
  const [editingPolicy, setEditingPolicy] = useState(false);
  const loaded = useRef(false);
  useEffect(() => {
    if (!data || loaded.current) return;
    loaded.current = true;
    setAck(data.text.ack);
    setProductLine(data.text.product_line);
    setReasons(data.text.reasons);
  }, [data]);

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put('/admin/settings', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
      queryClient.invalidateQueries({ queryKey: ['admin-exchange-text'] });
      queryClient.invalidateQueries({ queryKey: ['exchange-reasons'] });
    },
    onError: (err) => toast.error((err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? 'Save failed'),
  });

  const saveAll = () => {
    const clean = reasons.map((r) => ({ ...r, label: r.label.trim() })).filter((r) => r.label);
    if (clean.length === 0) { toast.error('Keep at least one reason'); return; }
    // A new reason gets a code made from its words; renaming keeps the code, so old requests keep theirs.
    const used = new Set<string>();
    const withCodes = clean.map((r) => {
      let value = r.value || slug(r.label);
      let n = 2;
      while (used.has(value)) value = `${slug(r.label)}_${n++}`;
      used.add(value);
      return { value, label: r.label };
    });
    save.mutate({
      exchange_window_days: windowDays,
      exchange_active: isActive,
      exchange_ack_text: ack.trim(),
      exchange_product_line: productLine.trim(),
      exchange_reasons: withCodes,
    }, { onSuccess: () => { setReasons(withCodes); toast.success('Exchange settings saved'); } });
  };

  if (!data) return <p className="text-sm text-kb-muted">Loading…</p>;
  const vars = data.vars;
  const updated = data.text.policy_updated_at
    ? new Date(data.text.policy_updated_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : null;

  return (
    <div className="space-y-5 max-w-2xl">
      <Section title="Exchanges">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
          <div>
            <label className="block text-sm font-medium text-kb-charcoal mb-1">Exchange window (days)</label>
            <input type="number" min="1" max="30" value={windowDays} onChange={(e) => setWindowDays(Number(e.target.value))} className={inputCls} />
            <p className="text-xs text-kb-muted mt-1">Days from delivery within which a customer can ask for an exchange, shown wherever the wording says {'{days}'}. The shop has no delivery date, so the window ends this many days plus 7 (for the parcel to arrive) after you mark the order shipped.</p>
          </div>
          <label className="flex items-start gap-3 cursor-pointer sm:pt-7">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="mt-0.5 w-4 h-4 rounded accent-kb-teal" />
            <span>
              <span className="block text-sm font-medium text-kb-charcoal">Exchanges are on</span>
              <span className="block text-xs text-kb-muted">When off, customers do not see "Request Exchange".</span>
            </span>
          </label>
        </div>
      </Section>

      <Section title="Exchange policy" hint="Shown on the Exchange Policy page and in the window that opens from the checkout checkbox.">
        <div className="rounded-lg bg-kb-cream px-4 py-3 text-sm text-kb-charcoal/80 max-h-28 overflow-hidden relative">
          <RichText text={fill(data.text.policy, vars, windowDays)} className="space-y-2" />
          <div className="absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-kb-cream" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => setEditingPolicy(true)}
            className="px-4 py-2 rounded-lg border border-kb-teal text-kb-teal text-sm font-medium hover:bg-teal-50">Edit policy</button>
          <a href="https://krishnasbliss.com/pages/exchanges" target="_blank" rel="noopener noreferrer" className="text-sm text-kb-teal hover:underline">View on the shop ↗</a>
          <span className="text-xs text-kb-muted ml-auto">{updated ? `Last saved ${updated}` : 'The original text: not edited yet'}</span>
        </div>
      </Section>

      <Section title="Checkbox at checkout" hint="The customer ticks it before paying. A “View exchange policy →” link follows it.">
        <input value={ack} onChange={(e) => setAck(e.target.value)} className={inputCls} />
        <Placeholders vars={vars} days={windowDays} />
        <div className="rounded-lg border border-gray-100 px-4 py-3 text-sm flex items-start gap-3">
          <span className="mt-0.5 w-4 h-4 rounded border border-gray-300 flex-shrink-0" aria-hidden="true" />
          <span><RichInline text={fill(ack || data.defaults.ack, vars, windowDays)} /> <span className="underline text-kb-teal">View exchange policy →</span></span>
        </div>
        {ack !== data.defaults.ack && (
          <button type="button" onClick={() => setAck(data.defaults.ack)} className="text-xs text-kb-muted hover:text-kb-teal">Use the original wording</button>
        )}
      </Section>

      <Section title="Line on product pages" hint="Under “Shipping & exchanges” on every product page.">
        <input value={productLine} onChange={(e) => setProductLine(e.target.value)} className={inputCls} />
        <Placeholders vars={vars} days={windowDays} />
        <p className="rounded-lg border border-gray-100 px-4 py-3 text-sm text-kb-muted">
          <RichInline text={fill(productLine || data.defaults.product_line, vars, windowDays)} />
        </p>
        {productLine !== data.defaults.product_line && (
          <button type="button" onClick={() => setProductLine(data.defaults.product_line)} className="text-xs text-kb-muted hover:text-kb-teal">Use the original wording</button>
        )}
      </Section>

      <Section title="Reasons a customer can pick" hint="In “Request Exchange”, in this order. Renaming one keeps past requests under it; removing one stops it being offered.">
        <ul className="space-y-2">
          {reasons.map((r, i) => (
            <li key={`${r.value}-${i}`} className="flex items-center gap-2">
              <span className="flex flex-col">
                <button type="button" disabled={i === 0} aria-label="Move up" className="text-xs text-kb-muted disabled:opacity-30 px-1"
                  onClick={() => setReasons((l) => { const n = [...l]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })}>↑</button>
                <button type="button" disabled={i === reasons.length - 1} aria-label="Move down" className="text-xs text-kb-muted disabled:opacity-30 px-1"
                  onClick={() => setReasons((l) => { const n = [...l]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return n; })}>↓</button>
              </span>
              <input value={r.label} aria-label="Reason" className={inputCls}
                onChange={(e) => setReasons((l) => l.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <button type="button" disabled={reasons.length === 1} onClick={() => setReasons((l) => l.filter((_, j) => j !== i))}
                className="text-xs text-kb-error hover:underline disabled:opacity-30 px-1">Remove</button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => setReasons((l) => [...l, { value: '', label: '' }])} className="text-xs text-kb-teal hover:underline">+ Add a reason</button>
      </Section>

      <button onClick={saveAll} disabled={save.isPending}
        className="px-5 py-2.5 bg-kb-teal text-white text-sm font-medium rounded-lg hover:opacity-90 disabled:opacity-50">
        {save.isPending ? 'Saving…' : 'Save exchange settings'}
      </button>
      <p className="text-xs text-kb-muted">The shop shows the changes within a few seconds of saving.</p>

      {editingPolicy && (
        <PolicyEditor data={data} days={windowDays} onClose={() => setEditingPolicy(false)}
          onSave={(policy) => save.mutate(
            { exchange_policy: policy, exchange_policy_updated_at: new Date().toISOString() },
            { onSuccess: () => { toast.success('Exchange policy saved'); setEditingPolicy(false); } },
          )}
          saving={save.isPending} />
      )}
    </div>
  );
}

function PolicyEditor({ data, days, onClose, onSave, saving }: {
  data: ExchangeTextData; days: number; onClose: () => void; onSave: (policy: string) => void; saving: boolean;
}) {
  const [text, setText] = useState(data.text.policy);
  const filled = useMemo(() => fill(text, data.vars, days), [text, data.vars, days]);
  const close = () => {
    if (text !== data.text.policy && !confirm('Discard your changes to the policy?')) return;
    onClose();
  };
  return (
    <WideEditor title="Exchange policy" subtitle="One text for the Exchange Policy page and the checkout window." onClose={close}
      footer={<EditorButtons onCancel={close} saving={saving} label="Save policy" disabled={!text.trim()} onSave={() => onSave(text.trim())} />}>
      <div className="h-full grid grid-cols-1 lg:grid-cols-2 overflow-y-auto lg:overflow-hidden">
        <div className="p-5 flex flex-col gap-3 border-b lg:border-b-0 lg:border-r border-gray-100 lg:overflow-hidden">
          <textarea value={text} onChange={(e) => setText(e.target.value)} aria-label="Policy text" spellCheck
            className="flex-1 min-h-[360px] w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm leading-relaxed font-mono focus:ring-2 focus:ring-kb-teal/30 focus:border-kb-teal outline-none resize-none" />
          <div className="text-[11px] text-kb-muted leading-relaxed space-y-1">
            <p><code>## Heading</code> starts a section · <code>- item</code> or <code>1. item</code> makes a list · <code>**bold**</code> · <code>[words](/pages/shipping)</code> makes a link · a blank line starts a new paragraph.</p>
            <p><code>{'{days}'}</code> → {days} · <code>{'{store}'}</code> → {data.vars.store} · <code>{'{whatsapp}'}</code> → {data.vars.whatsapp?.display ?? 'your WhatsApp number'}, as a link.</p>
            {text !== data.defaults.policy && (
              <button type="button" onClick={() => { if (confirm('Replace the text with the original policy?')) setText(data.defaults.policy); }}
                className="text-kb-muted hover:text-kb-teal underline">Start again from the original policy</button>
            )}
          </div>
        </div>
        <div className="p-5 lg:overflow-y-auto bg-[#F5F2EC]">
          <p className="text-xs font-semibold text-kb-charcoal mb-3">Preview: the Exchange Policy page</p>
          <div className="bg-kb-cream rounded-xl px-6 py-8">
            <p className="text-3xl font-semibold text-kb-charcoal mb-6" style={displayFont}>Exchange Policy</p>
            <div className="bg-white rounded-2xl p-6 shadow-sm text-sm text-kb-charcoal leading-relaxed">
              <p className="text-kb-muted text-xs uppercase tracking-widest font-medium mb-4">
                Last updated {new Date().toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
              </p>
              <RichText text={filled} />
            </div>
          </div>
        </div>
      </div>
    </WideEditor>
  );
}
