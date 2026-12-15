import type { EnrichedMarket } from "./enrich";
import type {
  EvidenceItem,
  FactorScores,
  PatternHit,
  ProfitStyle,
} from "./types";
import { PATTERN_LABELS } from "./patterns";

export function buildDeepThesis(
  row: EnrichedMarket,
  hits: PatternHit[],
  factors: FactorScores,
  evidence: EvidenceItem[],
  style: ProfitStyle,
  scores: {
    expectedMovePct: number;
    riskAdjustedEdge: number;
    sizeHintPct: number;
  },
): {
  headline: string;
  profitThesis: string;
  setup: string;
  invalidation: string;
  takeProfitPlan: string;
  risks: string[];
  expectedHorizon: string;
  rankReason: string;
} {
  const g = row.gem;
  const top = hits[0];
  const headline = top
    ? `${g.symbol}: ${top.label.toLowerCase()}`
    : `${g.symbol}: insufficient edge`;

  const bull = evidence
    .filter((e) => e.polarity === "bull")
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 3)
    .map((e) => e.claim);
  const bear = evidence
    .filter((e) => e.polarity === "bear")
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 2)
    .map((e) => e.claim);

  const patternLine = hits.length
    ? `Confluence: ${hits
        .slice(0, 3)
        .map((h) => `${PATTERN_LABELS[h.pattern]} (${h.strength})`)
        .join("; ")}.`
    : "No high-confidence pattern stack.";

  const profitThesis = [
    patternLine,
    `Factor stack — momentum ${Math.round(factors.momentum)}, flow ${Math.round(factors.flow)}, pressure ${Math.round(factors.pressure)}, liquidity ${Math.round(factors.liquidity)}, RS ${Math.round(factors.relativeStrength)}.`,
    `Risk-adjusted edge ${scores.riskAdjustedEdge}/100 with ~${scores.expectedMovePct}% magnitude band (model estimate, not a promise).`,
    bull.length ? `Supporting: ${bull.join(" ")}` : null,
    bear.length ? `Counter: ${bear.join(" ")}` : null,
  ]
    .filter(Boolean)
    .join(" ");

  const isFade = hits.some((h) => h.pattern === "EXHAUSTION_FADE");

  const setup = isFade
    ? `Fade extension: wait for 5m buy-pressure stall; scalp short-bias / tight long exit only. Size ≤${scores.sizeHintPct}% of risk budget.`
    : style === "scalp"
      ? `Scalp long: enter on pressure confirmation; initial size ~${scores.sizeHintPct}% risk budget; trail hard if 5m flow flips.`
      : style === "hold"
        ? `Hold: scale on constructive dips while expansion/continuation patterns remain; size ~${scores.sizeHintPct}% risk budget.`
        : `Swing: wait for pullback into demand with buy-side still ≥50%; size ~${scores.sizeHintPct}% risk budget.`;

  const invalidation = isFade
    ? "Abort fade if 5m buy-pressure re-accelerates and volume accel stays >1.2×."
    : style === "scalp"
      ? "Kill if 1h buy-pressure flips sell-dominant, vol/LP collapses >40%, or LP drains >25%."
      : "Invalidate on thesis break: RS loss vs universe, LP collapse, or continuation pattern failure.";

  const takeProfitPlan =
    style === "scalp"
      ? `Scale out into +${Math.max(3, Math.round(scores.expectedMovePct * 0.5))}–${Math.max(6, Math.round(scores.expectedMovePct))}% if tape holds; flatten on stall.`
      : `Trail partials at ~${Math.round(scores.expectedMovePct)}% and hold runner while 6h/24h structure intact.`;

  const risks = [
    ...bear,
    ...g.flags.slice(0, 2),
    factors.chaseRisk >= 55 ? "Chase / late-entry risk elevated." : null,
    (g.liquidityUsd ?? 0) < 25_000
      ? "Execution risk: thin LP may consume modeled edge."
      : null,
    "Model estimates are not guarantees — markets can gap through invalidation.",
  ].filter((x): x is string => Boolean(x));

  const expectedHorizon =
    style === "scalp"
      ? "5m–4h"
      : style === "hold"
        ? "4h–3d"
        : "1h–24h";

  const rankReason = top
    ? `Ranked by risk-adjusted edge; lead pattern ${top.label} @ ${top.strength}, confluence-driven.`
    : "Ranked low — weak pattern confluence.";

  return {
    headline,
    profitThesis,
    setup,
    invalidation,
    takeProfitPlan,
    risks: [...new Set(risks)].slice(0, 6),
    expectedHorizon,
    rankReason,
  };
}