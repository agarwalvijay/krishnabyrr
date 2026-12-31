import { useQuery } from '@tanstack/react-query';
import { api } from './api';

// The reasons a customer can give for an exchange, set in Settings → Exchange.

export interface ExchangeReason { value: string; label: string }

export const DEFAULT_REASONS: ExchangeReason[] = [
  { value: 'fabric_defect',              label: 'Fabric defect' },
  { value: 'different_from_description', label: 'Different from description' },
  { value: 'other',                      label: 'Other' },
];

/** The reasons offered now (read from the shop's public settings, so every admin role can read them). */
export function useExchangeReasons(): ExchangeReason[] {
  const { data } = useQuery<ExchangeReason[]>({
    queryKey: ['exchange-reasons'],
    queryFn: () => api.get('/settings/public').then((r) => r.data.data?.exchange_text?.reasons ?? DEFAULT_REASONS),
    staleTime: 5 * 60 * 1000,
  });
  return data ?? DEFAULT_REASONS;
}

/** A reason's words, also for one no longer offered. */
export function reasonLabel(value: string, reasons: ExchangeReason[]): string {
  return reasons.find((r) => r.value === value)?.label
    ?? DEFAULT_REASONS.find((r) => r.value === value)?.label
    ?? value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}
