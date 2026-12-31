/**
 * GST on an order, worked out one way for the invoice, the accounting
 * reports and credit notes, so they always agree.
 *
 * Prices are GST-inclusive. What the customer paid for each item is its price
 * less its share of the order's discount; the GST inside that is extracted at
 * the item's rate. Shipping, when charged, is part of the value of the goods
 * it delivers (one composite supply), so it is taxed at the rate of the main
 * item (the highest rate in the order, the larger item on a tie) and listed
 * under that item's HSN code.
 *
 * Place of supply is the delivery state: the same state as the shop is
 * CGST + SGST, half each; another state is IGST.
 */

export interface GstLineItem {
  name?:       string;
  hsn_code?:   string | null;
  gst_rate?:   number | string | null;
  quantity?:   number | string | null;
  line_total?: number | string | null;
}

export interface GstOrder {
  line_items:       GstLineItem[] | null;
  discount_amount:  number | string | null;
  shipping_amount:  number | string | null;
  total:            number | string;
}

/** One taxed part of an order; amounts unrounded, round when shown. */
export interface TaxLine {
  hsn:      string;   // '' when the product has none
  rate:     number;   // GST %, e.g. 5
  qty:      number;   // 0 for shipping
  value:    number;   // what the customer paid for it, GST included
  taxable:  number;
  tax:      number;
  shipping: boolean;
  name:     string;
}

const n = (v: unknown) => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(x) ? x : 0;
};

export const round2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

function taxed(value: number, rate: number) {
  const taxable = rate > 0 ? value / (1 + rate / 100) : value;
  return { taxable, tax: value - taxable };
}

/** The order's goods and shipping, each with its taxable value and GST. */
export function orderTaxLines(o: GstOrder): TaxLine[] {
  const items = o.line_items ?? [];
  const goods = items.reduce((s, it) => s + n(it.line_total), 0);
  const discount = Math.min(Math.max(n(o.discount_amount), 0), goods);
  const keep = goods > 0 ? (goods - discount) / goods : 0;

  const lines: TaxLine[] = items.map((it) => {
    const rate = n(it.gst_rate);
    const value = n(it.line_total) * keep;
    return {
      hsn: String(it.hsn_code ?? '').trim(), rate, qty: n(it.quantity), value,
      ...taxed(value, rate), shipping: false, name: it.name ?? '',
    };
  });

  const shipping = n(o.shipping_amount);
  if (shipping > 0) {
    const main = [...lines].sort((a, b) => b.rate - a.rate || b.value - a.value)[0];
    const rate = main?.rate ?? 0;
    lines.push({
      hsn: main?.hsn ?? '', rate, qty: 0, value: shipping, ...taxed(shipping, rate), shipping: true, name: 'Shipping',
    });
  }
  return lines;
}

/**
 * A refund of `amount` (GST included) as a credit note: split over the order's
 * lines in proportion to what was paid for each, so it carries the same rates.
 */
export function refundTaxLines(o: GstOrder, amount: number): TaxLine[] {
  const lines = orderTaxLines(o);
  const paid = lines.reduce((s, l) => s + l.value, 0);
  if (paid <= 0) return [];
  const part = Math.min(amount, paid) / paid;
  return lines.map((l) => ({
    ...l, value: l.value * part, ...taxed(l.value * part, l.rate),
  }));
}

/** CGST/SGST for a sale inside the shop's state, IGST for one outside it. */
export function splitTax(tax: number, intra: boolean) {
  return intra ? { cgst: tax / 2, sgst: tax / 2, igst: 0 } : { cgst: 0, sgst: 0, igst: tax };
}

export function isIntraState(shopState: string, deliveryState: string | null | undefined): boolean {
  const a = shopState.trim().toLowerCase();
  return !!a && a === String(deliveryState ?? '').trim().toLowerCase();
}

/**
 * GST state codes, for the place of supply ("07-Delhi") the GST returns ask
 * for. Matched on the delivery state's name as the checkout saves it.
 */
export const STATE_CODES: Record<string, string> = {
  'jammu and kashmir': '01', 'himachal pradesh': '02', 'punjab': '03', 'chandigarh': '04',
  'uttarakhand': '05', 'haryana': '06', 'delhi': '07', 'rajasthan': '08', 'uttar pradesh': '09',
  'bihar': '10', 'sikkim': '11', 'arunachal pradesh': '12', 'nagaland': '13', 'manipur': '14',
  'mizoram': '15', 'tripura': '16', 'meghalaya': '17', 'assam': '18', 'west bengal': '19',
  'jharkhand': '20', 'odisha': '21', 'chhattisgarh': '22', 'madhya pradesh': '23', 'gujarat': '24',
  'dadra and nagar haveli and daman and diu': '26', 'maharashtra': '27', 'karnataka': '29', 'goa': '30',
  'lakshadweep': '31', 'kerala': '32', 'tamil nadu': '33', 'puducherry': '34',
  'andaman and nicobar islands': '35', 'telangana': '36', 'andhra pradesh': '37', 'ladakh': '38',
};

const STATE_ALIASES: Record<string, string> = {
  'new delhi': 'delhi', 'nct of delhi': 'delhi', 'orissa': 'odisha', 'pondicherry': 'puducherry',
  'jammu & kashmir': 'jammu and kashmir', 'andaman & nicobar islands': 'andaman and nicobar islands',
  'daman and diu': 'dadra and nagar haveli and daman and diu', 'dadra and nagar haveli': 'dadra and nagar haveli and daman and diu',
  'uttaranchal': 'uttarakhand',
};

/** "07-Delhi" for the GST portal; the state as given if it is not recognised. */
export function placeOfSupply(state: string | null | undefined): string {
  const raw = String(state ?? '').trim();
  const key = STATE_ALIASES[raw.toLowerCase()] ?? raw.toLowerCase();
  const code = STATE_CODES[key];
  if (!code) return raw || 'Unknown';
  const name = key.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bAnd\b/g, 'and');
  return `${code}-${name}`;
}
