import { fetchMintPriceUsd, fetchOnchainToken } from "@/lib/cg-client";
import { fetchTokenPairs } from "@/lib/dexscreener";

const cache = new Map<string, { at: number; price: number }>();
const TTL_MS = 4_000;

/**
 * Live mark for scalp exits — CoinGecko primary, DexScreener backup.
 */
export async function markPriceUsd(
  mint: string,
  fallback = 0,
): Promise<number> {
  const hit = cache.get(mint);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.price;

  try {
    const cg = await fetchMintPriceUsd(mint);
    if (cg != null && cg > 0) {
      cache.set(mint, { at: Date.now(), price: cg });
      return cg;
    }
  } catch {
    /* next */
  }

  try {
    const tok = await fetchOnchainToken(mint);
    if (tok?.priceUsd != null && tok.priceUsd > 0) {
      cache.set(mint, { at: Date.now(), price: tok.priceUsd });
      return tok.priceUsd;
    }
  } catch {
    /* next */
  }

  try {
    const pairs = await fetchTokenPairs(mint);
    const best = [...pairs].sort(
      (a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0),
    )[0];
    const price = best?.priceUsd ? Number(best.priceUsd) : NaN;
    if (price > 0 && Number.isFinite(price)) {
      cache.set(mint, { at: Date.now(), price });
      return price;
    }
  } catch {
    /* fallback */
  }
  return fallback > 0 ? fallback : 0;
}
