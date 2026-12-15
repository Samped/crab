import { prisma } from "../db";
import { runExecutionTick } from "./orchestrator";

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

/**
 * Desks that need a tick: armed agents, plus any desk still holding OPEN
 * positions so stops/TPs keep running after pause / kill.
 */
async function desksNeedingTick(): Promise<
  { deskId: string; equityUsd: number }[]
> {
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

  return [...byDesk.entries()].map(([deskId, equityUsd]) => ({
    deskId,
    equityUsd,
  }));
}

/**
 * In-process durable tick for armed desks (survives without browser open).
 * Prefer `npm run worker` in production; this backs `next dev` / single-node.
 */
export function startAgentScheduler() {
  if (timer) return;
  const enabled = process.env.CRAB_AGENT_SCHEDULER !== "0";
  if (!enabled) return;

  const baseMs = Math.max(
    8_000,
    Number(process.env.CRAB_AGENT_TICK_MS || 12_000) || 12_000,
  );

  const tickAll = async () => {
    if (running) return;
    running = true;
    try {
      const desks = await desksNeedingTick();
      for (const a of desks) {
        try {
          await runExecutionTick(a.deskId, {
            equityUsd: a.equityUsd > 0 ? a.equityUsd : undefined,
          });
        } catch (err) {
          console.warn(
            "[crab-scheduler]",
            a.deskId,
            err instanceof Error ? err.message : err,
          );
        }
      }
    } catch (err) {
      console.warn(
        "[crab-scheduler]",
        err instanceof Error ? err.message : err,
      );
    } finally {
      running = false;
    }
  };

  timer = setInterval(() => {
    void tickAll();
  }, baseMs);
  // Don't keep process alive solely for timer in serverless — but fine for next start
  if (typeof timer === "object" && "unref" in timer) {
    timer.unref?.();
  }
  console.info(`[crab-scheduler] armed desks every ${baseMs}ms`);
}

export function stopAgentScheduler() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
