import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { runExecutionTick } from "@/lib/agent/orchestrator";

export const maxDuration = 60;

function workerAuthorized(req: Request): boolean {
  const worker = process.env.CRAB_WORKER_SECRET;
  const cron = process.env.CRON_SECRET;
  if (!worker && !cron) return true;
  const bearer = req.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "")
    .trim();
  const hdr = req.headers.get("x-crab-worker-secret");
  if (worker && (hdr === worker || bearer === worker)) return true;
  if (cron && bearer === cron) return true;
  return false;
}

/** Cron/worker endpoint: tick armed desks + desks with open risk. */
async function tick(req: Request) {
  if (!workerAuthorized(req)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const [armed, openPos] = await Promise.all([
    prisma.agentState.findMany({
      where: { enabled: true },
      select: { deskId: true, equityUsd: true },
    }),
    prisma.position.findMany({
      where: { status: "OPEN" },
      select: { deskId: true },
      distinct: ["deskId"],
    }),
  ]);

  const byDesk = new Map(armed.map((a) => [a.deskId, a.equityUsd]));
  const missing = openPos.map((p) => p.deskId).filter((id) => !byDesk.has(id));
  if (missing.length) {
    const extras = await prisma.agentState.findMany({
      where: { deskId: { in: missing } },
      select: { deskId: true, equityUsd: true },
    });
    for (const e of extras) byDesk.set(e.deskId, e.equityUsd);
  }

  const results = [];
  for (const [deskId, equityUsd] of byDesk) {
    try {
      results.push({
        deskId,
        ...(await runExecutionTick(deskId, {
          equityUsd: equityUsd > 0 ? equityUsd : undefined,
        })),
      });
    } catch (err) {
      results.push({
        deskId,
        error: err instanceof Error ? err.message : "tick failed",
      });
    }
  }
  return NextResponse.json({ count: results.length, results });
}

export async function POST(req: Request) {
  return tick(req);
}

/** Vercel Cron calls GET. */
export async function GET(req: Request) {
  return tick(req);
}
