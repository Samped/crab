import type { EnrichedMarket } from "./enrich";
import type {
  FactorScores,
  PatternHit,
  ProfitAction,
  ProfitStyle,
} from "./types";
import { clamp } from "./math";
import type { MarketRegime } from "./types";

export function pickStyle(
  hits: PatternHit[],
  factors: FactorScores,
): ProfitStyle {
  const names = new Set(hits.map((h) => h.pattern));
  if (names.has("EXHAUSTION_FADE")) return "scalp";
  if (
    names.has("MOMENTUM_IGNITION") ||
    names.has("ACCELERATION_STACK") ||
    names.has("VOLUME_LIQUIDITY_RUSH")
  ) {
    return "scalp";
  }
  if (
    names.has("SMALL_CAP_EXPANSION") ||
    names.has("CONTINUATION_TREND") ||
    names.has("LIQUIDITY_EXPANSION")
  ) {
    return factors.chaseRisk > 60 ? "swing" : "hold";
  }
  if (names.has("MEAN_REVERSION_SCAVENGE")) return "scalp";
  if (factors.momentum > 65 && factors.flow > 60) return "scalp";
  return "swing";
}

export function scoreOpportunity(
  row: EnrichedMarket,
  factors: FactorScores,
  hits: PatternHit[],
  confluence: number,
  regime: MarketRegime,
): {
  profitScore: number;
  confidence: number;
  expectedMovePct: number;
  riskAdjustedEdge: number;
  sizeHintPct: number;
  action: ProfitAction;
} {
  const liq = row.gem.liquidityUsd ?? 0;
  const ch1 = row.gem.change1h ?? 0;

  // Expected gross edge proxy from factors + patterns
  const patternBoost = hits.slice(0, 3).reduce((s, h) => s + h.strength, 0) / 3 || 0;
  const gross =
    factors.momentum * 0.22 +
    factors.flow * 0.22 +
    factors.pressure * 0.18 +
    factors.convexity * 0.1 +
    factors.relativeStrength * 0.1 +
    patternBoost * 0.18;

  // Costs / haircuts
  const slipHaircut =
    liq >= 100_000 ? 4 : liq >= 40_000 ? 8 : liq >= 15_000 ? 14 : 28;
  const chaseHaircut = factors.chaseRisk * 0.2;
  const dataHaircut = (100 - factors.dataQuality) * 0.12;
  const regimeHaircut =
    regime === "ILLIQUID_CHOP"
      ? 12
      : regime === "RISK_ON_MOMENTUM"
        ? -4
        : 0;

  const riskAdjustedEdge = clamp(
    gross - slipHaircut - chaseHaircut - dataHaircut - regimeHaircut,
  );

  const profitScore = clamp(
    riskAdjustedEdge * 0.7 + confluence * 0.3 - (hits.length === 0 ? 18 : 0),
  );

  const confidence = clamp(
    factors.dataQuality * 0.35 +
      confluence * 0.25 +
      Math.min(hits.length, 4) * 8 +
      (row.pair ? 8 : 0) +
      (factors.liquidity > 55 ? 8 : 0) -
      (factors.chaseRisk > 65 ? 12 : 0),
  );

  // Expected move magnitude (heuristic band)
  const expectedMovePct = clamp(
    Math.abs(ch1) * 0.35 +
      factors.flow * 0.06 +
      (hits.some((h) => h.pattern === "VOLUME_LIQUIDITY_RUSH") ? 4 : 0) +
      (hits.some((h) => h.pattern === "ACCELERATION_STACK") ? 3 : 0),
    1,
    35,
  );

  // Kelly-lite size hint as % of risk budget
  const edgeFrac = (riskAdjustedEdge - 45) / 100;
  const sizeHintPct = clamp(
    Math.max(0, edgeFrac) * (confidence / 100) * 18,
    0.5,
    12,
  );

  let action: ProfitAction = "WATCH";
  if (
    hits.length >= 2 &&
    profitScore >= 66 &&
    confidence >= 58 &&
    liq >= 12_000 &&
    confluence >= 55 &&
    factors.chaseRisk < 78
  ) {
    action = "ENTER";
  } else if (
    hits.length === 0 ||
    profitScore < 40 ||
    liq < 7_000 ||
    confidence < 35 ||
    (factors.chaseRisk > 80 && profitScore < 70)
  ) {
    action = "AVOID";
  }

  // Exhaustion fade is short-biased scalp — still ENTER if strong, tagged in style/setup
  if (
    hits[0]?.pattern === "EXHAUSTION_FADE" &&
    profitScore >= 60 &&
    confidence >= 55 &&
    liq >= 15_000
  ) {
    action = "ENTER";
  }

  return {
    profitScore: Math.round(profitScore),
    confidence: Math.round(confidence),
    expectedMovePct: Math.round(expectedMovePct * 10) / 10,
    riskAdjustedEdge: Math.round(riskAdjustedEdge),
    sizeHintPct: Math.round(sizeHintPct * 10) / 10,
    action,
  };
}