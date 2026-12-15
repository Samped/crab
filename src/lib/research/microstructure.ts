import { fetchOnchainPools, pickStableQuotePool } from "@/lib/cg-client";
import { fetchTokenPairs, type DexPair } from "@/lib/dexscreener";
import { getJupiterQuote, lamportsFromSol, SOL_MINT } from "@/lib/jupiter";
import { STABLE_MINTS, WSOL_MINT } from "@/lib/solana/known-mints";
import { clamp } from "./math";

export type MicrostructureDeep = {
  poolCount: number;
  totalLiquidityUsd: number;
  primaryLiquidityUsd: number;
  liquiditySharePrimary: number;
  dexIds: string[];
  /** Price impact % buying with 0.1 SOL */
  impact01SolPct: number | null;
  /** Price impact % buying with 1 SOL */
  impact1SolPct: number | null;
  /** Executable quality 0–100 */
  execQuality: number;
  flags: string[];
  summary: string;
  pairAddresses: string[];
};

const cache = new Map<string, { at: number; value: MicrostructureDeep }>();
const TTL = 60_000;

async function jupImpactPct(mint: string, sol: number): Promise<number | null> {
  try {
    const q = await getJupiterQuote({
      inputMint: SOL_MINT,
      outputMint: mint,
      amount: lamportsFromSol(sol),
      slippageBps: 100,
    });
    const raw = q.raw as { priceImpactPct?: string | number };
    const p = Number(raw?.priceImpactPct);
    return Number.isFinite(p) ? Math.abs(p) : null;
  } catch {
    return null;
  }
}

/**
 * Multi-pool + Jupiter execution reality.
 * Liquidity map: CoinGecko onchain primary, DexScreener backup.
 */
export async function analyzeMicrostructure(
  mint: string,
  knownPair?: DexPair,
): Promise<MicrostructureDeep> {
  const hit = cache.get(mint);
  if (hit && Date.now() - hit.at < TTL) return hit.value;

  let poolCount = 0;
  let totalLiquidityUsd = 0;
  let primaryLiquidityUsd = 0;
  let dexIds: string[] = [];
  let pairAddresses: string[] = [];

  try {
    const pools = await fetchOnchainPools(mint);
    if (pools.length) {
      // Prefer mint/stable pools so WSOL isn't dominated by junk MONERO/SOL rows.
      const stableOnly = pools.filter(
        (p) =>
          ((p.baseTokenAddress || "") === mint &&
            STABLE_MINTS.has(p.quoteTokenAddress || "")) ||
          ((p.quoteTokenAddress || "") === mint &&
            STABLE_MINTS.has(p.baseTokenAddress || "")),
      );
      const use =
        mint === WSOL_MINT || stableOnly.length > 0 ? stableOnly : pools;
      const sorted = [...(use.length ? use : pools)].sort(
        (a, b) => b.reserveUsd - a.reserveUsd,
      );
      const primary =
        pickStableQuotePool(mint, pools, STABLE_MINTS) || sorted[0];
      poolCount = sorted.length;
      totalLiquidityUsd = sorted.reduce((s, p) => s + (p.reserveUsd || 0), 0);
      primaryLiquidityUsd = primary?.reserveUsd || sorted[0]?.reserveUsd || 0;
      dexIds = [
        ...new Set(sorted.map((p) => p.dexId).filter(Boolean) as string[]),
      ];
      pairAddresses = sorted.map((p) => p.address).filter(Boolean).slice(0, 8);
    }
  } catch {
    /* dex fallback */
  }

  if (poolCount === 0) {
    let pairs: DexPair[] = [];
    try {
      pairs = await fetchTokenPairs(mint);
    } catch {
      pairs = knownPair ? [knownPair] : [];
    }
    if (!pairs.length && knownPair) pairs = [knownPair];

    const solPairs = pairs
      .filter((p) => p.chainId === "solana")
      .sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));

    poolCount = solPairs.length;
    totalLiquidityUsd = solPairs.reduce(
      (s, p) => s + (p.liquidity?.usd || 0),
      0,
    );
    primaryLiquidityUsd = solPairs[0]?.liquidity?.usd || 0;
    dexIds = [...new Set(solPairs.map((p) => p.dexId).filter(Boolean))];
    pairAddresses = solPairs
      .map((p) => p.pairAddress)
      .filter(Boolean)
      .slice(0, 8);
  }

  const liquiditySharePrimary =
    totalLiquidityUsd > 0 ? primaryLiquidityUsd / totalLiquidityUsd : 1;

  const [impact01SolPct, impact1SolPct] = await Promise.all([
    jupImpactPct(mint, 0.1),
    jupImpactPct(mint, 1),
  ]);

  const flags: string[] = [];
  if (poolCount <= 1) flags.push("single_pool");
  if (liquiditySharePrimary >= 0.92 && poolCount > 1) {
    flags.push("liquidity_fragment_risk");
  }
  if (impact1SolPct != null && impact1SolPct >= 8) flags.push("high_impact_1sol");
  if (impact01SolPct != null && impact01SolPct >= 3) flags.push("high_impact_01sol");
  if (totalLiquidityUsd > 0 && totalLiquidityUsd < 12_000) {
    flags.push("thin_aggregate_lp");
  }

  let execQuality = 50;
  if (totalLiquidityUsd >= 80_000) execQuality += 18;
  else if (totalLiquidityUsd >= 30_000) execQuality += 10;
  else if (totalLiquidityUsd < 12_000) execQuality -= 18;

  if (poolCount >= 3) execQuality += 6;
  else if (poolCount === 1) execQuality -= 4;

  if (impact1SolPct != null) {
    if (impact1SolPct < 1) execQuality += 16;
    else if (impact1SolPct < 3) execQuality += 8;
    else if (impact1SolPct < 6) execQuality -= 6;
    else execQuality -= 18;
  } else {
    execQuality -= 5;
    flags.push("jupiter_quote_unavailable");
  }

  if (impact01SolPct != null && impact01SolPct > 2) execQuality -= 8;
  execQuality = clamp(execQuality);

  const summary = [
    `${poolCount} pool${poolCount === 1 ? "" : "s"}`,
    `LP Σ $${Math.round(totalLiquidityUsd).toLocaleString()}`,
    impact1SolPct != null ? `1SOL impact ${impact1SolPct.toFixed(2)}%` : "impact n/a",
    dexIds.slice(0, 3).join("/") || "coingecko-onchain",
  ]
    .filter(Boolean)
    .join(" · ");

  const value: MicrostructureDeep = {
    poolCount,
    totalLiquidityUsd: Math.round(totalLiquidityUsd),
    primaryLiquidityUsd: Math.round(primaryLiquidityUsd),
    liquiditySharePrimary: Math.round(liquiditySharePrimary * 1000) / 1000,
    dexIds,
    impact01SolPct:
      impact01SolPct != null ? Math.round(impact01SolPct * 100) / 100 : null,
    impact1SolPct:
      impact1SolPct != null ? Math.round(impact1SolPct * 100) / 100 : null,
    execQuality: Math.round(execQuality),
    flags,
    summary,
    pairAddresses,
  };
  cache.set(mint, { at: Date.now(), value });
  return value;
}
