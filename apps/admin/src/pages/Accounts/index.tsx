import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import AdminLayout from '../../components/Layout/AdminLayout';
import { api } from '../../lib/api';

// ── Types (GET /admin/accounts/report) ───────────────────────────────────────

type Group = 'day' | 'week' | 'month' | 'quarter' | 'year';
interface Money { taxable: number; tax: number; cgst: number; sgst: number; igst: number; value: number }
type Row = Record<string, string | number>;

interface Report {
  from: string; to: string; group: Group; shop_state: string;
  summary: {
    orders: number; items_value: number; discounts: number; shipping: number;
    sales: number; refunds: number; net: number; credit_notes: number;
    tax_on_sales: Money; tax_on_credit_notes: Money; tax_net: Money;
  };
  trend: Array<{ key: string; label: string; orders: number; sales: number; refunds: number; net: number; tax: number }>;
  gstr3b: {
    outward: { taxable: number; igst: number; cgst: number; sgst: number };
    interstate_unregistered: Array<{ place: string; taxable: number; igst: number }>;
  };
  gstr1: { b2b: Row[]; b2cl: Row[]; b2cs: Row[]; hsn: Row[]; cdnr: Row[]; cdnur: Row[]; docs: Row[] };
  ledger: Row[];
  credit_notes: Array<Row & { id: string }>;
  warnings: string[];
}

// ── Dates, in Indian time ────────────────────────────────────────────────────

const iso = (d: Date) => d.toISOString().slice(0, 10);
function todayIST(): Date {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()); // YYYY-MM-DD
  return new Date(`${s}T00:00:00Z`);
}
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setUTCDate(x.getUTCDate() + n); return x; };
const monthStart = (y: number, m: number) => new Date(Date.UTC(y, m, 1));       // m 0-based, may overflow
const monthEnd = (y: number, m: number) => addDays(monthStart(y, m + 1), -1);

/** Start month (0-based) and year of the financial-year quarter holding d. */
function quarterOf(d: Date) {
  const m = d.getUTCMonth();
  const startM = m - ((m + 9) % 3); // Apr, Jul, Oct, Jan
  return { y: d.getUTCFullYear(), m: startM };
}
const fyStartYear = (d: Date) => (d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1);

const PRESETS: Array<{ id: string; label: string; group: Group; range: () => [Date, Date] }> = [
  { id: 'today',        label: 'Today',              group: 'day',   range: () => [todayIST(), todayIST()] },
  { id: 'yesterday',    label: 'Yesterday',          group: 'day',   range: () => [addDays(todayIST(), -1), addDays(todayIST(), -1)] },
  { id: 'this_week',    label: 'This week',          group: 'day',   range: () => { const t = todayIST(); return [addDays(t, -((t.getUTCDay() + 6) % 7)), t]; } },
  { id: 'last_week',    label: 'Last week',          group: 'day',   range: () => { const t = todayIST(); const mon = addDays(t, -((t.getUTCDay() + 6) % 7) - 7); return [mon, addDays(mon, 6)]; } },
  { id: 'last_30',      label: 'Last 30 days',       group: 'day',   range: () => [addDays(todayIST(), -29), todayIST()] },
  { id: 'this_month',   label: 'This month',         group: 'day',   range: () => { const t = todayIST(); return [monthStart(t.getUTCFullYear(), t.getUTCMonth()), t]; } },
  { id: 'last_month',   label: 'Last month',         group: 'day',   range: () => { const t = todayIST(); return [monthStart(t.getUTCFullYear(), t.getUTCMonth() - 1), monthEnd(t.getUTCFullYear(), t.getUTCMonth() - 1)]; } },
  { id: 'this_quarter', label: 'This quarter',       group: 'month', range: () => { const t = todayIST(); const q = quarterOf(t); return [monthStart(q.y, q.m), t]; } },
  { id: 'last_quarter', label: 'Last quarter',       group: 'month', range: () => { const q = quarterOf(todayIST()); return [monthStart(q.y, q.m - 3), monthEnd(q.y, q.m - 1)]; } },
  { id: 'this_fy',      label: 'This financial year', group: 'month', range: () => [monthStart(fyStartYear(todayIST()), 3), todayIST()] },
  { id: 'last_fy',      label: 'Last financial year', group: 'quarter', range: () => { const y = fyStartYear(todayIST()) - 1; return [monthStart(y, 3), monthEnd(y + 1, 2)]; } },
];

// ── Formatting and downloads ─────────────────────────────────────────────────

const inr = (v: number | string) => {
  const x = Number(v || 0);
  return `${x < 0 ? '−' : ''}₹${Math.abs(x).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const dayLabel = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

async function download(url: string, filename: string, type: string) {
  try {
    const resp = await api.get(url, { responseType: 'blob' });
    const href = URL.createObjectURL(new Blob([resp.data as BlobPart], { type }));
    const a = document.createElement('a');
    a.href = href; a.download = filename; a.click();
    URL.revokeObjectURL(href);
  } catch {
    toast.error('Download failed');
  }
}

// ── Pieces ───────────────────────────────────────────────────────────────────

function Card({ label, value, note, tone = 'text-kb-charcoal' }: { label: string; value: string; note?: string; tone?: string }) {
  return (
    <div className="bg-white rounded-xl border border-gray-100 p-4">
      <p className="text-xs font-medium text-kb-muted uppercase tracking-wider mb-2">{label}</p>
      <p className={`text-xl font-semibold ${tone}`}>{value}</p>
      {note && <p className="text-xs text-kb-muted mt-1">{note}</p>}
    </div>
  );
}

function Section({ title, hint, action, children }: { title: string; hint?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="bg-white rounded-xl border border-gray-100">
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-gray-50">
        <div>
          <h2 className="text-sm font-semibold text-kb-charcoal">{title}</h2>
          {hint && <p className="text-xs text-kb-muted mt-0.5 max-w-3xl">{hint}</p>}
        </div>
        {action}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

interface Col { key: string; label: string; money?: boolean; date?: boolean; right?: boolean }

function Table({ cols, rows, empty, extra }: { cols: Col[]; rows: Row[]; empty: string; extra?: (r: Row) => React.ReactNode }) {
  if (rows.length === 0) return <p className="text-sm text-kb-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto -mx-5">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-100 bg-kb-cream/60">
            {cols.map((c) => (
              <th key={c.key} className={`px-4 py-2 font-medium text-kb-muted whitespace-nowrap ${c.money || c.right ? 'text-right' : 'text-left'}`}>{c.label}</th>
            ))}
            {extra && <th />}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50">
          {rows.map((r, i) => (
            <tr key={i}>
              {cols.map((c) => (
                <td key={c.key} className={`px-4 py-2 whitespace-nowrap ${c.money || c.right ? 'text-right tabular-nums' : ''} ${Number(r[c.key]) < 0 ? 'text-red-600' : 'text-kb-charcoal'}`}>
                  {c.money ? inr(r[c.key]) : c.date ? dayLabel(String(r[c.key])) : String(r[c.key] ?? '') || '—'}
                </td>
              ))}
              {extra && <td className="px-4 py-2 text-right">{extra(r)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CsvButton({ table, from, to, label = 'Download CSV' }: { table: string; from: string; to: string; label?: string }) {
  return (
    <button
      onClick={() => download(`/admin/accounts/csv?${new URLSearchParams({ table, from, to })}`, `${table}-${from}-to-${to}.csv`, 'text/csv')}
      className="px-3 py-1.5 rounded-md border border-kb-teal/30 bg-kb-teal/5 text-xs text-kb-teal font-medium hover:bg-kb-teal/10 whitespace-nowrap">
      {label}
    </button>
  );
}

const GSTR1_TABS = [
  { id: 'b2cs', label: 'B2C (small)', hint: 'Sales to buyers without a GSTIN, by place of supply and rate, less credit notes on them. Most of your sales are here.',
    cols: [{ key: 'place', label: 'Place of supply' }, { key: 'rate', label: 'Rate %', right: true }, { key: 'taxable', label: 'Taxable value', money: true }, { key: 'tax', label: 'GST', money: true }] },
  { id: 'b2b', label: 'B2B', hint: 'Invoices to buyers who gave a GSTIN at checkout, one row per invoice and rate.',
    cols: [{ key: 'gstin', label: 'GSTIN' }, { key: 'name', label: 'Name' }, { key: 'invoice', label: 'Invoice' }, { key: 'date', label: 'Date', date: true }, { key: 'value', label: 'Invoice value', money: true }, { key: 'place', label: 'Place of supply' }, { key: 'rate', label: 'Rate %', right: true }, { key: 'taxable', label: 'Taxable value', money: true }] },
  { id: 'b2cl', label: 'B2C (large)', hint: 'Invoices over ₹1,00,000 to buyers in another state without a GSTIN.',
    cols: [{ key: 'invoice', label: 'Invoice' }, { key: 'date', label: 'Date', date: true }, { key: 'value', label: 'Invoice value', money: true }, { key: 'place', label: 'Place of supply' }, { key: 'rate', label: 'Rate %', right: true }, { key: 'taxable', label: 'Taxable value', money: true }] },
  { id: 'hsn', label: 'HSN summary', hint: 'Sales less credit notes, by HSN code and rate. Shipping is counted with the main item it delivered.',
    cols: [{ key: 'hsn', label: 'HSN' }, { key: 'rate', label: 'Rate %', right: true }, { key: 'qty', label: 'Quantity', right: true }, { key: 'value', label: 'Total value', money: true }, { key: 'taxable', label: 'Taxable value', money: true }, { key: 'igst', label: 'IGST', money: true }, { key: 'cgst', label: 'CGST', money: true }, { key: 'sgst', label: 'SGST', money: true }] },
  { id: 'cdnr', label: 'Credit notes (B2B)', hint: 'Credit notes to buyers with a GSTIN.',
    cols: [{ key: 'gstin', label: 'GSTIN' }, { key: 'note', label: 'Note' }, { key: 'date', label: 'Date', date: true }, { key: 'invoice', label: 'Invoice' }, { key: 'value', label: 'Note value', money: true }, { key: 'rate', label: 'Rate %', right: true }, { key: 'taxable', label: 'Taxable value', money: true }] },
  { id: 'cdnur', label: 'Credit notes (B2C large)', hint: 'Credit notes on B2C (large) invoices. Credit notes on other B2C sales are already taken off B2C (small).',
    cols: [{ key: 'note', label: 'Note' }, { key: 'date', label: 'Date', date: true }, { key: 'invoice', label: 'Invoice' }, { key: 'value', label: 'Note value', money: true }, { key: 'place', label: 'Place of supply' }, { key: 'rate', label: 'Rate %', right: true }, { key: 'taxable', label: 'Taxable value', money: true }] },
  { id: 'docs', label: 'Documents', hint: 'Invoice numbers used in the period (an order never paid counts as cancelled) and credit notes issued.',
    cols: [{ key: 'nature', label: 'Document' }, { key: 'from', label: 'From' }, { key: 'to', label: 'To' }, { key: 'total', label: 'Total', right: true }, { key: 'cancelled', label: 'Cancelled', right: true }] },
] as const;

// ── Page ─────────────────────────────────────────────────────────────────────

export default function AccountsPage() {
  const initial = PRESETS.find((p) => p.id === 'this_month')!;
  const [preset, setPreset] = useState<string>(initial.id);
  const [[from, to], setRange] = useState<[string, string]>(() => { const [a, b] = initial.range(); return [iso(a), iso(b)]; });
  const [group, setGroup] = useState<Group>(initial.group);
  const [tab, setTab] = useState<string>('b2cs');

  const choose = (id: string) => {
    setPreset(id);
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    const [a, b] = p.range();
    setRange([iso(a), iso(b)]);
    setGroup(p.group);
  };

  const valid = !!from && !!to && from <= to;
  const { data, isLoading, isFetching, error } = useQuery<{ data: Report }>({
    queryKey: ['admin-accounts', from, to, group],
    queryFn: () => api.get(`/admin/accounts/report?${new URLSearchParams({ from, to, group })}`).then((r) => r.data),
    enabled: valid,
  });
  const r = data?.data;
  const tabDef = GSTR1_TABS.find((t) => t.id === tab)!;
  const tabRows = useMemo(() => (r ? (r.gstr1[tab as keyof Report['gstr1']] as Row[]) : []), [r, tab]);
  const s = r?.summary;

  return (
    <AdminLayout title="Accounts">
      <div className="space-y-6">
        {/* Period */}
        <div className="flex flex-wrap items-end gap-3 bg-white rounded-xl border border-gray-100 p-4">
          <label className="text-xs text-kb-muted">
            Period
            <select value={preset} onChange={(e) => choose(e.target.value)}
              className="mt-1 block border border-gray-200 rounded-md text-sm px-2.5 py-1.5 bg-white text-kb-charcoal focus:outline-none focus:ring-2 focus:ring-kb-teal">
              {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              <option value="custom">Custom dates</option>
            </select>
          </label>
          <label className="text-xs text-kb-muted">
            From
            <input type="date" value={from} max={to}
              onChange={(e) => { setPreset('custom'); setRange([e.target.value, to]); }}
              className="mt-1 block border border-gray-200 rounded-md text-sm px-2.5 py-1.5 text-kb-charcoal focus:outline-none focus:ring-2 focus:ring-kb-teal" />
          </label>
          <label className="text-xs text-kb-muted">
            To
            <input type="date" value={to} min={from}
              onChange={(e) => { setPreset('custom'); setRange([from, e.target.value]); }}
              className="mt-1 block border border-gray-200 rounded-md text-sm px-2.5 py-1.5 text-kb-charcoal focus:outline-none focus:ring-2 focus:ring-kb-teal" />
          </label>
          <label className="text-xs text-kb-muted">
            Break down by
            <select value={group} onChange={(e) => setGroup(e.target.value as Group)}
              className="mt-1 block border border-gray-200 rounded-md text-sm px-2.5 py-1.5 bg-white text-kb-charcoal focus:outline-none focus:ring-2 focus:ring-kb-teal">
              <option value="day">Day</option>
              <option value="week">Week</option>
              <option value="month">Month</option>
              <option value="quarter">Quarter</option>
              <option value="year">Financial year</option>
            </select>
          </label>
          {isFetching && <div className="w-4 h-4 mb-2 border-2 border-kb-teal border-t-transparent rounded-full animate-spin" />}
          <p className="text-xs text-kb-muted ml-auto max-w-sm">
            Indian time. A sale counts on its invoice date once paid; a refund counts on the day it was made, as a credit note.
            Quarters and years run April to March.
          </p>
        </div>

        {!valid && <p className="text-sm text-red-600">Choose a start date on or before the end date.</p>}
        {error && <p className="text-sm text-red-600">Could not load the accounts.</p>}
        {isLoading && valid && (
          <div className="flex justify-center p-12">
            <div className="w-8 h-8 border-4 border-kb-teal border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {r && s && (
          <>
            {r.warnings.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 space-y-1">
                {r.warnings.map((w) => <p key={w}>{w}</p>)}
              </div>
            )}

            {/* Summary */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <Card label="Sales" value={inr(s.sales)} note={`${s.orders} paid order${s.orders === 1 ? '' : 's'}`} />
              <Card label="Discounts given" value={inr(s.discounts)} note={`on ${inr(s.items_value)} of items`} />
              <Card label="Refunds" value={inr(s.refunds)} note={`${s.credit_notes} credit note${s.credit_notes === 1 ? '' : 's'}`} tone={s.refunds > 0 ? 'text-purple-700' : 'text-kb-charcoal'} />
              <Card label="Net earnings" value={inr(s.net)} note="sales less refunds" tone="text-kb-teal" />
              <Card label="GST to pay" value={inr(s.tax_net.tax)} note={`on ${inr(s.tax_net.taxable)} taxable, after credit notes`} />
            </div>

            {/* Trend */}
            <Section title="By period" hint="Sales on paid orders, refunds made, what is left, and the GST in it.">
              <Table rows={r.trend as unknown as Row[]} empty="Nothing sold or refunded in this period."
                cols={[
                  { key: 'label', label: 'Period' }, { key: 'orders', label: 'Orders', right: true },
                  { key: 'sales', label: 'Sales', money: true }, { key: 'refunds', label: 'Refunds', money: true },
                  { key: 'net', label: 'Net', money: true }, { key: 'tax', label: 'GST', money: true },
                ]} />
            </Section>

            {/* GSTR-3B */}
            <Section title="GSTR-3B"
              hint="The figures to enter for this period: table 3.1(a) for all your taxable sales after credit notes, and table 3.2 for sales to other states' buyers without a GSTIN.">
              <div className="grid sm:grid-cols-4 gap-3 mb-5">
                <Card label="3.1(a) Taxable value" value={inr(r.gstr3b.outward.taxable)} />
                <Card label="Integrated tax (IGST)" value={inr(r.gstr3b.outward.igst)} />
                <Card label="Central tax (CGST)" value={inr(r.gstr3b.outward.cgst)} />
                <Card label="State tax (SGST)" value={inr(r.gstr3b.outward.sgst)} />
              </div>
              <h3 className="text-xs font-semibold text-kb-muted uppercase tracking-wider mb-2">3.2 Inter-state, unregistered buyers</h3>
              <Table rows={r.gstr3b.interstate_unregistered as unknown as Row[]} empty="None in this period."
                cols={[{ key: 'place', label: 'Place of supply' }, { key: 'taxable', label: 'Taxable value', money: true }, { key: 'igst', label: 'IGST', money: true }]} />
            </Section>

            {/* GSTR-1 */}
            <Section title="GSTR-1"
              hint="Each table as the GST portal's offline tool lays it out. Download it as CSV to import, or send them to your CA."
              action={<CsvButton table={tab} from={from} to={to} label={`Download ${tabDef.label} CSV`} />}>
              <div className="flex flex-wrap gap-1 mb-4">
                {GSTR1_TABS.map((t) => {
                  const count = (r.gstr1[t.id as keyof Report['gstr1']] as Row[]).length;
                  return (
                    <button key={t.id} onClick={() => setTab(t.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium ${tab === t.id ? 'bg-kb-teal text-white' : 'bg-gray-50 text-kb-muted hover:bg-gray-100'}`}>
                      {t.label}{count > 0 ? ` · ${count}` : ''}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-kb-muted mb-3">{tabDef.hint}</p>
              <Table rows={tabRows} empty="None in this period." cols={tabDef.cols as unknown as Col[]} />
            </Section>

            {/* Credit notes */}
            <Section title="Credit notes" hint="One for each refund, numbered in order. Download the PDF to keep with your records or send to the customer."
              action={<CsvButton table="credit_notes" from={from} to={to} />}>
              <Table rows={r.credit_notes} empty="No refunds in this period."
                cols={[
                  { key: 'note', label: 'Note' }, { key: 'date', label: 'Date', date: true }, { key: 'invoice', label: 'Invoice' },
                  { key: 'customer', label: 'Customer' }, { key: 'amount', label: 'Amount', money: true },
                  { key: 'taxable', label: 'Taxable', money: true }, { key: 'cgst', label: 'CGST', money: true },
                  { key: 'sgst', label: 'SGST', money: true }, { key: 'igst', label: 'IGST', money: true },
                ]}
                extra={(row) => (
                  <button onClick={() => download(`/admin/accounts/credit-notes/${row.id}/pdf`, `credit-note-${row.note}.pdf`, 'application/pdf')}
                    className="text-xs text-kb-teal hover:underline">PDF</button>
                )} />
            </Section>

            {/* Orders */}
            <Section title="Orders" hint="Every paid order in the period, with its tax. For your books."
              action={<CsvButton table="orders" from={from} to={to} />}>
              <Table rows={r.ledger} empty="No paid orders in this period."
                cols={[
                  { key: 'date', label: 'Date', date: true }, { key: 'invoice', label: 'Invoice' }, { key: 'customer', label: 'Customer' },
                  { key: 'state', label: 'State' }, { key: 'total', label: 'Total', money: true }, { key: 'discount', label: 'Discount', money: true },
                  { key: 'taxable', label: 'Taxable', money: true }, { key: 'cgst', label: 'CGST', money: true }, { key: 'sgst', label: 'SGST', money: true },
                  { key: 'igst', label: 'IGST', money: true }, { key: 'refunded', label: 'Refunded', money: true },
                ]} />
            </Section>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
