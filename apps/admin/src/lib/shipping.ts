import toast from 'react-hot-toast';
import { api } from './api';

/**
 * Couriers in the picker, with the customer's tracking link for a tracking
 * number. Links checked 30 Dec 2026: Delhivery, Blue Dart, Shiprocket and
 * Ekart take the number in the address; DTDC and Xpressbees open their
 * tracking page with it (it may need entering again there); India Post has
 * no direct link, so none is made. DTDC, the shop's usual courier, is first
 * and is chosen for a parcel that has no courier or tracking number yet.
 * Orders and exchange replacements use the same list.
 */
export const COURIERS: Array<{ name: string; link?: (n: string) => string }> = [
  { name: 'DTDC',       link: (n) => `https://www.dtdc.com/track-your-shipment/?awb=${n}` },
  { name: 'Delhivery',  link: (n) => `https://www.delhivery.com/track-v2/package/${n}` },
  { name: 'Blue Dart',  link: (n) => `https://www.bluedart.com/web/guest/trackdartresult?trackFor=0&trackNo=${n}` },
  { name: 'Shiprocket', link: (n) => `https://shiprocket.co/tracking/${n}` },
  { name: 'Xpressbees', link: (n) => `https://www.xpressbees.com/shipment/tracking?awbNo=${n}` },
  { name: 'Ekart',      link: (n) => `https://ekartlogistics.com/ekartlogistics-web/shipmenttrack/${n}` },
  { name: 'India Post' },
];
export const DEFAULT_COURIER = 'DTDC';

export function courierLink(courier: string, number: string): string {
  const c = COURIERS.find((x) => x.name === courier);
  const n = number.trim();
  return c?.link && n ? c.link(encodeURIComponent(n)) : '';
}

/** Downloads a PDF from the admin API (labels, invoices) as a file. */
export async function downloadPdf(url: string, filename: string, errorMsg: string): Promise<void> {
  try {
    const resp = await api.get(url, { responseType: 'blob' });
    const objectUrl = URL.createObjectURL(new Blob([resp.data as BlobPart], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(objectUrl);
  } catch {
    toast.error(errorMsg);
  }
}
