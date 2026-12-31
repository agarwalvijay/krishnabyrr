// kb_order_cancelled's third value says what happens to the money. WhatsApp
// refuses a message with an empty value (131008), so it is never empty.
import { cancelNote } from './whatsapp';

describe('cancelNote', () => {
  it('names the refund when there is one', () => {
    expect(cancelNote('refunded', 1250)).toBe(' A refund of ₹1,250 is on its way.');
  });
  it('is never empty', () => {
    for (const p of ['refunded', 'hold_released', 'paid_no_refund', 'not_paid'] as const) {
      expect(cancelNote(p).trim()).not.toBe('');
    }
  });
  it('says nothing was charged for a released card hold, and no payment for an unpaid order', () => {
    expect(cancelNote('hold_released')).toMatch(/nothing was charged/);
    expect(cancelNote('not_paid')).toMatch(/No payment was taken/);
  });
});
