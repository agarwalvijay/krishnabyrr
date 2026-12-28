'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { apiClient } from '@/lib/api';
import MagicLinkConfirm from '@/components/auth/MagicLinkConfirm';

function VerifyPhonePage() {
  const searchParams = useSearchParams();
  const token        = searchParams.get('t');

  // The server signals the device that is waiting for this verification; it
  // picks up the JWT through /magic-session/:id, so nothing is stored here.
  const approve = async () => {
    await apiClient.post('/auth/verify-phone', { token });
  };

  return (
    <MagicLinkConfirm
      token={token}
      purpose="verify"
      heading="Is this your account?"
      explain="Only confirm if you created this Krishna's Bliss account. Confirming adds your WhatsApp number to it, along with any orders you placed with this number."
      approveLabel="Yes, verify my number"
      onApprove={approve}
      errorLink={{ href: '/account', label: 'Go to account to request a new link →' }}
      done={
        <>
          <div
            className="w-14 h-14 mx-auto rounded-full flex items-center justify-center text-2xl"
            style={{ background: 'rgba(39,174,96,0.1)', color: 'var(--kb-success)' }}
          >
            ✓
          </div>
          <h1 className="text-lg font-semibold" style={{ color: 'var(--kb-charcoal)' }}>
            Phone verified
          </h1>
          <p className="text-sm" style={{ color: 'var(--kb-muted)' }}>
            Return to the device where you started — it will continue automatically.
          </p>
        </>
      }
    />
  );
}

export default function Page() {
  return (
    <Suspense>
      <VerifyPhonePage />
    </Suspense>
  );
}
