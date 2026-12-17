import type { ResearchOpportunity } from "@/lib/research/types";

/** Room for a multiple, still large enough to exit. */
export const LOW_CAP_MIN_MC = 25_000;
export const LOW_CAP_MAX_MC = 2_000_000;

type Scored = ResearchOpportunity & { huntScore?: number };

/**
 * Aggressive entries: small caps with buy pressure that have not already
 * made the move. A lower cap scores higher. A name up more than ~70% in
 * the last hour is treated as late.
 */
export function isLowCapRunner(o: Scored): boolean {
  const mc = o.marketCap ?? 0;
  if (!(mc >= LOW_CAP_MIN_MC && mc <= LOW_CAP_MAX_MC)) return false;
  const ch1 = o.change1h ?? 0;
  if (ch1 > 90 || ch1 < -12) return false;
  const pressure = o.buySell1h ?? 0;
  if (pressure < 0.52 && ch1 < 5) return false;
  return true;
}

export function lowCapRunnerScore(o: Scored): number {
  const mc = o.marketCap ?? 0;
  const ch1 = o.change1h ?? 0;
  const pressure = o.buySell1h ?? 0;
  const turn = mc > 0 && o.volume1h ? o.volume1h / mc : 0;
  let score = (o.huntScore ?? o.profitScore ?? 40) * 0.3;

  if (mc > 0 && mc <= 150_000) score += 36;
  else if (mc <= 400_000) score += 28;
  else if (mc <= 1_000_000) score += 16;
  else if (mc <= LOW_CAP_MAX_MC) score += 6;

  if (ch1 >= 5 && ch1 <= 30) score += 18;
  else if (ch1 > 30 && ch1 <= 60) score += 6;
  else if (ch1 > 60) score -= 22;

  if (pressure >= 0.62) score += 14;
  else if (pressure >= 0.55) score += 7;

  if (turn >= 0.12 && turn <= 2.5) score += 10;
  if ((o.ageHours ?? 99) <= 18) score += 8;
  return score;
}
