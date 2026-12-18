import {
  fetchOnchainPools,
  fetchOnchainToken,
  fetchCoinMarket,
  pickStableQuotePool,
  cgApiKey,
  cgFetch,
  gtFetch,
} from "@/lib/cg-client";
import { fetchTokenPairs, type DexPair } from "@/lib/dexscreener";
import {
  WSOL_MINT,
  STABLE_MINTS,
  isBluechipImpersonator,
  looksLikeSpoofDepth,
} from "./known-mints";

export type SolanaBrowseToken = {
  mint: string;
  symbol: string;
  name: string;
  priceUsd: number | null;
  marketCap: number | null;
  liquidityUsd: number | null;
  volume1h: number | null;
  volume24h: number | null;
  change5m: number | null;
  change1h: number | null;
  change24h: number | null;
  /** Buys + sells in the last hour. */
  txns1h: number | null;
  /** Buy pressure 0–1 (buys / (buys+sells) over 1h) */
  pressure1h: number | null;
  ageHours: number | null;
  dexUrl?: string;
  pairAddress?: string;
};

export type BrowseSolanaOpts = {
  q?: string;
  maxMarketCapUsd?: number | null;
  minMarketCapUsd?: number | null;
  minVolume1hUsd?: number | null;
  minVolume24hUsd?: number | null;
  /** Min buy pressure 0–1 (e.g. 0.55 = 55% buys) */
  minPressure?: number | null;
  minLiquidityUsd?: number | null;
  maxAgeHours?: number | null;
  sort?: "volume" | "mc" | "pressure" | "change" | "age" | "heat";
  limit?: number;
  /** Heat tape skips bluechip pair searches and uses trending plus boosts. */
  universe?: "broad" | "heat";
};

function ageHoursFromPair(p: DexPair): number | null {
  if (!p.pairCreatedAt) return null;
  return Math.max(0, (Date.now() - p.pairCreatedAt) / 3_600_000);
}

function pressureFromPair(p: DexPair): number | null {
  const b = p.txns?.h1?.buys;
  const s = p.txns?.h1?.sells;
  if (b == null && s == null) return null;
  const buys = b ?? 0;
  const sells = s ?? 0;
  const t = buys + sells;
  if (t <= 0) return null;
  return buys / t;
}

function pairToToken(p: DexPair): SolanaBrowseToken | null {
  const mint = p.baseToken?.address;
  if (!mint) return null;
  const symbol = p.baseToken.symbol || "?";
  if (isBluechipImpersonator(symbol, mint, p.baseToken?.name)) return null;

  const priceUsd = p.priceUsd ? Number(p.priceUsd) : null;
  const marketCap = p.marketCap ?? p.fdv ?? null;
  const liquidityUsd = p.liquidity?.usd ?? null;
  if (looksLikeSpoofDepth({ liquidityUsd, marketCap })) return null;

  return {
    mint,
    symbol,
    name: p.baseToken.name || p.baseToken.symbol || "Unknown",
    priceUsd,
    marketCap,
    liquidityUsd,
    volume1h: p.volume?.h1 ?? null,
    volume24h: p.volume?.h24 ?? null,
    change5m: p.priceChange?.m5 ?? null,
    change1h: p.priceChange?.h1 ?? null,
    change24h: p.priceChange?.h24 ?? null,
    txns1h:
      p.txns?.h1 != null
        ? (p.txns.h1.buys ?? 0) + (p.txns.h1.sells ?? 0)
        : null,
    pressure1h: pressureFromPair(p),
    ageHours: ageHoursFromPair(p),
    dexUrl: p.url,
    pairAddress: p.pairAddress,
  };
}

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { next: { revalidate: 20 } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** Dex search with a higher Solana cap for the All browser. */
export async function searchSolanaPairsWide(q: string): Promise<DexPair[]> {
  const res = await fetch(
    `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(q)}`,
    { next: { revalidate: 15 } },
  );
  if (!res.ok) throw new Error(`DexScreener ${res.status}`);
  const data = await res.json();
  return ((data.pairs || []) as DexPair[])
    .filter((p) => p.chainId === "solana")
    .filter(
      (p) =>
        !isBluechipImpersonator(
          p.baseToken?.symbol,
          p.baseToken?.address,
          p.baseToken?.name,
        ),
    )
    .slice(0, 100);
}

/** Real SOL from CoinGecko `/coins/solana` + deepest SOL/stable pool LP. */
async function nativeSolFromCoinGecko(): Promise<SolanaBrowseToken | null> {
  try {
    const [market, pools] = await Promise.all([
      fetchCoinMarket("solana"),
      fetchOnchainPools(WSOL_MINT),
    ]);
    if (!market?.priceUsd) return null;
    const topPool = pickStableQuotePool(WSOL_MINT, pools, STABLE_MINTS);
    return {
      mint: WSOL_MINT,
      symbol: "SOL",
      name: market.name || "Solana",
      priceUsd: market.priceUsd,
      marketCap: market.marketCapUsd,
      liquidityUsd: topPool?.reserveUsd ?? null,
      volume1h: null,
      volume24h: market.volume24hUsd,
      change5m: null,
      change1h: market.change1hPct,
      txns1h: null,
      change24h: market.change24hPct,
      pressure1h: null,
      ageHours: null,
      pairAddress: topPool?.address,
    };
  } catch {
    return null;
  }
}

async function trendingMintsFromCoinGecko(): Promise<string[]> {
  if (!cgApiKey()) return [];
  try {
    const data = (await cgFetch(
      `/onchain/networks/solana/trending_pools?page=1`,
      { revalidate: 45 },
    )) as {
      data?: Array<{
        relationships?: { base_token?: { data?: { id?: string } } };
      }>;
    };
    const mints: string[] = [];
    for (const row of data.data || []) {
      const id = row.relationships?.base_token?.data?.id || "";
      const mint = id.replace(/^solana_/i, "");
      if (mint.length >= 32 && !isBluechipImpersonator("x", mint)) {
        mints.push(mint);
      }
    }
    return [...new Set(mints)].slice(0, 30);
  } catch {
    return [];
  }
}

type GtPool = {
  relationships?: { base_token?: { data?: { id?: string } } };
  attributes?: {
    name?: string;
    base_token_price_usd?: string;
    price_change_percentage?: Record<string, string>;
    volume_usd?: Record<string, string>;
    reserve_in_usd?: string;
    market_cap_usd?: string | null;
    fdv_usd?: string | null;
    pool_created_at?: string;
    transactions?: Record<string, { buys?: number; sells?: number }>;
  };
};

function numOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function poolsToTokens(rows: GtPool[]): SolanaBrowseToken[] {
  const out: SolanaBrowseToken[] = [];
  for (const row of rows) {
    const id = row.relationships?.base_token?.data?.id || "";
    const mint = id.replace(/^solana_/i, "");
    if (mint.length < 32) continue;
    const attrs = row.attributes || {};
    const name = attrs.name || "Unknown";
    const symbol = name.split("/")[0]?.trim() || "?";
    if (isBluechipImpersonator(symbol, mint, name)) continue;
    const hour = attrs.transactions?.h1;
    const buys = hour?.buys ?? 0;
    const sells = hour?.sells ?? 0;
    const txns = buys + sells;
    const marketCap = numOrNull(attrs.market_cap_usd) ?? numOrNull(attrs.fdv_usd);
    const liquidityUsd = numOrNull(attrs.reserve_in_usd);
    if (looksLikeSpoofDepth({ liquidityUsd, marketCap })) continue;
    const created = attrs.pool_created_at ? Date.parse(attrs.pool_created_at) : NaN;
    out.push({
      mint,
      symbol,
      name,
      priceUsd: numOrNull(attrs.base_token_price_usd),
      marketCap,
      liquidityUsd,
      volume1h: numOrNull(attrs.volume_usd?.h1),
      volume24h: numOrNull(attrs.volume_usd?.h24),
      change5m: numOrNull(attrs.price_change_percentage?.m5),
      change1h: numOrNull(attrs.price_change_percentage?.h1),
      change24h: numOrNull(attrs.price_change_percentage?.h24),
      txns1h: hour ? txns : null,
      pressure1h: txns > 0 ? buys / txns : null,
      ageHours: Number.isFinite(created)
        ? Math.max(0, (Date.now() - created) / 3_600_000)
        : null,
    });
  }
  return out;
}

async function readPoolPage(cgPath: string, gtPath: string): Promise<GtPool[]> {
  try {
    const data = (await cgFetch(cgPath, { revalidate: 20 })) as { data?: GtPool[] };
    if (data.data?.length) return data.data;
  } catch {
    /* public on-chain list */
  }
  try {
    const data = (await gtFetch(gtPath, { revalidate: 20 })) as { data?: GtPool[] };
    return data.data || [];
  } catch {
    return [];
  }
}

/** Trending, new, and active Solana pools. Wider than the Dex boost list. */
async function loadHeatTape(): Promise<SolanaBrowseToken[]> {
  const pages: Array<[string, string]> = [
    [
      "/onchain/networks/solana/trending_pools?page=1",
      "/networks/solana/trending_pools?page=1",
    ],
    [
      "/onchain/networks/solana/trending_pools?page=2",
      "/networks/solana/trending_pools?page=2",
    ],
    [
      "/onchain/networks/solana/trending_pools?page=3",
      "/networks/solana/trending_pools?page=3",
    ],
    [
      "/onchain/networks/solana/new_pools?page=1",
      "/networks/solana/new_pools?page=1",
    ],
    [
      "/onchain/networks/solana/new_pools?page=2",
      "/networks/solana/new_pools?page=2",
    ],
    [
      "/onchain/networks/solana/pools?page=1&sort=h1_volume_usd_desc",
      "/networks/solana/pools?page=1&sort=h1_volume_usd_desc",
    ],
    [
      "/onchain/networks/solana/pools?page=2&sort=h1_volume_usd_desc",
      "/networks/solana/pools?page=2&sort=h1_volume_usd_desc",
    ],
    [
      "/onchain/networks/solana/pools?page=1&sort=h1_price_change_percentage_desc",
      "/networks/solana/pools?page=1&sort=h1_price_change_percentage_desc",
    ],
  ];
  const [groups, boostsLatest, boostsTop, profiles, takeovers] = await Promise.all([
    Promise.all(pages.map(([cg, gt]) => readPoolPage(cg, gt))),
    fetchJson<Array<{ chainId?: string; tokenAddress?: string }>>(
      "https://api.dexscreener.com/token-boosts/latest/v1",
    ),
    fetchJson<Array<{ chainId?: string; tokenAddress?: string }>>(
      "https://api.dexscreener.com/token-boosts/top/v1",
    ),
    fetchJson<Array<{ chainId?: string; tokenAddress?: string }>>(
      "https://api.dexscreener.com/token-profiles/latest/v1",
    ),
    fetchJson<Array<{ chainId?: string; tokenAddress?: string }>>(
      "https://api.dexscreener.com/community-takeovers/latest/v1",
    ),
  ]);

  const byMint = new Map<string, SolanaBrowseToken>();
  for (const rows of groups) {
    for (const token of poolsToTokens(rows)) {
      const prev = byMint.get(token.mint);
      if (!prev || (token.volume1h ?? 0) > (prev.volume1h ?? 0)) {
        byMint.set(token.mint, token);
      }
    }
  }

  const extra: string[] = [];
  for (const list of [boostsLatest, boostsTop, profiles, takeovers]) {
    if (!Array.isArray(list)) continue;
    for (const row of list) {
      if (row.chainId !== "solana" || !row.tokenAddress) continue;
      if (byMint.has(row.tokenAddress)) continue;
      if (isBluechipImpersonator("SOL", row.tokenAddress)) continue;
      extra.push(row.tokenAddress);
    }
  }
  const sample = [...new Set(extra)].slice(0, 40);
  for (let i = 0; i < sample.length; i += 10) {
    const batch = sample.slice(i, i + 10);
    const pairs = await Promise.all(batch.map((mint) => fetchTokenPairs(mint)));
    for (const group of pairs) {
      for (const pair of group) {
        const token = pairToToken(pair);
        if (!token) continue;
        const prev = byMint.get(token.mint);
        if (!prev || (token.liquidityUsd ?? 0) > (prev.liquidityUsd ?? 0)) {
          byMint.set(token.mint, token);
        }
      }
    }
  }
  return [...byMint.values()];
}

/** Overlay CoinGecko spot/MC/liq onto a browse row when available. */
async function hydrateFromCoinGecko(
  t: SolanaBrowseToken,
): Promise<SolanaBrowseToken> {
  try {
    // Native SOL: coins API (real MC), not wrapped-onchain FDV
    if (t.mint === WSOL_MINT) {
      return (await nativeSolFromCoinGecko()) || t;
    }

    const [tok, pools] = await Promise.all([
      fetchOnchainToken(t.mint),
      fetchOnchainPools(t.mint),
    ]);
    if (!tok) return t;
    const top =
      pickStableQuotePool(t.mint, pools, STABLE_MINTS) ||
      [...pools].sort((a, b) => b.reserveUsd - a.reserveUsd)[0];
    const cgMc = tok.marketCapUsd ?? tok.fdvUsd ?? null;
    const marketCap =
      t.marketCap != null && cgMc != null && cgMc > t.marketCap * 4
        ? t.marketCap
        : (cgMc ?? t.marketCap);
    return {
      ...t,
      symbol: tok.symbol || t.symbol,
      name: tok.name || t.name,
      priceUsd: tok.priceUsd ?? t.priceUsd,
      marketCap,
      volume24h: tok.volume24hUsd ?? t.volume24h,
      // Deepest mint/stable pool only — never junk high-reserve pairs.
      liquidityUsd: top?.reserveUsd ?? t.liquidityUsd,
    };
  } catch {
    return t;
  }
}

async function seedUniverse(
  query?: string,
  universe: BrowseSolanaOpts["universe"] = "broad",
): Promise<DexPair[]> {
  const map = new Map<string, DexPair>();
  const add = (pairs: DexPair[]) => {
    for (const p of pairs) {
      if (p.chainId && p.chainId !== "solana") continue;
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
      if (!prev || (p.liquidity?.usd || 0) > (prev.liquidity?.usd || 0)) {
        map.set(mint, p);
      }
    }
  };

  if (query?.trim()) {
    const { resolveSolanaSearch } = await import("./resolve-search");
    add(await resolveSolanaSearch(query.trim(), { limit: 100 }));
    return [...map.values()];
  }

  // No query: CoinGecko trending + Dex boosts. Broad also adds liquid seeds.
  const trending = await trendingMintsFromCoinGecko();
  const heatOnly = universe === "heat";
  const [boostsLatest, boostsTop, profiles, usdc, ray, wsolPairs] =
    await Promise.all([
      fetchJson<Array<{ chainId?: string; tokenAddress?: string }>>(
        "https://api.dexscreener.com/token-boosts/latest/v1",
      ),
      fetchJson<Array<{ chainId?: string; tokenAddress?: string }>>(
        "https://api.dexscreener.com/token-boosts/top/v1",
      ),
      fetchJson<Array<{ chainId?: string; tokenAddress?: string }>>(
        "https://api.dexscreener.com/token-profiles/latest/v1",
      ),
      heatOnly ? Promise.resolve([]) : searchSolanaPairsWide("USDC"),
      heatOnly ? Promise.resolve([]) : searchSolanaPairsWide("raydium"),
      heatOnly ? Promise.resolve([]) : fetchTokenPairs(WSOL_MINT),
    ]);

  add(wsolPairs);
  add(usdc);
  add(ray);

  const addrs = new Set<string>(trending);
  for (const list of [boostsLatest, boostsTop, profiles]) {
    for (const row of list || []) {
      if (row.chainId !== "solana" || !row.tokenAddress) continue;
      if (isBluechipImpersonator("SOL", row.tokenAddress)) continue;
      addrs.add(row.tokenAddress);
    }
  }

  const sample = [...addrs].slice(0, 80);
  const chunk = 10;
  for (let i = 0; i < sample.length; i += chunk) {
    const batch = sample.slice(i, i + chunk);
    const pairs = await Promise.all(batch.map((m) => fetchTokenPairs(m)));
    for (const ps of pairs) add(ps);
  }

  return [...map.values()];
}

function passesFilters(t: SolanaBrowseToken, opts: BrowseSolanaOpts): boolean {
  if (isBluechipImpersonator(t.symbol, t.mint)) return false;
  if (looksLikeSpoofDepth({ liquidityUsd: t.liquidityUsd, marketCap: t.marketCap })) {
    return false;
  }
  const mc = t.marketCap;
  if (opts.maxMarketCapUsd != null && (mc == null || mc > opts.maxMarketCapUsd)) {
    return false;
  }
  if (opts.minMarketCapUsd != null && (mc == null || mc < opts.minMarketCapUsd)) {
    return false;
  }
  if (
    opts.minVolume1hUsd != null &&
    (t.volume1h == null || t.volume1h < opts.minVolume1hUsd)
  ) {
    return false;
  }
  if (
    opts.minVolume24hUsd != null &&
    (t.volume24h == null || t.volume24h < opts.minVolume24hUsd)
  ) {
    return false;
  }
  if (
    opts.minPressure != null &&
    (t.pressure1h == null || t.pressure1h < opts.minPressure)
  ) {
    return false;
  }
  if (
    opts.minLiquidityUsd != null &&
    (t.liquidityUsd == null || t.liquidityUsd < opts.minLiquidityUsd)
  ) {
    return false;
  }
  if (
    opts.maxAgeHours != null &&
    t.ageHours != null &&
    t.ageHours > opts.maxAgeHours
  ) {
    return false;
  }
  return true;
}

function sortTokens(
  list: SolanaBrowseToken[],
  sort: BrowseSolanaOpts["sort"],
): SolanaBrowseToken[] {
  const s = sort || "volume";
  return [...list].sort((a, b) => {
    if (s === "mc") return (b.marketCap ?? 0) - (a.marketCap ?? 0);
    if (s === "pressure") return (b.pressure1h ?? 0) - (a.pressure1h ?? 0);
    if (s === "change") return (b.change1h ?? 0) - (a.change1h ?? 0);
    if (s === "age") return (a.ageHours ?? 1e9) - (b.ageHours ?? 1e9);
    if (s === "heat") {
      const heat = (t: SolanaBrowseToken) => {
        const push = Math.max(0, t.change5m ?? 0);
        const hour = (t.change1h ?? 0) > 0 && (t.change1h ?? 0) < 80 ? t.change1h ?? 0 : 0;
        return (t.pressure1h ?? 0) * 40 + push * 2 + hour * 0.35 + Math.min(20, (t.txns1h ?? 0) / 40);
      };
      return heat(b) - heat(a);
    }
    return (b.volume1h ?? b.volume24h ?? 0) - (a.volume1h ?? a.volume24h ?? 0);
  });
}

/**
 * Browse / search Solana tokens — CoinGecko for SOL spot + trending;
 * Dex for long-tail (with impersonator / spoof-depth filters).
 */
export async function browseSolanaTokens(
  opts: BrowseSolanaOpts = {},
): Promise<{ tokens: SolanaBrowseToken[]; scanned: number }> {
  const q = opts.q?.trim();
  const searching = Boolean(q);
  if (!searching && opts.universe === "heat") {
    const heat = await loadHeatTape();
    const list = sortTokens(
      heat.filter((token) => passesFilters(token, opts)),
      opts.sort || "heat",
    );
    const limit = Math.min(120, Math.max(10, opts.limit ?? 80));
    return { tokens: list.slice(0, limit), scanned: heat.length };
  }
  const pairs = await seedUniverse(q, opts.universe);
  // Preserve search relevance order from resolveSolanaSearch
  const orderedMints = pairs
    .map((p) => p.baseToken?.address)
    .filter(Boolean) as string[];

  let tokens = pairs
    .map(pairToToken)
    .filter((t): t is SolanaBrowseToken => t != null);

  // Always surface real SOL from CoinGecko when browsing SOL or empty tape
  if (!q || /^(sol|wsol|solana)$/i.test(q)) {
    const native = await nativeSolFromCoinGecko();
    if (native) {
      tokens = [native, ...tokens.filter((t) => t.mint !== WSOL_MINT)];
    }
  }

  const byMint = new Map<string, SolanaBrowseToken>();
  for (const t of tokens) {
    if (isBluechipImpersonator(t.symbol, t.mint, t.name)) continue;
    const prev = byMint.get(t.mint);
    if (!prev || (t.liquidityUsd ?? 0) > (prev.liquidityUsd ?? 0)) {
      byMint.set(t.mint, t);
    }
  }

  // While searching, don't let appearance filters hide the queried token.
  const filterOpts: BrowseSolanaOpts = searching
    ? {
        ...opts,
        minVolume1hUsd: null,
        minVolume24hUsd: null,
        minPressure: null,
        minLiquidityUsd: null,
        maxAgeHours: null,
      }
    : opts;

  let list = [...byMint.values()].filter((t) => passesFilters(t, filterOpts));

  if (searching && orderedMints.length) {
    const rank = new Map(orderedMints.map((m, i) => [m, i]));
    list.sort(
      (a, b) => (rank.get(a.mint) ?? 9999) - (rank.get(b.mint) ?? 9999),
    );
  } else {
    list = sortTokens(list, opts.sort);
  }

  const limit = Math.min(120, Math.max(10, opts.limit ?? (searching ? 100 : 80)));
  const sliced = list.slice(0, limit);

  // Hydrate top rows from CoinGecko so marks aren't Dex spoof prices
  const head = await Promise.all(
    sliced.slice(0, 32).map((t) => hydrateFromCoinGecko(t)),
  );
  return {
    tokens: [...head, ...sliced.slice(32)],
    scanned: byMint.size,
  };
}
