import { NextRequest, NextResponse } from "next/server";
import { getUserDesk, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { audit } from "@/lib/audit";

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const membership = await getUserDesk(user.id);
    const keys = await prisma.apiKey.findMany({
      where: { deskId: membership.deskId, revokedAt: null },
      select: {
        id: true,
        name: true,
        prefix: true,
        createdAt: true,
        lastUsedAt: true,
      },
    });
    return NextResponse.json({ keys });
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
    const raw = `crab_${randomToken(24)}`;
    const key = await prisma.apiKey.create({
      data: {
        deskId: membership.deskId,
        userId: user.id,
        name: String(body.name || "default"),
        keyHash: sha256Hex(raw),
        prefix: raw.slice(0, 12),
      },
    });
    await audit(membership.deskId, "api_key.created", { id: key.id, prefix: key.prefix });
    return NextResponse.json({
      key: {
        id: key.id,
        name: key.name,
        prefix: key.prefix,
        secret: raw,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "error" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const membership = await getUserDesk(user.id);
    if (membership.role !== "ADMIN") {
      return NextResponse.json({ error: "admin only" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
    await prisma.apiKey.update({
      where: { id },
      data: { revokedAt: new Date() },
    });
    await audit(membership.deskId, "api_key.revoked", { id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "error" },
      { status: 500 },
    );
  }
}
