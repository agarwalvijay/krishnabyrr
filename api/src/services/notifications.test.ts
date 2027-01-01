jest.mock('./whatsapp', () => ({ sendOwnerNewOrder: jest.fn() }));

import { notifyNewOrder } from './notifications';
import { sendOwnerNewOrder } from './whatsapp';

const base = {
  orderNumber: 'KB-000123', total: 9000, itemCount: 0, customerName: 'Asha Rao',
  customerContact: '9876543210', pincode: '411001', paymentMethod: 'razorpay',
};

function summary(): string {
  const calls = (sendOwnerNewOrder as jest.Mock).mock.calls;
  return calls[calls.length - 1][0].itemSummary;
}

describe('notifyNewOrder item summary', () => {
  it('shows each item with its SKU, and the quantity when more than one', () => {
    notifyNewOrder({ ...base, items: [
      { name: 'Ivory Bel Buti', sku: 'KB-MS-014', quantity: 1 },
      { name: 'Kota Doria', sku: 'KB-KD-002', quantity: 2 },
    ] });
    expect(summary()).toBe('Ivory Bel Buti (KB-MS-014), Kota Doria (KB-KD-002) ×2');
  });

  it('leaves out a missing SKU and counts items past the third', () => {
    notifyNewOrder({ ...base, items: [
      { name: 'A', quantity: 1 }, { name: 'B', sku: 'S-B', quantity: 1 },
      { name: 'C', sku: 'S-C', quantity: 1 }, { name: 'D', sku: 'S-D', quantity: 1 },
    ] });
    expect(summary()).toBe('A, B (S-B), C (S-C) +1 more');
  });
});
