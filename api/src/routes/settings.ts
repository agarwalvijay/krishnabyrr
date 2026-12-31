import { Router } from 'express';
import pool from '../db/client';
import { fillExchangeText, readExchangeText, whatsappLink } from '../services/exchange-text';

const router = Router();

// Public-safe setting keys — never expose cost prices or internal config
const PUBLIC_KEYS = [
  'store_name',
  'whatsapp_number',
  'support_email',
  'exchange_window_days',
  'exchange_active',
  'zone_a_rate',
  'zone_a_free_above',
  'zone_b_rate',
  'zone_b_free_above',
  'new_badge_days',
  // "Only N left" labels on the shop (Admin → Settings → Store)
  'low_stock_labels',
  'ga_tag',
  'payment_disclaimer_enabled',
  'payment_disclaimer_text',
  // Product gallery motion view (Admin → Settings → Product Motion)
  'motion_enabled',
  'motion_zoom_pct',
  'motion_seconds',
  'motion_speedup',
  'motion_single_hold',
  'motion_multi_hold',
  'motion_once_multi',
  'motion_once_single',
] as const;

router.get('/public', async (_req, res, next) => {
  try {
    const { rows } = await pool.query<{ key: string; value: unknown }>(
      `SELECT key, value FROM settings WHERE key = ANY($1)`,
      [PUBLIC_KEYS]
    );

    const data: Record<string, unknown> = {};
    for (const row of rows) {
      data[row.key] = row.value;
    }

    // The exchange wording, saved or original, with {days}, {store} and
    // {whatsapp} filled in: the shop shows it as it is.
    const ex = await readExchangeText();
    const vars = {
      days:     Number(data.exchange_window_days ?? 7) || 7,
      store:    typeof data.store_name === 'string' && data.store_name ? data.store_name : "Krishna's Bliss",
      whatsapp: typeof data.whatsapp_number === 'string' ? data.whatsapp_number : '',
    };
    data.exchange_text = {
      policy:            fillExchangeText(ex.policy, vars),
      policy_updated_at: ex.policy_updated_at,
      ack:               fillExchangeText(ex.ack, vars),
      product_line:      fillExchangeText(ex.product_line, vars),
      reasons:           ex.reasons,
      days:              vars.days,
      whatsapp_url:      whatsappLink(vars.whatsapp)?.url ?? null,
    };

    res.json({ data });
  } catch (err) {
    next(err);
  }
});

export default router;
