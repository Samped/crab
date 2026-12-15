import type { ResearchOpportunity } from "./types";
import { clamp } from "./math";
import {
  getBankrollStage,
  urgencyAllowed,
  type BankrollStage,
} from "./bankroll";

export type HuntTarget = ResearchOpportunity & {
  huntScore: number;
  urgency: "NOW" | "SOON" | "LATER";
  huntReason: string;
};

export type HuntScoreOpts = {
  stage?: BankrollStage;
};

/**
 * Profit-hunter ranker: prioritizes actionable edge that can be taken
 * on-chain soon — pressure + rush + executable liquidity − chase risk.
 */
export function scoreHunt(
  o: ResearchOpportunity,
  opts: HuntScoreOpts = {},
): HuntTarget {
  const stage = opts.stage;
  const f = o.factors;
  const rush = o.volToLiq1h ?? 0;
  const liq = o.liquidityUsd ?? 0;
  const ch5 = o.change5m ?? 0;
  const ch1 = o.change1h ?? 0;

  let hunt = o.riskAdjustedEdge * 0.45 + o.confluence * 0.2 + o.profitScore * 0.15;

  // Urgency boosts — money moving now
  if (rush >= 0.6) hunt += 14;
  else if (rush >= 0.35) hunt += 8;
  if ((o.buySell5m ?? 0) >= 0.62 && (o.buySell1h ?? 0) >= 0.55) hunt += 10;
  if (ch5 >= 4 && ch1 >= 6) hunt += 8;
  if (o.patterns.includes("ACCELERATION_STACK")) hunt += 12;
  if (o.patterns.includes("VOLUME_LIQUIDITY_RUSH")) hunt += 10;
  if (o.patterns.includes("MOMENTUM_IGNITION")) hunt += 9;
  if (o.patterns.includes("RELATIVE_STRENGTH_LEADER")) hunt += 7;
  if (o.patterns.includes("EXHAUSTION_FADE")) hunt += 6;

  // Executable
  if (liq >= 50_000) hunt += 8;
  else if (liq >= 20_000) hunt += 4;
  else if (liq < 10_000) hunt -= 16;

  // Penalize late chase / weak confidence
  hunt -= (f?.chaseRisk ?? 40) * 0.18;
  if (o.confidence < 50) hunt -= 8;
  if (o.action === "AVOID") hunt -= 25;
  if (o.action === "ENTER") hunt += 10;
  if (o.action === "WATCH") hunt += 2;

  // Enterprise dossier amplifiers
  if (o.dossier) {
    hunt += o.dossier.signalScarcity * 0.08;
    hunt += o.dossier.triangulation * 0.06;
    if (o.dossier.alphaHalfLifeMin < 40 && o.action === "ENTER") hunt += 5;
    if (o.dossier.liquidityElasticityPct > 8) hunt -= 6;
  }

  // Deep quant + council
  if (o.quant) {
    hunt += o.quant.flowQuality * 0.08;
    hunt += o.quant.infoRatio * 0.05;
    hunt -= o.quant.toxicity * 0.12;
    if (o.quant.pathType === "IMPULSE" && o.action === "ENTER") hunt += 6;
    if (o.quant.horizonConflict) hunt -= 8;
    if (o.quant.peerRs >= 75) hunt += 5;
  }
  if (o.council) {
    hunt += o.council.councilConfidence * 0.08;
    hunt += (o.council.agreement - 50) * 0.06;
  }

  // On-chain + Jupiter — moat vs pure Dex heatboards
  if (o.onchain) {
    hunt += o.onchain.safetyScore * 0.14;
    if (o.onchain.mintRenounced && o.onchain.freezeRenounced) hunt += 8;
    if (o.onchain.veto) hunt -= 30;
    if ((o.onchain.top10Pct ?? 0) >= 65) hunt -= 12;
  }
  if (o.micro) {
    hunt += o.micro.execQuality * 0.12;
    if (o.micro.impact1SolPct != null) {
      if (o.micro.impact1SolPct < 1.5) hunt += 8;
      else if (o.micro.impact1SolPct < 4) hunt += 3;
      else if (o.micro.impact1SolPct >= 8) hunt -= 14;
    }
    if (o.micro.poolCount >= 3) hunt += 4;
  }

  // Proprietary blindspot — what heat-rankers never score
  if (o.blindspot) {
    hunt += o.blindspot.edgeScore * 0.16;
    hunt += o.blindspot.invisibility * 0.1;
    hunt += o.blindspot.conviction * 0.06;
    for (const e of o.blindspot.edges.slice(0, 3)) {
      if (e.kind === "STEALTH_ACCUMULATION") hunt += 9;
      if (e.kind === "PRESSURE_LEAD") hunt += 8;
      if (e.kind === "PEER_ORPHAN") hunt += 7;
      if (e.kind === "SECOND_LEG") hunt += 8;
      if (e.kind === "INFORMATION_LAG") hunt += 7;
      if (e.kind === "REGIME_EDGE") hunt += 6;
      if (e.kind === "CONVEX_ASYMMETRY") hunt += 5;
      if (e.kind === "PERSISTENCE_ALPHA") hunt += 5;
    }
    for (const t of o.blindspot.traps.slice(0, 3)) {
      if (t.strength >= 70) hunt -= 14;
      else if (t.strength >= 55) hunt -= 8;
      if (t.kind === "EXHAUSTION_FOMO" || t.kind === "WASH_PRINT") hunt -= 6;
      if (t.kind === "LIQUIDITY_MIRAGE" || t.kind === "MICRO_TRAP") hunt -= 7;
    }
  }

  const minSafety = stage?.minSafety ?? 55;
  const minExec = stage?.minExec ?? 45;

  let urgency: HuntTarget["urgency"] = "LATER";
  const chainOk =
    o.onchain &&
    !o.onchain.veto &&
    o.onchain.safetyScore >= minSafety &&
    (o.micro?.execQuality ?? 0) >= minExec;

  // Stage floors: demote hunt score when below safety/exec
  if (stage) {
    if (o.onchain && o.onchain.safetyScore < stage.minSafety) hunt -= 18;
    if (o.micro && o.micro.execQuality < stage.minExec) hunt -= 14;
    if (
      o.micro?.impact1SolPct != null &&
      o.micro.impact1SolPct >= stage.maxImpact1SolPct
    ) {
      hunt -= 20;
    }
    if (stage.id === "S0" || stage.id === "S1") {
      if (liq < 20_000) hunt -= 12;
      if (!(o.blindspot?.edges.some((e) => e.strength >= 55) ?? false)) {
        hunt -= 10;
      }
    }
  }

  hunt = clamp(hunt);

  const stealthNow =
    o.action === "ENTER" &&
    !!chainOk &&
    (o.blindspot?.edges.some(
      (e) =>
        (e.kind === "STEALTH_ACCUMULATION" ||
          e.kind === "PRESSURE_LEAD" ||
          e.kind === "INFORMATION_LAG") &&
        e.strength >= 60,
    ) ??
      false) &&
    !(o.blindspot?.traps.some((t) => t.strength >= 70) ?? false);

  // Scalp-grade NOW: chain-safe + strong hunt + (stealth edge OR hot tape with LP)
  const tapeHot =
    rush >= 0.35 &&
    (o.buySell1h ?? 0) >= 0.58 &&
    (o.buySell5m ?? 0) >= 0.55 &&
    liq >= 15_000 &&
    !(o.blindspot?.traps.some((t) => t.strength >= 65) ?? false);

  const nowFloor = stage?.id === "S0" || stage?.id === "S1" ? 72 : 68;

  if (
    o.action === "ENTER" &&
    hunt >= nowFloor &&
    !!chainOk &&
    (stealthNow || tapeHot)
  ) {
    urgency = "NOW";
  } else if (o.action !== "AVOID" && hunt >= 55 && !o.onchain?.veto) {
    urgency = "SOON";
  }

  // Stage urgency floor: demote to LATER if not allowed (S0/S1 = NOW only)
  if (stage && !urgencyAllowed(stage, urgency)) {
    if (urgency !== "LATER") {
      urgency = "LATER";
      hunt -= 8;
    } else {
      hunt -= 4;
    }
  }

  // Re-clamp after stage demotions
  hunt = clamp(hunt);

  const reasons: string[] = [];
  if (stage) reasons.push(`${stage.id}`);
  if (urgency === "NOW") {
    reasons.push(
      stealthNow
        ? "Chain-safe blindspot window"
        : "Tape hot + chain/exec clear",
    );
  } else if (stage && !urgencyAllowed(stage, urgency === "LATER" ? "SOON" : urgency)) {
    reasons.push(`${stage.id} needs ${stage.minUrgency}`);
  }
  if (o.onchain?.veto) reasons.push("On-chain veto");
  else if (o.onchain) reasons.push(`Safe ${o.onchain.safetyScore}`);
  if (o.micro?.impact1SolPct != null) {
    reasons.push(`1SOL Δ ${o.micro.impact1SolPct}%`);
  }
  if (o.blindspot?.edges[0]) {
    reasons.push(o.blindspot.edges[0].label);
  }
  if (o.blindspot?.traps[0] && o.blindspot.traps[0].strength >= 60) {
    reasons.push(`Trap: ${o.blindspot.traps[0].label}`);
  }
  if (rush >= 0.45) reasons.push(`Flow rush ${rush.toFixed(2)}× LP`);
  if ((o.buySell1h ?? 0) >= 0.6) {
    reasons.push(`Buy pressure ${((o.buySell1h || 0) * 100).toFixed(0)}%`);
  }
  if (o.patterns[0]) reasons.push(o.patterns[0].split("_").join(" ").toLowerCase());
  if (liq < 15_000) reasons.push("Thin LP — size down");

  return {
    ...o,
    huntScore: Math.round(hunt),
    urgency,
    huntReason: reasons.slice(0, 4).join(" · ") || o.rankReason,
  };
}

export function rankHuntTargets(
  ops: ResearchOpportunity[],
  opts: HuntScoreOpts = {},
): HuntTarget[] {
  const stage = opts.stage ?? getBankrollStage(10);
  return ops
    .map((o) => scoreHunt(o, { stage }))
    .sort((a, b) => {
      const u = { NOW: 0, SOON: 1, LATER: 2 };
      if (u[a.urgency] !== u[b.urgency]) return u[a.urgency] - u[b.urgency];
      return b.huntScore - a.huntScore;
    });
}