import { getTokenScore, searchSolanaLongTail } from "./coingecko";
import type { AgentMessage, TradeIntent, TokenScore } from "./types";

const SOL_MINT = "So11111111111111111111111111111111111111112";

function parseTrade(message: string): {
  side: "buy" | "sell";
  amountSol: number;
  symbol: string;
} | null {
  const buy =
    message.match(
      /\b(?:buy|claw\s*in|scoop)\s+\$?([\d.]+)\s*(?:sol\s+)?(?:of\s+)?([a-z0-9]+)/i,
    ) ||
    message.match(
      /\b(?:buy|claw\s*in|scoop)\s+([a-z0-9]+)\s+(?:with\s+)?\$?([\d.]+)\s*sol/i,
    );
  if (buy) {
    const a = buy[1];
    const b = buy[2];
    if (/^[\d.]+$/.test(a)) {
      return { side: "buy", amountSol: Number(a), symbol: b.toUpperCase() };
    }
    return { side: "buy", amountSol: Number(b), symbol: a.toUpperCase() };
  }

  const sell = message.match(
    /\b(?:sell|dump|claw\s*out)\s+(?:\$?([\d.]+)\s*sol\s+(?:of\s+)?)?([a-z0-9]+)/i,
  );
  if (sell) {
    return {
      side: "sell",
      amountSol: sell[1] ? Number(sell[1]) : 0.05,
      symbol: sell[2].toUpperCase(),
    };
  }
  return null;
}

function formatToken(t: TokenScore): string {
  const px = t.priceUsd != null ? `$${t.priceUsd}` : "n/a";
  const ch =
    t.change24h != null ? `${t.change24h.toFixed(2)}%` : "n/a";
  const vol =
    t.volume24h != null
      ? `$${Math.round(t.volume24h).toLocaleString()}`
      : "n/a";
  const mcap =
    t.marketCap != null
      ? `$${Math.round(t.marketCap).toLocaleString()}`
      : "n/a";
  return `**${t.symbol}** (${t.name})
- Price: ${px} | 24h: ${ch}
- Volume: ${vol} | Mcap: ${mcap}
- Liquidity score: ${t.liquidityScore}/10
- ${t.narrative}
- Data: [CoinGecko](${t.coingeckoUrl})${t.mint ? ` · mint \`${t.mint.slice(0, 4)}…${t.mint.slice(-4)}\`` : ""}`;
}

export async function runCrabAgent(
  message: string,
): Promise<Omit<AgentMessage, "id" | "createdAt">> {
  const lower = message.toLowerCase();
  const trade = parseTrade(message);

  if (trade) {
    const score = await getTokenScore(trade.symbol);
    if (!score) {
      return {
        role: "assistant",
        content: `Couldn't find **${trade.symbol}** on CoinGecko. Try a clearer ticker or CoinGecko id.`,
      };
    }
    if (!score.mint) {
      return {
        role: "assistant",
        content: `${formatToken(score)}

I found it on CoinGecko, but there's no Solana mint mapped. Pick a Solana-native token so I can route a Jupiter swap.`,
        tokens: [score],
      };
    }

    const intent: TradeIntent = {
      side: trade.side,
      symbol: score.symbol,
      mint: score.mint,
      amountSol: trade.amountSol,
      reason: `${trade.side === "buy" ? "Buy" : "Sell"} proposed after CoinGecko check`,
      score,
    };

    return {
      role: "assistant",
      content: `${formatToken(score)}

Ready to **${trade.side}** with ~**${trade.amountSol} SOL** via Jupiter.
Tap **Confirm in wallet** — I never move funds without your signature.
When one crab climbs, post it to the Bucket so the crew can climb too.`,
      intent,
      tokens: [score],
    };
  }

  if (
    lower.includes("long tail") ||
    lower.includes("find") ||
    lower.includes("scout") ||
    lower.includes("gem") ||
    lower.includes("hunt") ||
    lower.includes("research") ||
    lower.startsWith("show")
  ) {
    const q =
      message.replace(
        /\b(find|scout|hunt|research|show|me|long|tail|gems?|tokens?|solana)\b/gi,
        " ",
      ).trim() || undefined;
    const tokens = await searchSolanaLongTail(q);
    if (!tokens.length) {
      return {
        role: "assistant",
        content:
          "No long-tail Solana names crawled up the bucket this minute. Try another query.",
      };
    }
    const body = tokens
      .slice(0, 6)
      .map((t, i) => `${i + 1}. ${formatToken(t)}`)
      .join("\n\n");
    return {
      role: "assistant",
      content: `Scavenged the long tail (CoinGecko · Solana ecosystem):\n\n${body}\n\nSay \`buy 0.05 SOL of BONK\` (or any ticker) and I'll build a Jupiter swap for your wallet to sign.`,
      tokens,
    };
  }

  // Direct token lookup
  const maybeTicker = message.trim().split(/\s+/).pop();
  if (maybeTicker && /^[a-zA-Z0-9-]{2,20}$/.test(maybeTicker)) {
    const score = await getTokenScore(maybeTicker);
    if (score) {
      return {
        role: "assistant",
        content: `${formatToken(score)}\n\nWant in? Try \`buy 0.05 SOL of ${score.symbol}\` or \`sell 0.05 SOL ${score.symbol}\`.`,
        tokens: [score],
      };
    }
  }

  return {
    role: "assistant",
    content: `I'm **Crab** — your anti–crab-mentality trading agent.

I can:
1. **Scout** CoinGecko's Solana long tail → \`find long tail gems\`
2. **Score** a ticker → \`research WIF\`
3. **Buy / sell** via Jupiter (you sign) → \`buy 0.05 SOL of BONK\`

Crew over claws. Share finds in the Bucket so nobody gets pulled under alone.

_Market data by CoinGecko. SOL mint ${SOL_MINT.slice(0, 8)}…_`,
  };
}
