import { NextRequest, NextResponse } from "next/server";
import { getUserDesk, requireUser } from "@/lib/auth";
import { withdrawSessionSol } from "@/lib/solana/withdraw-sol";

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const membership = await getUserDesk(user.id);
    if (membership.role === "VIEWER") {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const to = String(body.to || user.wallet || "").trim();
    const amountSol = Number(body.amountSol);
    if (!to) {
      return NextResponse.json({ error: "destination required" }, { status: 400 });
    }

    const result = await withdrawSessionSol({
      deskId: membership.deskId,
      to,
      amountSol,
    });
    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "withdraw failed";
    const status =
      msg === "UNAUTHORIZED" ? 401 : msg === "forbidden" ? 403 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
