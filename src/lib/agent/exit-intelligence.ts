import type { AgentScalpConfig } from "./scalp-config";

export type ExitDecision = {
  hitPartial: boolean;
  hitTp: boolean;
  hitSl: boolean;
  hitTrail: boolean;
  hitNarrativeFade: boolean;
  hitTimeStop: boolean;
  thesisKill: boolean;
  sellFraction: number;
  reason: string;
} | null;

/**
 * Meme-aware profit / fade / trail decisions from mark vs entry + peak.
 */
export function decideScalpExit(args: {
  cfg: AgentScalpConfig;
  entryPriceUsd: number;
  markPriceUsd: number;
  peakPriceUsd: number;
  stopLossPct: number;
  takeProfitPct: number;
  partialTaken: boolean;
  openedAt: Date;
  thesisKill: boolean;
}): ExitDecision {
  const {
    cfg,
    entryPriceUsd,
    markPriceUsd,
    peakPriceUsd,
    stopLossPct,
    takeProfitPct,
    partialTaken,
    openedAt,
    thesisKill,
  } = args;

  if (!(entryPriceUsd > 0) || !(markPriceUsd > 0)) return null;

  const changePct = ((markPriceUsd - entryPriceUsd) / entryPriceUsd) * 100;
  const peakPct =
    peakPriceUsd > entryPriceUsd
      ? ((peakPriceUsd - entryPriceUsd) / entryPriceUsd) * 100
      : changePct;
  const givebackFromPeakPct =
    peakPriceUsd > 0
      ? ((peakPriceUsd - markPriceUsd) / peakPriceUsd) * 100
      : 0;

  const sl = stopLossPct > 0 ? stopLossPct : cfg.stopLossPct;
  const tp = takeProfitPct > 0 ? takeProfitPct : cfg.takeProfitPct;
  const partialAt = cfg.partialTpPct > 0 ? cfg.partialTpPct : sl * 1.5;

  const hitSl = changePct <= -sl;
  const hitTp = changePct >= tp;
  const hitPartial = !partialTaken && changePct >= partialAt;

  const trailArmed = peakPct >= cfg.trailActivatePct;
  const hitTrail =
    trailArmed && givebackFromPeakPct >= cfg.trailGivebackPct && changePct > 0;

  const hitNarrativeFade =
    peakPct >= cfg.narrativePeakPct &&
    changePct < cfg.minProfitLockPct &&
    changePct > 0;

  const holdMin =
    cfg.maxHoldMinutes > 0
      ? (Date.now() - openedAt.getTime()) / 60_000
      : 0;
  // A wave that is still near its high is not a dead scalp. Hold it.
  const waveStillRiding =
    cfg.profile === "aggressive_meme" &&
    changePct >= cfg.respectMinWinnerPct &&
    givebackFromPeakPct < cfg.trailGivebackPct;
  const hitTimeStop =
    cfg.maxHoldMinutes > 0 && holdMin >= cfg.maxHoldMinutes && !waveStillRiding;

  if (
    !hitPartial &&
    !hitTp &&
    !hitSl &&
    !hitTrail &&
    !hitNarrativeFade &&
    !hitTimeStop &&
    !thesisKill
  ) {
    return null;
  }

  // Priority: protect capital → lock narrative → trail → TP → partial → time
  if (hitSl) {
    return {
      hitPartial: false,
      hitTp: false,
      hitSl: true,
      hitTrail: false,
      hitNarrativeFade: false,
      hitTimeStop: false,
      thesisKill: false,
      sellFraction: 1,
      reason: `Stop −${changePct.toFixed(1)}% (SL ${sl}%)`,
    };
  }

  if (thesisKill) {
    if (
      cfg.profile === "aggressive_meme" &&
      changePct >= 12 &&
      givebackFromPeakPct < cfg.trailGivebackPct + 2
    ) {
      return {
        hitPartial: true,
        hitTp: false,
        hitSl: false,
        hitTrail: false,
        hitNarrativeFade: false,
        hitTimeStop: false,
        thesisKill: true,
        sellFraction: Math.min(0.45, cfg.partialFraction),
        reason: `Wave still bid · bank +${changePct.toFixed(1)}% and hold the rest`,
      };
    }
    const keepWinner =
      changePct >= cfg.respectMinWinnerPct && !cfg.aggressiveFadeKill;
    if (keepWinner) {
      return {
        hitPartial: true,
        hitTp: false,
        hitSl: false,
        hitTrail: false,
        hitNarrativeFade: false,
        hitTimeStop: false,
        thesisKill: true,
        sellFraction: Math.min(0.7, cfg.partialFraction + 0.15),
        reason: `Thesis weaken · bank +${changePct.toFixed(1)}%`,
      };
    }
    return {
      hitPartial: false,
      hitTp: false,
      hitSl: false,
      hitTrail: false,
      hitNarrativeFade: false,
      hitTimeStop: false,
      thesisKill: true,
      sellFraction: 1,
      reason: "Thesis kill (safety/exec/narrative fade)",
    };
  }

  if (hitNarrativeFade) {
    return {
      hitPartial: false,
      hitTp: false,
      hitSl: false,
      hitTrail: false,
      hitNarrativeFade: true,
      hitTimeStop: false,
      thesisKill: false,
      sellFraction: 1,
      reason: `Narrative fade · peak +${peakPct.toFixed(0)}% → +${changePct.toFixed(1)}%`,
    };
  }

  if (hitTrail) {
    return {
      hitPartial: false,
      hitTp: false,
      hitSl: false,
      hitTrail: true,
      hitNarrativeFade: false,
      hitTimeStop: false,
      thesisKill: false,
      sellFraction: 1,
      reason: `Trail · peak +${peakPct.toFixed(0)}% giveback ${givebackFromPeakPct.toFixed(1)}%`,
    };
  }

  if (hitTp) {
    return {
      hitPartial: false,
      hitTp: true,
      hitSl: false,
      hitTrail: false,
      hitNarrativeFade: false,
      hitTimeStop: false,
      thesisKill: false,
      sellFraction: 1,
      reason: `Take profit +${changePct.toFixed(1)}% (TP ${tp}%)`,
    };
  }

  if (hitPartial) {
    return {
      hitPartial: true,
      hitTp: false,
      hitSl: false,
      hitTrail: false,
      hitNarrativeFade: false,
      hitTimeStop: false,
      thesisKill: false,
      sellFraction: Math.min(0.9, Math.max(0.15, cfg.partialFraction)),
      reason:
        cfg.profile === "aggressive_meme"
          ? `Wave bank ${Math.round(cfg.partialFraction * 100)}% @ +${changePct.toFixed(1)}% · hold the next wave`
          : `Partial TP ${Math.round(cfg.partialFraction * 100)}% @ +${changePct.toFixed(1)}%`,
    };
  }

  if (hitTimeStop) {
    return {
      hitPartial: false,
      hitTp: false,
      hitSl: false,
      hitTrail: false,
      hitNarrativeFade: false,
      hitTimeStop: true,
      thesisKill: false,
      sellFraction: 1,
      reason: `Meme time stop ${cfg.maxHoldMinutes}m · +${changePct.toFixed(1)}%`,
    };
  }

  return null;
}
