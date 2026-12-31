import { permanentRedirect } from 'next/navigation';

// The same document as the Exchange & Refund Policy.
export default function ReturnsPage() {
  permanentRedirect('/pages/exchanges');
}
