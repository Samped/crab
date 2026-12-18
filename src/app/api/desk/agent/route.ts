import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { getUserDesk, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import {
  runExecutionTick,
  proposeAndMaybeExecute,
} from "@/lib/agent/orchestrator";
import { ensureSessionWallet } from "@/lib/session-wallet";
import { getConnection } from "@/lib/jupiter";
import { fetchSolUsd } from "@/lib/sol-price";

async function walletSolBalance(publicKey: string): Promise<number | null> {
  try {
    const lamports = await getConnection().getBalance(
      new PublicKey(publicKey),
      "confirmed",
    );
    return lamports / 1_000_000_000;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const membership = await getUserDesk(user.id);
    const sessionWallet = await ensureSessionWallet(membership.deskId);
    const [agent, positions, orders, fills, audits, policy, balanceSol, ownerBalanceSol, solUsd] =
      await Promise.all([
        prisma.agentState.findUnique({ where: { deskId: membership.deskId } }),
        prisma.position.findMany({
          where: { deskId: membership.deskId },
          orderBy: { openedAt: "desc" },
          take: 40,
        }),
        prisma.order.findMany({
          where: { deskId: membership.deskId },
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
        prisma.fill.findMany({
          where: { deskId: membership.deskId },
          orderBy: { createdAt: "desc" },
          take: 40,
          include: {
            order: {
              select: {
                side: true,
                symbol: true,
                amountSol: true,
                status: true,
                mode: true,
                mint: true,
              },
            },
          },
        }),
        prisma.auditLog.findMany({
          where: { deskId: membership.deskId },
          orderBy: { createdAt: "desc" },
          take: 40,
        }),
        prisma.riskPolicy.findUnique({ where: { deskId: membership.deskId } }),
        walletSolBalance(sessionWallet.publicKey),
        walletSolBalance(user.wallet),
        fetchSolUsd(),
      ]);

    let lastTick: unknown = null;
    if (agent?.lastTickJson) {
      try {
        lastTick = JSON.parse(agent.lastTickJson);
      } catch {
        lastTick = null;
      }
    }

    const open = positions.filter((p) => p.status === "OPEN");
    const openSol = open.reduce((s, p) => s + (p.entrySol || 0), 0);
    const unrealized = open.reduce((s, p) => s + (p.unrealizedPnl || 0), 0);
    const realizedClosed = positions
      .filter((p) => p.status !== "OPEN")
      .reduce((s, p) => s + (p.realizedPnl || 0), 0);

    // Live equity = session wallet SOL × live SOL/USD (API), not a paper default.
    const liveEquityUsd =
      balanceSol != null && solUsd != null && solUsd > 0
        ? balanceSol * solUsd
        : null;
    if (
      agent &&
      liveEquityUsd != null &&
      liveEquityUsd > 0 &&
      Math.abs((agent.equityUsd || 0) - liveEquityUsd) > 0.01
    ) {
      await prisma.agentState.update({
        where: { deskId: membership.deskId },
        data: { equityUsd: liveEquityUsd },
      });
      agent.equityUsd = liveEquityUsd;
    }

    return NextResponse.json({
      agent,
      positions,
      orders,
      fills,
      audits,
      policy,
      sessionWallet: {
        publicKey: sessionWallet.publicKey,
        balanceSol,
      },
      ownerWallet: user.wallet,
      ownerBalanceSol,
      solUsd,
      portfolio: {
        openCount: open.length,
        openSol,
        unrealizedPnlSol: unrealized,
        realizedPnlSol: realizedClosed,
        dailyPnlSol: agent?.dailyPnlSol ?? 0,
        equityUsd: liveEquityUsd ?? agent?.equityUsd ?? null,
      },
      lastTick,
      live: process.env.NEXT_PUBLIC_CRAB_LIVE === "1",
      dryRun: process.env.CRAB_DRY_RUN === "1",
      refreshedAt: new Date().toISOString(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "error";
    return NextResponse.json(
      { error: msg },
      { status: msg === "UNAUTHORIZED" ? 401 : 500 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const membership = await getUserDesk(user.id);
    if (membership.role === "VIEWER") {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const body = await req.json();
    const agent = await prisma.agentState.update({
      where: { deskId: membership.deskId },
      data: {
        ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
        ...(body.mode ? { mode: body.mode } : {}),
        ...(body.equityUsd !== undefined
          ? { equityUsd: Math.max(0, Number(body.equityUsd) || 0) }
          : {}),
        ...(body.tickMs !== undefined
          ? { tickMs: Math.max(8000, Math.min(120_000, Number(body.tickMs) || 12000)) }
          : {}),
        ...(body.maxConcurrent !== undefined
          ? {
              maxConcurrent:
                body.maxConcurrent == null
                  ? null
                  : Math.max(1, Math.min(10, Number(body.maxConcurrent) || 1)),
            }
          : {}),
        ...(body.screenerJson !== undefined
          ? {
              screenerJson:
                body.screenerJson == null
                  ? null
                  : typeof body.screenerJson === "string"
                    ? body.screenerJson
                    : JSON.stringify(body.screenerJson),
            }
          : {}),
        ...(body.scalpConfigJson !== undefined
          ? {
              scalpConfigJson:
                body.scalpConfigJson == null
                  ? null
                  : typeof body.scalpConfigJson === "string"
                    ? body.scalpConfigJson
                    : JSON.stringify(body.scalpConfigJson),
            }
          : {}),
        ...(body.scalpWatchJson !== undefined
          ? {
              scalpWatchJson:
                body.scalpWatchJson == null
                  ? null
                  : typeof body.scalpWatchJson === "string"
                    ? body.scalpWatchJson
                    : JSON.stringify(body.scalpWatchJson),
            }
          : {}),
      },
    });
    await audit(membership.deskId, "agent.updated", body);
    return NextResponse.json({ agent });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const membership = await getUserDesk(user.id);
    if (membership.role === "VIEWER") {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const body = await req.json();

    if (body.action === "tick") {
      if (body.equityUsd != null) {
        await prisma.agentState.update({
          where: { deskId: membership.deskId },
          data: {
            equityUsd: Math.max(0, Number(body.equityUsd) || 0),
          },
        });
      }
      const result = await runExecutionTick(membership.deskId, {
        equityUsd:
          body.equityUsd != null
            ? Math.max(0, Number(body.equityUsd) || 0)
            : undefined,
      });
      return NextResponse.json(result);
    }

    if (body.action === "trade") {
      const solUsd =
        body.solUsd != null && Number(body.solUsd) > 0
          ? Number(body.solUsd)
          : (await fetchSolUsd()) ?? undefined;
      const result = await proposeAndMaybeExecute({
        deskId: membership.deskId,
        side: body.side === "SELL" ? "SELL" : "BUY",
        mint: String(body.mint),
        symbol: String(body.symbol || "TOKEN"),
        amountSol: Number(body.amountSol),
        mode: body.mode || "SCALP",
        reason: String(body.reason || "Manual desk trade"),
        priceUsd: body.priceUsd,
        solUsd,
        coingeckoId: body.coingeckoId,
        dryRun: Boolean(body.dryRun),
        priority: "scalp",
      });
      return NextResponse.json(result);
    }

    if (body.action === "flatten") {
      const solUsd = (await fetchSolUsd()) ?? undefined;
      const opens = await prisma.position.findMany({
        where: { deskId: membership.deskId, status: "OPEN" },
      });
      const results = [];
      for (const pos of opens) {
        if (body.mint && pos.mint !== body.mint) continue;
        results.push(
          await proposeAndMaybeExecute({
            deskId: membership.deskId,
            side: "SELL",
            mint: pos.mint,
            symbol: pos.symbol,
            amountSol: pos.entrySol,
            mode: pos.mode,
            reason: "Force flatten",
            priceUsd: pos.markPriceUsd ?? pos.entryPriceUsd,
            solUsd,
            priority: "scalp",
          }),
        );
      }
      return NextResponse.json({ flattened: results.length, results });
    }

    return NextResponse.json({ error: "unknown action" }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
