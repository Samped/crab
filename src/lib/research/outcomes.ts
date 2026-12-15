import { prisma } from "@/lib/db";
import { clamp } from "./math";

export type CalibrationSnapshot = {
  samples: number;
  enterHitRate1h: number | null;
  enterAvgRet1h: number | null;
  avoidAvoidedLoss1h: number | null;
  /** Multiplier applied to confidence / hunt (0.75–1.25) */
  confidenceMult: number;
  /** Multiplier for ENTER bias */
  enterMult: number;
  summary: string;
};

let calibCache: { at: number; value: CalibrationSnapshot } | null = null;
const CALIB_TTL = 5 * 60_000;

/**
 * Record a research call for later forward-return labelling.
 */
export async function recordOutcomeSignal(args: {
  mint: string;
  symbol: string;
  action: string;
  profitScore: number;
  huntScore?: number | null;
  confidence: number;
  priceUsd: number | null;
  safetyScore?: number | null;
  execQuality?: number | null;
}): Promise<void> {
  if (!args.priceUsd || !(args.priceUsd > 0)) return;
  try {
    await prisma.researchOutcome.create({
      data: {
        mint: args.mint,
        symbol: args.symbol,
        action: args.action,
        profitScore: args.profitScore,
        huntScore: args.huntScore ?? undefined,
        confidence: args.confidence,
        priceAtEntry: args.priceUsd,
        safetyScore: args.safetyScore ?? undefined,
        execQuality: args.execQuality ?? undefined,
      },
    });
  } catch {
    /* best effort */
  }
}

/**
 * Label unlabeled outcomes with current prices (1h / 4h windows).
 */
export async function labelOutcomes(
  priceByMint: Map<string, number>,
): Promise<number> {
  const now = Date.now();
  try {
    const rows = await prisma.researchOutcome.findMany({
      where: { labeledAt: null },
      orderBy: { createdAt: "asc" },
      take: 200,
    });
    let n = 0;
    for (const row of rows) {
      const ageMs = now - row.createdAt.getTime();
      const px = priceByMint.get(row.mint);
      if (!px || !(px > 0)) continue;

      const data: {
        price1h?: number;
        ret1h?: number;
        price4h?: number;
        ret4h?: number;
        labeledAt?: Date;
      } = {};

      if (ageMs >= 55 * 60_000 && row.price1h == null) {
        data.price1h = px;
        data.ret1h = ((px - row.priceAtEntry) / row.priceAtEntry) * 100;
      }
      if (ageMs >= 3.5 * 60 * 60_000 && row.price4h == null) {
        data.price4h = px;
        data.ret4h = ((px - row.priceAtEntry) / row.priceAtEntry) * 100;
      }
      if (data.ret1h != null && (data.ret4h != null || ageMs >= 4 * 60 * 60_000)) {
        data.labeledAt = new Date();
      }
      if (Object.keys(data).length) {
        await prisma.researchOutcome.update({
          where: { id: row.id },
          data,
        });
        n += 1;
      }
    }
    return n;
  } catch {
    return 0;
  }
}

/**
 * Empirical calibration from labeled ENTER/AVOID history.
 */
export async function getCalibration(): Promise<CalibrationSnapshot> {
  if (calibCache && Date.now() - calibCache.at < CALIB_TTL) {
    return calibCache.value;
  }

  const fallback: CalibrationSnapshot = {
    samples: 0,
    enterHitRate1h: null,
    enterAvgRet1h: null,
    avoidAvoidedLoss1h: null,
    confidenceMult: 1,
    enterMult: 1,
    summary: "No labeled outcomes yet — using uncalibrated priors.",
  };

  try {
    const labeled = await prisma.researchOutcome.findMany({
      where: { ret1h: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 400,
    });
    if (labeled.length < 8) {
      calibCache = { at: Date.now(), value: fallback };
      return fallback;
    }

    const enters = labeled.filter((r) => r.action === "ENTER");
    const avoids = labeled.filter((r) => r.action === "AVOID");
    const enterHits = enters.filter((r) => (r.ret1h ?? 0) > 0);
    const enterHitRate1h = enters.length
      ? enterHits.length / enters.length
      : null;
    const enterAvgRet1h = enters.length
      ? enters.reduce((s, r) => s + (r.ret1h ?? 0), 0) / enters.length
      : null;
    const avoidAvoidedLoss1h = avoids.length
      ? avoids.filter((r) => (r.ret1h ?? 0) < 0).length / avoids.length
      : null;

    let confidenceMult = 1;
    let enterMult = 1;
    if (enterHitRate1h != null) {
      if (enterHitRate1h >= 0.58) {
        confidenceMult = 1.12;
        enterMult = 1.1;
      } else if (enterHitRate1h >= 0.5) {
        confidenceMult = 1.04;
        enterMult = 1.03;
      } else if (enterHitRate1h < 0.42) {
        confidenceMult = 0.86;
        enterMult = 0.82;
      } else if (enterHitRate1h < 0.48) {
        confidenceMult = 0.93;
        enterMult = 0.9;
      }
    }
    if (enterAvgRet1h != null && enterAvgRet1h < -2) {
      enterMult *= 0.88;
      confidenceMult *= 0.92;
    }

    const value: CalibrationSnapshot = {
      samples: labeled.length,
      enterHitRate1h:
        enterHitRate1h != null
          ? Math.round(enterHitRate1h * 1000) / 1000
          : null,
      enterAvgRet1h:
        enterAvgRet1h != null ? Math.round(enterAvgRet1h * 100) / 100 : null,
      avoidAvoidedLoss1h:
        avoidAvoidedLoss1h != null
          ? Math.round(avoidAvoidedLoss1h * 1000) / 1000
          : null,
      confidenceMult: clamp(confidenceMult * 100, 75, 125) / 100,
      enterMult: clamp(enterMult * 100, 75, 125) / 100,
      summary: `Calibrated on ${labeled.length} labels · ENTER 1h hit ${
        enterHitRate1h != null ? `${(enterHitRate1h * 100).toFixed(0)}%` : "n/a"
      } · avg ${enterAvgRet1h != null ? `${enterAvgRet1h.toFixed(1)}%` : "n/a"}`,
    };
    calibCache = { at: Date.now(), value };
    return value;
  } catch {
    calibCache = { at: Date.now(), value: fallback };
    return fallback;
  }
}
