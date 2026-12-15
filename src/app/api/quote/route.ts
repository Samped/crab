import { NextResponse } from "next/server";
import {
  SOL_MINT,
  getJupiterQuote,
  lamportsFromSol,
} from "@/lib/jupiter";


export async function POST(req: Request) {
  try {
    const body = await req.json();
    const side = body.side === "sell" ? "sell" : "buy";
    const mint = String(body.mint ?? "");
    const amountSol = Number(body.amountSol ?? 0);
    if (!mint || !(amountSol > 0)) {
      return NextResponse.json(
        { error: "mint and amountSol required" },
        { status: 400 },
      );
    }

    const lamports = lamportsFromSol(amountSol);
    const quote =
      side === "buy"
        ? await getJupiterQuote({
            inputMint: SOL_MINT,
            outputMint: mint,
            amount: lamports,
          })
        : await getJupiterQuote({
            inputMint: mint,
            outputMint: SOL_MINT,
            // For MVP sell path: treat amountSol as approximate SOL out target
            // by quoting a buy-sized notional; UI should prefer buy-first demos.
            amount: lamports,
          });

    return NextResponse.json({ quote });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Quote failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
