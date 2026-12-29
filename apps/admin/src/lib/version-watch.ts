/**
 * Keeps an open tab on the live version of the site after a deploy, without
 * anyone having to refresh. (A copy of apps/web/lib/version-watch.ts; keep the two alike.)
 *
 * The page knows the build it came from; `url` answers with the build now
 * live. It is checked when the tab comes back into view and every 10 minutes
 * while it is open. Once a newer build is live:
 *   - the next link click loads the whole page, fresh, which looks like any
 *     other click;
 *   - a tab that was away for 30 minutes or more, or that the browser brings
 *     back from its back/forward cache, reloads as it is shown again, when
 *     `isSafeToReload` says nothing would be lost.
 * And whenever a script file fails to load (it belonged to an older build),
 * the page reloads once. A note in sessionStorage stops it reloading again
 * within a minute, so a real outage cannot cause a reload loop.
 */

const CHECK_EVERY_MS = 10 * 60 * 1000;
const AWAY_MS = 30 * 60 * 1000;
const RELOADED_AT = 'kb-version-reloaded-at';

export interface VersionWatchOptions {
  /** The build this page was loaded from. Empty turns the watch off. */
  current: string | undefined;
  /** Address that returns { version } for the live build. */
  url: string;
  /** False while a reload could lose something: checkout, a half-filled form. */
  isSafeToReload: () => boolean;
}

/** Reloads unless it already did within the last minute. */
export function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_AT) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(RELOADED_AT, String(Date.now()));
  } catch { /* storage blocked: reload anyway, once per page */ }
  window.location.reload();
  return true;
}

/** True while the shopper is typing into something. */
export function isTyping(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

/** A failed script load from an older build, as an error or a rejection. */
export function isStaleChunkError(reason: unknown): boolean {
  const r = reason as { name?: string; message?: string } | null;
  const text = `${r?.name ?? ''} ${r?.message ?? String(reason ?? '')}`;
  return /ChunkLoadError|Loading (CSS )?chunk [\w-]+ failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i.test(text);
}

/** Starts watching; returns a function that stops it. */
export function startVersionWatch({ current, url, isSafeToReload }: VersionWatchOptions): () => void {
  if (!current || typeof window === 'undefined') return () => {};

  let stale = false;
  let hiddenAt: number | null = document.hidden ? Date.now() : null;

  const check = async (): Promise<boolean> => {
    if (stale) return true;
    try {
      const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const { version } = await res.json() as { version?: string };
        if (version && version !== current) stale = true;
      }
    } catch { /* offline or a blip: try again later */ }
    return stale;
  };

  // Once stale, a click on an internal link loads the page in full.
  const onClick = (e: MouseEvent) => {
    if (!stale || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    const to = new URL(a.href, window.location.href);
    if (to.origin !== window.location.origin) return;
    if (to.pathname === window.location.pathname && to.search === window.location.search && to.hash) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    window.location.assign(to.href);
  };

  const onVisibility = async () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = null;
    if ((await check()) && away >= AWAY_MS && isSafeToReload()) reloadOnce();
  };

  // Brought back from the back/forward cache: possibly a very old page.
  const onPageShow = async (e: PageTransitionEvent) => {
    if (e.persisted && (await check()) && isSafeToReload()) reloadOnce();
  };

  const onError = (e: Event) => {
    const el = e.target as HTMLElement | null;
    const src = el instanceof HTMLScriptElement ? el.src : el instanceof HTMLLinkElement ? el.href : '';
    if ((src && /\/(_next\/static|assets)\//.test(src)) || isStaleChunkError((e as ErrorEvent).error ?? (e as ErrorEvent).message)) reloadOnce();
  };
  const onRejection = (e: PromiseRejectionEvent) => { if (isStaleChunkError(e.reason)) reloadOnce(); };

  const timer = window.setInterval(() => { if (!document.hidden) void check(); }, CHECK_EVERY_MS);
  document.addEventListener('click', onClick, true);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('error', onError, true);   // capture: script load errors do not bubble
  window.addEventListener('unhandledrejection', onRejection);

  return () => {
    window.clearInterval(timer);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pageshow', onPageShow);
    window.removeEventListener('error', onError, true);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
