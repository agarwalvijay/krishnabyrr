import { permanentRedirect } from 'next/navigation';

// Refunds are covered in the one Exchange & Refund Policy, written in Admin →
// Settings → Exchange. This address stays for old links (and Razorpay's check
// for a refund policy).
export default function RefundPage() {
  permanentRedirect('/pages/exchanges');
}
