/**
 * User-tunable scalp agent brain — meme-speed entries, profit margins, autonomy.
 */

export type HuntScope = "selective" | "wide" | "anywhere";
export type UrgencyGate = "NOW" | "NOW_SOON" | "ENTER_ANY";

export type AgentScalpConfig = {
  /** Display / preset id */
  profile: "balanced" | "conservative" | "aggressive_meme" | "full_auto";

  // ——— Autonomy ———
  /** Agent may hunt broadly and trade without waiting for desk pick */
  fullAutonomy: boolean;
  /** Where to look for entries */
  huntScope: HuntScope;
  /** How loose urgency/action gates are */
  urgencyGate: UrgencyGate;
  /** Ignore calibration halt (dangerous) */
  ignoreCalibHalt: boolean;
  /** Cooloff after N losers (0 = never) */
  cooloffAfterLosses: number;
  /** Suggested tick ms when arming this profile (UI may apply) */
  preferredTickMs: number;

  // ——— Entry aggression ———
  huntScoreFloor: number;
  minSafety: number;
  minExec: number;
  minLiquidityUsd: number;
  /** Allow mint_authority_live (very aggressive / risky) */
  allowMintAuthLive: boolean;
  /** Size multiplier on autosize (0.5–2.5) */
  sizeAggression: number;
  /** Max new entries attempted per tick */
  maxEntriesPerTick: number;
  /** Override max concurrent (null = stage/policy) */
  maxConcurrentOverride: number | null;
  /** Min buy pressure 0–1 for anywhere/wide tape */
  minEntryPressure: number;

  // ——— Profit / sell intelligence (meme-aware) ———
  stopLossPct: number;
  takeProfitPct: number;
  /** First scale-out profit % from entry */
  partialTpPct: number;
  /** Fraction to sell on partial (0–1) */
  partialFraction: number;
  /** Arm trailing once unrealized % ≥ this */
  trailActivatePct: number;
  /** Giveback % from peak after trail armed → sell */
  trailGivebackPct: number;
  /** Hard time stop for memes (0 = off) */
  maxHoldMinutes: number;
  /**
   * If price was ≥ this % up and then fades below minProfitLockPct,
   * take the remainder (narrative died).
   */
  narrativePeakPct: number;
  minProfitLockPct: number;
  /** Sell on momentum/exec fade even in small green */
  aggressiveFadeKill: boolean;
  /** Fade kill if changePct below this while exec weak */
  fadeKillBelowPct: number;
  /** Don't full-exit a winner below this unless SL/trail/time */
  respectMinWinnerPct: number;
};

export const DEFAULT_SCALP_CONFIG: AgentScalpConfig = {
  profile: "balanced",
  fullAutonomy: false,
  huntScope: "selective",
  urgencyGate: "NOW",
  ignoreCalibHalt: false,
  cooloffAfterLosses: 3,
  preferredTickMs: 12_000,

  huntScoreFloor: 70,
  minSafety: 60,
  minExec: 50,
  minLiquidityUsd: 15_000,
  allowMintAuthLive: false,
  sizeAggression: 1,
  maxEntriesPerTick: 1,
  maxConcurrentOverride: null,
  minEntryPressure: 0.55,

  stopLossPct: 8,
  takeProfitPct: 18,
  partialTpPct: 12,
  partialFraction: 0.45,
  trailActivatePct: 15,
  trailGivebackPct: 6,
  maxHoldMinutes: 45,
  narrativePeakPct: 20,
  minProfitLockPct: 8,
  aggressiveFadeKill: true,
  fadeKillBelowPct: 2,
  respectMinWinnerPct: 4,
};

export type ScalpPreset = {
  id: AgentScalpConfig["profile"];
  label: string;
  hint: string;
  config: Partial<AgentScalpConfig>;
};

export const SCALP_PRESETS: ScalpPreset[] = [
  {
    id: "conservative",
    label: "Conservative",
    hint: "Few trades · high floors · slower meme exits",
    config: {
      profile: "conservative",
      fullAutonomy: false,
      huntScope: "selective",
      urgencyGate: "NOW",
      ignoreCalibHalt: false,
      cooloffAfterLosses: 2,
      preferredTickMs: 20_000,
      huntScoreFloor: 76,
      minSafety: 68,
      minExec: 58,
      minLiquidityUsd: 25_000,
      allowMintAuthLive: false,
      sizeAggression: 0.7,
      maxEntriesPerTick: 1,
      maxConcurrentOverride: 1,
      stopLossPct: 7,
      takeProfitPct: 22,
      partialTpPct: 14,
      partialFraction: 0.5,
      trailActivatePct: 18,
      trailGivebackPct: 5,
      maxHoldMinutes: 90,
      narrativePeakPct: 25,
      minProfitLockPct: 10,
      aggressiveFadeKill: false,
      fadeKillBelowPct: 0,
      respectMinWinnerPct: 6,
    },
  },
  {
    id: "balanced",
    label: "Balanced",
    hint: "Default desk — NOW entries · staged profits",
    config: { ...DEFAULT_SCALP_CONFIG },
  },
  {
    id: "aggressive_meme",
    label: "Aggressive meme",
    hint: "One name · buy only when the room left pays 2x the stop · bank half there",
    config: {
      profile: "aggressive_meme",
      fullAutonomy: true,
      huntScope: "wide",
      urgencyGate: "NOW_SOON",
      ignoreCalibHalt: true,
      cooloffAfterLosses: 3,
      preferredTickMs: 8_000,
      huntScoreFloor: 58,
      minSafety: 60,
      minExec: 50,
      minLiquidityUsd: 12_000,
      allowMintAuthLive: false,
      sizeAggression: 0.8,
      maxEntriesPerTick: 1,
      maxConcurrentOverride: 1,
      minEntryPressure: 0.66,
      stopLossPct: 7,
      takeProfitPct: 18,
      partialTpPct: 14,
      partialFraction: 0.5,
      trailActivatePct: 14,
      trailGivebackPct: 3.5,
      maxHoldMinutes: 20,
      narrativePeakPct: 14,
      minProfitLockPct: 6,
      aggressiveFadeKill: true,
      fadeKillBelowPct: 1,
      respectMinWinnerPct: 6,
    },
  },
  {
    id: "full_auto",
    label: "Full autonomy",
    hint: "Hunt anywhere on chain · many trades · you authorize the agent",
    config: {
      profile: "full_auto",
      fullAutonomy: true,
      huntScope: "anywhere",
      urgencyGate: "ENTER_ANY",
      ignoreCalibHalt: true,
      cooloffAfterLosses: 5,
      preferredTickMs: 8_000,
      huntScoreFloor: 55,
      minSafety: 48,
      minExec: 38,
      minLiquidityUsd: 5_000,
      allowMintAuthLive: false,
      sizeAggression: 1.6,
      maxEntriesPerTick: 3,
      maxConcurrentOverride: 6,
      minEntryPressure: 0.5,
      stopLossPct: 12,
      takeProfitPct: 35,
      partialTpPct: 6,
      partialFraction: 0.35,
      trailActivatePct: 10,
      trailGivebackPct: 4,
      maxHoldMinutes: 18,
      narrativePeakPct: 12,
      minProfitLockPct: 4,
      aggressiveFadeKill: true,
      fadeKillBelowPct: 1,
      respectMinWinnerPct: 2,
    },
  },
];

export function mergeScalpConfig(
  partial?: Partial<AgentScalpConfig> | null,
): AgentScalpConfig {
  return { ...DEFAULT_SCALP_CONFIG, ...(partial || {}) };
}

export function parseScalpConfigJson(
  raw: string | null | undefined,
): AgentScalpConfig {
  if (!raw) return { ...DEFAULT_SCALP_CONFIG };
  try {
    return mergeScalpConfig(JSON.parse(raw) as Partial<AgentScalpConfig>);
  } catch {
    return { ...DEFAULT_SCALP_CONFIG };
  }
}

export function presetById(id: string): AgentScalpConfig {
  const p = SCALP_PRESETS.find((x) => x.id === id);
  return mergeScalpConfig(p?.config ?? DEFAULT_SCALP_CONFIG);
}
