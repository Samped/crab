import { NextResponse } from "next/server";
import { getTokenScore, searchSolanaLongTail } from "@/lib/coingecko";


export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q") ?? undefined;
    const id = searchParams.get("id");
    if (id) {
      const token = await getTokenScore(id);
      return NextResponse.json({ token });
    }
    const tokens = await searchSolanaLongTail(q || undefined);
    return NextResponse.json({
      tokens,
      attribution: "Market data provided by CoinGecko",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Token fetch failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
