import type { TokenScore } from "./types";
import { cgFetch } from "./cg-client";

function scoreLiquidity(volume: number | null, mcap: number | null): number {
  if (!volume) return 1;
  if (!mcap || mcap <= 0) return Math.min(10, Math.log10(volume + 10));
  const ratio = volume / mcap;
  return Math.max(1, Math.min(10, Math.round(ratio * 40 + 2)));
}

function narrativeFor(token: {
  symbol: string;
  change24h: number | null;
  volume24h: number | null;
  marketCap: number | null;
}): string {
  const ch = token.change24h ?? 0;
  const vol = token.volume24h ?? 0;
  const mcap = token.marketCap ?? 0;
  if (mcap > 0 && mcap < 50_000_000 && vol > 500_000 && ch > 5) {
    return `${token.symbol} is moving in the long tail — solid volume vs small float.`;
  }
  if (ch < -8 && vol > 200_000) {
    return `${token.symbol} is bleeding — possible crab-bucket dump or entry for scavengers.`;
  }
  if (vol < 50_000) {
    return `${token.symbol} is thin — claw carefully, slippage will bite.`;
  }
  return `${token.symbol} looks active enough for a crew scout. Verify liquidity before you buy.`;
}

export async function searchSolanaLongTail(query?: string): Promise<TokenScore[]> {
  if (query && query.trim().length > 0) {
    const data = (await cgFetch(
      `/search?query=${encodeURIComponent(query.trim())}`,
      { revalidate: 60 },
    )) as { coins?: Array<{ id: string }> };
    const coins = (data.coins ?? []).slice(0, 8);
    const detailed: TokenScore[] = [];
    for (const coin of coins) {
      try {
        const score = await getTokenScore(coin.id);
        if (score) detailed.push(score);
      } catch {
        // skip failed coins
      }
    }
    return detailed;
  }

  const markets = (await cgFetch(
    `/coins/markets?vs_currency=usd&category=solana-ecosystem&order=volume_desc&per_page=25&page=1&sparkline=false&price_change_percentage=24h`,
    { revalidate: 60 },
  )) as Array<Record<string, unknown>>;

  const filtered = markets
    .filter((m) => {
      const mcap = Number(m.market_cap ?? 0);
      return mcap > 0 && mcap < 500_000_000;
    })
    .slice(0, 12);

  return filtered.map((m) => {
    const symbol = String(m.symbol ?? "").toUpperCase();
    const change24h =
      m.price_change_percentage_24h != null
        ? Number(m.price_change_percentage_24h)
        : null;
    const volume24h = m.total_volume != null ? Number(m.total_volume) : null;
    const marketCap = m.market_cap != null ? Number(m.market_cap) : null;
    const token = {
      id: String(m.id),
      symbol,
      name: String(m.name ?? symbol),
      image: m.image ? String(m.image) : undefined,
      priceUsd: m.current_price != null ? Number(m.current_price) : null,
      change24h,
      volume24h,
      marketCap,
      liquidityScore: scoreLiquidity(volume24h, marketCap),
      narrative: "",
      coingeckoUrl: `https://www.coingecko.com/en/coins/${m.id}`,
    };
    token.narrative = narrativeFor(token);
    return token;
  });
}

export async function getTokenScore(idOrSymbol: string): Promise<TokenScore | null> {
  let id = idOrSymbol.toLowerCase();

  if (!id.includes("-") && id.length <= 12) {
    const data = (await cgFetch(`/search?query=${encodeURIComponent(id)}`, {
      revalidate: 60,
    })) as { coins?: Array<{ id: string }> };
    const hit = (data.coins ?? [])[0];
    if (!hit) return null;
    id = hit.id;
  }

  const coin = (await cgFetch(
    `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false`,
    { revalidate: 60 },
  )) as {
    id: string;
    symbol?: string;
    name?: string;
    image?: { small?: string };
    platforms?: Record<string, string>;
    market_data?: {
      price_change_percentage_24h?: number;
      total_volume?: { usd?: number };
      market_cap?: { usd?: number };
      current_price?: { usd?: number };
    };
  };

  const market = coin.market_data ?? {};
  const platforms = coin.platforms ?? {};
  const mint = platforms.solana || platforms["solana"] || undefined;

  const symbol = String(coin.symbol ?? "").toUpperCase();
  const change24h =
    market.price_change_percentage_24h != null
      ? Number(market.price_change_percentage_24h)
      : null;
  const volume24h =
    market.total_volume?.usd != null ? Number(market.total_volume.usd) : null;
  const marketCap =
    market.market_cap?.usd != null ? Number(market.market_cap.usd) : null;

  const token: TokenScore = {
    id: coin.id,
    symbol,
    name: coin.name ?? symbol,
    mint: mint || undefined,
    image: coin.image?.small,
    priceUsd:
      market.current_price?.usd != null
        ? Number(market.current_price.usd)
        : null,
    change24h,
    volume24h,
    marketCap,
    liquidityScore: scoreLiquidity(volume24h, marketCap),
    narrative: "",
    coingeckoUrl: `https://www.coingecko.com/en/coins/${coin.id}`,
  };
  token.narrative = narrativeFor(token);
  return token;
}
