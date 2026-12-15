import {
  Connection,
  PublicKey,
  VersionedTransaction,
} from "@solana/web3.js";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
const JUP_QUOTE = "https://lite-api.jup.ag/swap/v1/quote";
const JUP_SWAP = "https://lite-api.jup.ag/swap/v1/swap";

export type QuoteResult = {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  raw: unknown;
};

export async function getJupiterQuote(params: {
  inputMint: string;
  outputMint: string;
  amount: number; // integer atomic units
  slippageBps?: number;
}): Promise<QuoteResult> {
  const sp = new URLSearchParams({
    inputMint: params.inputMint,
    outputMint: params.outputMint,
    amount: String(params.amount),
    slippageBps: String(params.slippageBps ?? 100),
  });
  const res = await fetch(`${JUP_QUOTE}?${sp.toString()}`);
  if (!res.ok) {
    throw new Error(`Jupiter quote failed: ${await res.text()}`);
  }
  const raw = await res.json();
  return {
    inputMint: params.inputMint,
    outputMint: params.outputMint,
    inAmount: String(raw.inAmount),
    outAmount: String(raw.outAmount),
    otherAmountThreshold: String(raw.otherAmountThreshold),
    raw,
  };
}

export async function buildJupiterSwapTransaction(params: {
  quote: QuoteResult;
  userPublicKey: string;
  prioritizationFeeLamports?: "auto" | number;
}): Promise<VersionedTransaction> {
  const res = await fetch(JUP_SWAP, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      quoteResponse: params.quote.raw,
      userPublicKey: params.userPublicKey,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      ...(params.prioritizationFeeLamports != null
        ? { prioritizationFeeLamports: params.prioritizationFeeLamports }
        : {}),
    }),
  });
  if (!res.ok) {
    throw new Error(`Jupiter swap failed: ${await res.text()}`);
  }
  const data = await res.json();
  const swapTransactionBuf = Buffer.from(data.swapTransaction, "base64");
  return VersionedTransaction.deserialize(swapTransactionBuf);
}

export function getConnection() {
  const rpc =
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ||
    "https://api.mainnet-beta.solana.com";
  return new Connection(rpc, "confirmed");
}

export function lamportsFromSol(sol: number) {
  return Math.round(sol * 1_000_000_000);
}

export function isValidPubkey(value: string) {
  try {
    // eslint-disable-next-line no-new
    new PublicKey(value);
    return true;
  } catch {
    return false;
  }
}
