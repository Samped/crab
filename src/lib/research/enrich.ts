import { fetchOnchainToken } from "@/lib/cg-client";
import { fetchTokenPairs, type DexPair } from "@/lib/dexscreener";
import type { GemCard } from "@/lib/radar/types";
import { buyRatio } from "./math";

export type EnrichedMarket = {
  gem: GemCard;
  pair?: DexPair;
  change5m: number | null;
  change6h: number | null;
  volume5m: number | null;
  buySell5m: number | null;
  buySell1h: number | null;
  txnIntensity1h: number | null;
  volToLiq1h: number | null;
  volToLiq5m: number | null;
  priceAccel: number | null;
  volumeAccel: number | null;
};

function pickBestPair(pairs: DexPair[]): DexPair | undefined {
  return [...pairs].sort(
    (a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0),
  )[0];
}

export function enrichFromPair(gem: GemCard, pair?: DexPair): EnrichedMarket {
  const change5m = pair?.priceChange?.m5 ?? null;
  const change6h = pair?.priceChange?.h6 ?? null;
  const volume5m = pair?.volume?.m5 ?? null;
  const buySell5m = buyRatio(pair?.txns?.m5?.buys, pair?.txns?.m5?.sells);
  const buySell1h =
    buyRatio(pair?.txns?.h1?.buys, pair?.txns?.h1?.sells) ?? gem.buySell1h;
  const txn1 =
    (pair?.txns?.h1?.buys ?? 0) + (pair?.txns?.h1?.sells ?? 0) || null;
  const liq = pair?.liquidity?.usd ?? gem.liquidityUsd ?? 0;
  const vol1 = pair?.volume?.h1 ?? gem.volume1h ?? 0;
  const vol5 = volume5m ?? 0;

  const change1h = pair?.priceChange?.h1 ?? gem.change1h;
  const change24h = pair?.priceChange?.h24 ?? gem.change24h;

  const priceAccel =
    change5m != null && change1h != null
      ? change5m - change1h / 12
      : null;
  const volumeAccel =
    volume5m != null && vol1 > 0 ? volume5m / Math.max(vol1 / 12, 1) : null;

  return {
    gem: {
      ...gem,
      change1h: change1h ?? gem.change1h,
      change24h: change24h ?? gem.change24h,
      volume1h: pair?.volume?.h1 ?? gem.volume1h,
      volume24h: pair?.volume?.h24 ?? gem.volume24h,
      liquidityUsd: liq || gem.liquidityUsd,
      marketCap: pair?.marketCap ?? pair?.fdv ?? gem.marketCap,
      buySell1h,
      dexUrl: pair?.url ?? gem.dexUrl,
      priceUsd: pair?.priceUsd ? Number(pair.priceUsd) : gem.priceUsd,
    },
    pair,
    change5m,
    change6h,
    volume5m,
    buySell5m,
    buySell1h,
    txnIntensity1h: txn1,
    volToLiq1h: liq > 0 ? vol1 / liq : null,
    volToLiq5m: liq > 0 ? vol5 / liq : null,
    priceAccel,
    volumeAccel,
  };
}

/** Deep-enrich top candidates with Dex pair microstructure (m5/h6/txns). */
export async function enrichUniverse(
  gems: GemCard[],
  limit = 18,
): Promise<EnrichedMarket[]> {
  const head = gems.filter((g) => g.mint).slice(0, limit);
  const rest = gems.filter((g) => g.mint).slice(limit);

  const enriched = await Promise.all(
    head.map(async (gem) => {
      try {
        const [cgTok, pairs] = await Promise.all([
          fetchOnchainToken(gem.mint!).catch(() => null),
          fetchTokenPairs(gem.mint!).catch(() => [] as DexPair[]),
        ]);
        const base = enrichFromPair(gem, pickBestPair(pairs));
        if (!cgTok) return base;
        // CoinGecko onchain wins for spot / MC. Keep pair LP (total_reserve is inflated).
        return {
          ...base,
          gem: {
            ...base.gem,
            priceUsd: cgTok.priceUsd ?? base.gem.priceUsd,
            volume24h: cgTok.volume24hUsd ?? base.gem.volume24h,
            marketCap: cgTok.marketCapUsd ?? cgTok.fdvUsd ?? base.gem.marketCap,
          },
        };
      } catch {
        return enrichFromPair(gem);
      }
    }),
  );

  return [...enriched, ...rest.map((g) => enrichFromPair(g))];
}