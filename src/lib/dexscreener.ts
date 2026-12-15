/** Free Solana pair feed — complements CoinGecko for underdog discovery. */

export type DexPair = {
  chainId: string;
  dexId: string;
  url: string;
  pairAddress: string;
  baseToken: { address: string; name: string; symbol: string };
  quoteToken: { address: string; name: string; symbol: string };
  priceUsd?: string;
  priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
  volume?: { m5?: number; h1?: number; h6?: number; h24?: number };
  liquidity?: { usd?: number; base?: number; quote?: number };
  fdv?: number;
  marketCap?: number;
  txns?: {
    m5?: { buys: number; sells: number };
    h1?: { buys: number; sells: number };
    h24?: { buys: number; sells: number };
  };
  pairCreatedAt?: number;
};

export async function searchSolanaPairs(q: string): Promise<DexPair[]> {
  const res = await fetch(
    `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(q)}`,
    { next: { revalidate: 20 } },
  );
  if (!res.ok) throw new Error(`DexScreener ${res.status}`);
  const data = await res.json();
  return ((data.pairs || []) as DexPair[])
    .filter((p) => p.chainId === "solana")
    .slice(0, 25);
}

export async function fetchTokenPairs(mint: string): Promise<DexPair[]> {
  const res = await fetch(
    `https://api.dexscreener.com/token-pairs/v1/solana/${mint}`,
    { next: { revalidate: 20 } },
  );
  if (!res.ok) return [];
  return (await res.json()) as DexPair[];
}

export async function fetchSolanaProfiles(): Promise<DexPair[]> {
  const res = await fetch(
    "https://api.dexscreener.com/token-profiles/latest/v1",
    { next: { revalidate: 30 } },
  );
  if (!res.ok) return [];
  const profiles = (await res.json()) as Array<{
    chainId?: string;
    tokenAddress?: string;
  }>;
  const sol = profiles.filter((p) => p.chainId === "solana").slice(0, 15);
  const out: DexPair[] = [];
  for (const p of sol) {
    if (!p.tokenAddress) continue;
    try {
      const pairs = await fetchTokenPairs(p.tokenAddress);
      const best = pairs.sort(
        (a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0),
      )[0];
      if (best) out.push(best);
    } catch {
      // skip
    }
  }
  return out;
}

export async function fetchTrendingSolana(): Promise<DexPair[]> {
  const { isBluechipImpersonator, looksLikeSpoofDepth } = await import(
    "@/lib/solana/known-mints"
  );
  const profiles = await fetchSolanaProfiles();
  const map = new Map<string, DexPair>();
  for (const p of profiles) {
    const mint = p.baseToken?.address;
    if (!mint) continue;
    if (
      isBluechipImpersonator(
        p.baseToken?.symbol,
        mint,
        p.baseToken?.name,
      )
    ) {
      continue;
    }
    if (
      looksLikeSpoofDepth({
        liquidityUsd: p.liquidity?.usd,
        marketCap: p.marketCap ?? p.fdv,
      })
    ) {
      continue;
    }
    const prev = map.get(mint);
    if (!prev || (p.volume?.h24 || 0) > (prev.volume?.h24 || 0)) {
      map.set(mint, p);
    }
  }
  return [...map.values()]
    .filter((p) => (p.liquidity?.usd || 0) > 5000)
    .sort((a, b) => (b.volume?.h1 || 0) - (a.volume?.h1 || 0))
    .slice(0, 40);
}
