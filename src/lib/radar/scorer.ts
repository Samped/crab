import { searchSolanaLongTail, getTokenScore } from "../coingecko";
import type { TokenScore } from "../types";
import {
  fetchTrendingSolana,
  searchSolanaPairs,
  type DexPair,
} from "../dexscreener";
import { prisma } from "../db";
import type { GemCard } from "./types";
import {
  isBluechipImpersonator,
  looksLikeSpoofDepth,
} from "@/lib/solana/known-mints";

export type { GemCard } from "./types";

function clamp(n: number, lo = 0, hi = 100) {
  return Math.max(lo, Math.min(hi, n));
}

function ageHours(pairCreatedAt?: number) {
  if (!pairCreatedAt) return null;
  return (Date.now() - pairCreatedAt) / (1000 * 60 * 60);
}

function buySellRatio(pair: DexPair): number | null {
  const t = pair.txns?.h1;
  if (!t || t.buys + t.sells === 0) return null;
  return t.buys / (t.buys + t.sells);
}

export function scoreDexPair(pair: DexPair, bucketHeat = 0): GemCard | null {
  const mint = pair.baseToken?.address;
  if (!mint) return null;
  if (
    isBluechipImpersonator(
      pair.baseToken?.symbol,
      mint,
      pair.baseToken?.name,
    )
  ) {
    return null;
  }
  const liq0 = pair.liquidity?.usd ?? null;
  const mcap0 = pair.marketCap ?? pair.fdv ?? null;
  if (looksLikeSpoofDepth({ liquidityUsd: liq0, marketCap: mcap0 })) {
    return null;
  }

  const thesis: string[] = [];
  const flags: string[] = [];
  let score = 42;

  const priceUsd = pair.priceUsd ? Number(pair.priceUsd) : null;
  const change24h = pair.priceChange?.h24 ?? null;
  const change1h = pair.priceChange?.h1 ?? null;
  const volume24h = pair.volume?.h24 ?? null;
  const volume1h = pair.volume?.h1 ?? null;
  const liq = liq0;
  const mcap = mcap0;
  const age = ageHours(pair.pairCreatedAt);
  const bs = buySellRatio(pair);

  if (mcap && mcap < 1_000_000) {
    score += 16;
    thesis.push("Micro underdog — blow-up convexity if flow sustains.");
  } else if (mcap && mcap < 15_000_000) {
    score += 12;
    thesis.push("Small-cap Solana long-tail — desk-tradable size.");
  } else if (mcap && mcap > 200_000_000) {
    score -= 10;
    flags.push("Large float — less underdog edge.");
  }

  if (liq != null) {
    if (liq < 8_000) {
      score -= 18;
      flags.push("Dangerously thin LP.");
    } else if (liq < 25_000) {
      score -= 6;
      flags.push("Tight liquidity — size down.");
    } else if (liq > 80_000) {
      score += 10;
      thesis.push("LP deep enough for scalp entries.");
    }
  }

  if (volume1h && liq && liq > 0) {
    const rush = volume1h / liq;
    if (rush > 1.2) {
      score += 14;
      thesis.push("1h volume > LP — attention spike / scalp window.");
    } else if (rush > 0.4) {
      score += 7;
      thesis.push("Active 1h flow vs liquidity.");
    }
  }

  if (change1h != null) {
    if (change1h > 15) {
      score += 8;
      flags.push("Vertical 1h — chase risk.");
      thesis.push("Momentum ignition on 1h.");
    } else if (change1h > 5) {
      score += 6;
    } else if (change1h < -12) {
      score -= 4;
      flags.push("1h dump — scavenger only.");
    }
  }

  if (bs != null) {
    if (bs > 0.62) {
      score += 8;
      thesis.push(`Buy-side pressure ${(bs * 100).toFixed(0)}% of 1h txns.`);
    } else if (bs < 0.38) {
      score -= 8;
      flags.push("Sell-dominant tape.");
    }
  }

  if (age != null) {
    if (age < 6) {
      score += 6;
      thesis.push("Fresh pair — early discovery window.");
      flags.push("New pair — contract risk elevated.");
    } else if (age > 24 * 60) {
      score -= 2;
    }
  }

  if (bucketHeat > 0) {
    const boost = Math.min(14, bucketHeat * 3);
    score += boost;
    thesis.push(`Bucket heat +${boost}.`);
  }

  score = clamp(Math.round(score));

  let style: GemCard["style"] = "swing";
  if (score >= 70 && (change1h || 0) > 4 && (liq || 0) > 25_000) style = "scalp";
  if (score >= 68 && (mcap || 0) < 20_000_000 && (bs || 0.5) > 0.55) style = "hold";

  return {
    coingeckoId: `dex:${mint}`,
    mint,
    symbol: pair.baseToken.symbol,
    name: pair.baseToken.name,
    score,
    style,
    priceUsd,
    change24h,
    change1h,
    volume24h,
    volume1h,
    marketCap: mcap,
    liquidityUsd: liq,
    liquidityScore: liq ? Math.min(10, Math.round(Math.log10(liq))) : 1,
    buySell1h: bs,
    ageHours: age,
    thesis: thesis.slice(0, 4),
    flags,
    invalidation:
      style === "scalp"
        ? "Kill if 1h buy-pressure flips or LP drains >30%."
        : "Invalidate on thesis break or liquidity collapse.",
    coingeckoUrl: `https://www.coingecko.com/en/search?query=${encodeURIComponent(pair.baseToken.symbol)}`,
    dexUrl: pair.url,
    bucketHeat,
    source: "dex",
  };
}

async function heatForMints(mints: string[]) {
  if (!mints.length) return new Map<string, number>();
  const posts = await prisma.post.findMany({
    where: {
      mint: { in: mints },
      createdAt: { gte: new Date(Date.now() - 48 * 60 * 60 * 1000) },
    },
    select: { mint: true, score: true },
  });
  const map = new Map<string, number>();
  for (const p of posts) {
    if (!p.mint) continue;
    map.set(p.mint, (map.get(p.mint) || 0) + Math.max(1, p.score));
  }
  return map;
}

export async function runGemRadar(query?: string): Promise<GemCard[]> {
  let dexPairs: DexPair[] = [];
  const q = query?.trim();
  try {
    if (q) {
      const { resolveSolanaSearch } = await import("@/lib/solana/resolve-search");
      dexPairs = await resolveSolanaSearch(q, { limit: 40 });
    } else {
      dexPairs = await fetchTrendingSolana();
    }
  } catch {
    dexPairs = [];
  }

  // CoinGecko long-tail for attribution + cross-check (hackathon core)
  let cg: TokenScore[] = [];
  try {
    cg = await searchSolanaLongTail(q);
    cg = await Promise.all(
      cg.slice(0, q ? 12 : 10).map(async (t) => {
        if (t.mint) return t;
        try {
          return (await getTokenScore(t.id)) || t;
        } catch {
          return t;
        }
      }),
    );
  } catch {
    cg = [];
  }

  const mints = [
    ...dexPairs.map((p) => p.baseToken.address),
    ...cg.map((t) => t.mint).filter(Boolean),
  ] as string[];
  const heat = await heatForMints(mints);

  const byMint = new Map<string, GemCard>();

  for (const pair of dexPairs) {
    if (
      isBluechipImpersonator(
        pair.baseToken?.symbol,
        pair.baseToken?.address,
        pair.baseToken?.name,
      )
    ) {
      continue;
    }
    const gem = scoreDexPair(pair, heat.get(pair.baseToken.address) || 0);
    if (gem?.mint) byMint.set(gem.mint, gem);
  }

  for (const t of cg) {
    if (!t.mint) continue;
    const existing = byMint.get(t.mint);
    if (existing) {
      existing.source = "fused";
      existing.coingeckoId = t.id;
      existing.coingeckoUrl = t.coingeckoUrl;
      if (t.marketCap && !existing.marketCap) existing.marketCap = t.marketCap;
      existing.thesis = [
        ...existing.thesis,
        "Fused with CoinGecko long-tail metadata.",
      ].slice(0, 4);
      existing.score = clamp(existing.score + 3);
    }
  }

  // Include CG-only Solana-minted names not on dex feed
  for (const t of cg) {
    if (!t.mint || byMint.has(t.mint)) continue;
    const pairLike: DexPair = {
      chainId: "solana",
      dexId: "unknown",
      url: t.coingeckoUrl,
      pairAddress: t.mint,
      baseToken: { address: t.mint, name: t.name, symbol: t.symbol },
      quoteToken: { address: "", name: "SOL", symbol: "SOL" },
      priceUsd: t.priceUsd != null ? String(t.priceUsd) : undefined,
      priceChange: { h24: t.change24h ?? undefined },
      volume: { h24: t.volume24h ?? undefined },
      marketCap: t.marketCap ?? undefined,
      liquidity: { usd: (t.liquidityScore || 1) * 10000 },
    };
    const gem = scoreDexPair(pairLike, heat.get(t.mint) || 0);
    if (!gem) continue;
    gem.source = "coingecko";
    gem.coingeckoId = t.id;
    gem.coingeckoUrl = t.coingeckoUrl;
    byMint.set(t.mint, gem);
  }

  let gems = [...byMint.values()];
  if (q) {
    // Prefer tokens that match the query text, then desk score
    const ql = q.toLowerCase();
    gems.sort((a, b) => {
      const hit = (g: GemCard) => {
        const sym = g.symbol.toLowerCase();
        const name = g.name.toLowerCase();
        if (g.mint === q || sym === ql) return 3;
        if (sym.startsWith(ql) || name === ql) return 2;
        if (sym.includes(ql) || name.includes(ql)) return 1;
        return 0;
      };
      const d = hit(b) - hit(a);
      if (d) return d;
      return b.score - a.score;
    });
  } else {
    gems.sort((a, b) => b.score - a.score);
  }

  await Promise.all(
    gems.slice(0, 20).map((g) =>
      prisma.gemSnapshot.create({
        data: {
          coingeckoId: g.coingeckoId,
          mint: g.mint,
          symbol: g.symbol,
          name: g.name,
          score: g.score,
          style: g.style,
          priceUsd: g.priceUsd ?? undefined,
          change24h: g.change24h ?? undefined,
          volume24h: g.volume24h ?? undefined,
          marketCap: g.marketCap ?? undefined,
          liquidityScore: g.liquidityScore,
          thesisJson: JSON.stringify(g.thesis),
          flagsJson: JSON.stringify(g.flags),
        },
      }),
    ),
  );

  return gems;
}

export async function analyzeSymbol(symbolOrId: string): Promise<GemCard | null> {
  // Prefer dex search for mint/symbol
  try {
    const pairs = await searchSolanaPairs(symbolOrId);
    const pair = pairs.find(
      (p) =>
        !isBluechipImpersonator(
          p.baseToken?.symbol,
          p.baseToken?.address,
          p.baseToken?.name,
        ) &&
        !looksLikeSpoofDepth({
          liquidityUsd: p.liquidity?.usd,
          marketCap: p.marketCap ?? p.fdv,
        }),
    );
    if (pair) {
      const heat = await heatForMints([pair.baseToken.address]);
      return scoreDexPair(pair, heat.get(pair.baseToken.address) || 0);
    }
  } catch {
    // fall through
  }
  const token = await getTokenScore(symbolOrId);
  if (!token?.mint) return null;
  const pairs = await searchSolanaPairs(token.mint);
  if (pairs[0]) {
    const heat = await heatForMints([token.mint]);
    const gem = scoreDexPair(pairs[0], heat.get(token.mint) || 0);
    if (!gem) return null;
    gem.coingeckoId = token.id;
    gem.coingeckoUrl = token.coingeckoUrl;
    gem.source = "fused";
    return gem;
  }
  return null;
}
