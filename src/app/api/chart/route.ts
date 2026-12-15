import { NextResponse } from "next/server";
import {
  fetchMintChart,
  listAvailableTimeframes,
  pickDefaultTimeframe,
  type ChartTimeframe,
} from "@/lib/chart";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const mint = searchParams.get("mint");
    if (!mint) {
      return NextResponse.json({ error: "mint required" }, { status: 400 });
    }
    if (!process.env.COINGECKO_API_KEY?.trim()) {
      return NextResponse.json(
        {
          error: "COINGECKO_API_KEY missing — real OHLCV required",
          candles: [],
          availableTimeframes: [],
        },
        { status: 503 },
      );
    }

    const availableTimeframes = await listAvailableTimeframes(mint);

    // Availability-only probe (no candles)
    if (searchParams.get("availability") === "1") {
      return NextResponse.json({
        mint,
        availableTimeframes,
        count: 0,
        candles: [],
      });
    }

    let timeframe = (searchParams.get("tf") || "1h") as ChartTimeframe;
    if (
      availableTimeframes.length &&
      !availableTimeframes.includes(timeframe)
    ) {
      timeframe = pickDefaultTimeframe(availableTimeframes) || timeframe;
    }

    // Always attempt a real fetch — never block on a failed availability probe
    const candles = await fetchMintChart({ mint, timeframe });
    const served = new Set<ChartTimeframe>(availableTimeframes);
    if (candles.length > 1) served.add(timeframe);
    const available = (
      ["1m", "5m", "15m", "1h", "4h", "1d"] as ChartTimeframe[]
    ).filter((tf) => served.has(tf));

    if (candles.length < 2) {
      return NextResponse.json({
        candles: [],
        mint,
        timeframe,
        availableTimeframes: available,
        count: 0,
        real: false,
        error: "No real OHLCV from CoinGecko/GeckoTerminal for this pool",
      });
    }

    return NextResponse.json({
      candles,
      mint,
      timeframe,
      availableTimeframes: available,
      count: candles.length,
      real: true,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "chart failed",
        candles: [],
        availableTimeframes: [],
      },
      { status: 500 },
    );
  }
}
