// Asks the storefront to rebuild its cached pages now, instead of when their
// cache runs out (up to 5 minutes). Used after admin changes that show on
// many pages, such as a fabric guide. Never throws: a failed refresh only
// means the pages update a few minutes later.

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

export async function refreshStorefront(): Promise<boolean> {
  const secret = process.env.REVALIDATE_SECRET ?? '';
  if (!secret || process.env.NODE_ENV === 'test') return false;
  try {
    const res = await fetch(`${WEB_ORIGIN}/api/revalidate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Several changes in a row (saving a product sends five requests; an order
// changes stock on each item) make one refresh, a few seconds after the last,
// by when their transactions have committed.
const SOON_MS = 3000;
let soon: ReturnType<typeof setTimeout> | null = null;
export function refreshStorefrontSoon(): void {
  if (process.env.NODE_ENV === 'test') return;
  if (soon) clearTimeout(soon);
  soon = setTimeout(() => { soon = null; void refreshStorefront(); }, SOON_MS);
  soon.unref?.();
}

/**
 * Express middleware: after a change that succeeds (anything but GET), ask the
 * storefront to refresh soon. Product pages are kept for an hour, so without
 * this a stock or price change took up to an hour to show.
 */
export function refreshAfterChange(req: { method: string }, res: { statusCode: number; on: (e: 'finish', f: () => void) => void }, next: () => void): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.on('finish', () => { if (res.statusCode < 400) refreshStorefrontSoon(); });
  }
  next();
}
