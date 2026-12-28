'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { apiClient } from '@/lib/api';

type Phase = 'checking' | 'confirm' | 'working' | 'done' | 'declined' | 'error';

interface Props {
  token:   string | null;
  purpose: 'login' | 'verify';
  /** Question at the top of the confirm card. */
  heading: string;
  /** Who should approve, and what approving does. */
  explain: string;
  approveLabel: string;
  /** Does the work. Throw to show the API's error message. */
  onApprove: () => Promise<void>;
  /** Shown once onApprove resolves. */
  done: ReactNode;
  /** Link shown with an error, e.g. back to sign in. */
  errorLink: { href: string; label: string };
}

function apiMessage(err: unknown, fallback: string): string {
  return (err as { response?: { data?: { error?: { message?: string } } } })
    ?.response?.data?.error?.message ?? fallback;
}

/**
 * The page a WhatsApp magic link opens. It never acts on load: it shows which
 * account the link is for and waits for Approve or "This wasn't me", so a link
 * someone else requested for this number cannot sign them in or claim the
 * number just because it was tapped.
 */
export default function MagicLinkConfirm({
  token, purpose, heading, explain, approveLabel, onApprove, done, errorLink,
}: Props) {
  const [phase, setPhase]     = useState<Phase>('checking');
  const [account, setAccount] = useState<{ name: string; email: string | null } | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!token) {
      setPhase('error');
      setMessage('This link is invalid.');
      return;
    }
    apiClient
      .post<{ data: { name: string; email: string | null } }>('/auth/magic-link/preview', { token, purpose })
      .then(res => { setAccount(res.data.data); setPhase('confirm'); })
      .catch(err => { setPhase('error'); setMessage(apiMessage(err, 'This link is invalid.')); });
  }, [token, purpose]);

  const approve = async () => {
    setPhase('working');
    try {
      await onApprove();
      setPhase('done');
    } catch (err) {
      setPhase('error');
      setMessage(apiMessage(err, 'Something went wrong. Please request a new link.'));
    }
  };

  const decline = async () => {
    setPhase('working');
    await apiClient.post('/auth/magic-link/decline', { token, purpose }).catch(() => {});
    setPhase('declined');
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4" style={{ background: 'var(--kb-cream)' }}>
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-sm p-8 text-center space-y-4">
        <Link href="/" className="font-display text-xl font-semibold" style={{ color: 'var(--kb-teal)' }}>
          Krishna&apos;s Bliss
        </Link>

        {(phase === 'checking' || phase === 'working') && (
          <div
            className="w-10 h-10 mx-auto rounded-full border-4 animate-spin"
            style={{ borderColor: 'var(--kb-teal)', borderTopColor: 'transparent' }}
          />
        )}

        {phase === 'confirm' && account && (
          <>
            <h1 className="text-lg font-semibold" style={{ color: 'var(--kb-charcoal)' }}>{heading}</h1>
            <div className="rounded-xl px-4 py-3 text-sm" style={{ background: 'var(--kb-cream)' }}>
              <p className="font-medium" style={{ color: 'var(--kb-charcoal)' }}>{account.name}</p>
              {account.email && <p style={{ color: 'var(--kb-muted)' }}>{account.email}</p>}
            </div>
            <p className="text-sm" style={{ color: 'var(--kb-muted)' }}>{explain}</p>
            <button
              type="button"
              onClick={approve}
              className="w-full py-3 rounded-xl text-white text-sm font-semibold"
              style={{ background: 'var(--kb-teal)' }}
            >
              {approveLabel}
            </button>
            <button
              type="button"
              onClick={decline}
              className="w-full py-2 text-sm"
              style={{ color: 'var(--kb-muted)' }}
            >
              This wasn&apos;t me
            </button>
          </>
        )}

        {phase === 'done' && done}

        {phase === 'declined' && (
          <>
            <h1 className="text-lg font-semibold" style={{ color: 'var(--kb-charcoal)' }}>Nothing was changed</h1>
            <p className="text-sm" style={{ color: 'var(--kb-muted)' }}>
              The link no longer works. If someone keeps sending you these, they may have typed your number by mistake.
              You can safely ignore the messages.
            </p>
          </>
        )}

        {phase === 'error' && (
          <>
            <div
              className="w-14 h-14 mx-auto rounded-full flex items-center justify-center text-2xl"
              style={{ background: 'rgba(192,57,43,0.08)', color: 'var(--kb-error)' }}
            >
              ✕
            </div>
            <h1 className="text-lg font-semibold" style={{ color: 'var(--kb-charcoal)' }}>Link expired or invalid</h1>
            <p className="text-sm" style={{ color: 'var(--kb-muted)' }}>{message}</p>
            <Link
              href={errorLink.href}
              className="inline-block mt-2 text-sm font-medium underline"
              style={{ color: 'var(--kb-teal)' }}
            >
              {errorLink.label}
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
