import { NextResponse } from "next/server";
import { analyzeSymbol, runGemRadar } from "@/lib/radar/scorer";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q") || undefined;
    const id = searchParams.get("id");
    if (id) {
      const gem = await analyzeSymbol(id);
      return NextResponse.json({
        gem,
        attribution: "Market data provided by CoinGecko",
      });
    }
    const gems = await runGemRadar(q);
    return NextResponse.json({
      gems,
      attribution: "Market data provided by CoinGecko",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "radar failed" },
      { status: 500 },
    );
  }
}
