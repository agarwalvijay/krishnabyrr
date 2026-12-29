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
