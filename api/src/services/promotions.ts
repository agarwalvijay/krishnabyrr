// Promotions shown on the storefront: the slides of a homepage banner and the
// messages of the announcement bar. Each can run between two dates and can
// carry a coupon; it is shown only while its dates allow and its coupon can
// still be used, so a promotion comes down by itself when the offer ends.

import pool from '../db/client';

export interface PromoCoupon {
  code:        string;
  description: string | null;
  valid_until: string | null;
}

export interface PromoFields {
  coupon_code?:    string | null;
  starts_at?:      string | null;
  ends_at?:        string | null;
  show_countdown?: boolean;
}

export type LivePromo<T> = T & {
  coupon:          PromoCoupon | null;
  /** When the countdown runs out: the earlier of the end date and the coupon's expiry. */
  countdown_until: string | null;
};

function time(v: string | null | undefined): number | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

/** Inside its start and end dates (either may be left out). */
export function onSchedule(item: PromoFields, now = Date.now()): boolean {
  const start = time(item.starts_at);
  const end   = time(item.ends_at);
  return (start === null || start <= now) && (end === null || end > now);
}

/** The coupons among `codes` that a shopper can use now, by code. */
async function usableCoupons(codes: string[]): Promise<Map<string, PromoCoupon>> {
  const found = new Map<string, PromoCoupon>();
  if (codes.length === 0) return found;
  const { rows } = await pool.query<PromoCoupon>(
    `SELECT code, description, valid_until
     FROM coupons
     WHERE UPPER(code) = ANY($1)
       AND is_active = TRUE
       AND (valid_from  IS NULL OR valid_from  <= NOW())
       AND (valid_until IS NULL OR valid_until >  NOW())
       AND (max_uses_total IS NULL OR COALESCE(current_use_count, 0) < max_uses_total)`,
    [codes],
  );
  for (const r of rows) found.set(r.code.toUpperCase(), r);
  return found;
}

/** The items to show now, in their order, each with its coupon and countdown end. */
export async function livePromos<T extends PromoFields>(items: T[], now = Date.now()): Promise<Array<LivePromo<T>>> {
  const scheduled = items.filter((i) => onSchedule(i, now));
  const codes = [...new Set(scheduled.map((i) => i.coupon_code?.trim().toUpperCase()).filter((c): c is string => !!c))];
  const coupons = await usableCoupons(codes);

  const out: Array<LivePromo<T>> = [];
  for (const item of scheduled) {
    const code = item.coupon_code?.trim().toUpperCase();
    const coupon = code ? coupons.get(code) ?? null : null;
    if (code && !coupon) continue; // its offer has ended: the promotion goes with it
    let countdown: string | null = null;
    if (item.show_countdown) {
      const ends = [time(item.ends_at), time(coupon?.valid_until)].filter((t): t is number => t !== null);
      if (ends.length) countdown = new Date(Math.min(...ends)).toISOString();
    }
    out.push({ ...item, coupon, countdown_until: countdown });
  }
  return out;
}

// ── Banner slides ─────────────────────────────────────────────────────────────

const SLIDE_FIELDS = ['heading', 'subheading', 'cta_label', 'cta_href', 'image_desktop', 'image_mobile', 'image_url', 'bg_color'] as const;

/** A banner's slides. A banner saved before slides existed is one slide. */
export function bannerSlides(payload: Record<string, unknown>): Array<Record<string, unknown> & PromoFields> {
  if (Array.isArray(payload.slides)) return payload.slides as Array<Record<string, unknown> & PromoFields>;
  const slide: Record<string, unknown> = {};
  for (const f of SLIDE_FIELDS) if (payload[f] !== undefined) slide[f] = payload[f];
  return slide.heading || slide.image_desktop || slide.image_url ? [slide] : [];
}

// ── Announcement bar ──────────────────────────────────────────────────────────

export interface AnnouncementMessage extends PromoFields {
  id?:   string;
  text:  string;
  link?: string | null;
}

/** How the bar's text looks, set in Admin → Homepage → Announcement bar. */
export interface BarStyle {
  font:   'sans' | 'display';
  size:   'small' | 'medium' | 'large';
  bold:   boolean;
  italic: boolean;
  height: 'slim' | 'regular' | 'tall';
}

/** Saved without a style (before it could be set): medium, bold, regular height. */
export const BAR_STYLE_DEFAULT: BarStyle = { font: 'sans', size: 'medium', bold: true, italic: false, height: 'regular' };

/** A saved style with anything unknown or missing set to the default. */
export function cleanBarStyle(raw: unknown): BarStyle {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
  return {
    font:   pick(s.font, ['sans', 'display'] as const, BAR_STYLE_DEFAULT.font),
    size:   pick(s.size, ['small', 'medium', 'large'] as const, BAR_STYLE_DEFAULT.size),
    bold:   typeof s.bold === 'boolean' ? s.bold : BAR_STYLE_DEFAULT.bold,
    italic: typeof s.italic === 'boolean' ? s.italic : BAR_STYLE_DEFAULT.italic,
    height: pick(s.height, ['slim', 'regular', 'tall'] as const, BAR_STYLE_DEFAULT.height),
  };
}

export interface AnnouncementBar {
  enabled:         boolean;
  rotate_seconds?: number;
  bg_color?:       string;
  text_color?:     string;
  style?:          Partial<BarStyle>;
  messages:        AnnouncementMessage[];
}
