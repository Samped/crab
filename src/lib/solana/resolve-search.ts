/**
 * Resolve a user search (mint / symbol / name) into ranked Solana Dex pairs.
 * Used by All browse, Research radar, and Hunt discovery.
 */
import { searchSolanaLongTail, getTokenScore } from "@/lib/coingecko";
import {
  fetchTokenPairs,
  searchSolanaPairs,
  type DexPair,
} from "@/lib/dexscreener";
import {
  WSOL_MINT,
  isBluechipImpersonator,
  looksLikeSpoofDepth,
} from "./known-mints";

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function isCleanPair(p: DexPair): boolean {
  if (p.chainId && p.chainId !== "solana") return false;
  const mint = p.baseToken?.address;
  if (!mint) return false;
  if (
    isBluechipImpersonator(
      p.baseToken?.symbol,
      mint,
      p.baseToken?.name,
    )
  ) {
    return false;
  }
  if (
    looksLikeSpoofDepth({
      liquidityUsd: p.liquidity?.usd,
      marketCap: p.marketCap ?? p.fdv,
    })
  ) {
    return false;
  }
  return true;
}

function relevanceScore(p: DexPair, qRaw: string): number {
  const q = qRaw.trim().toLowerCase();
  const sym = (p.baseToken?.symbol || "").toLowerCase();
  const name = (p.baseToken?.name || "").toLowerCase();
  const mint = (p.baseToken?.address || "").toLowerCase();
  let score = 0;

  if (mint === q) score += 10_000;
  if (sym === q) score += 5_000;
  else if (sym.startsWith(q)) score += 2_500;
  else if (sym.includes(q)) score += 1_200;

  if (name === q) score += 4_000;
  else if (name.startsWith(q)) score += 2_000;
  else if (name.includes(q)) score += 900;

  // Prefer liquid / active among equals
  score += Math.min(400, Math.log10((p.liquidity?.usd || 1) + 10) * 80);
  score += Math.min(300, Math.log10((p.volume?.h24 || 1) + 10) * 50);
  return score;
}

function bestByMint(pairs: DexPair[]): DexPair[] {
  const map = new Map<string, DexPair>();
  for (const p of pairs) {
    if (!isCleanPair(p)) continue;
    const mint = p.baseToken.address;
    const prev = map.get(mint);
    if (
      !prev ||
      (p.liquidity?.usd || 0) > (prev.liquidity?.usd || 0) ||
      (p.volume?.h24 || 0) > (prev.volume?.h24 || 0)
    ) {
      map.set(mint, p);
    }
  }
  return [...map.values()];
}

/**
 * Multi-source Solana token search ranked for the query.
 * Returns unique base mints (best pair each), best matches first.
 */
export async function resolveSolanaSearch(
  query: string,
  opts?: { limit?: number },
): Promise<DexPair[]> {
  const q = query.trim();
  if (!q) return [];
  const limit = Math.min(120, Math.max(10, opts?.limit ?? 80));

  const collected: DexPair[] = [];

  // 1) Exact mint
  if (MINT_RE.test(q)) {
    try {
      collected.push(...(await fetchTokenPairs(q)));
    } catch {
      /* continue */
    }
  }

  // 2) Native SOL aliases
  if (/^(sol|wsol|solana)$/i.test(q)) {
    try {
      collected.push(...(await fetchTokenPairs(WSOL_MINT)));
    } catch {
      /* continue */
    }
  }

  // 3) Dex search (wide) + symbol variants
  const dexQueries = [q];
  if (q.length <= 12 && !MINT_RE.test(q)) {
    dexQueries.push(`${q} sol`);
  }
  const dexResults = await Promise.allSettled(
    dexQueries.map((dq) =>
      fetch(
        `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(dq)}`,
        { next: { revalidate: 12 } },
      ).then(async (res) => {
        if (!res.ok) return [] as DexPair[];
        const data = await res.json();
        return ((data.pairs || []) as DexPair[]).filter(
          (p) => p.chainId === "solana",
        );
      }),
    ),
  );
  for (const r of dexResults) {
    if (r.status === "fulfilled") collected.push(...r.value);
  }
  // Also use thin helper (25 cap) as extra seed
  try {
    collected.push(...(await searchSolanaPairs(q)));
  } catch {
    /* optional */
  }

  // 4) CoinGecko search → resolve Solana mints → pairs
  try {
    const cg = await searchSolanaLongTail(q);
    const mintList = [
      ...new Set(
        (
          await Promise.all(
            cg.slice(0, 12).map(async (t) => {
              if (t.mint) return t.mint;
              try {
                const full = await getTokenScore(t.id);
                return full?.mint;
              } catch {
                return undefined;
              }
            }),
          )
        ).filter(Boolean) as string[],
      ),
    ].slice(0, 12);

    const pairBatches = await Promise.all(
      mintList.map((m) => fetchTokenPairs(m).catch(() => [] as DexPair[])),
    );
    for (const batch of pairBatches) collected.push(...batch);
  } catch {
    /* optional */
  }

  const unique = bestByMint(collected);
  unique.sort((a, b) => relevanceScore(b, q) - relevanceScore(a, q));

  // If nothing matched relevance, still return liquid cleans
  if (!unique.length) return [];
  const topRel = relevanceScore(unique[0]!, q);
  // Keep anything with some textual hit, else fall back to top by liq among cleans
  const withHit = unique.filter((p) => relevanceScore(p, q) >= 900);
  const ranked = withHit.length ? withHit : unique;
  // Prefer strong matches but fill remaining slots with other cleans from search
  const strong = ranked.filter((p) => relevanceScore(p, q) >= topRel * 0.35);
  const rest = ranked.filter((p) => !strong.includes(p));
  return [...strong, ...rest].slice(0, limit);
}
