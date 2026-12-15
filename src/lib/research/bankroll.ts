export type BankrollStageId = "S0" | "S1" | "S2" | "S3" | "S4";

export type BankrollUrgency = "NOW" | "SOON" | "LATER";

export type BankrollStage = {
  id: BankrollStageId;
  label: string;
  /** Inclusive lower bound USD */
  minUsd: number;
  /** Exclusive upper bound USD (S4 uses Infinity) */
  maxUsd: number;
  /** Risk per idea as fraction of equity (mid of plan band) */
  riskPct: number;
  /** Hard ceiling risk fraction */
  riskPctMax: number;
  maxOpenPositions: number;
  /** Strictest urgency allowed for ENTER sizing / primary hunt */
  minUrgency: BankrollUrgency;
  /** Floor for on-chain safetyScore */
  minSafety: number;
  /** Floor for micro.execQuality */
  minExec: number;
  /** Max acceptable 1 SOL impact % for stage (refuse size above) */
  maxImpact1SolPct: number;
  /** Daily loss halt as fraction of equity */
  dailyLossCapPct: number;
  /** First partial take-profit multiple of R (or rough move) */
  partialMultiple: number;
  /** Partial size fraction to lock */
  partialPct: number;
  nextMilestoneUsd: number;
  styleNote: string;
};

const STAGES: BankrollStage[] = [
  {
    id: "S0",
    label: "Ticket",
    minUsd: 0,
    maxUsd: 50,
    riskPct: 0.2,
    riskPctMax: 0.25,
    maxOpenPositions: 1,
    minUrgency: "NOW",
    minSafety: 65,
    minExec: 55,
    maxImpact1SolPct: 4,
    dailyLossCapPct: 0.2,
    partialMultiple: 2,
    partialPct: 0.5,
    nextMilestoneUsd: 50,
    styleNote: "Ultra-selective NOW only · 1 open · lottery ticket with kill switch",
  },
  {
    id: "S1",
    label: "Seed",
    minUsd: 50,
    maxUsd: 200,
    riskPct: 0.1,
    riskPctMax: 0.12,
    maxOpenPositions: 2,
    minUrgency: "NOW",
    minSafety: 60,
    minExec: 50,
    maxImpact1SolPct: 5,
    dailyLossCapPct: 0.2,
    partialMultiple: 2,
    partialPct: 0.45,
    nextMilestoneUsd: 200,
    styleNote: "NOW preferred · hard veto thin LP · 1–2 positions",
  },
  {
    id: "S2",
    label: "Base",
    minUsd: 200,
    maxUsd: 1000,
    riskPct: 0.055,
    riskPctMax: 0.07,
    maxOpenPositions: 2,
    minUrgency: "SOON",
    minSafety: 55,
    minExec: 48,
    maxImpact1SolPct: 6,
    dailyLossCapPct: 0.1,
    partialMultiple: 2,
    partialPct: 0.4,
    nextMilestoneUsd: 1000,
    styleNote: "Scale-outs mandatory · avoid exhaustion FOMO",
  },
  {
    id: "S3",
    label: "Grow",
    minUsd: 1000,
    maxUsd: 4000,
    riskPct: 0.03,
    riskPctMax: 0.04,
    maxOpenPositions: 3,
    minUrgency: "SOON",
    minSafety: 55,
    minExec: 50,
    maxImpact1SolPct: 5,
    dailyLossCapPct: 0.1,
    partialMultiple: 1.8,
    partialPct: 0.4,
    nextMilestoneUsd: 4000,
    styleNote: "Higher liq + multi-pool · fewer lotteries",
  },
  {
    id: "S4",
    label: "Pro",
    minUsd: 4000,
    maxUsd: Infinity,
    riskPct: 0.018,
    riskPctMax: 0.025,
    maxOpenPositions: 3,
    minUrgency: "SOON",
    minSafety: 55,
    minExec: 52,
    maxImpact1SolPct: 4,
    dailyLossCapPct: 0.08,
    partialMultiple: 1.5,
    partialPct: 0.35,
    nextMilestoneUsd: 10_000,
    styleNote: "Treat as business · max daily loss kill",
  },
];

const URGENCY_RANK: Record<BankrollUrgency, number> = {
  NOW: 0,
  SOON: 1,
  LATER: 2,
};

/** Default paper bankroll for desk ladder ($10 ticket). */
export const DEFAULT_BANKROLL_USD = 10;

/**
 * Resolve ladder stage from equity USD.
 */
export function getBankrollStage(equityUsd: number): BankrollStage {
  const eq = Number.isFinite(equityUsd) ? Math.max(0, equityUsd) : 0;
  for (const s of STAGES) {
    if (eq >= s.minUsd && eq < s.maxUsd) return s;
  }
  return STAGES[STAGES.length - 1]!;
}

export function listBankrollStages(): BankrollStage[] {
  return STAGES;
}

export function urgencyAllowed(
  stage: BankrollStage,
  urgency: BankrollUrgency | undefined,
): boolean {
  if (!urgency) return false;
  return URGENCY_RANK[urgency] <= URGENCY_RANK[stage.minUrgency];
}

export function stageProgress(equityUsd: number, stage: BankrollStage): number {
  const lo = stage.minUsd;
  const hi =
    stage.maxUsd === Infinity ? stage.nextMilestoneUsd : stage.maxUsd;
  if (hi <= lo) return 1;
  return Math.max(0, Math.min(1, (equityUsd - lo) / (hi - lo)));
}

export type ExitChecklistItem = {
  step: number;
  kind: "entry" | "partial" | "trail" | "invalidation" | "kill";
  text: string;
};

/**
 * Stage-aware exit checklist from council memo fields.
 */
export function buildExitChecklist(args: {
  stage: BankrollStage;
  takeProfitPlan?: string | null;
  invalidation?: string | null;
  symbol?: string;
}): ExitChecklistItem[] {
  const { stage, takeProfitPlan, invalidation, symbol } = args;
  const tag = symbol ? `${symbol}: ` : "";
  return [
    {
      step: 1,
      kind: "entry",
      text: `${tag}Enter only if Safety ≥ ${stage.minSafety}, Exec ≥ ${stage.minExec}, urgency ≤ ${stage.minUrgency}, size ≤ ${(stage.riskPctMax * 100).toFixed(0)}% equity.`,
    },
    {
      step: 2,
      kind: "partial",
      text: `Lock ${(stage.partialPct * 100).toFixed(0)}% at ~${stage.partialMultiple}× — ${takeProfitPlan?.slice(0, 120) || "scale out into strength"}.`,
    },
    {
      step: 3,
      kind: "trail",
      text: `Trail remainder; never move stop against you. ${stage.styleNote}`,
    },
    {
      step: 4,
      kind: "invalidation",
      text: invalidation?.trim() || "Exit on buy-pressure collapse or structure break.",
    },
    {
      step: 5,
      kind: "kill",
      text: `Daily loss halt −${(stage.dailyLossCapPct * 100).toFixed(0)}% equity · after 3 losers cool off to WATCH only.`,
    },
  ];
}

export const BANKROLL_METHOD_LINES = [
  "Bankroll ladder $10→$10k: stage risk % shrinks as equity grows (Ticket→Pro)",
  "S0/S1: NOW-only entries · hard safety/exec floors · 1–2 positions max",
  "Pre-commit exits: partial at stage multiple, trail rest, never widen stops",
  "Daily loss kill + 3-loser cool-off; advance stage only after milestone + drawdown OK",
];
