import type { ResearchOpportunity } from "./types";
import {
  getBankrollStage,
  type BankrollStage,
} from "./bankroll";

const DEFAULT_BUDGET_SOL = 1;

export type AutoSizeOpts = {
  riskBudgetSol?: number;
  /** Bankroll equity in USD — drives stage clamps */
  equityUsd?: number;
  /** Live SOL price in USD for converting equity risk → SOL (required) */
  solUsd?: number;
  /** Optional precomputed stage */
  stage?: BankrollStage;
};

export type AutoSizeResult = {
  sol: number;
  reason: string;
  refused: boolean;
  stage: BankrollStage;
  riskUsd: number;
};

/**
 * Desk size from half-life + LP elasticity + model size hint,
 * clamped to bankroll ladder stage risk and refused on bad impact.
 */
export function autoSizeSol(
  o: ResearchOpportunity,
  riskBudgetSolOrOpts: number | AutoSizeOpts = DEFAULT_BUDGET_SOL,
): AutoSizeResult {
  const opts: AutoSizeOpts =
    typeof riskBudgetSolOrOpts === "number"
      ? { riskBudgetSol: riskBudgetSolOrOpts }
      : riskBudgetSolOrOpts;

  const equityUsd = opts.equityUsd != null && opts.equityUsd > 0 ? opts.equityUsd : 0;
  const solUsd = opts.solUsd && opts.solUsd > 0 ? opts.solUsd : 0;
  const stage = opts.stage ?? getBankrollStage(equityUsd);
  const riskBudgetSol = opts.riskBudgetSol ?? DEFAULT_BUDGET_SOL;

  if (!(solUsd > 0)) {
    return {
      sol: 0,
      refused: true,
      stage,
      riskUsd: 0,
      reason: "REFUSE · no live SOL/USD quote",
    };
  }
  if (!(equityUsd > 0)) {
    return {
      sol: 0,
      refused: true,
      stage,
      riskUsd: 0,
      reason: "REFUSE · no live equity from API/wallet",
    };
  }

  const impact = o.micro?.impact1SolPct;
  if (impact != null && impact >= stage.maxImpact1SolPct) {
    return {
      sol: 0,
      refused: true,
      stage,
      riskUsd: 0,
      reason: `REFUSE · 1SOL impact ${impact}% ≥ stage ${stage.id} max ${stage.maxImpact1SolPct}%`,
    };
  }

  if (o.onchain?.veto) {
    return {
      sol: 0,
      refused: true,
      stage,
      riskUsd: 0,
      reason: `REFUSE · on-chain veto (${stage.id})`,
    };
  }

  if (
    o.onchain &&
    o.onchain.safetyScore < stage.minSafety
  ) {
    return {
      sol: 0,
      refused: true,
      stage,
      riskUsd: 0,
      reason: `REFUSE · safety ${o.onchain.safetyScore} < ${stage.minSafety} (${stage.id})`,
    };
  }

  if (o.micro && o.micro.execQuality < stage.minExec) {
    return {
      sol: 0,
      refused: true,
      stage,
      riskUsd: 0,
      reason: `REFUSE · exec ${o.micro.execQuality} < ${stage.minExec} (${stage.id})`,
    };
  }

  const hintPct = o.sizeHintPct || 2;
  const halfLife = o.dossier?.alphaHalfLifeMin ?? 120;
  const elasticity = o.dossier?.liquidityElasticityPct ?? 3;
  const tox = o.quant?.toxicity ?? 40;
  const conf = o.council?.councilConfidence ?? o.confidence;

  let pct = hintPct;

  if (halfLife <= 30) pct *= 1.15;
  else if (halfLife <= 60) pct *= 1.05;
  else if (halfLife >= 360) pct *= 0.85;

  if (elasticity >= 10) pct *= 0.45;
  else if (elasticity >= 6) pct *= 0.65;
  else if (elasticity >= 3) pct *= 0.85;

  if (tox >= 65) pct *= 0.55;
  else if (tox >= 50) pct *= 0.75;

  if (conf < 50) pct *= 0.7;
  else if (conf >= 70) pct *= 1.05;

  if (o.urgency === "NOW") pct *= 1.08;
  if (o.action !== "ENTER") pct *= 0.5;

  // Soft budget from desk riskBudgetSol (legacy path)
  pct = Math.max(0.5, Math.min(12, pct));
  let solFromBudget =
    Math.round(Math.max(0.02, (riskBudgetSol * pct) / 100) * 1000) / 1000;

  // Hard clamp: stage risk % of equity → SOL
  const riskUsd = Math.min(
    equityUsd * stage.riskPctMax,
    equityUsd * stage.riskPct,
  );
  const maxSolFromStage =
    Math.round(Math.max(0.01, riskUsd / solUsd) * 1000) / 1000;

  // Early stages: tiny absolute caps so $10 ticket isn't over-sized
  let absCapSol = maxSolFromStage;
  if (stage.id === "S0") absCapSol = Math.min(absCapSol, 0.08);
  else if (stage.id === "S1") absCapSol = Math.min(absCapSol, 0.25);

  // Impact haircut: if impact known, scale size down
  if (impact != null && impact > 2) {
    const haircut = Math.max(0.35, 1 - (impact - 2) * 0.12);
    solFromBudget *= haircut;
    absCapSol *= haircut;
  }

  let sol = Math.min(solFromBudget, absCapSol);
  sol = Math.round(Math.max(0, sol) * 1000) / 1000;

  if (sol < 0.01) {
    return {
      sol: 0,
      refused: true,
      stage,
      riskUsd: 0,
      reason: `REFUSE · sized below dust after ${stage.id} clamps`,
    };
  }

  const reason = `${stage.id} ${stage.label} · risk ${(stage.riskPct * 100).toFixed(1)}% eq=$${equityUsd.toFixed(0)} → ≤${maxSolFromStage} SOL · hint ${pct.toFixed(1)}% → ${sol} SOL`;

  return { sol, reason, refused: false, stage, riskUsd };
}
