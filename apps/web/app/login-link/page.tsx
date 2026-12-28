'use client';

import { useState, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { apiClient, type Customer } from '@/lib/api';
import { useCustomerAuth } from '@/contexts/AuthContext';
import MagicLinkConfirm from '@/components/auth/MagicLinkConfirm';

function LoginLinkPage() {
  const searchParams = useSearchParams();
  const router       = useRouter();
  const token        = searchParams.get('t');
  const { loginWithToken } = useCustomerAuth();

  const [signedInHere, setSignedInHere] = useState<{ token: string; customer: Customer } | null>(null);

  const approve = async () => {
    const res = await apiClient.post<{ data: { token: string; customer: Customer } }>(
      '/auth/verify-login-link',
      { token },
    );
    // Keep the JWT so the user can choose to continue on this device. The
    // device that asked for the link gets its own copy through polling.
    setSignedInHere(res.data.data);
  };

  const continueHere = () => {
    if (!signedInHere) return;
    loginWithToken(signedInHere.token, signedInHere.customer);
    router.replace('/account');
  };

  return (
    <MagicLinkConfirm
      token={token}
      purpose="login"
      heading="Sign in to this account?"
      explain="Only approve if you just asked to sign in to Krishna's Bliss. The device that asked will be signed in."
      approveLabel="Approve sign-in"
      onApprove={approve}
      errorLink={{ href: '/account/login', label: 'Back to sign in →' }}
      done={
        <>
          <div
            className="w-14 h-14 mx-auto rounded-full flex items-center justify-center text-2xl"
            style={{ background: 'rgba(39,174,96,0.1)', color: 'var(--kb-success)' }}
          >
            ✓
          </div>
          <h1 className="text-lg font-semibold" style={{ color: 'var(--kb-charcoal)' }}>
            You&apos;re signed in
          </h1>
          <p className="text-sm" style={{ color: 'var(--kb-muted)' }}>
            You can return to the device where you started — it will sign you in automatically.
          </p>
          <button
            type="button"
            onClick={continueHere}
            className="mt-2 w-full py-3 rounded-xl text-white text-sm font-semibold"
            style={{ background: 'var(--kb-teal)' }}
          >
            Continue here instead
          </button>
        </>
      }
    />
  );
}

export default function Page() {
  return (
    <Suspense>
      <LoginLinkPage />
    </Suspense>
  );
}
