/** Parse form horizon strings like "2 months" into a month count. */
export function parseHorizonMonths(horizon?: string): number | undefined {
  if (!horizon?.trim()) return undefined;
  const text = horizon.toLowerCase();
  const months = text.match(/(\d+(?:\.\d+)?)\s*months?/);
  if (months) {
    return Math.max(1, Math.min(24, Math.round(Number(months[1]))));
  }
  const days = text.match(/(\d+(?:\.\d+)?)\s*days?/);
  if (days) {
    return Math.max(1, Math.min(24, Math.ceil(Number(days[1]) / 30)));
  }
  const years = text.match(/(\d+(?:\.\d+)?)\s*years?/);
  if (years) {
    return Math.max(1, Math.min(24, Math.round(Number(years[1]) * 12)));
  }
  return undefined;
}

export function daysUntilClose(closeTime: string, now = Date.now()): number | null {
  const close = Date.parse(closeTime);
  if (!Number.isFinite(close)) return null;
  return (close - now) / (1000 * 60 * 60 * 24);
}

/** Soft window: prefer closes inside horizon, allow up to 2× for slack. */
export function horizonWindowDays(horizonMonths?: number): { targetDays: number; maxDays: number } {
  const months = horizonMonths ?? 3;
  const targetDays = months * 30;
  return {
    targetDays,
    maxDays: Math.max(targetDays * 2, 60),
  };
}

/**
 * Score adjustment favoring contracts that settle near the user's horizon.
 * Positive = prefer, negative = demote multi-year markets.
 */
export function horizonFitScore(closeTime: string, horizonMonths?: number, now = Date.now()): number {
  const days = daysUntilClose(closeTime, now);
  if (days === null) return 0;
  if (days <= 0) return -0.5;

  const { targetDays, maxDays } = horizonWindowDays(horizonMonths);

  if (days <= targetDays) return 0.4;
  if (days <= maxDays) return 0.2;
  if (days <= 180) return 0.05;
  if (days <= 365) return -0.1;
  if (days <= 365 * 2) return -0.3;
  return -0.55;
}

export function isWithinHorizonSlack(closeTime: string, horizonMonths?: number, now = Date.now()): boolean {
  const days = daysUntilClose(closeTime, now);
  if (days === null || days <= 0) return false;
  const { maxDays } = horizonWindowDays(horizonMonths);
  // Allow a bit past slack so we don't empty candidate sets entirely
  return days <= Math.max(maxDays * 1.5, 120);
}
