import { sendOwnerNewOrder } from './whatsapp';

interface OrderNotificationParams {
  orderNumber:     string;
  total:           number;
  itemCount:       number;
  items:           Array<{ name: string; sku?: string | null; quantity: number }>;
  customerName:    string;
  customerContact: string; // email or phone
  pincode:         string;
  paymentMethod:   string; // 'razorpay' | 'phonepe' | 'manual'
}

export function notifyNewOrder(params: OrderNotificationParams): void {
  const paymentLabel =
    params.paymentMethod === 'razorpay' ? 'Paid (Razorpay)' :
    params.paymentMethod === 'phonepe'  ? 'Paid (PhonePe)'  :
    'Pending payment';

  // "Ivory Bel Buti (KB-MS-014), Kota Doria (KB-KD-002) ×2 +1 more"
  const describe = (i: OrderNotificationParams['items'][number]) =>
    i.name + (i.sku ? ` (${i.sku})` : '') + (i.quantity > 1 ? ` ×${i.quantity}` : '');
  const itemSummary =
    params.items.slice(0, 3).map(describe).join(', ') +
    (params.items.length > 3 ? ` +${params.items.length - 3} more` : '');

  sendOwnerNewOrder({
    orderNumber:     params.orderNumber,
    total:           params.total,
    itemCount:       params.itemCount,
    itemSummary,
    customerName:    params.customerName,
    customerContact: params.customerContact,
    pincode:         params.pincode,
    paymentLabel,
  });
}
