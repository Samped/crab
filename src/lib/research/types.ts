export type ProfitPattern =
  | "MOMENTUM_IGNITION"
  | "VOLUME_LIQUIDITY_RUSH"
  | "BUY_PRESSURE_SURGE"
  | "MEAN_REVERSION_SCAVENGE"
  | "FRESH_PAIR_DISCOVERY"
  | "SMALL_CAP_EXPANSION"
  | "CONTINUATION_TREND"
  | "ACCELERATION_STACK"
  | "RELATIVE_STRENGTH_LEADER"
  | "LIQUIDITY_EXPANSION"
  | "EXHAUSTION_FADE";

export type ProfitAction = "ENTER" | "WATCH" | "AVOID";

export type ProfitStyle = "scalp" | "swing" | "hold";

export type MarketRegime =
  | "RISK_ON_MOMENTUM"
  | "SELECTIVE_LONG"
  | "MEAN_REVERT"
  | "ILLIQUID_CHOP";

export type EvidenceItem = {
  id: string;
  claim: string;
  weight: number;
  polarity: "bull" | "bear" | "neutral";
  source: string;
};

export type FactorScores = {
  momentum: number;
  flow: number;
  pressure: number;
  liquidity: number;
  convexity: number;
  novelty: number;
  dataQuality: number;
  chaseRisk: number;
  relativeStrength: number;
};

export type PatternHit = {
  pattern: ProfitPattern;
  label: string;
  strength: number;
  evidenceIds: string[];
};

export type ResearchOpportunity = {
  id: string;
  mint: string;
  symbol: string;
  name: string;
  priceUsd: number | null;
  change5m: number | null;
  change1h: number | null;
  change6h: number | null;
  change24h: number | null;
  volume5m: number | null;
  volume1h: number | null;
  volume24h: number | null;
  liquidityUsd: number | null;
  marketCap: number | null;
  /** Pair age in hours when known (null = unknown) */
  ageHours: number | null;
  buySell5m: number | null;
  buySell1h: number | null;
  txnIntensity1h: number | null;
  volToLiq1h: number | null;
  /** Risk-adjusted expected edge score 0–100 */
  profitScore: number;
  /** Calibrated confidence 0–100 */
  confidence: number;
  /** Expected move magnitude estimate (not a guarantee) */
  expectedMovePct: number;
  /** Risk-adjusted edge after slippage/liquidity haircut */
  riskAdjustedEdge: number;
  /** Suggested fraction of session risk budget */
  sizeHintPct: number;
  action: ProfitAction;
  style: ProfitStyle;
  patterns: ProfitPattern[];
  patternHits: PatternHit[];
  factors: FactorScores;
  evidence: EvidenceItem[];
  confluence: number;
  rankReason: string;
  headline: string;
  profitThesis: string;
  setup: string;
  invalidation: string;
  takeProfitPlan: string;
  risks: string[];
  expectedHorizon: string;
  coingeckoUrl: string;
  dexUrl?: string;
  source: string;
  /** Present in hunt mode */
  huntScore?: number;
  urgency?: "NOW" | "SOON" | "LATER";
  huntReason?: string;
  /** Enterprise dossier — Profit DNA + scenarios + audit */
  dossier?: {
    profitDna: string;
    signalScarcity: number;
    alphaHalfLifeMin: number;
    triangulation: number;
    liquidityElasticityPct: number;
    edgeAttribution: Array<{
      factor: string;
      share: number;
      contribution: number;
    }>;
    scenarios: Array<{
      name: "bull" | "base" | "bear";
      movePct: number;
      probability: number;
      note: string;
    }>;
    institutionalMemo: string;
    auditTrail: string[];
  };
  /** Deep quantitative structure */
  quant?: {
    tfAlignment: number;
    horizonConflict: boolean;
    alignmentMatrix: {
      m5: string;
      h1: string;
      h6: string;
      h24: string;
    };
    zReturn1h: number;
    zRush: number;
    zPressure: number;
    zLiquidity: number;
    flowQuality: number;
    pathType: string;
    pathScore: number;
    peerRs: number;
    peerCohortSize: number;
    persistence: number;
    snapshotCount: number;
    toxicity: number;
    infoRatio: number;
    structureNotes: string[];
  };
  /** Multi-specialist research council */
  council?: {
    specialists: Array<{
      id: string;
      title: string;
      stance: "BULL" | "BEAR" | "NEUTRAL";
      conviction: number;
      summary: string;
      deepDive: string;
      keyMetrics: Array<{ label: string; value: string }>;
    }>;
    agreement: number;
    dissent: string[];
    synthesis: string;
    deepThesis: string;
    residualRisks: string[];
    councilConfidence: number;
  };
  /**
   * Proprietary blindspot layer — edges/traps most Dex heat-rankers never score
   * (stealth accumulation, peer orphans, wash prints, second legs, etc.).
   */
  blindspot?: {
    edgeScore: number;
    invisibility: number;
    conviction: number;
    alphaClaim: string;
    deepRead: string;
    plays: string[];
    edges: Array<{
      kind: string;
      label: string;
      strength: number;
      why: string;
      play: string;
    }>;
    traps: Array<{
      kind: string;
      label: string;
      strength: number;
      why: string;
      play: string;
    }>;
  };
  /**
   * Decision intel — holders, hold-time estimate, MC, tape, safety —
   * for humans and agents in the Blindspot panel.
   */
  intel?: {
    marketCapUsd: number | null;
    fdvUsd: number | null;
    priceUsd: number | null;
    liquidityUsd: number | null;
    volume5mUsd: number | null;
    volume1hUsd: number | null;
    volume24hUsd: number | null;
    change5mPct: number | null;
    change1hPct: number | null;
    change6hPct: number | null;
    change24hPct: number | null;
    buyPressure5m: number | null;
    buyPressure1h: number | null;
    ageHours: number | null;
    holdersSampled: number;
    holdersEstimate: number | null;
    holdersNote: string;
    top10Pct: number | null;
    top1Pct: number | null;
    avgHoldHoursEstimate: number | null;
    avgHoldNote: string;
    turnover1h: number | null;
    volToLiq1h: number | null;
    impact01SolPct: number | null;
    impact1SolPct: number | null;
    poolCount: number | null;
    safetyScore: number | null;
    execQuality: number | null;
    mintRenounced: boolean | null;
    freezeRenounced: boolean | null;
    lpInTopHolders: boolean | null;
    supplyUi: number | null;
    veto: boolean;
    flags: string[];
  };
  /** Live Solana mint/holder safety (RPC) */
  onchain?: {
    safetyScore: number;
    mintRenounced: boolean;
    freezeRenounced: boolean;
    top10Pct: number | null;
    top1Pct: number | null;
    holderAccountsSampled?: number;
    lpInTopHolders?: boolean;
    supplyUi?: number | null;
    veto: boolean;
    flags: string[];
    summary: string;
    source: string;
  };
  /** Multi-pool + Jupiter execution reality */
  micro?: {
    poolCount: number;
    totalLiquidityUsd: number;
    impact01SolPct: number | null;
    impact1SolPct: number | null;
    execQuality: number;
    flags: string[];
    summary: string;
  };
};

export type ResearchBrief = {
  generatedAt: string;
  mode: "research" | "hunt";
  regime: MarketRegime;
  marketBias: "RISK_ON" | "MIXED";
  summary: string;
  methodology: string[];
  discoveryChannels: string[];
  universeStats: {
    scanned: number;
    enriched: number;
    enter: number;
    watch: number;
    avoid: number;
    medianLiq: number;
    medianVol1h: number;
    breadthMomentum: number;
    nowTargets: number;
  };
  patternsDetected: Array<{ pattern: ProfitPattern; count: number; label: string }>;
  opportunities: ResearchOpportunity[];
  watchlist: ResearchOpportunity[];
  avoided: ResearchOpportunity[];
  attribution: string;
  /** Empirical calibration from labeled research outcomes */
  calibration?: {
    samples: number;
    enterHitRate1h: number | null;
    enterAvgRet1h: number | null;
    summary: string;
  };
  /** Bankroll ladder snapshot used when ranking this brief */
  bankroll?: {
    equityUsd: number;
    stageId: string;
    stageLabel: string;
    riskPct: number;
    maxOpenPositions: number;
    minUrgency: string;
    nextMilestoneUsd: number;
    styleNote: string;
  };
};