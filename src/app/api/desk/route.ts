import { NextRequest, NextResponse } from "next/server";
import { getUserDesk, requireUser } from "@/lib/auth";
import { ensureSessionWallet } from "@/lib/session-wallet";
import { prisma } from "@/lib/db";

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const membership = await getUserDesk(user.id);
    const sessionWallet = await ensureSessionWallet(membership.deskId);
    const openPositions = await prisma.position.count({
      where: { deskId: membership.deskId, status: "OPEN" },
    });
    return NextResponse.json({
      user: { id: user.id, wallet: user.wallet },
      desk: membership.desk,
      role: membership.role,
      sessionWallet: { publicKey: sessionWallet.publicKey },
      openPositions,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "error";
    const status = msg === "UNAUTHORIZED" ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
