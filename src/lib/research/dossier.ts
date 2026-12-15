import { createHash } from "crypto";
import type { EnrichedMarket } from "./enrich";
import type {
  FactorScores,
  PatternHit,
  ResearchOpportunity,
} from "./types";
import { clamp } from "./math";

export type EdgeAttribution = {
  factor: string;
  share: number;
  contribution: number;
};

export type ScenarioBand = {
  name: "bull" | "base" | "bear";
  movePct: number;
  probability: number;
  note: string;
};

export type EnterpriseDossier = {
  /** Compact fingerprint of the opportunity state — novel “Profit DNA” */
  profitDna: string;
  /** How unique this confluence is in the scanned universe (0–100) */
  signalScarcity: number;
  /** Estimated minutes until edge decays below actionable */
  alphaHalfLifeMin: number;
  /** Multi-channel / multi-pattern triangulation 0–100 */
  triangulation: number;
  /** Approx % adverse move from sizing into thin LP */
  liquidityElasticityPct: number;
  edgeAttribution: EdgeAttribution[];
  scenarios: ScenarioBand[];
  institutionalMemo: string;
  auditTrail: string[];
};

const FACTOR_WEIGHTS: Record<keyof FactorScores, number> = {
  momentum: 0.18,
  flow: 0.18,
  pressure: 0.16,
  liquidity: 0.14,
  relativeStrength: 0.1,
  convexity: 0.08,
  novelty: 0.05,
  dataQuality: 0.06,
  chaseRisk: -0.12,
};

export function buildProfitDna(
  mint: string,
  factors: FactorScores,
  patterns: string[],
): string {
  const payload = [
    mint.slice(0, 8),
    ...Object.entries(factors).map(
      ([k, v]) => `${k[0]}${Math.round(Number(v) / 5)}`,
    ),
    patterns.slice(0, 3).join(""),
  ].join("|");
  return createHash("sha256").update(payload).digest("hex").slice(0, 12).toUpperCase();
}

export function edgeAttribution(factors: FactorScores): EdgeAttribution[] {
  const raw = (Object.keys(FACTOR_WEIGHTS) as (keyof FactorScores)[]).map(
    (factor) => {
      const w = FACTOR_WEIGHTS[factor];
      const v = factors[factor];
      const contribution =
        w < 0 ? Math.abs(w) * (100 - v) * 0.01 * 100 : w * v;
      return { factor, contribution };
    },
  );
  const sum = raw.reduce((s, r) => s + Math.max(0, r.contribution), 0) || 1;
  return raw
    .map((r) => ({
      factor: r.factor,
      contribution: Math.round(r.contribution * 10) / 10,
      share: Math.round((Math.max(0, r.contribution) / sum) * 1000) / 10,
    }))
    .sort((a, b) => b.share - a.share);
}

export function estimateAlphaHalfLife(
  row: EnrichedMarket,
  hits: PatternHit[],
  style: string,
): number {
  let mins = style === "scalp" ? 45 : style === "hold" ? 720 : 180;
  const rush = row.volToLiq1h ?? 0;
  if (rush > 1) mins *= 0.55;
  else if (rush > 0.5) mins *= 0.75;
  if (hits.some((h) => h.pattern === "ACCELERATION_STACK")) mins *= 0.7;
  if (hits.some((h) => h.pattern === "FRESH_PAIR_DISCOVERY")) mins *= 0.6;
  if (hits.some((h) => h.pattern === "CONTINUATION_TREND")) mins *= 1.35;
  if ((row.gem.change1h ?? 0) > 30) mins *= 0.5;
  return Math.round(clamp(mins, 8, 2880));
}

export function liquidityElasticityPct(
  liq: number | null,
  sizeSol = 0.1,
  solUsd?: number | null,
) {
  if (!liq || liq <= 0) return 12;
  // Live SOL/USD only — refuse invented FX for impact estimate
  if (!(solUsd != null && solUsd > 0)) return 12;
  const sizeUsd = sizeSol * solUsd;
  return Math.round(clamp((sizeUsd / liq) * 100 * 2.2, 0.2, 25) * 10) / 10;
}

export function buildScenarios(
  expectedMove: number,
  confidence: number,
  chaseRisk: number,
): ScenarioBand[] {
  const conf = confidence / 100;
  const chase = chaseRisk / 100;
  const bands: ScenarioBand[] = [
    {
      name: "bull",
      movePct: Math.round(expectedMove * (1.35 + conf * 0.4) * 10) / 10,
      probability: Math.round((0.22 + conf * 0.28 - chase * 0.1) * 100),
      note: "Continuation with flow intact",
    },
    {
      name: "base",
      movePct: Math.round(expectedMove * 10) / 10,
      probability: Math.round((0.38 + conf * 0.1) * 100),
      note: "Partial capture of modeled band",
    },
    {
      name: "bear",
      movePct: Math.round(-expectedMove * (0.7 + chase * 0.6) * 10) / 10,
      probability: Math.round((0.2 + chase * 0.25) * 100),
      note: "Invalidation / slippage path",
    },
  ];
  return bands.map((s) => ({
    ...s,
    probability: clamp(s.probability, 8, 55),
  }));
}

export function triangulationScore(
  hits: PatternHit[],
  dataQuality: number,
  hasPair: boolean,
): number {
  const patternDiv = Math.min(hits.length, 4) / 4;
  const strength =
    hits.slice(0, 3).reduce((s, h) => s + h.strength, 0) /
    Math.max(hits.slice(0, 3).length, 1);
  return clamp(
    patternDiv * 40 +
      (strength / 100) * 35 +
      (dataQuality / 100) * 15 +
      (hasPair ? 10 : 0),
  );
}

export function signalScarcity(
  hits: PatternHit[],
  universePatternFreq: Map<string, number>,
  universeSize: number,
): number {
  if (!hits.length || universeSize <= 1) return 50;
  const freqs = hits.map(
    (h) => (universePatternFreq.get(h.pattern) || 1) / universeSize,
  );
  const rarity = 1 - freqs.reduce((a, b) => a + b, 0) / freqs.length;
  const stackBonus = hits.length >= 3 ? 15 : hits.length >= 2 ? 8 : 0;
  return clamp(rarity * 85 + stackBonus);
}

export function buildEnterpriseDossier(args: {
  row: EnrichedMarket;
  factors: FactorScores;
  hits: PatternHit[];
  opportunity: Pick<
    ResearchOpportunity,
    | "mint"
    | "symbol"
    | "expectedMovePct"
    | "confidence"
    | "style"
    | "profitScore"
    | "riskAdjustedEdge"
    | "action"
    | "confluence"
  >;
  universePatternFreq: Map<string, number>;
  universeSize: number;
  channels: string[];
  /** Live SOL/USD for elasticity; omit → conservative high elasticity */
  solUsd?: number | null;
}): EnterpriseDossier {
  const { row, factors, hits, opportunity } = args;
  const profitDna = buildProfitDna(
    opportunity.mint,
    factors,
    hits.map((h) => h.pattern),
  );
  const attr = edgeAttribution(factors);
  const alphaHalfLifeMin = estimateAlphaHalfLife(
    row,
    hits,
    opportunity.style,
  );
  const triangulation = triangulationScore(
    hits,
    factors.dataQuality,
    Boolean(row.pair),
  );
  const scarcity = signalScarcity(
    hits,
    args.universePatternFreq,
    args.universeSize,
  );
  const elasticity = liquidityElasticityPct(
    row.gem.liquidityUsd,
    0.1,
    args.solUsd,
  );
  const scenarios = buildScenarios(
    opportunity.expectedMovePct,
    opportunity.confidence,
    factors.chaseRisk,
  );

  const auditTrail = [
    `DISCOVER channels=${args.channels.slice(0, 4).join(",") || "radar"}`,
    `ENRICH micro=${row.pair ? "dex-pair" : "sparse"}`,
    `FACTORIZE mom=${Math.round(factors.momentum)} flow=${Math.round(factors.flow)} press=${Math.round(factors.pressure)}`,
    `PATTERN ${hits
      .slice(0, 3)
      .map((h) => `${h.pattern}:${h.strength}`)
      .join("|") || "none"}`,
    `SCORE profit=${opportunity.profitScore} ra=${opportunity.riskAdjustedEdge} conf=${opportunity.confidence}`,
    `GATE action=${opportunity.action} confluence=${opportunity.confluence}`,
    `DNA ${profitDna} scarcity=${Math.round(scarcity)} halfLife=${alphaHalfLifeMin}m`,
  ];

  const topAttr = attr
    .slice(0, 3)
    .map((a) => `${a.factor} ${a.share}%`)
    .join(", ");

  const institutionalMemo = [
    `CRAB ENTERPRISE DOSSIER · ${opportunity.symbol}`,
    `Action ${opportunity.action} · Style ${opportunity.style} · DNA ${profitDna}.`,
    `Edge attribution led by ${topAttr}.`,
    `Alpha half-life ≈ ${alphaHalfLifeMin}m · triangulation ${Math.round(triangulation)} · scarcity ${Math.round(scarcity)}.`,
    `Liquidity elasticity ≈ ${elasticity}% adverse on desk size — size accordingly.`,
    `Scenarios BULL ${scenarios[0].movePct}% (p≈${scenarios[0].probability}%) / BASE ${scenarios[1].movePct}% / BEAR ${scenarios[2].movePct}%.`,
    `This memo is research tooling, not a guarantee of profit.`,
  ].join(" ");

  return {
    profitDna,
    signalScarcity: Math.round(scarcity),
    alphaHalfLifeMin,
    triangulation: Math.round(triangulation),
    liquidityElasticityPct: elasticity,
    edgeAttribution: attr,
    scenarios,
    institutionalMemo,
    auditTrail,
  };
}