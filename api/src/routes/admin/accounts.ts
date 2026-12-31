/**
 * Accounts: what was sold, refunded and taxed in a date range, and the
 * GSTR-1 / GSTR-3B figures for it.
 *
 *   GET /api/admin/accounts/report?from=YYYY-MM-DD&to=YYYY-MM-DD&group=day|week|month|quarter|year
 *   GET /api/admin/accounts/csv?table=<name>&from&to      one table as CSV
 *   GET /api/admin/accounts/credit-notes/:id/pdf          a credit note
 *
 * Dates are Indian time (IST), both ends included. A sale counts on its
 * invoice date (the order's date) once money was taken (paid, including ones
 * refunded since); a refund counts on the day it was made, as a credit note.
 * Quarters and years are the financial year's (April to March).
 *
 * GST comes from services/gst.ts, the same maths as the invoice.
 */

import { Router } from 'express';
import pool from '../../db/client';
import { requireAuth } from '../../middleware/auth';
import {
  orderTaxLines, refundTaxLines, splitTax, isIntraState, placeOfSupply, round2, type GstOrder, type TaxLine,
} from '../../services/gst';
import { streamCreditNotePdf } from '../../services/credit-note-pdf';

const router = Router();

/** Inter-state invoices to unregistered buyers above this go in B2CL. */
const B2CL_ABOVE = 100000;

type Group = 'day' | 'week' | 'month' | 'quarter' | 'year';
const GROUPS: Group[] = ['day', 'week', 'month', 'quarter', 'year'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface OrderRow extends GstOrder {
  id: string; order_number: string; ist_date: string; customer_name: string | null;
  state: string | null; billing_gstin: string | null;
  payment_status: string; fulfillment_status: string; refunded_amount: string | null;
}

interface RefundRow {
  id: string; credit_note_number: string; amount: string; ist_date: string; notes: string | null;
  order: OrderRow;
}

// ── Periods ───────────────────────────────────────────────────────────────────

function bucket(date: string, group: Group): { key: string; label: string } {
  const [y, m, d] = date.split('-').map(Number);
  const fy = m >= 4 ? y : y - 1;
  const fyLabel = `${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;
  switch (group) {
    case 'day':
      return { key: date, label: `${d} ${MONTHS[m - 1]} ${y}` };
    case 'week': {
      const dt = new Date(Date.UTC(y, m - 1, d));
      dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7)); // back to Monday
      const key = dt.toISOString().slice(0, 10);
      return { key, label: `Week of ${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]} ${dt.getUTCFullYear()}` };
    }
    case 'month':
      return { key: date.slice(0, 7), label: `${MONTHS[m - 1]} ${y}` };
    case 'quarter': {
      const q = Math.floor(((m + 8) % 12) / 3) + 1; // Apr–Jun is Q1
      const startM = ((q - 1) * 3 + 3) % 12;          // 3 = Apr (0-based)
      const startY = startM >= 3 ? fy : fy + 1;
      const endM = (startM + 2) % 12;
      return { key: `${fy}-Q${q}`, label: `Q${q} FY ${fyLabel} (${MONTHS[startM]}–${MONTHS[endM]} ${startY})` };
    }
    case 'year':
      return { key: String(fy), label: `FY ${fyLabel} (Apr ${fy}–Mar ${fy + 1})` };
  }
}

/** "15-Jan-2027", the date form the GST offline tool reads. */
function gstDate(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}-${MONTHS[Number(m) - 1]}-${y}`;
}

// ── Loading ───────────────────────────────────────────────────────────────────

const ORDER_COLS = `
  o.id, o.order_number, o.line_items, o.discount_amount, o.shipping_amount, o.total,
  o.billing_gstin, o.payment_status, o.fulfillment_status, o.refunded_amount,
  o.shipping_address->>'state' AS state,
  COALESCE(o.shipping_address->>'name', c.name) AS customer_name,
  to_char(o.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS ist_date`;

const IN_RANGE = (col: string) =>
  `${col} >= ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
   AND ${col} < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'`;

async function load(from: string, to: string) {
  const [settings, sales, refunds, numbered] = await Promise.all([
    pool.query<{ key: string; value: unknown }>(
      `SELECT key, value FROM settings WHERE key IN ('merchant_state', 'merchant_gstin', 'store_name')`),
    pool.query<OrderRow>(
      `SELECT ${ORDER_COLS} FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
        WHERE o.payment_status IN ('paid', 'refunded') AND ${IN_RANGE('o.created_at')}
        ORDER BY o.created_at, o.order_number`, [from, to]),
    pool.query<OrderRow & { refund_id: string; credit_note_number: string; amount: string; refund_date: string; notes: string | null }>(
      `SELECT ${ORDER_COLS}, r.id AS refund_id, r.credit_note_number, r.amount::text, r.notes,
              to_char(r.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS refund_date
         FROM order_refunds r JOIN orders o ON o.id = r.order_id LEFT JOIN customers c ON c.id = o.customer_id
        WHERE ${IN_RANGE('r.created_at')}
        ORDER BY r.created_at, r.credit_note_number`, [from, to]),
    // Every order number used in the range, paid or not, for the document summary.
    pool.query<{ order_number: string; paid: boolean }>(
      `SELECT order_number, payment_status IN ('paid', 'refunded') AS paid FROM orders o
        WHERE ${IN_RANGE('o.created_at')} ORDER BY order_number`, [from, to]),
  ]);
  const s: Record<string, string> = {};
  for (const r of settings.rows) s[r.key] = typeof r.value === 'string' ? r.value : String(r.value ?? '');
  const refundRows: RefundRow[] = refunds.rows.map((r) => ({
    id: r.refund_id, credit_note_number: r.credit_note_number, amount: r.amount, ist_date: r.refund_date, notes: r.notes,
    order: r,
  }));
  return { shopState: s.merchant_state ?? '', shopGstin: s.merchant_gstin ?? '', sales: sales.rows, refunds: refundRows, numbered: numbered.rows };
}

// ── Building the report ───────────────────────────────────────────────────────

interface Money { taxable: number; tax: number; cgst: number; sgst: number; igst: number; value: number }
const zero = (): Money => ({ taxable: 0, tax: 0, cgst: 0, sgst: 0, igst: 0, value: 0 });
function add(m: Money, l: TaxLine, intra: boolean, sign = 1) {
  const t = splitTax(l.tax, intra);
  m.taxable += sign * l.taxable; m.tax += sign * l.tax; m.value += sign * l.value;
  m.cgst += sign * t.cgst; m.sgst += sign * t.sgst; m.igst += sign * t.igst;
}
const r2 = (m: Money) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, round2(v)])) as unknown as Money;

function build(data: Awaited<ReturnType<typeof load>>, group: Group) {
  const { shopState, sales, refunds } = data;
  const isB2B = (o: OrderRow) => !!o.billing_gstin?.trim();

  // Summary
  let itemsValue = 0, discounts = 0, shipping = 0, salesTotal = 0;
  const salesTax = zero();
  for (const o of sales) {
    itemsValue += (o.line_items ?? []).reduce((s, it) => s + Number(it.line_total ?? 0), 0);
    discounts += Number(o.discount_amount ?? 0);
    shipping += Number(o.shipping_amount ?? 0);
    salesTotal += Number(o.total);
    const intra = isIntraState(shopState, o.state);
    for (const l of orderTaxLines(o)) add(salesTax, l, intra);
  }
  const creditTax = zero();
  let refundTotal = 0;
  for (const r of refunds) {
    refundTotal += Number(r.amount);
    const intra = isIntraState(shopState, r.order.state);
    for (const l of refundTaxLines(r.order, Number(r.amount))) add(creditTax, l, intra);
  }
  const netTax = zero();
  for (const k of Object.keys(netTax) as Array<keyof Money>) netTax[k] = salesTax[k] - creditTax[k];

  // Trend
  const trend = new Map<string, { key: string; label: string; orders: number; sales: number; refunds: number; tax: number }>();
  const slot = (date: string) => {
    const b = bucket(date, group);
    if (!trend.has(b.key)) trend.set(b.key, { ...b, orders: 0, sales: 0, refunds: 0, tax: 0 });
    return trend.get(b.key)!;
  };
  for (const o of sales) {
    const t = slot(o.ist_date);
    t.orders++; t.sales += Number(o.total);
    t.tax += orderTaxLines(o).reduce((s, l) => s + l.tax, 0);
  }
  for (const r of refunds) {
    const t = slot(r.ist_date);
    t.refunds += Number(r.amount);
    t.tax -= refundTaxLines(r.order, Number(r.amount)).reduce((s, l) => s + l.tax, 0);
  }
  const trendRows = [...trend.values()].sort((a, b) => a.key.localeCompare(b.key)).map((t) => ({
    ...t, sales: round2(t.sales), refunds: round2(t.refunds), net: round2(t.sales - t.refunds), tax: round2(t.tax),
  }));

  // GSTR-1: B2B (buyer gave a GSTIN), one row per invoice and rate
  const b2b: Array<Record<string, string | number>> = [];
  // B2CL: inter-state to unregistered above the limit, per invoice and rate
  const b2cl: Array<Record<string, string | number>> = [];
  // B2CS: the rest, by place of supply and rate, less credit notes on them
  const b2cs = new Map<string, { place: string; rate: number; taxable: number; tax: number; intra: boolean }>();
  // HSN summary, sales less credit notes
  const hsn = new Map<string, { hsn: string; rate: number; qty: number; value: number; taxable: number; igst: number; cgst: number; sgst: number }>();
  const missingHsn = new Set<string>();
  const unknownStates = new Set<string>();

  const addHsn = (l: TaxLine, intra: boolean, sign: number, orderNo: string) => {
    if (!l.hsn) missingHsn.add(orderNo);
    const k = `${l.hsn}|${l.rate}`;
    const h = hsn.get(k) ?? { hsn: l.hsn, rate: l.rate, qty: 0, value: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0 };
    const t = splitTax(l.tax, intra);
    if (!l.shipping) h.qty += sign * l.qty;
    h.value += sign * l.value; h.taxable += sign * l.taxable;
    h.igst += sign * t.igst; h.cgst += sign * t.cgst; h.sgst += sign * t.sgst;
    hsn.set(k, h);
  };
  const byRate = (lines: TaxLine[]) => {
    const m = new Map<number, { taxable: number; tax: number }>();
    for (const l of lines) {
      const x = m.get(l.rate) ?? { taxable: 0, tax: 0 };
      x.taxable += l.taxable; x.tax += l.tax; m.set(l.rate, x);
    }
    return m;
  };
  const isB2CL = (o: OrderRow, intra: boolean) => !isB2B(o) && !intra && Number(o.total) > B2CL_ABOVE;

  for (const o of sales) {
    const intra = isIntraState(shopState, o.state);
    const place = placeOfSupply(o.state);
    if (!/^\d{2}-/.test(place)) unknownStates.add(`${o.order_number}: ${o.state || 'no state'}`);
    const lines = orderTaxLines(o);
    for (const l of lines) addHsn(l, intra, 1, o.order_number);
    if (isB2B(o)) {
      for (const [rate, x] of byRate(lines)) {
        b2b.push({
          gstin: o.billing_gstin!.trim().toUpperCase(), name: o.customer_name ?? '', invoice: o.order_number,
          date: o.ist_date, value: round2(Number(o.total)), place, rate, taxable: round2(x.taxable), tax: round2(x.tax),
        });
      }
    } else if (isB2CL(o, intra)) {
      for (const [rate, x] of byRate(lines)) {
        b2cl.push({ invoice: o.order_number, date: o.ist_date, value: round2(Number(o.total)), place, rate, taxable: round2(x.taxable), tax: round2(x.tax) });
      }
    } else {
      for (const [rate, x] of byRate(lines)) {
        const k = `${place}|${rate}`;
        const b = b2cs.get(k) ?? { place, rate, taxable: 0, tax: 0, intra };
        b.taxable += x.taxable; b.tax += x.tax; b2cs.set(k, b);
      }
    }
  }

  // Credit notes: registered buyers and large inter-state ones are listed
  // (CDNR / CDNUR); the rest reduce B2CS in the month they are issued.
  const cdnr: Array<Record<string, string | number>> = [];
  const cdnur: Array<Record<string, string | number>> = [];
  for (const r of refunds) {
    const o = r.order;
    const intra = isIntraState(shopState, o.state);
    const place = placeOfSupply(o.state);
    const lines = refundTaxLines(o, Number(r.amount));
    for (const l of lines) addHsn(l, intra, -1, o.order_number);
    if (isB2B(o) || isB2CL(o, intra)) {
      for (const [rate, x] of byRate(lines)) {
        const row = {
          note: r.credit_note_number, date: r.ist_date, invoice: o.order_number, invoice_date: o.ist_date,
          value: round2(Number(r.amount)), place, rate, taxable: round2(x.taxable), tax: round2(x.tax),
        };
        if (isB2B(o)) cdnr.push({ gstin: o.billing_gstin!.trim().toUpperCase(), name: o.customer_name ?? '', ...row });
        else cdnur.push(row);
      }
    } else {
      for (const [rate, x] of byRate(lines)) {
        const k = `${place}|${rate}`;
        const b = b2cs.get(k) ?? { place, rate, taxable: 0, tax: 0, intra };
        b.taxable -= x.taxable; b.tax -= x.tax; b2cs.set(k, b);
      }
    }
  }

  // GSTR-3B 3.2: inter-state supplies to unregistered buyers, by place of supply
  const interstate = new Map<string, { place: string; taxable: number; igst: number }>();
  for (const b of b2cs.values()) {
    if (b.intra) continue;
    const x = interstate.get(b.place) ?? { place: b.place, taxable: 0, igst: 0 };
    x.taxable += b.taxable; x.igst += b.tax; interstate.set(b.place, x);
  }
  for (const row of b2cl) {
    const p = String(row.place);
    const x = interstate.get(p) ?? { place: p, taxable: 0, igst: 0 };
    x.taxable += Number(row.taxable); x.igst += Number(row.tax); interstate.set(p, x);
  }
  for (const row of cdnur) {
    const p = String(row.place);
    const x = interstate.get(p) ?? { place: p, taxable: 0, igst: 0 };
    x.taxable -= Number(row.taxable); x.igst -= Number(row.tax); interstate.set(p, x);
  }

  // Document summary: invoice numbers used, and credit notes issued
  const nums = data.numbered;
  const docs = [
    nums.length ? {
      nature: 'Invoices for outward supply', from: nums[0].order_number, to: nums[nums.length - 1].order_number,
      total: nums.length, cancelled: nums.filter((x) => !x.paid).length,
    } : null,
    refunds.length ? {
      nature: 'Credit Note', from: refunds[0].credit_note_number, to: refunds[refunds.length - 1].credit_note_number,
      total: refunds.length, cancelled: 0,
    } : null,
  ].filter(Boolean);

  // Order list
  const ledger = sales.map((o) => {
    const intra = isIntraState(shopState, o.state);
    const m = zero();
    for (const l of orderTaxLines(o)) add(m, l, intra);
    const x = r2(m);
    return {
      date: o.ist_date, invoice: o.order_number, customer: o.customer_name ?? '', state: o.state ?? '',
      gstin: o.billing_gstin ?? '', payment: o.payment_status, fulfilment: o.fulfillment_status,
      items: round2((o.line_items ?? []).reduce((s, it) => s + Number(it.line_total ?? 0), 0)),
      discount: round2(Number(o.discount_amount ?? 0)), shipping: round2(Number(o.shipping_amount ?? 0)),
      total: round2(Number(o.total)), taxable: x.taxable, cgst: x.cgst, sgst: x.sgst, igst: x.igst,
      refunded: round2(Number(o.refunded_amount ?? 0)),
    };
  });

  const creditNotes = refunds.map((r) => {
    const intra = isIntraState(shopState, r.order.state);
    const m = zero();
    for (const l of refundTaxLines(r.order, Number(r.amount))) add(m, l, intra);
    const x = r2(m);
    return {
      id: r.id, note: r.credit_note_number, date: r.ist_date, invoice: r.order.order_number, invoice_date: r.order.ist_date,
      customer: r.order.customer_name ?? '', state: r.order.state ?? '', amount: round2(Number(r.amount)),
      taxable: x.taxable, cgst: x.cgst, sgst: x.sgst, igst: x.igst,
    };
  });

  const warnings: string[] = [];
  if (!shopState) warnings.push('Your state is not set in Settings, so every sale is treated as inter-state (IGST).');
  if (!data.shopGstin) warnings.push('Your GSTIN is not set in Settings.');
  if (missingHsn.size) {
    const list = [...missingHsn];
    warnings.push(`${list.length} order${list.length === 1 ? ' has' : 's have'} items with no HSN code (${list.slice(0, 5).join(', ')}${list.length > 5 ? ', …' : ''}). Add HSN codes to the products; the HSN summary needs them.`);
  }
  if (unknownStates.size) warnings.push(`Delivery state not recognised for: ${[...unknownStates].slice(0, 5).join('; ')}. Check the place of supply.`);

  return {
    summary: {
      orders: sales.length,
      items_value: round2(itemsValue), discounts: round2(discounts), shipping: round2(shipping),
      sales: round2(salesTotal), refunds: round2(refundTotal), net: round2(salesTotal - refundTotal),
      credit_notes: refunds.length,
      tax_on_sales: r2(salesTax), tax_on_credit_notes: r2(creditTax), tax_net: r2(netTax),
    },
    trend: trendRows,
    gstr3b: {
      outward: { taxable: round2(netTax.taxable), igst: round2(netTax.igst), cgst: round2(netTax.cgst), sgst: round2(netTax.sgst) },
      interstate_unregistered: [...interstate.values()].sort((a, b) => a.place.localeCompare(b.place))
        .map((x) => ({ place: x.place, taxable: round2(x.taxable), igst: round2(x.igst) })),
    },
    gstr1: {
      b2b, b2cl,
      b2cs: [...b2cs.values()].sort((a, b) => a.place.localeCompare(b.place) || a.rate - b.rate)
        .map((b) => ({ place: b.place, rate: b.rate, taxable: round2(b.taxable), tax: round2(b.tax) })),
      hsn: [...hsn.values()].sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate)
        .map((h) => ({ ...h, qty: round2(h.qty), value: round2(h.value), taxable: round2(h.taxable), igst: round2(h.igst), cgst: round2(h.cgst), sgst: round2(h.sgst) })),
      cdnr, cdnur, docs,
    },
    ledger,
    credit_notes: creditNotes,
    warnings,
  };
}

function readRange(q: Record<string, unknown>): { from: string; to: string } | null {
  const from = String(q.from ?? ''), to = String(q.to ?? '');
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to) return null;
  return { from, to };
}

router.get('/report', requireAuth, async (req, res, next) => {
  try {
    const range = readRange(req.query);
    if (!range) {
      res.status(422).json({ error: { message: 'from and to must be dates (YYYY-MM-DD), from on or before to', code: 'VALIDATION_ERROR' } });
      return;
    }
    const group = (GROUPS.includes(req.query.group as Group) ? req.query.group : 'day') as Group;
    const data = await load(range.from, range.to);
    res.json({ data: { ...range, group, shop_state: data.shopState, ...build(data, group) } });
  } catch (err) { next(err); }
});

// ── CSV downloads ─────────────────────────────────────────────────────────────
// GSTR-1 tables use the GST offline tool's column headings, so a CA can
// import them; the order list and credit notes are for the books.

function csv(header: string[], rows: Array<Array<string | number>>): string {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
}

const TABLES: Record<string, (r: ReturnType<typeof build>) => string> = {
  orders: (r) => csv(
    ['Date', 'Invoice', 'Customer', 'State', 'Buyer GSTIN', 'Payment', 'Fulfilment', 'Items', 'Discount', 'Shipping', 'Total', 'Taxable', 'CGST', 'SGST', 'IGST', 'Refunded to date'],
    r.ledger.map((o) => [o.date, o.invoice, o.customer, o.state, o.gstin, o.payment, o.fulfilment, o.items, o.discount, o.shipping, o.total, o.taxable, o.cgst, o.sgst, o.igst, o.refunded])),
  credit_notes: (r) => csv(
    ['Credit note', 'Date', 'Invoice', 'Invoice date', 'Customer', 'State', 'Amount', 'Taxable', 'CGST', 'SGST', 'IGST'],
    r.credit_notes.map((c) => [c.note, c.date, c.invoice, c.invoice_date, c.customer, c.state, c.amount, c.taxable, c.cgst, c.sgst, c.igst])),
  b2b: (r) => csv(
    ['GSTIN/UIN of Recipient', 'Receiver Name', 'Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Reverse Charge', 'Applicable % of Tax Rate', 'Invoice Type', 'E-Commerce GSTIN', 'Rate', 'Taxable Value', 'Cess Amount'],
    r.gstr1.b2b.map((x) => [x.gstin, x.name, x.invoice, gstDate(String(x.date)), x.value, x.place, 'N', '', 'Regular B2B', '', x.rate, x.taxable, 0])),
  b2cl: (r) => csv(
    ['Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
    r.gstr1.b2cl.map((x) => [x.invoice, gstDate(String(x.date)), x.value, x.place, '', x.rate, x.taxable, 0, ''])),
  b2cs: (r) => csv(
    ['Type', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
    r.gstr1.b2cs.map((x) => ['OE', x.place, '', x.rate, x.taxable, 0, ''])),
  hsn: (r) => csv(
    ['HSN', 'Description', 'UQC', 'Total Quantity', 'Total Value', 'Rate', 'Taxable Value', 'Integrated Tax Amount', 'Central Tax Amount', 'State/UT Tax Amount', 'Cess Amount'],
    r.gstr1.hsn.map((h) => [h.hsn, '', 'PCS-PIECES', h.qty, h.value, h.rate, h.taxable, h.igst, h.cgst, h.sgst, 0])),
  cdnr: (r) => csv(
    ['GSTIN/UIN of Recipient', 'Receiver Name', 'Note Number', 'Note Date', 'Note Type', 'Place Of Supply', 'Reverse Charge', 'Note Supply Type', 'Note Value', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount'],
    r.gstr1.cdnr.map((x) => [x.gstin, x.name, x.note, gstDate(String(x.date)), 'C', x.place, 'N', 'Regular B2B', x.value, '', x.rate, x.taxable, 0])),
  cdnur: (r) => csv(
    ['UR Type', 'Note Number', 'Note Date', 'Note Type', 'Place Of Supply', 'Note Value', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount'],
    r.gstr1.cdnur.map((x) => ['B2CL', x.note, gstDate(String(x.date)), 'C', x.place, x.value, '', x.rate, x.taxable, 0])),
  docs: (r) => csv(
    ['Nature of Document', 'Sr. No. From', 'Sr. No. To', 'Total Number', 'Cancelled'],
    (r.gstr1.docs as Array<{ nature: string; from: string; to: string; total: number; cancelled: number }>)
      .map((d) => [d.nature, d.from, d.to, d.total, d.cancelled])),
};

router.get('/csv', requireAuth, async (req, res, next) => {
  try {
    const range = readRange(req.query);
    const table = String(req.query.table ?? '');
    if (!range || !TABLES[table]) {
      res.status(422).json({ error: { message: `Give from, to and a table: ${Object.keys(TABLES).join(', ')}`, code: 'VALIDATION_ERROR' } });
      return;
    }
    const report = build(await load(range.from, range.to), 'day');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${table}-${range.from}-to-${range.to}.csv"`);
    res.send(TABLES[table](report));
  } catch (err) { next(err); }
});

router.get('/credit-notes/:id/pdf', requireAuth, async (req, res, next) => {
  try {
    const ok = await streamCreditNotePdf(req.params.id, res);
    if (!ok) res.status(404).json({ error: { message: 'Credit note not found', code: 'NOT_FOUND' } });
  } catch (err) { next(err); }
});

export default router;
