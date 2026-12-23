import type { SharesData } from '../api/scenario';

/** The methodology block that holds the final shares (spec §4.5, FR-5.7). */
export const SHARES_BLOCK = 5;

/** What the user typed, as a percentage within 0–100 (empty or invalid = 0). */
export function parsePercent(raw: string): number {
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 100) : 0;
}

export function percentOf(shares: SharesData | undefined, partnerId: string): number {
  return shares?.allocations.find((a) => a.partnerId === partnerId)?.percent ?? 0;
}

/**
 * The text to show in a partner's field: what was typed there (so that it can be
 * cleared and retyped naturally) as long as it means the stored percentage.
 */
export function percentText(
  shares: SharesData | undefined,
  partnerId: string,
  typed: string | undefined,
): string {
  const percent = percentOf(shares, partnerId);
  if (typed !== undefined && parsePercent(typed) === percent) {
    return typed;
  }
  return percent ? String(percent) : '';
}

/** The shares with one partner's percentage changed and the others as stored. */
export function withPercent(
  shares: SharesData | undefined,
  partnerIds: string[],
  partnerId: string,
  percent: number,
): SharesData {
  return {
    mode: 'manual',
    allocations: partnerIds.map((id) => ({
      partnerId: id,
      percent: id === partnerId ? percent : percentOf(shares, id),
    })),
  };
}
