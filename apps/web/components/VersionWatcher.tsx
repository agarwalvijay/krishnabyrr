'use client';

import { useEffect } from 'react';
import { startVersionWatch, isTyping } from '@/lib/version-watch';

// Pages where a reload could lose what the shopper is doing.
const NEVER_RELOAD = /^\/(checkout|account|order|login-link|verify-phone)(\/|$)/;

/** Keeps open tabs on the live version after a deploy; see lib/version-watch.ts. */
export default function VersionWatcher() {
  useEffect(() => startVersionWatch({
    current: process.env.NODE_ENV === 'production' ? process.env.NEXT_PUBLIC_BUILD_ID : undefined,
    url: '/site-version',
    isSafeToReload: () => !NEVER_RELOAD.test(window.location.pathname) && !isTyping(),
  }), []);
  return null;
}
