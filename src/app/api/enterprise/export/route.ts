import { NextRequest, NextResponse } from "next/server";
import { getUserDesk, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const membership = await getUserDesk(user.id);
    const { searchParams } = new URL(req.url);
    const kind = searchParams.get("kind") || "audit";

    if (kind === "pnl") {
      const positions = await prisma.position.findMany({
        where: { deskId: membership.deskId },
        orderBy: { openedAt: "desc" },
      });
      const header = "id,symbol,mint,status,mode,entrySol,entryPriceUsd,realizedPnl,openedAt,closedAt\n";
      const rows = positions
        .map((p) =>
          [
            p.id,
            p.symbol,
            p.mint,
            p.status,
            p.mode,
            p.entrySol,
            p.entryPriceUsd,
            p.realizedPnl,
            p.openedAt.toISOString(),
            p.closedAt?.toISOString() || "",
          ].join(","),
        )
        .join("\n");
      return new NextResponse(header + rows, {
        headers: {
          "Content-Type": "text/csv",
          "Content-Disposition": 'attachment; filename="crab-pnl.csv"',
        },
      });
    }

    const logs = await prisma.auditLog.findMany({
      where: { deskId: membership.deskId },
      orderBy: { createdAt: "desc" },
      take: 500,
    });
    const header = "id,action,detail,createdAt\n";
    const rows = logs
      .map((l) =>
        [l.id, l.action, JSON.stringify(l.detail).replaceAll(",", ";"), l.createdAt.toISOString()].join(
          ",",
        ),
      )
      .join("\n");
    return new NextResponse(header + rows, {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": 'attachment; filename="crab-audit.csv"',
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "error";
    return NextResponse.json({ error: msg }, { status: msg === "UNAUTHORIZED" ? 401 : 500 });
  }
}
