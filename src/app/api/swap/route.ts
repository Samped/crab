import { NextResponse } from "next/server";
import {
  SOL_MINT,
  buildJupiterSwapTransaction,
  getJupiterQuote,
  lamportsFromSol,
} from "@/lib/jupiter";


export async function POST(req: Request) {
  try {
    const body = await req.json();
    const side = body.side === "sell" ? "sell" : "buy";
    const mint = String(body.mint ?? "");
    const amountSol = Number(body.amountSol ?? 0);
    const userPublicKey = String(body.userPublicKey ?? "");

    if (!mint || !(amountSol > 0) || !userPublicKey) {
      return NextResponse.json(
        { error: "mint, amountSol, userPublicKey required" },
        { status: 400 },
      );
    }

    const lamports = lamportsFromSol(amountSol);
    let quote;
    if (side === "buy") {
      quote = await getJupiterQuote({
        inputMint: SOL_MINT,
        outputMint: mint,
        amount: lamports,
      });
    } else {
      // Sell ~amountSol worth of token: size input from CoinGecko price + decimals guess
      const priceUsd = Number(body.priceUsd ?? 0);
      const decimals = Number(body.decimals ?? 6);
      const solUsd = Number(body.solUsd ?? 0);
      if (!(priceUsd > 0) || !(solUsd > 0)) {
        return NextResponse.json(
          {
            error:
              "Sell needs priceUsd + solUsd from CoinGecko (agent attaches these).",
          },
          { status: 400 },
        );
      }
      const tokenAmount = (amountSol * solUsd) / priceUsd;
      const rawAmount = Math.max(1, Math.floor(tokenAmount * 10 ** decimals));
      quote = await getJupiterQuote({
        inputMint: mint,
        outputMint: SOL_MINT,
        amount: rawAmount,
      });
    }

    const tx = await buildJupiterSwapTransaction({
      quote,
      userPublicKey,
    });

    return NextResponse.json({
      swapTransaction: Buffer.from(tx.serialize()).toString("base64"),
      quote: {
        inAmount: quote.inAmount,
        outAmount: quote.outAmount,
        inputMint: quote.inputMint,
        outputMint: quote.outputMint,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Swap build failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
