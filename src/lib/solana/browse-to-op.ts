import type { ResearchOpportunity } from "@/lib/research/types";
import type { SolanaBrowseToken } from "./browse";

/** Lightweight opportunity stub so All-browser rows can drive the desk UI. */
export function browseTokenToOpportunity(
  t: SolanaBrowseToken,
): ResearchOpportunity {
  return {
    id: t.mint,
    mint: t.mint,
    symbol: t.symbol,
    name: t.name,
    priceUsd: t.priceUsd,
    change5m: t.change5m,
    change1h: t.change1h,
    change6h: null,
    change24h: t.change24h,
    volume5m: null,
    volume1h: t.volume1h,
    volume24h: t.volume24h,
    liquidityUsd: t.liquidityUsd,
    marketCap: t.marketCap,
    ageHours: t.ageHours,
    buySell5m: null,
    buySell1h: t.pressure1h,
    txnIntensity1h: t.txns1h,
    volToLiq1h:
      t.liquidityUsd && t.volume1h && t.liquidityUsd > 0
        ? t.volume1h / t.liquidityUsd
        : null,
    profitScore: 0,
    confidence: 0,
    expectedMovePct: 0,
    riskAdjustedEdge: 0,
    sizeHintPct: 2,
    action: "WATCH",
    style: "scalp",
    patterns: [],
    patternHits: [],
    factors: {
      momentum: 50,
      flow: 50,
      pressure: Math.round((t.pressure1h ?? 0.5) * 100),
      liquidity: 50,
      relativeStrength: 50,
      convexity: 50,
      novelty: 50,
      dataQuality: 40,
      chaseRisk: 40,
    },
    evidence: [],
    confluence: 0,
    rankReason: "Solana browse",
    headline: `${t.symbol} · Solana tape`,
    profitThesis: "Selected from Solana-wide browser — run Hunt for full edge.",
    setup: "Watch tape; arm only after Hunt/Research enrich.",
    invalidation: "Liquidity collapse or veto on enrich.",
    takeProfitPlan: "—",
    risks: ["Browse-only — not fully scored"],
    expectedHorizon: "scalp",
    coingeckoUrl: "",
    dexUrl: t.dexUrl,
    source: "dex-browse",
    intel: {
      marketCapUsd: t.marketCap,
      fdvUsd: null,
      priceUsd: t.priceUsd,
      liquidityUsd: t.liquidityUsd,
      volume5mUsd: null,
      volume1hUsd: t.volume1h,
      volume24hUsd: t.volume24h,
      change5mPct: null,
      change1hPct: t.change1h,
      change6hPct: null,
      change24hPct: t.change24h,
      buyPressure5m: null,
      buyPressure1h: t.pressure1h,
      ageHours: t.ageHours,
      holdersSampled: 0,
      holdersEstimate: null,
      holdersNote: "Run Hunt/Research to load holder census",
      top10Pct: null,
      top1Pct: null,
      avgHoldHoursEstimate:
        t.marketCap != null &&
        t.volume1h != null &&
        t.volume1h > 0
          ? Math.round(
              Math.min(720, Math.max(0.05, t.marketCap / t.volume1h)) * 100,
            ) / 100
          : null,
      avgHoldNote:
        t.marketCap && t.volume1h
          ? "MC ÷ 1h volume (inventory turn proxy)"
          : "Need MC + 1h volume",
      turnover1h:
        t.marketCap != null && t.volume1h != null && t.marketCap > 0
          ? Math.round((t.volume1h / t.marketCap) * 10000) / 10000
          : null,
      volToLiq1h:
        t.liquidityUsd && t.volume1h && t.liquidityUsd > 0
          ? t.volume1h / t.liquidityUsd
          : null,
      impact01SolPct: null,
      impact1SolPct: null,
      poolCount: null,
      safetyScore: null,
      execQuality: null,
      mintRenounced: null,
      freezeRenounced: null,
      lpInTopHolders: null,
      supplyUi: null,
      veto: false,
      flags: [],
    },
  };
}
