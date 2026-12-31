'use client';

import { useEffect, useState, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiClient, type Customer } from '@/lib/api';
import { useCustomerAuth } from '@/contexts/AuthContext';

type Status = 'verifying' | 'success' | 'error';

/** Where a claimed order opens: its payment page while it is still unpaid. */
function orderPath(orderNumber: string, awaitingPayment: boolean): string {
  return awaitingPayment ? `/order/${encodeURIComponent(orderNumber)}/confirmation` : '/account/orders';
}

function ClaimPage() {
  const searchParams = useSearchParams();
  const router       = useRouter();
  const token        = searchParams.get('token');
  const { loginWithToken } = useCustomerAuth();

  const [status, setStatus]           = useState<Status>('verifying');
  const [message, setMessage]         = useState('');
  const [orderNumber, setOrderNumber] = useState<string | null>(null);
  const [toPay, setToPay]             = useState(false);

  useEffect(() => {
    if (!token) {
      setStatus('error');
      setMessage('This link is missing its token.');
      return;
    }

    apiClient
      .post<{ data: { token: string; customer: Customer; order_number: string; awaiting_payment?: boolean } }>(
        '/auth/claim-order',
        { token },
      )
      .then(res => {
        const { token: jwt, customer, order_number, awaiting_payment } = res.data.data;
        loginWithToken(jwt, customer);
        setOrderNumber(order_number);
        setToPay(!!awaiting_payment);
        setStatus('success');
        // Take them to the order (or their order list) after a brief confirmation.
        setTimeout(() => router.replace(orderPath(order_number, !!awaiting_payment)), awaiting_payment ? 800 : 1500);
      })
      .catch(err => {
        const e = (err as { response?: { data?: { error?: {
          message?: string; code?: string; order_number?: string; awaiting_payment?: boolean;
        } } } })?.response?.data?.error;
        // A link tapped a second time in a browser that is still signed in
        // from the first tap: open the order again.
        let signedIn = false;
        try { signedIn = !!localStorage.getItem('kb_customer_token'); } catch { /* private mode */ }
        if (e?.code === 'TOKEN_USED' && e.order_number && signedIn) {
          router.replace(orderPath(e.order_number, !!e.awaiting_payment));
          return;
        }
        setStatus('error');
        setMessage(e?.message ?? 'Could not claim this order.');
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <div
      className="min-h-screen flex items-center justify-center px-4"
      style={{ background: 'var(--kb-cream)' }}
    >
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-sm p-8 text-center space-y-4">
        <Link href="/" className="font-display text-xl font-semibold" style={{ color: 'var(--kb-teal)' }}>
          Krishna&apos;s Bliss
        </Link>

        {status === 'verifying' && (
          <>
            <div
              className="w-10 h-10 mx-auto rounded-full border-4 animate-spin"
              style={{ borderColor: 'var(--kb-teal)', borderTopColor: 'transparent' }}
            />
            <p className="text-sm" style={{ color: 'var(--kb-muted)' }}>Linking your order…</p>
          </>
        )}

        {status === 'success' && (
          <>
            <div
              className="w-14 h-14 mx-auto rounded-full flex items-center justify-center text-2xl"
              style={{ background: 'rgba(39,174,96,0.1)', color: 'var(--kb-success)' }}
            >
              ✓
            </div>
            <h1 className="text-lg font-semibold" style={{ color: 'var(--kb-charcoal)' }}>
              {toPay ? 'Opening your order' : 'Order saved to your account'}
            </h1>
            <p className="text-sm" style={{ color: 'var(--kb-muted)' }}>
              {toPay
                ? `${orderNumber ? `#${orderNumber} ` : 'Your order '}is waiting for payment. Taking you there…`
                : `${orderNumber ? `#${orderNumber} ` : ''}is now in your order history. Taking you there…`}
            </p>
          </>
        )}

        {status === 'error' && (
          <>
            <div
              className="w-14 h-14 mx-auto rounded-full flex items-center justify-center text-2xl"
              style={{ background: 'rgba(192,57,43,0.08)', color: 'var(--kb-error)' }}
            >
              ✕
            </div>
            <h1 className="text-lg font-semibold" style={{ color: 'var(--kb-charcoal)' }}>
              Link expired or invalid
            </h1>
            <p className="text-sm" style={{ color: 'var(--kb-muted)' }}>{message}</p>
            <Link
              href="/account/login"
              className="inline-block mt-2 text-sm font-medium underline"
              style={{ color: 'var(--kb-teal)' }}
            >
              Sign in instead →
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <ClaimPage />
    </Suspense>
  );
}
