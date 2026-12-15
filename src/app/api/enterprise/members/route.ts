import { NextRequest, NextResponse } from "next/server";
import { getUserDesk, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const membership = await getUserDesk(user.id);
    const members = await prisma.deskMember.findMany({
      where: { deskId: membership.deskId },
      include: { user: { select: { id: true, wallet: true } } },
    });
    return NextResponse.json({ members, role: membership.role });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "error";
    return NextResponse.json({ error: msg }, { status: msg === "UNAUTHORIZED" ? 401 : 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const membership = await getUserDesk(user.id);
    if (membership.role !== "ADMIN") {
      return NextResponse.json({ error: "admin only" }, { status: 403 });
    }
    const body = await req.json();
    const wallet = String(body.wallet || "");
    const role = body.role === "VIEWER" ? "VIEWER" : body.role === "ADMIN" ? "ADMIN" : "TRADER";
    if (!wallet) return NextResponse.json({ error: "wallet required" }, { status: 400 });

    const invitee = await prisma.user.upsert({
      where: { wallet },
      create: { wallet },
      update: {},
    });
    const member = await prisma.deskMember.upsert({
      where: {
        deskId_userId: { deskId: membership.deskId, userId: invitee.id },
      },
      create: { deskId: membership.deskId, userId: invitee.id, role },
      update: { role },
    });
    await audit(membership.deskId, "member.upserted", { wallet, role });
    return NextResponse.json({ member });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "error" },
      { status: 500 },
    );
  }
}
