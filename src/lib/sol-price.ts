import { fetchSolUsdFromCg, fetchMintPriceUsd } from "@/lib/cg-client";

/** Native wrapped SOL mint on mainnet */
const WSOL_MINT = "So11111111111111111111111111111111111111112";

let cache: { at: number; price: number } | null = null;
const TTL_MS = 30_000;

/**
 * Live SOL/USD — CoinGecko primary (simple/price → onchain WSOL),
 * then Jupiter as execution-venue backup.
 */
export async function fetchSolUsd(): Promise<number | null> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.price;

  let price: number | null = null;
  try {
    price = await fetchSolUsdFromCg();
  } catch {
    price = null;
  }
  if (price == null) {
    try {
      price = await fetchMintPriceUsd(WSOL_MINT);
    } catch {
      price = null;
    }
  }
  if (price == null) {
    try {
      const res = await fetch(
        `https://lite-api.jup.ag/price/v3?ids=${WSOL_MINT}`,
        { headers: { Accept: "application/json" }, cache: "no-store" },
      );
      if (res.ok) {
        const data = (await res.json()) as Record<
          string,
          { usdPrice?: number } | undefined
        >;
        const n = Number(data[WSOL_MINT]?.usdPrice);
        if (n > 0 && Number.isFinite(n)) price = n;
      }
    } catch {
      price = null;
    }
  }

  if (price != null && price > 0) {
    cache = { at: Date.now(), price };
    return price;
  }
  return null;
}

/** Sync peek of last live quote (null if stale/missing). */
export function getCachedSolUsd(): number | null {
  if (!cache || Date.now() - cache.at >= TTL_MS) return null;
  return cache.price;
}
