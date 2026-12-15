/**
 * Shared CoinGecko client.
 * With COINGECKO_API_KEY: pro-api + x-cg-pro-api-key only (do not mix demo header).
 * Without key: public api.coingecko.com / GeckoTerminal.
 */

const CG_BASE = "https://api.coingecko.com/api/v3";
const CG_PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const GT_BASE = "https://api.geckoterminal.com/api/v2";

export function cgApiKey(): string {
  return process.env.COINGECKO_API_KEY?.trim() || "";
}

export function cgRoot(): string {
  return cgApiKey() ? CG_PRO_BASE : CG_BASE;
}

export function cgHeaders(): Record<string, string> {
  const key = cgApiKey();
  const headers: Record<string, string> = { Accept: "application/json" };
  // Pro key only — sending both pro + demo headers makes CoinGecko reject the call.
  if (key) headers["x-cg-pro-api-key"] = key;
  return headers;
}

export async function cgFetch(
  path: string,
  init?: RequestInit & { revalidate?: number },
): Promise<unknown> {
  const revalidate = init?.revalidate;
  const { revalidate: _r, ...rest } = init || {};
  const res = await fetch(`${cgRoot()}${path}`, {
    ...rest,
    headers: { ...cgHeaders(), ...(rest.headers || {}) },
    ...(revalidate != null
      ? { next: { revalidate } }
      : { cache: "no-store" as RequestCache }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`CoinGecko ${res.status}: ${body.slice(0, 220)}`);
  }
  return res.json();
}

/** GeckoTerminal (CoinGecko onchain free tier) — fallback when Pro onchain fails. */
export async function gtFetch(
  path: string,
  init?: RequestInit & { revalidate?: number },
): Promise<unknown> {
  const revalidate = init?.revalidate;
  const { revalidate: _r, ...rest } = init || {};
  const res = await fetch(`${GT_BASE}${path}`, {
    ...rest,
    headers: { Accept: "application/json", ...(rest.headers || {}) },
    ...(revalidate != null
      ? { next: { revalidate } }
      : { cache: "no-store" as RequestCache }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GeckoTerminal ${res.status}: ${body.slice(0, 220)}`);
  }
  return res.json();
}

export type CgOnchainToken = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  priceUsd: number | null;
  volume24hUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  reserveUsd: number | null;
  imageUrl?: string;
  coingeckoCoinId?: string;
};

export type CgOnchainPool = {
  address: string;
  name: string;
  reserveUsd: number;
  baseTokenPriceUsd: number | null;
  quoteTokenPriceUsd: number | null;
  volume24hUsd: number | null;
  dexId?: string;
  baseTokenAddress?: string;
  quoteTokenAddress?: string;
};

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function parseTokenPayload(data: unknown): CgOnchainToken | null {
  const root = data as {
    data?: { attributes?: Record<string, unknown>; id?: string };
    attributes?: Record<string, unknown>;
  };
  const a = root?.data?.attributes || root?.attributes;
  if (!a) return null;
  const vol = a.volume_usd as { h24?: unknown } | unknown;
  const volume24hUsd =
    vol && typeof vol === "object" && vol !== null && "h24" in vol
      ? num((vol as { h24?: unknown }).h24)
      : num(vol);
  return {
    address: String(a.address || ""),
    name: String(a.name || a.symbol || ""),
    symbol: String(a.symbol || "").toUpperCase(),
    decimals: Number(a.decimals ?? 0) || 0,
    priceUsd: num(a.price_usd),
    volume24hUsd,
    marketCapUsd: num(a.market_cap_usd),
    fdvUsd: num(a.fdv_usd),
    reserveUsd: num(a.total_reserve_in_usd),
    imageUrl: a.image_url ? String(a.image_url) : undefined,
    coingeckoCoinId: a.coingecko_coin_id
      ? String(a.coingecko_coin_id)
      : undefined,
  };
}

function parsePoolsPayload(data: unknown): CgOnchainPool[] {
  const root = data as {
    data?: Array<{
      attributes?: Record<string, unknown>;
      relationships?: {
        dex?: { data?: { id?: string } };
        base_token?: { data?: { id?: string } };
        quote_token?: { data?: { id?: string } };
      };
    }>;
  };
  const rows = root?.data || [];
  const out: CgOnchainPool[] = [];
  for (const row of rows) {
    const a = row.attributes || {};
    const addr = String(a.address || "").trim();
    if (!addr) continue;
    const baseId = row.relationships?.base_token?.data?.id || "";
    const quoteId = row.relationships?.quote_token?.data?.id || "";
    const strip = (id: string) => id.replace(/^solana_/i, "");
    out.push({
      address: addr,
      name: String(a.name || addr),
      reserveUsd: num(a.reserve_in_usd) || 0,
      baseTokenPriceUsd: num(a.base_token_price_usd),
      quoteTokenPriceUsd: num(a.quote_token_price_usd),
      volume24hUsd: num(
        (a.volume_usd as { h24?: unknown } | undefined)?.h24 ?? a.volume_usd,
      ),
      dexId: row.relationships?.dex?.data?.id?.replace(/^solana_/i, ""),
      baseTokenAddress: strip(baseId),
      quoteTokenAddress: strip(quoteId),
    });
  }
  return out;
}

/** Token spot + reserves via CoinGecko onchain (Pro) → GeckoTerminal. */
export async function fetchOnchainToken(
  mint: string,
): Promise<CgOnchainToken | null> {
  if (cgApiKey()) {
    try {
      const data = await cgFetch(`/onchain/networks/solana/tokens/${mint}`, {
        revalidate: 30,
      });
      const tok = parseTokenPayload(data);
      if (tok?.address) return tok;
    } catch {
      /* GT */
    }
  }
  try {
    const data = await gtFetch(`/networks/solana/tokens/${mint}`, {
      revalidate: 30,
    });
    return parseTokenPayload(data);
  } catch {
    return null;
  }
}

/** Pools for a mint — CoinGecko onchain primary. */
export async function fetchOnchainPools(
  mint: string,
): Promise<CgOnchainPool[]> {
  if (cgApiKey()) {
    try {
      const data = await cgFetch(
        `/onchain/networks/solana/tokens/${mint}/pools?page=1`,
        { revalidate: 45 },
      );
      const pools = parsePoolsPayload(data);
      if (pools.length) return pools;
    } catch {
      /* GT */
    }
  }
  try {
    const data = await gtFetch(
      `/networks/solana/tokens/${mint}/pools?page=1`,
      { revalidate: 45 },
    );
    return parsePoolsPayload(data);
  } catch {
    return [];
  }
}

/** USD price for a Solana mint — CoinGecko simple/token_price → onchain token. */
export async function fetchMintPriceUsd(
  mint: string,
): Promise<number | null> {
  if (cgApiKey()) {
    try {
      const data = (await cgFetch(
        `/simple/token_price/solana?contract_addresses=${encodeURIComponent(mint)}&vs_currencies=usd`,
        { revalidate: 20 },
      )) as Record<string, { usd?: number }>;
      const key = Object.keys(data).find(
        (k) => k.toLowerCase() === mint.toLowerCase(),
      );
      const price = key != null ? Number(data[key]?.usd) : NaN;
      if (price > 0 && Number.isFinite(price)) return price;
    } catch {
      /* onchain */
    }
  } else {
    try {
      const res = await fetch(
        `${CG_BASE}/simple/token_price/solana?contract_addresses=${encodeURIComponent(mint)}&vs_currencies=usd`,
        { headers: { Accept: "application/json" }, cache: "no-store" },
      );
      if (res.ok) {
        const data = (await res.json()) as Record<string, { usd?: number }>;
        const key = Object.keys(data).find(
          (k) => k.toLowerCase() === mint.toLowerCase(),
        );
        const price = key != null ? Number(data[key]?.usd) : NaN;
        if (price > 0 && Number.isFinite(price)) return price;
      }
    } catch {
      /* onchain */
    }
  }

  const tok = await fetchOnchainToken(mint);
  return tok?.priceUsd != null && tok.priceUsd > 0 ? tok.priceUsd : null;
}

/** Native SOL/USD from CoinGecko. */
export async function fetchSolUsdFromCg(): Promise<number | null> {
  try {
    if (cgApiKey()) {
      const data = (await cgFetch(`/simple/price?ids=solana&vs_currencies=usd`, {
        revalidate: 20,
      })) as { solana?: { usd?: number } };
      const price = Number(data.solana?.usd);
      if (price > 0 && Number.isFinite(price)) return price;
    } else {
      const res = await fetch(
        `${CG_BASE}/simple/price?ids=solana&vs_currencies=usd`,
        { headers: { Accept: "application/json" }, cache: "no-store" },
      );
      if (res.ok) {
        const data = (await res.json()) as { solana?: { usd?: number } };
        const price = Number(data.solana?.usd);
        if (price > 0 && Number.isFinite(price)) return price;
      }
    }
  } catch {
    /* fall through */
  }
  return null;
}

export type CgCoinMarket = {
  id: string;
  symbol: string;
  name: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  volume24hUsd: number | null;
  change1hPct: number | null;
  change24hPct: number | null;
};

/** Spot + MC for a CoinGecko coin id (e.g. `solana`) — not onchain wrapped FDV. */
export async function fetchCoinMarket(
  coinId: string,
): Promise<CgCoinMarket | null> {
  try {
    const coin = (await cgFetch(
      `/coins/${encodeURIComponent(coinId)}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false`,
      { revalidate: 45 },
    )) as {
      id: string;
      symbol?: string;
      name?: string;
      market_data?: {
        current_price?: { usd?: number };
        market_cap?: { usd?: number };
        fully_diluted_valuation?: { usd?: number };
        total_volume?: { usd?: number };
        price_change_percentage_24h?: number;
        price_change_percentage_1h_in_currency?: { usd?: number };
      };
    };
    const m = coin.market_data ?? {};
    return {
      id: coin.id,
      symbol: String(coin.symbol || "").toUpperCase(),
      name: coin.name || coin.id,
      priceUsd: num(m.current_price?.usd),
      marketCapUsd: num(m.market_cap?.usd),
      fdvUsd: num(m.fully_diluted_valuation?.usd),
      volume24hUsd: num(m.total_volume?.usd),
      change1hPct: num(m.price_change_percentage_1h_in_currency?.usd),
      change24hPct: num(m.price_change_percentage_24h),
    };
  } catch {
    return null;
  }
}

/** Deepest pool where `mint` is base and quote is a USD stable (skips junk pairs). */
export function pickStableQuotePool(
  mint: string,
  pools: CgOnchainPool[],
  stableMints: Set<string>,
): CgOnchainPool | null {
  const mintLc = mint.toLowerCase();
  const stables = pools
    .filter(
      (p) =>
        (p.baseTokenAddress || "").toLowerCase() === mintLc &&
        stableMints.has(p.quoteTokenAddress || "") &&
        p.reserveUsd > 0,
    )
    .sort((a, b) => b.reserveUsd - a.reserveUsd);
  if (stables[0]) return stables[0];

  // Mint as quote vs stable base (rarer)
  const asQuote = pools
    .filter(
      (p) =>
        (p.quoteTokenAddress || "").toLowerCase() === mintLc &&
        stableMints.has(p.baseTokenAddress || "") &&
        p.reserveUsd > 0,
    )
    .sort((a, b) => b.reserveUsd - a.reserveUsd);
  return asQuote[0] || null;
}
