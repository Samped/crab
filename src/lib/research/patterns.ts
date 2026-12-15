import type { EnrichedMarket } from "./enrich";
import type { FactorScores, PatternHit, ProfitPattern } from "./types";

export const PATTERN_LABELS: Record<ProfitPattern, string> = {
  MOMENTUM_IGNITION: "Momentum ignition",
  VOLUME_LIQUIDITY_RUSH: "Volume / liquidity rush",
  BUY_PRESSURE_SURGE: "Buy-pressure surge",
  MEAN_REVERSION_SCAVENGE: "Mean-reversion scavenge",
  FRESH_PAIR_DISCOVERY: "Fresh pair discovery",
  SMALL_CAP_EXPANSION: "Small-cap expansion",
  CONTINUATION_TREND: "Continuation trend",
  ACCELERATION_STACK: "Acceleration stack",
  RELATIVE_STRENGTH_LEADER: "Relative strength leader",
  LIQUIDITY_EXPANSION: "Liquidity expansion",
  EXHAUSTION_FADE: "Exhaustion fade",
};

export function detectPatternHits(
  row: EnrichedMarket,
  factors: FactorScores,
  evidenceIds: string[],
): PatternHit[] {
  const hits: PatternHit[] = [];
  const g = row.gem;
  const ch1 = g.change1h ?? 0;
  const ch24 = g.change24h ?? 0;
  const ch5 = row.change5m ?? 0;
  const ch6 = row.change6h ?? 0;
  const liq = g.liquidityUsd ?? 0;
  const vol24 = g.volume24h ?? 0;
  const mcap = g.marketCap ?? 0;
  const age = g.ageHours;
  const rush = row.volToLiq1h ?? 0;
  const bs = row.buySell1h ?? 0.5;
  const bs5 = row.buySell5m ?? bs;

  const add = (
    pattern: ProfitPattern,
    strength: number,
    ok: boolean,
  ) => {
    if (!ok || strength < 35) return;
    hits.push({
      pattern,
      label: PATTERN_LABELS[pattern],
      strength: Math.min(100, Math.round(strength)),
      evidenceIds: evidenceIds.slice(0, 4),
    });
  };

  add(
    "MOMENTUM_IGNITION",
    40 + ch1 * 1.2 + (bs - 0.5) * 60 + (ch5 > 3 ? 12 : 0),
    ch1 >= 7 && bs >= 0.54 && liq >= 8_000,
  );

  add(
    "VOLUME_LIQUIDITY_RUSH",
    35 + rush * 40 + factors.flow * 0.25,
    rush >= 0.4 && liq >= 10_000,
  );

  add(
    "BUY_PRESSURE_SURGE",
    30 + bs * 70 + (bs5 > bs ? 10 : 0),
    bs >= 0.62,
  );

  add(
    "MEAN_REVERSION_SCAVENGE",
    45 + Math.min(30, Math.abs(ch1)) + (liq > 40_000 ? 12 : 0),
    ch1 <= -12 && liq >= 20_000 && rush > 0.15 && bs >= 0.45,
  );

  add(
    "FRESH_PAIR_DISCOVERY",
    50 + (age != null && age < 6 ? 20 : 0) + factors.novelty * 0.2,
    age != null && age < 18 && liq >= 10_000 && rush > 0.2,
  );

  add(
    "SMALL_CAP_EXPANSION",
    40 + (ch24 > 0 ? Math.min(25, ch24 * 0.4) : 0) + factors.convexity * 0.2,
    mcap > 0 &&
      mcap < 20_000_000 &&
      ch24 >= 5 &&
      vol24 >= 40_000 &&
      liq >= 15_000,
  );

  add(
    "CONTINUATION_TREND",
    38 + Math.min(20, ch24 * 0.25) + Math.min(15, ch1) + (bs - 0.5) * 40,
    ch1 >= 3 && ch24 >= 8 && ch6 >= 4 && bs >= 0.52 && liq >= 20_000,
  );

  add(
    "ACCELERATION_STACK",
    45 +
      (row.priceAccel && row.priceAccel > 0 ? 15 : 0) +
      (row.volumeAccel && row.volumeAccel > 1.2 ? 15 : 0) +
      factors.momentum * 0.15,
    (row.priceAccel ?? 0) > 0.8 &&
      (row.volumeAccel ?? 0) > 1.15 &&
      bs5 >= 0.55 &&
      liq >= 12_000,
  );

  add(
    "RELATIVE_STRENGTH_LEADER",
    40 + factors.relativeStrength * 0.45 + factors.flow * 0.15,
    factors.relativeStrength >= 78 && factors.flow >= 50 && liq >= 15_000,
  );

  add(
    "LIQUIDITY_EXPANSION",
    42 + factors.liquidity * 0.25 + (rush > 0.25 ? 12 : 0),
    liq >= 60_000 && rush >= 0.25 && ch1 > 0 && bs >= 0.52,
  );

  add(
    "EXHAUSTION_FADE",
    40 + Math.min(35, ch1 * 0.5) + factors.chaseRisk * 0.25,
    ch1 >= 28 && (bs5 < 0.48 || (row.priceAccel ?? 1) < 0) && liq >= 15_000,
  );

  return hits.sort((a, b) => b.strength - a.strength);
}

export function confluenceScore(hits: PatternHit[], factors: FactorScores) {
  if (!hits.length) return 0;
  const top = hits.slice(0, 3);
  const patternPart = top.reduce((s, h) => s + h.strength, 0) / top.length;
  const align =
    (factors.momentum + factors.flow + factors.pressure + factors.liquidity) /
    4;
  const conflict = factors.chaseRisk * 0.35;
  return Math.max(0, Math.min(100, patternPart * 0.55 + align * 0.45 - conflict));
}