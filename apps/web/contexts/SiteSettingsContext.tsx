'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { apiClient } from '@/lib/api';
import type { ExchangeText } from '@/components/ui/ExchangePolicyContent';

interface SiteSettings {
  newBadgeDays: number;
  /** "Only N left" labels are on (Settings > Store). */
  lowStockLabels: boolean;
  storeName: string;
  paymentDisclaimer: { enabled: boolean; text: string };
  /** Exchange wording (Admin → Settings → Exchange); null until loaded, or if it cannot be. */
  exchange: ExchangeText | null;
}

const DEFAULT_DISCLAIMER_TEXT =
  "We're using a new payment processor. If you run into any issue during payment, please let us know and we'll resolve it for you.";

const DEFAULT: SiteSettings = {
  newBadgeDays: 30,
  lowStockLabels: false,
  storeName: "Krishna's Bliss",
  paymentDisclaimer: { enabled: false, text: DEFAULT_DISCLAIMER_TEXT },
  exchange: null,
};

const SiteSettingsContext = createContext<SiteSettings>(DEFAULT);

export function SiteSettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<SiteSettings>(DEFAULT);

  useEffect(() => {
    apiClient
      .get<{ data: Record<string, unknown> }>('/settings/public')
      .then((r) => {
        const d = r.data.data;
        setSettings({
          newBadgeDays: typeof d.new_badge_days === 'number' ? d.new_badge_days : DEFAULT.newBadgeDays,
          lowStockLabels: d.low_stock_labels === true,
          storeName:    typeof d.store_name === 'string' && d.store_name ? d.store_name : DEFAULT.storeName,
          paymentDisclaimer: {
            enabled: d.payment_disclaimer_enabled === true,
            text:    typeof d.payment_disclaimer_text === 'string' && d.payment_disclaimer_text.trim()
              ? d.payment_disclaimer_text
              : DEFAULT_DISCLAIMER_TEXT,
          },
          exchange: d.exchange_text && typeof d.exchange_text === 'object' ? d.exchange_text as ExchangeText : null,
        });
      })
      .catch(() => {/* keep defaults */});
  }, []);

  return (
    <SiteSettingsContext.Provider value={settings}>
      {children}
    </SiteSettingsContext.Provider>
  );
}

export const useSiteSettings = () => useContext(SiteSettingsContext);
