// The build now live, for open tabs to compare with their own (see
// lib/version-watch.ts). Never cached.
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(
    { version: process.env.NEXT_PUBLIC_BUILD_ID ?? null },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
