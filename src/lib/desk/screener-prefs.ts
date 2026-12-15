import type { ResearchOpportunity } from "@/lib/research/types";

/** Desk screener — filter noise, surface gems. */
export type ScreenerPrefs = {
  /** Max market cap USD (e.g. 45000 for micro) */
  maxMarketCapUsd: number | null;
  minMarketCapUsd: number | null;
  /** Newly launched: max age in hours */
  maxAgeHours: number | null;
  minAgeHours: number | null;
  minLiquidityUsd: number | null;
  maxLiquidityUsd: number | null;
  minVolume1hUsd: number | null;
  minChange1hPct: number | null;
  maxChange1hPct: number | null;
  /** Min 1h buy pressure 0–1 (e.g. 0.55) */
  minPressure: number | null;
  /** How to order the All / list view */
  sortBy: "volume" | "mc" | "pressure" | "change" | "age";
  minHuntScore: number | null;
  minProfitScore: number | null;
  minSafetyScore: number | null;
  minExecQuality: number | null;
  maxImpact1SolPct: number | null;
  urgency: "ALL" | "NOW" | "SOON" | "LATER";
  action: "ALL" | "ENTER" | "WATCH" | "AVOID";
  requireNoVeto: boolean;
  requireMintRenounced: boolean;
  requireFreezeRenounced: boolean;
  hideAvoid: boolean;
};

export const DEFAULT_SCREENER_PREFS: ScreenerPrefs = {
  maxMarketCapUsd: null,
  minMarketCapUsd: null,
  maxAgeHours: null,
  minAgeHours: null,
  minLiquidityUsd: null,
  maxLiquidityUsd: null,
  minVolume1hUsd: null,
  minChange1hPct: null,
  maxChange1hPct: null,
  minPressure: null,
  sortBy: "volume",
  minHuntScore: null,
  minProfitScore: null,
  minSafetyScore: null,
  minExecQuality: null,
  maxImpact1SolPct: null,
  urgency: "ALL",
  action: "ALL",
  requireNoVeto: false,
  requireMintRenounced: false,
  requireFreezeRenounced: false,
  hideAvoid: true,
};

export type ScreenerPreset = {
  id: string;
  label: string;
  hint: string;
  prefs: Partial<ScreenerPrefs>;
};

export const SCREENER_PRESETS: ScreenerPreset[] = [
  {
    id: "micro45k",
    label: "Micro <45k MC",
    hint: "Newly liquid micros under $45k market cap",
    prefs: {
      maxMarketCapUsd: 45_000,
      minLiquidityUsd: 8_000,
      hideAvoid: true,
      requireNoVeto: true,
      urgency: "ALL",
    },
  },
  {
    id: "fresh6h",
    label: "Fresh <6h",
    hint: "Pairs younger than 6 hours",
    prefs: {
      maxAgeHours: 6,
      minLiquidityUsd: 5_000,
      hideAvoid: true,
      requireNoVeto: true,
    },
  },
  {
    id: "safe-now",
    label: "Safe NOW",
    hint: "NOW urgency, high safety + exec",
    prefs: {
      urgency: "NOW",
      action: "ENTER",
      minSafetyScore: 65,
      minExecQuality: 55,
      requireNoVeto: true,
      requireMintRenounced: true,
      hideAvoid: true,
      minHuntScore: 68,
    },
  },
  {
    id: "flow-liq",
    label: "Flow + LP",
    hint: "Strong 1h volume into deep liquidity",
    prefs: {
      minLiquidityUsd: 40_000,
      minVolume1hUsd: 25_000,
      minChange1hPct: 3,
      hideAvoid: true,
      requireNoVeto: true,
    },
  },
  {
    id: "gem-tight",
    label: "Gem tight",
    hint: "<45k MC · <12h · renounced · no veto",
    prefs: {
      maxMarketCapUsd: 45_000,
      maxAgeHours: 12,
      minLiquidityUsd: 10_000,
      requireNoVeto: true,
      requireMintRenounced: true,
      requireFreezeRenounced: true,
      minSafetyScore: 60,
      hideAvoid: true,
      action: "ENTER",
    },
  },
];

export function mergeScreenerPrefs(
  partial?: Partial<ScreenerPrefs> | null,
): ScreenerPrefs {
  return { ...DEFAULT_SCREENER_PREFS, ...(partial || {}) };
}

export function parseScreenerJson(raw: string | null | undefined): ScreenerPrefs {
  if (!raw) return { ...DEFAULT_SCREENER_PREFS };
  try {
    const v = JSON.parse(raw) as Partial<ScreenerPrefs>;
    return mergeScreenerPrefs(v);
  } catch {
    return { ...DEFAULT_SCREENER_PREFS };
  }
}

export function countActiveFilters(p: ScreenerPrefs): number {
  let n = 0;
  const keys: (keyof ScreenerPrefs)[] = [
    "maxMarketCapUsd",
    "minMarketCapUsd",
    "maxAgeHours",
    "minAgeHours",
    "minLiquidityUsd",
    "maxLiquidityUsd",
    "minVolume1hUsd",
    "minChange1hPct",
    "maxChange1hPct",
    "minPressure",
    "minHuntScore",
    "minProfitScore",
    "minSafetyScore",
    "minExecQuality",
    "maxImpact1SolPct",
  ];
  for (const k of keys) if (p[k] != null) n += 1;
  if (p.urgency !== "ALL") n += 1;
  if (p.action !== "ALL") n += 1;
  if (p.requireNoVeto) n += 1;
  if (p.requireMintRenounced) n += 1;
  if (p.requireFreezeRenounced) n += 1;
  if (!p.hideAvoid) n += 1;
  return n;
}

export function matchesSearch(
  o: ResearchOpportunity,
  q: string,
): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return (
    o.mint.toLowerCase().includes(s) ||
    o.symbol.toLowerCase().includes(s) ||
    o.name.toLowerCase().includes(s)
  );
}

export function applyScreenerPrefs(
  ops: ResearchOpportunity[],
  prefs: ScreenerPrefs,
  searchQ = "",
): ResearchOpportunity[] {
  return ops.filter((o) => {
    if (!matchesSearch(o, searchQ)) return false;

    if (prefs.hideAvoid && o.action === "AVOID") return false;
    if (prefs.action !== "ALL" && o.action !== prefs.action) return false;
    if (prefs.urgency !== "ALL" && (o.urgency || "LATER") !== prefs.urgency) {
      return false;
    }

    const mc = o.marketCap;
    if (prefs.maxMarketCapUsd != null && (mc == null || mc > prefs.maxMarketCapUsd)) {
      return false;
    }
    if (prefs.minMarketCapUsd != null && (mc == null || mc < prefs.minMarketCapUsd)) {
      return false;
    }

    const age = o.ageHours;
    if (prefs.maxAgeHours != null && (age == null || age > prefs.maxAgeHours)) {
      return false;
    }
    if (prefs.minAgeHours != null && (age == null || age < prefs.minAgeHours)) {
      return false;
    }

    const liq = o.liquidityUsd;
    if (prefs.minLiquidityUsd != null && (liq == null || liq < prefs.minLiquidityUsd)) {
      return false;
    }
    if (prefs.maxLiquidityUsd != null && (liq == null || liq > prefs.maxLiquidityUsd)) {
      return false;
    }

    const vol = o.volume1h;
    if (prefs.minVolume1hUsd != null && (vol == null || vol < prefs.minVolume1hUsd)) {
      return false;
    }

    const ch = o.change1h;
    if (prefs.minChange1hPct != null && (ch == null || ch < prefs.minChange1hPct)) {
      return false;
    }
  if (prefs.maxChange1hPct != null && (ch == null || ch > prefs.maxChange1hPct)) {
    return false;
  }

  const pressure = o.buySell1h;
  if (
    prefs.minPressure != null &&
    (pressure == null || pressure < prefs.minPressure)
  ) {
    return false;
  }

  const hunt = o.huntScore ?? o.profitScore;
    if (prefs.minHuntScore != null && hunt < prefs.minHuntScore) return false;
    if (prefs.minProfitScore != null && o.profitScore < prefs.minProfitScore) {
      return false;
    }

    if (prefs.requireNoVeto && o.onchain?.veto) return false;
    if (
      prefs.minSafetyScore != null &&
      (o.onchain == null || o.onchain.safetyScore < prefs.minSafetyScore)
    ) {
      return false;
    }
    if (prefs.requireMintRenounced && !o.onchain?.mintRenounced) return false;
    if (prefs.requireFreezeRenounced && !o.onchain?.freezeRenounced) return false;

    if (
      prefs.minExecQuality != null &&
      (o.micro == null || o.micro.execQuality < prefs.minExecQuality)
    ) {
      return false;
    }
    if (
      prefs.maxImpact1SolPct != null &&
      (o.micro?.impact1SolPct == null ||
        o.micro.impact1SolPct > prefs.maxImpact1SolPct)
    ) {
      return false;
    }

    return true;
  });
}

const LS_KEY = "crab_screener_prefs_v1";

export function loadLocalScreenerPrefs(): ScreenerPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_SCREENER_PREFS };
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    return parseScreenerJson(raw);
  } catch {
    return { ...DEFAULT_SCREENER_PREFS };
  }
}

export function saveLocalScreenerPrefs(prefs: ScreenerPrefs) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore quota */
  }
}
