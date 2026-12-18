import type { ResearchOpportunity } from "@/lib/research/types";

/** Underdog band: room left, still deep enough to sell. */
export const LOW_CAP_MIN_MC = 20_000;
export const LOW_CAP_MAX_MC = 1_500_000;

/** Buys as a share of buys+sells over the last hour. */
export const LOW_CAP_MIN_PRESSURE = 0.64;

/** Ignore a 100% buy ratio built from a handful of trades. */
export const HEAT_MIN_TXNS_1H = 30;

type Scored = ResearchOpportunity & { huntScore?: number };

/**
 * Aggressive entries: a small cap that is being bought right now.
 * A big hour is allowed when the last 5 minutes are still being bought.
 * A 5-minute wick is not. Safety and execution are checked later.
 */
export function isLowCapRunner(o: Scored): boolean {
  const mc = o.marketCap ?? 0;
  if (!(mc >= LOW_CAP_MIN_MC && mc <= LOW_CAP_MAX_MC)) return false;
  const liq = o.liquidityUsd ?? 0;
  if (liq < 8_000) return false;

  const pressure = o.buySell1h ?? 0;
  if (pressure < LOW_CAP_MIN_PRESSURE) return false;
  const txns = o.txnIntensity1h ?? 0;
  if (txns < HEAT_MIN_TXNS_1H) return false;

  const ch1 = o.change1h ?? 0;
  const ch5 = o.change5m;
  // A last-5-minute wick is not an entry.
  if (ch5 != null && ch5 > 22) return false;

  // Still being bought after a large hour, or an earlier push that is not finished.
  const stillBid =
    ch1 > 55 &&
    ch1 <= 140 &&
    ch5 != null &&
    ch5 >= 1.5 &&
    ch5 <= 16 &&
    txns >= 80;
  const early =
    ch1 >= 4 &&
    ch1 <= 55 &&
    (ch5 != null
      ? ch5 >= 1 && ch5 <= 20
      : ch1 >= 8 && ch1 <= 35 && pressure >= 0.7);
  if (!stillBid && !early) return false;

  const turn = mc > 0 && o.volume1h ? o.volume1h / mc : 0;
  const volToLiq = liq > 0 && o.volume1h ? o.volume1h / liq : 0;
  if (turn < 0.08 && volToLiq < 0.4) return false;

  const age = o.ageHours;
  if (age != null && age < 0.4 && liq < 20_000) return false;
  if (age != null && age > 96) return false;
  return true;
}

/** Rank live heat above a coin that already ran. */
export function lowCapRunnerScore(o: Scored): number {
  const mc = o.marketCap ?? 0;
  const ch1 = o.change1h ?? 0;
  const ch5 = o.change5m ?? 0;
  const pressure = o.buySell1h ?? 0;
  const turn = mc > 0 && o.volume1h ? o.volume1h / mc : 0;
  let score = 0;

  if (mc > 0 && mc <= 120_000) score += 28;
  else if (mc <= 400_000) score += 22;
  else if (mc <= 800_000) score += 12;
  else if (mc <= LOW_CAP_MAX_MC) score += 4;

  if (pressure >= 0.75) score += 30;
  else if (pressure >= 0.68) score += 18;
  else if (pressure >= LOW_CAP_MIN_PRESSURE) score += 8;

  if (ch5 >= 2 && ch5 <= 12) score += 24;
  else if (ch5 > 12 && ch5 <= 20) score += 8;

  if (ch1 >= 8 && ch1 <= 25) score += 16;
  else if (ch1 > 25 && ch1 <= 55) score += 6;
  else if (ch1 > 55 && ch1 <= 140 && ch5 >= 1.5 && ch5 <= 16) score += 12;
  else if (ch1 > 55) score -= 14;

  if (turn >= 0.2 && turn <= 3) score += 10;
  if ((o.txnIntensity1h ?? 0) >= 80) score += 6;
  return score;
}

/** Why the closest name was not a buy. Shown when a tick enters nothing. */
export function heatMissReason(o: Scored): string {
  const sym = o.symbol || "token";
  const ch1 = o.change1h;
  const ch5 = o.change5m;
  const pressure = o.buySell1h;
  const txns = o.txnIntensity1h ?? 0;
  const mc = o.marketCap ?? 0;
  if (mc > 0 && (mc < LOW_CAP_MIN_MC || mc > LOW_CAP_MAX_MC)) {
    return `${sym} cap is outside the underdog band`;
  }
  if (pressure != null && pressure < LOW_CAP_MIN_PRESSURE) {
    return `${sym} buy pressure is ${Math.round(pressure * 100)}%`;
  }
  if (txns < HEAT_MIN_TXNS_1H) {
    return `${sym} has only ${txns} trades in the hour`;
  }
  if (ch5 != null && ch5 > 22) {
    return `${sym} 5m is a wick at +${ch5.toFixed(0)}%`;
  }
  if (ch5 != null && ch5 < 1) {
    return `${sym} 5m is ${ch5.toFixed(1)}%, not a live push`;
  }
  if (ch1 != null && ch1 > 140) {
    return `${sym} already ran +${ch1.toFixed(0)}% in the hour`;
  }
  if (ch1 != null && ch1 < 4) {
    return `${sym} 1h is ${ch1.toFixed(1)}%`;
  }
  const liq = o.liquidityUsd ?? 0;
  const turn = mc > 0 && o.volume1h ? o.volume1h / mc : 0;
  const volToLiq = liq > 0 && o.volume1h ? o.volume1h / liq : 0;
  if (turn < 0.08 && volToLiq < 0.4) {
    return `${sym} volume is quiet versus its size`;
  }
  if (o.ageHours != null && o.ageHours > 96) {
    return `${sym} is ${Math.round(o.ageHours)}h old`;
  }
  return `${sym} 1h ${ch1?.toFixed(1) ?? "?"}%, 5m ${ch5?.toFixed(1) ?? "?"}%`;
}
