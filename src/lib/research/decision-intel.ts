import type { EnrichedMarket } from "./enrich";
import type { OnchainSafety } from "./onchain";
import type { MicrostructureDeep } from "./microstructure";

/**
 * Decision surface — everything a human or agent needs beside blindspot edges.
 * Avg hold is an estimate from float turnover (not wallet-level indexing).
 */
export type DecisionIntel = {
  marketCapUsd: number | null;
  fdvUsd: number | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume5mUsd: number | null;
  volume1hUsd: number | null;
  volume24hUsd: number | null;
  change5mPct: number | null;
  change1hPct: number | null;
  change6hPct: number | null;
  change24hPct: number | null;
  buyPressure5m: number | null;
  buyPressure1h: number | null;
  ageHours: number | null;
  /** Non-zero accounts in top-holder sample (RPC largest accounts) */
  holdersSampled: number;
  /** Heuristic total holder estimate from concentration */
  holdersEstimate: number | null;
  holdersNote: string;
  top10Pct: number | null;
  top1Pct: number | null;
  /** Estimated avg inventory hold from mcap÷vol1h (hours) */
  avgHoldHoursEstimate: number | null;
  avgHoldNote: string;
  /** volume1h / marketCap */
  turnover1h: number | null;
  volToLiq1h: number | null;
  impact01SolPct: number | null;
  impact1SolPct: number | null;
  poolCount: number | null;
  safetyScore: number | null;
  execQuality: number | null;
  mintRenounced: boolean | null;
  freezeRenounced: boolean | null;
  lpInTopHolders: boolean | null;
  supplyUi: number | null;
  veto: boolean;
  flags: string[];
};

function round(n: number | null | undefined, d = 2): number | null {
  if (n == null || !Number.isFinite(n)) return null;
  const p = 10 ** d;
  return Math.round(n * p) / p;
}

/**
 * Rough holder count from top-N concentration (power-law style).
 * If top sample holds share s of supply, estimate N ≈ sampleSize / s^k
 */
export function estimateHolderCount(
  sampledNonZero: number,
  topShareOfSupply: number | null,
): number | null {
  if (sampledNonZero <= 0) return null;
  if (topShareOfSupply == null || !(topShareOfSupply > 0)) {
    return sampledNonZero; // lower bound only
  }
  const s = Math.min(0.99, Math.max(0.05, topShareOfSupply));
  const est = Math.round(sampledNonZero / s ** 0.72);
  return Math.max(sampledNonZero, Math.min(2_000_000, est));
}

/**
 * Avg hold hours ≈ circulating value / hourly volume (float turnover).
 * Memes with huge vol print low hours (hot potato); low vol → longer holds.
 */
export function estimateAvgHoldHours(
  marketCapUsd: number | null,
  liquidityUsd: number | null,
  volume1hUsd: number | null,
): { hours: number | null; note: string } {
  const vol = volume1hUsd != null && volume1hUsd > 0 ? volume1hUsd : null;
  if (!vol) {
    return { hours: null, note: "Need 1h volume to estimate hold time" };
  }
  const floatUsd =
    marketCapUsd != null && marketCapUsd > 0
      ? marketCapUsd
      : liquidityUsd != null && liquidityUsd > 0
        ? liquidityUsd * 2.5
        : null;
  if (!floatUsd) {
    return { hours: null, note: "Need MC or liquidity for hold estimate" };
  }
  const hours = floatUsd / vol;
  const capped = Math.min(720, Math.max(0.05, hours));
  const note =
    marketCapUsd != null && marketCapUsd > 0
      ? "MC ÷ 1h volume (inventory turn proxy)"
      : "≈2.5×LP ÷ 1h volume (no MC — rough)";
  return { hours: round(capped, 2), note };
}

export function buildDecisionIntel(args: {
  row: EnrichedMarket;
  onchain: OnchainSafety;
  micro: MicrostructureDeep;
}): DecisionIntel {
  const { row, onchain, micro } = args;
  const g = row.gem;
  const mc = g.marketCap;
  const liq = g.liquidityUsd ?? micro.totalLiquidityUsd;
  const vol1h = g.volume1h ?? row.volume5m;
  const topShare =
    onchain.top10Pct != null ? onchain.top10Pct / 100 : null;

  // Prefer sum of top accounts share if we only sampled largest set
  const holdersSampled = Math.max(0, onchain.holderAccountsSampled);
  const holdersEstimate = estimateHolderCount(
    holdersSampled,
    topShare != null && holdersSampled >= 10 ? Math.min(0.95, topShare * 1.15) : topShare,
  );

  const hold = estimateAvgHoldHours(mc, liq, vol1h);
  const turnover1h =
    mc != null && mc > 0 && vol1h != null && vol1h > 0
      ? round(vol1h / mc, 4)
      : null;

  let holdersNote = "Top token accounts via RPC (not full census)";
  if (holdersEstimate != null && holdersSampled > 0) {
    holdersNote =
      holdersEstimate > holdersSampled
        ? `≥${holdersSampled} in top sample · est. ~${holdersEstimate.toLocaleString()} from concentration`
        : `${holdersSampled} non-zero in largest-account sample`;
  }

  return {
    marketCapUsd: round(mc, 0),
    fdvUsd: round(row.pair?.fdv ?? null, 0),
    priceUsd: round(g.priceUsd, 8),
    liquidityUsd: round(liq, 0),
    volume5mUsd: round(row.volume5m, 0),
    volume1hUsd: round(g.volume1h, 0),
    volume24hUsd: round(g.volume24h, 0),
    change5mPct: round(row.change5m, 2),
    change1hPct: round(g.change1h, 2),
    change6hPct: round(row.change6h, 2),
    change24hPct: round(g.change24h, 2),
    buyPressure5m: round(row.buySell5m, 3),
    buyPressure1h: round(row.buySell1h, 3),
    ageHours: round(g.ageHours, 2),
    holdersSampled,
    holdersEstimate,
    holdersNote,
    top10Pct: onchain.top10Pct,
    top1Pct: onchain.top1Pct,
    avgHoldHoursEstimate: hold.hours,
    avgHoldNote: hold.note,
    turnover1h,
    volToLiq1h: round(row.volToLiq1h, 3),
    impact01SolPct: micro.impact01SolPct,
    impact1SolPct: micro.impact1SolPct,
    poolCount: micro.poolCount,
    safetyScore: onchain.safetyScore,
    execQuality: micro.execQuality,
    mintRenounced: onchain.mintRenounced,
    freezeRenounced: onchain.freezeRenounced,
    lpInTopHolders: onchain.lpInTopHolders,
    supplyUi: onchain.supplyUi != null ? round(onchain.supplyUi, 2) : null,
    veto: onchain.veto,
    flags: [...onchain.flags, ...micro.flags],
  };
}
