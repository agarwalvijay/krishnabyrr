// A promotion the shopper picked (a banner slide, a message in the
// announcement bar, or a shared link with ?promo=CODE). Its coupon is kept in
// the browser and applied to the bag as soon as the bag qualifies, so it is
// already in place at checkout.

export interface PromoCoupon {
  code:        string;
  description: string | null;
  valid_until: string | null;
}

/** Fields the API adds to a banner slide or bar message that is showing now. */
export interface LivePromoFields {
  coupon_code?:     string | null;
  starts_at?:       string | null;
  ends_at?:         string | null;
  show_countdown?:  boolean;
  coupon?:          PromoCoupon | null;
  countdown_until?: string | null;
}

export interface AnnouncementMessage extends LivePromoFields {
  id?:   string;
  text:  string;
  link?: string | null;
}

/** How the bar's text looks. The admin's preview (AnnouncementBarCard.tsx) has a copy: change both. */
export interface BarStyle {
  font:   'sans' | 'display';
  size:   'small' | 'medium' | 'large';
  bold:   boolean;
  italic: boolean;
  height: 'slim' | 'regular' | 'tall';
}
export const BAR_STYLE_DEFAULT: BarStyle = { font: 'sans', size: 'medium', bold: true, italic: false, height: 'regular' };

/** Text size in px on a phone and on a computer; the elegant font reads small, so it gets 2px more. */
const BAR_SIZES   = { small: [12, 13], medium: [13, 15], large: [15, 17] } as const;
/** Lowest height of the bar in px. */
const BAR_HEIGHTS = { slim: 36, regular: 44, tall: 54 } as const;

/** Text size (phone, computer) and height of the bar, in px, for a style. */
export function barLook(style: Partial<BarStyle> | null | undefined) {
  const s = { ...BAR_STYLE_DEFAULT, ...(style ?? {}) };
  const extra = s.font === 'display' ? 2 : 0;
  const [phone, computer] = BAR_SIZES[s.size] ?? BAR_SIZES.medium;
  return {
    style: s,
    phonePx:    phone + extra,
    computerPx: computer + extra,
    heightPx:   BAR_HEIGHTS[s.height] ?? BAR_HEIGHTS.regular,
  };
}

export interface AnnouncementData {
  rotate_seconds: number;
  bg_color:       string | null;
  text_color:     string | null;
  style?:         BarStyle;
  messages:       AnnouncementMessage[];
}

const KEY = 'kb_promo';
/** Sent on window when the picked promotion changes. */
export const PROMO_EVENT = 'kb-promo';
/** A picked promotion is forgotten after a week. */
const KEEP_MS = 7 * 24 * 3600 * 1000;

export function readPromo(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const { code, at } = JSON.parse(raw) as { code?: string; at?: number };
    if (!code || !at || Date.now() - at > KEEP_MS) { localStorage.removeItem(KEY); return null; }
    return code;
  } catch {
    return null;
  }
}

export function savePromo(code: string): void {
  const c = code.trim().toUpperCase();
  if (!c) return;
  try { localStorage.setItem(KEY, JSON.stringify({ code: c, at: Date.now() })); } catch { /* private mode */ }
  window.dispatchEvent(new CustomEvent(PROMO_EVENT, { detail: { code: c, picked: true } }));
}

export function clearPromo(): void {
  try { localStorage.removeItem(KEY); } catch { /* private mode */ }
  window.dispatchEvent(new CustomEvent(PROMO_EVENT, { detail: { code: null } }));
}

/** `href` with the coupon attached, so following it picks the promotion. */
export function withPromo(href: string | null | undefined, code: string | null | undefined): string {
  const base = href || '/shop';
  if (!code) return base;
  if (/^https?:\/\//.test(base)) return base; // another site: nothing to apply there
  const [path, hash] = base.split('#');
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}promo=${encodeURIComponent(code)}${hash ? `#${hash}` : ''}`;
}

/** "2d 4h", "3h 12m", "5m 20s"; null once the time has passed. */
export function timeLeft(until: string, now = Date.now()): string | null {
  const ms = Date.parse(until) - now;
  if (!(ms > 0)) return null;
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

/** Still showing: its end date and its coupon's expiry have not passed. */
export function stillLive(p: LivePromoFields, now = Date.now()): boolean {
  const ends = [p.ends_at, p.coupon?.valid_until].filter((v): v is string => !!v).map(Date.parse);
  return ends.every((t) => Number.isNaN(t) || t > now);
}
