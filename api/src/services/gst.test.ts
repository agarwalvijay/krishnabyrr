import { orderTaxLines, refundTaxLines, placeOfSupply, splitTax, isIntraState, round2 } from './gst';

const order = {
  line_items: [
    { name: 'Silk saree', hsn_code: '5007', gst_rate: 5, quantity: 1, line_total: 1050 },
    { name: 'Kurta set', hsn_code: '6204', gst_rate: 12, quantity: 2, line_total: 2240 },
  ],
  discount_amount: 329, // 10%
  shipping_amount: 80,
  total: 1050 + 2240 - 329 + 80,
};

describe('orderTaxLines', () => {
  const lines = orderTaxLines(order);

  it('takes each item’s share of the discount before extracting GST', () => {
    expect(round2(lines[0].value)).toBe(945);
    expect(round2(lines[0].taxable)).toBe(900);
    expect(round2(lines[0].tax)).toBe(45);
    expect(round2(lines[1].value)).toBe(2016);
    expect(round2(lines[1].taxable)).toBe(1800);
  });

  it('taxes shipping at the main item’s rate, under its HSN code', () => {
    const ship = lines.find((l) => l.shipping)!;
    expect(ship).toMatchObject({ rate: 12, hsn: '6204', qty: 0 });
    expect(round2(ship.taxable + ship.tax)).toBe(80);
  });

  it('adds up to what the customer paid', () => {
    expect(round2(lines.reduce((s, l) => s + l.value, 0))).toBe(order.total);
  });

  it('a refund carries the same rates, in proportion', () => {
    const r = refundTaxLines(order, 301.1);
    expect(round2(r.reduce((s, l) => s + l.value, 0))).toBe(301.1);
    expect(round2(r[0].value / r[1].value)).toBe(round2(945 / 2016));
  });

  it('an order with no items and no shipping has no tax lines worth anything', () => {
    expect(orderTaxLines({ line_items: [], discount_amount: 0, shipping_amount: 0, total: 0 })).toEqual([]);
  });
});

describe('place of supply', () => {
  it('names states as the GST portal does', () => {
    expect(placeOfSupply('Delhi')).toBe('07-Delhi');
    expect(placeOfSupply('new delhi')).toBe('07-Delhi');
    expect(placeOfSupply('Tamil Nadu')).toBe('33-Tamil Nadu');
    expect(placeOfSupply('Jammu & Kashmir')).toBe('01-Jammu and Kashmir');
    expect(placeOfSupply('Atlantis')).toBe('Atlantis');
  });

  it('same state is CGST + SGST, another is IGST', () => {
    expect(isIntraState('Delhi', ' delhi ')).toBe(true);
    expect(isIntraState('Delhi', 'Haryana')).toBe(false);
    expect(splitTax(10, true)).toEqual({ cgst: 5, sgst: 5, igst: 0 });
    expect(splitTax(10, false)).toEqual({ cgst: 0, sgst: 0, igst: 10 });
  });
});
