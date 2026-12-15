export type TradeSide = "buy" | "sell";

export type TokenScore = {
  id: string;
  symbol: string;
  name: string;
  mint?: string;
  image?: string;
  priceUsd: number | null;
  change24h: number | null;
  volume24h: number | null;
  marketCap: number | null;
  liquidityScore: number;
  narrative: string;
  coingeckoUrl: string;
};

export type TradeIntent = {
  side: TradeSide;
  symbol: string;
  mint: string;
  amountSol: number;
  tokenAmount?: number;
  reason: string;
  score?: TokenScore;
};

export type AgentMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  intent?: TradeIntent;
  tokens?: TokenScore[];
  createdAt: number;
};

export type BucketPost = {
  id: string;
  wallet: string;
  kind: "claw" | "trade" | "tip";
  text: string;
  symbol?: string;
  mint?: string;
  side?: TradeSide;
  amountSol?: number;
  signature?: string;
  createdAt: number;
};
