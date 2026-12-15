import { NextResponse } from "next/server";
import { runProfitHunt, runProfitResearch } from "@/lib/research/agent";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q") || undefined;
    const mode = searchParams.get("mode") || "hunt";
    const equityRaw = searchParams.get("equityUsd");
    const equityUsd =
      equityRaw != null && equityRaw !== ""
        ? Math.max(0, Number(equityRaw) || 0)
        : 0;
    const brief =
      mode === "research"
        ? await runProfitResearch(q, equityUsd)
        : await runProfitHunt(q, equityUsd);
    return NextResponse.json(brief);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "research failed" },
      { status: 500 },
    );
  }
}
