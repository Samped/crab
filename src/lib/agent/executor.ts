import { Connection, PublicKey } from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  getAccount,
  getMint,
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
} from "@solana/spl-token";
import {
  SOL_MINT,
  buildJupiterSwapTransaction,
  getJupiterQuote,
  lamportsFromSol,
} from "../jupiter";
import { loadSessionKeypair } from "../session-wallet";
import { prisma } from "../db";
import { audit } from "../audit";

export type ExecPriority = "scalp" | "normal";

function connection() {
  return new Connection(
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ||
      "https://api.mainnet-beta.solana.com",
    "confirmed",
  );
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<null>((resolve) => {
        t = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    if (t) clearTimeout(t);
  }
}

/**
 * Resolve wallet token raw balance + decimals (SPL or Token-2022).
 */
export async function getTokenBalanceRaw(
  owner: PublicKey,
  mint: string,
): Promise<{ amount: bigint; decimals: number; uiAmount: number }> {
  const conn = connection();
  const mintPk = new PublicKey(mint);

  let mintInfo = await withTimeout(
    getMint(conn, mintPk, "confirmed", TOKEN_PROGRAM_ID),
    4000,
  );
  let programId = TOKEN_PROGRAM_ID;
  if (!mintInfo) {
    mintInfo = await withTimeout(
      getMint(conn, mintPk, "confirmed", TOKEN_2022_PROGRAM_ID),
      4000,
    );
    programId = TOKEN_2022_PROGRAM_ID;
  }
  if (!mintInfo) {
    throw new Error(`Mint unavailable: ${mint}`);
  }

  const ata = getAssociatedTokenAddressSync(mintPk, owner, false, programId);
  const acct = await withTimeout(
    getAccount(conn, ata, "confirmed", programId),
    4000,
  );
  if (!acct) {
    return { amount: BigInt(0), decimals: mintInfo.decimals, uiAmount: 0 };
  }
  const uiAmount = Number(acct.amount) / 10 ** mintInfo.decimals;
  return {
    amount: acct.amount,
    decimals: mintInfo.decimals,
    uiAmount,
  };
}

export async function executeDelegatedSwap(params: {
  deskId: string;
  orderId: string;
  side: "BUY" | "SELL";
  mint: string;
  amountSol: number;
  priceUsd?: number;
  solUsd?: number;
  /** Sell raw amount override; else nearly-full wallet balance */
  tokenRawAmount?: bigint | number | string;
  priority?: ExecPriority;
}): Promise<{
  signature: string;
  quote: Awaited<ReturnType<typeof getJupiterQuote>>;
  latencyMs: number;
  outAmount: string;
  inAmount: string;
  decimals?: number;
}> {
  const started = Date.now();
  const priority = params.priority ?? "scalp";
  const slippageBps = priority === "scalp" ? 250 : 100;

  const kp = await loadSessionKeypair(params.deskId);
  const conn = connection();
  const lamports = lamportsFromSol(params.amountSol);

  let quote;
  let decimals: number | undefined;

  if (params.side === "BUY") {
    quote = await getJupiterQuote({
      inputMint: SOL_MINT,
      outputMint: params.mint,
      amount: lamports,
      slippageBps,
    });
  } else {
    let rawAmount: bigint;
    if (params.tokenRawAmount != null) {
      rawAmount = BigInt(params.tokenRawAmount);
      const bal = await getTokenBalanceRaw(kp.publicKey, params.mint);
      decimals = bal.decimals;
    } else {
      const bal = await getTokenBalanceRaw(kp.publicKey, params.mint);
      decimals = bal.decimals;
      rawAmount = bal.amount;
    }
    if (rawAmount <= BigInt(0)) {
      throw new Error("No token balance to sell");
    }
    const sellRaw =
      rawAmount > BigInt(1000)
        ? (rawAmount * BigInt(995)) / BigInt(1000)
        : rawAmount;
    const sellNum =
      sellRaw > BigInt(Number.MAX_SAFE_INTEGER)
        ? Number.MAX_SAFE_INTEGER
        : Number(sellRaw);
    quote = await getJupiterQuote({
      inputMint: params.mint,
      outputMint: SOL_MINT,
      amount: sellNum,
      slippageBps,
    });
  }

  const tx = await buildJupiterSwapTransaction({
    quote,
    userPublicKey: kp.publicKey.toBase58(),
    prioritizationFeeLamports: priority === "scalp" ? "auto" : undefined,
  });
  tx.sign([kp]);

  const raw = tx.serialize();
  const signature = await conn.sendRawTransaction(raw, {
    skipPreflight: priority === "scalp",
    maxRetries: priority === "scalp" ? 2 : 3,
  });
  await conn.confirmTransaction(signature, "confirmed");

  const latencyMs = Date.now() - started;

  await prisma.order.update({
    where: { id: params.orderId },
    data: { status: "FILLED", signature },
  });

  await prisma.fill.create({
    data: {
      deskId: params.deskId,
      orderId: params.orderId,
      signature,
      amountIn: quote.inAmount,
      amountOut: quote.outAmount,
      priceUsd: params.priceUsd,
    },
  });

  await audit(params.deskId, "order.filled", {
    orderId: params.orderId,
    signature,
    side: params.side,
    mint: params.mint,
    latencyMs,
    priority,
  });

  return {
    signature,
    quote,
    latencyMs,
    outAmount: quote.outAmount,
    inAmount: quote.inAmount,
    decimals,
  };
}
