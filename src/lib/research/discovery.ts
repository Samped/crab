import {
  fetchTokenPairs,
  searchSolanaPairs,
  type DexPair,
} from "@/lib/dexscreener";
import { scoreDexPair } from "@/lib/radar/scorer";
import type { GemCard } from "@/lib/radar/types";
import { searchSolanaLongTail } from "@/lib/coingecko";
import {
  isBluechipImpersonator,
  looksLikeSpoofDepth,
} from "@/lib/solana/known-mints";

const HUNT_QUERIES = [
  "pump",
  "meme",
  "ai",
  "agent",
  "bonk",
  "wif",
  "jup",
];

async function fetchJson<T>(url: string, revalidate = 25): Promise<T | null> {
  try {
    const res = await fetch(url, { next: { revalidate } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function pairsFromAddresses(addresses: string[]): Promise<DexPair[]> {
  const out: DexPair[] = [];
  for (const addr of addresses.slice(0, 24)) {
    try {
      const pairs = await fetchTokenPairs(addr);
      const best = [...pairs].sort(
        (a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0),
      )[0];
      if (best) out.push(best);
    } catch {
      // skip
    }
  }
  return out;
}

/** Wide Solana net: boosts, profiles, multi-query Dex, CoinGecko long-tail. */
export async function huntChainUniverse(query?: string): Promise<{
  gems: GemCard[];
  channels: string[];
}> {
  const channels: string[] = [];
  const pairMap = new Map<string, DexPair>();

  const addPairs = (pairs: DexPair[], channel: string) => {
    let n = 0;
    for (const p of pairs) {
      if (p.chainId && p.chainId !== "solana") continue;
      const mint = p.baseToken?.address;
      if (!mint) continue;
      const sym = p.baseToken.symbol?.toUpperCase();
      if (sym === "SOL" || sym === "WSOL" || sym === "USDC" || sym === "USDT") {
        continue;
      }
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
      const prev = pairMap.get(mint);
      const score = (p.volume?.h1 || 0) + (p.liquidity?.usd || 0) * 0.02;
      const prevScore =
        (prev?.volume?.h1 || 0) + (prev?.liquidity?.usd || 0) * 0.02;
      if (!prev || score > prevScore) {
        pairMap.set(mint, p);
        n += 1;
      }
    }
    if (n) channels.push(channel);
  };

  const boostsLatest = await fetchJson<
    Array<{ chainId?: string; tokenAddress?: string }>
  >("https://api.dexscreener.com/token-boosts/latest/v1");
  const boostsTop = await fetchJson<
    Array<{ chainId?: string; tokenAddress?: string }>
  >("https://api.dexscreener.com/token-boosts/top/v1");
  const profiles = await fetchJson<
    Array<{ chainId?: string; tokenAddress?: string }>
  >("https://api.dexscreener.com/token-profiles/latest/v1");

  const boostAddrs = [
    ...(boostsLatest || []),
    ...(boostsTop || []),
    ...(profiles || []),
  ]
    .filter((x) => x.chainId === "solana" && x.tokenAddress)
    .map((x) => x.tokenAddress!)
    .filter((v, i, a) => a.indexOf(v) === i);

  if (boostAddrs.length) {
    addPairs(await pairsFromAddresses(boostAddrs), "dex-boosts+profiles");
  }

  if (query?.trim()) {
    // Focused search: resolve the user's symbol/name/mint first
    try {
      const { resolveSolanaSearch } = await import(
        "@/lib/solana/resolve-search"
      );
      addPairs(
        await resolveSolanaSearch(query.trim(), { limit: 48 }),
        `search:${query.trim()}`,
      );
    } catch {
      try {
        addPairs(await searchSolanaPairs(query.trim()), `dex-search:${query.trim()}`);
      } catch {
        /* optional */
      }
    }
  } else {
    const searchResults = await Promise.all(
      HUNT_QUERIES.map(async (q) => {
        try {
          return await searchSolanaPairs(q);
        } catch {
          return [] as DexPair[];
        }
      }),
    );
    searchResults.forEach((pairs, i) =>
      addPairs(pairs, `dex-search:${HUNT_QUERIES[i]}`),
    );
  }

  // CoinGecko long-tail → resolve mints into pairs when possible
  try {
    const cg = await searchSolanaLongTail(query);
    channels.push("coingecko-longtail");
    const mintList = cg.map((t) => t.mint).filter(Boolean) as string[];
    if (mintList.length) {
      addPairs(await pairsFromAddresses(mintList), "coingecko→dex");
    }
  } catch {
    // optional
  }

  const gems = [...pairMap.values()]
    .filter((p) => (p.liquidity?.usd || 0) >= 4_000)
    .map((p) => scoreDexPair(p, 0))
    .filter((g): g is NonNullable<typeof g> => Boolean(g?.mint))
    .sort((a, b) => {
      const ra = (a.volume1h || 0) * (1 + Math.abs(a.change1h || 0) / 20);
      const rb = (b.volume1h || 0) * (1 + Math.abs(b.change1h || 0) / 20);
      return rb - ra;
    })
    .slice(0, 48);

  return { gems, channels: [...new Set(channels)] };
}