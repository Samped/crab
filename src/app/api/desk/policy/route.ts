import { NextRequest, NextResponse } from "next/server";
import { getUserDesk, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";

export async function PATCH(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const membership = await getUserDesk(user.id);
    if (membership.role === "VIEWER") {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const body = await req.json();
    const data: Record<string, unknown> = {};
    for (const key of [
      "maxPositionSol",
      "maxDailyLossSol",
      "maxDrawdownPct",
      "maxOpenPositions",
      "allowScalp",
      "allowSwing",
      "allowHold",
      "killSwitch",
      "mintDenylistJson",
      "venueAllowlistJson",
    ]) {
      if (body[key] !== undefined) data[key] = body[key];
    }
    const policy = await prisma.riskPolicy.update({
      where: { deskId: membership.deskId },
      data,
    });
    await audit(membership.deskId, "policy.updated", data);
    return NextResponse.json({ policy });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "error";
    return NextResponse.json({ error: msg }, { status: msg === "UNAUTHORIZED" ? 401 : 500 });
  }
}
