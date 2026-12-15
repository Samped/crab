import { NextResponse } from "next/server";
import { browseSolanaTokens } from "@/lib/solana/browse";

function num(v: string | null): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Solana-wide token browser / search (DexScreener). */
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const sortRaw = searchParams.get("sort") || "volume";
    const sort =
      sortRaw === "mc" ||
      sortRaw === "pressure" ||
      sortRaw === "change" ||
      sortRaw === "age" ||
      sortRaw === "volume"
        ? sortRaw
        : "volume";

    const { tokens, scanned } = await browseSolanaTokens({
      q: searchParams.get("q") || undefined,
      maxMarketCapUsd: num(searchParams.get("maxMc")),
      minMarketCapUsd: num(searchParams.get("minMc")),
      minVolume1hUsd: num(searchParams.get("minVol")),
      minVolume24hUsd: num(searchParams.get("minVol24")),
      minPressure: num(searchParams.get("minPressure")),
      minLiquidityUsd: num(searchParams.get("minLiq")),
      maxAgeHours: num(searchParams.get("maxAge")),
      sort,
      limit: num(searchParams.get("limit")) ?? 100,
    });

    return NextResponse.json({
      tokens,
      scanned,
      source: searchParams.get("q") ? "search:dex+coingecko" : "tape:dex+coingecko",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "browse failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
