import { prisma } from "@/lib/db";
import type { EnrichedMarket } from "./enrich";
import type { FactorContext } from "./factors";
import { clamp, median, percentileRank, safeDiv } from "./math";

export type HorizonSign = "up" | "down" | "flat";

export type QuantDeep = {
  /** Multi-horizon return alignment −1..1 */
  tfAlignment: number;
  /** Short-horizon fighting long-horizon */
  horizonConflict: boolean;
  alignmentMatrix: {
    m5: HorizonSign;
    h1: HorizonSign;
    h6: HorizonSign;
    h24: HorizonSign;
  };
  /** Z-ish ranks vs universe */
  zReturn1h: number;
  zRush: number;
  zPressure: number;
  zLiquidity: number;
  /** Flow quality: informed flow proxy 0–100 */
  flowQuality: number;
  /** Impulse (spike) vs grind (sustained) */
  pathType: "IMPULSE" | "GRIND" | "CHOP" | "DUMP";
  pathScore: number;
  /** Peer cohort (similar mcap) relative strength 0–100 */
  peerRs: number;
  peerCohortSize: number;
  /** Persistence from prior GemSnapshots 0–100 */
  persistence: number;
  snapshotCount: number;
  /** Adverse selection / toxicity proxy 0–100 (higher = worse) */
  toxicity: number;
  /** Information ratio style: edge / instability */
  infoRatio: number;
  /** Structural notes for researchers */
  structureNotes: string[];
};

function signOf(x: number | null | undefined, thr = 1.2): HorizonSign {
  if (x == null) return "flat";
  if (x > thr) return "up";
  if (x < -thr) return "down";
  return "flat";
}

function zRank(value: number | null, universe: number[]) {
  if (value == null || !universe.length) return 50;
  return clamp(percentileRank(value, universe) * 100);
}

function mean(xs: number[]) {
  if (!xs.length) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function stdev(xs: number[]) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

export async function loadPersistence(mint: string): Promise<{
  persistence: number;
  snapshotCount: number;
  scoreSeries: number[];
}> {
  try {
    const snaps = await prisma.gemSnapshot.findMany({
      where: { mint },
      orderBy: { createdAt: "desc" },
      take: 24,
      select: { score: true, change24h: true, createdAt: true },
    });
    if (snaps.length < 2) {
      return { persistence: 40, snapshotCount: snaps.length, scoreSeries: snaps.map((s) => s.score) };
    }
    const scores = snaps.map((s) => s.score).reverse();
    // autocorrelation lag-1 on scores
    const a = scores.slice(0, -1);
    const b = scores.slice(1);
    const ma = mean(a);
    const mb = mean(b);
    let num = 0;
    let da = 0;
    let db = 0;
    for (let i = 0; i < a.length; i++) {
      num += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) ** 2;
      db += (b[i] - mb) ** 2;
    }
    const corr = da && db ? num / Math.sqrt(da * db) : 0;
    const trend =
      scores[scores.length - 1] > scores[0]
        ? 1
        : scores[scores.length - 1] < scores[0]
          ? -1
          : 0;
    const persistence = clamp(50 + corr * 35 + trend * 8 + Math.min(12, snaps.length));
    return { persistence, snapshotCount: snaps.length, scoreSeries: scores };
  } catch {
    return { persistence: 40, snapshotCount: 0, scoreSeries: [] };
  }
}

export function peerCohortRs(
  row: EnrichedMarket,
  universe: EnrichedMarket[],
): { peerRs: number; peerCohortSize: number } {
  const mcap = row.gem.marketCap;
  if (!mcap || mcap <= 0) return { peerRs: 50, peerCohortSize: 0 };
  const lo = mcap * 0.35;
  const hi = mcap * 2.8;
  const peers = universe.filter((u) => {
    const m = u.gem.marketCap;
    return m != null && m >= lo && m <= hi && u.gem.mint !== row.gem.mint;
  });
  if (!peers.length) return { peerRs: 50, peerCohortSize: 0 };
  const returns = peers
    .map((p) => p.gem.change1h)
    .filter((x): x is number => x != null);
  const mine = row.gem.change1h;
  if (mine == null || !returns.length) {
    return { peerRs: 50, peerCohortSize: peers.length };
  }
  return {
    peerRs: clamp(percentileRank(mine, returns) * 100),
    peerCohortSize: peers.length,
  };
}

export async function computeQuantDeep(
  row: EnrichedMarket,
  universe: EnrichedMarket[],
  ctx: FactorContext,
): Promise<QuantDeep> {
  const g = row.gem;
  const m5 = row.change5m;
  const h1 = g.change1h;
  const h6 = row.change6h;
  const h24 = g.change24h;
  const alignmentMatrix = {
    m5: signOf(m5, 0.8),
    h1: signOf(h1),
    h6: signOf(h6, 2),
    h24: signOf(h24, 3),
  };

  const signs = Object.values(alignmentMatrix);
  const upN = signs.filter((s) => s === "up").length;
  const downN = signs.filter((s) => s === "down").length;
  const tfAlignment = (upN - downN) / 4;

  const shortBull = (m5 ?? 0) > 0 || (h1 ?? 0) > 3;
  const longBear = (h6 ?? 0) < -5 || (h24 ?? 0) < -10;
  const shortBear = (m5 ?? 0) < 0 || (h1 ?? 0) < -3;
  const longBull = (h6 ?? 0) > 5 || (h24 ?? 0) > 10;
  const horizonConflict =
    (shortBull && longBear) || (shortBear && longBull);

  const rushUniv = universe
    .map((u) => u.volToLiq1h)
    .filter((x): x is number => x != null);
  const pressUniv = universe
    .map((u) => u.buySell1h)
    .filter((x): x is number => x != null);

  const zReturn1h = zRank(h1, ctx.ch1Universe);
  const zRush = zRank(row.volToLiq1h, rushUniv.length ? rushUniv : ctx.volLiqUniverse);
  const zPressure = zRank(row.buySell1h, pressUniv);
  const zLiquidity = zRank(g.liquidityUsd, ctx.liqUniverse);

  const rush = row.volToLiq1h ?? 0;
  const bs = row.buySell1h ?? 0.5;
  const bs5 = row.buySell5m ?? bs;
  const flowQuality = clamp(
    (bs * 40 + bs5 * 25 + Math.min(rush, 2) * 20) *
      (horizonConflict ? 0.75 : 1) -
      (Math.abs(h1 ?? 0) > 35 ? 12 : 0),
  );

  // Path type
  let pathType: QuantDeep["pathType"] = "CHOP";
  let pathScore = 40;
  const accel = row.priceAccel ?? 0;
  const volAccel = row.volumeAccel ?? 1;
  if ((h1 ?? 0) <= -12 && rush > 0.2) {
    pathType = "DUMP";
    pathScore = 55;
  } else if (Math.abs(h1 ?? 0) >= 12 && volAccel > 1.3 && Math.abs(accel) > 0.5) {
    pathType = "IMPULSE";
    pathScore = 70 + Math.min(20, Math.abs(h1 ?? 0) * 0.4);
  } else if (
    (h24 ?? 0) > 8 &&
    (h1 ?? 0) > 0 &&
    (h6 ?? 0) > 0 &&
    Math.abs(h1 ?? 0) < 15
  ) {
    pathType = "GRIND";
    pathScore = 65;
  }

  const { peerRs, peerCohortSize } = peerCohortRs(row, universe);
  const { persistence, snapshotCount, scoreSeries } = g.mint
    ? await loadPersistence(g.mint)
    : { persistence: 40, snapshotCount: 0, scoreSeries: [] };

  // Toxicity: vertical move + weakening pressure + thin LP
  const toxicity = clamp(
    (Math.abs(h1 ?? 0) > 20 ? 25 : 0) +
      ((bs5 < 0.48 && (h1 ?? 0) > 8) ? 22 : 0) +
      ((g.liquidityUsd ?? 0) < 15_000 ? 20 : 0) +
      (horizonConflict ? 15 : 0) +
      (rush > 1.5 ? 12 : 0),
  );

  const instability =
    Math.abs(m5 ?? 0) * 0.4 +
    Math.abs(accel) * 3 +
    stdev(scoreSeries.slice(-8)) * 0.35 +
    1;
  const edgeProxy = flowQuality * 0.5 + peerRs * 0.25 + persistence * 0.25;
  const infoRatio = clamp(safeDiv(edgeProxy, instability) * 12, 0, 100);

  const structureNotes: string[] = [];
  if (tfAlignment >= 0.5) {
    structureNotes.push(
      `Timeframes aligned bullish (${upN}/4 horizons up) — trend coherence supports continuation trades.`,
    );
  } else if (tfAlignment <= -0.5) {
    structureNotes.push(
      `Timeframes aligned bearish (${downN}/4 down) — long bias fights structure.`,
    );
  }
  if (horizonConflict) {
    structureNotes.push(
      "Short/long horizon conflict — mean-reversion and breakout traders will fight; require tighter invalidation.",
    );
  }
  if (pathType === "IMPULSE") {
    structureNotes.push(
      `Impulse path: fast displacement with volume accel ${volAccel.toFixed(2)}× — edge is timing, not averaging.`,
    );
  }
  if (pathType === "GRIND") {
    structureNotes.push(
      "Grind path: multi-hour constructive structure — better for scaled entries than FOMO spikes.",
    );
  }
  if (peerCohortSize >= 3) {
    structureNotes.push(
      `Among ${peerCohortSize} mcap peers, 1h RS sits at ${Math.round(peerRs)}th percentile.`,
    );
  }
  if (snapshotCount >= 3) {
    structureNotes.push(
      `Persistence ${Math.round(persistence)} across ${snapshotCount} prior desk snapshots — ${persistence >= 60 ? "signal recurring" : "unstable history"}.`,
    );
  }
  if (toxicity >= 55) {
    structureNotes.push(
      `Toxicity ${Math.round(toxicity)} — elevated adverse-selection risk; cut size or demand confirmation.`,
    );
  }
  if (flowQuality >= 65) {
    structureNotes.push(
      `Flow quality ${Math.round(flowQuality)} — buy pressure and rush agree more than they conflict.`,
    );
  }

  return {
    tfAlignment,
    horizonConflict,
    alignmentMatrix,
    zReturn1h,
    zRush,
    zPressure,
    zLiquidity,
    flowQuality: Math.round(flowQuality),
    pathType,
    pathScore: Math.round(clamp(pathScore)),
    peerRs: Math.round(peerRs),
    peerCohortSize,
    persistence: Math.round(persistence),
    snapshotCount,
    toxicity: Math.round(toxicity),
    infoRatio: Math.round(infoRatio),
    structureNotes,
  };
}

export function quantUniverseStats(rows: EnrichedMarket[]) {
  const ch1 = rows.map((r) => r.gem.change1h).filter((x): x is number => x != null);
  return {
    medianCh1: median(ch1),
    dispersion: stdev(ch1),
  };
}