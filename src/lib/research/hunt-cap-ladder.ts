import type { ResearchOpportunity } from "./types";

export type CapTierId = "low" | "mid" | "high";

export type CapTier = {
  id: CapTierId;
  label: string;
  rangeLabel: string;
  /** Inclusive lower MC bound (null = open) */
  minMc: number | null;
  /** Exclusive upper MC bound (null = open) */
  maxMc: number | null;
};

/** Solana meme desk bands: lottery → traction → established. */
export const CAP_TIERS: CapTier[] = [
  {
    id: "low",
    label: "Low cap",
    rangeLabel: "< $1M",
    minMc: null,
    maxMc: 1_000_000,
  },
  {
    id: "mid",
    label: "Mid cap",
    rangeLabel: "$1M – $10M",
    minMc: 1_000_000,
    maxMc: 10_000_000,
  },
  {
    id: "high",
    label: "High cap",
    rangeLabel: "≥ $10M",
    minMc: 10_000_000,
    maxMc: null,
  },
];

export type HuntCapPick = {
  tier: CapTierId;
  opportunity: ResearchOpportunity;
  score: number;
  /** Short research-backed why for this tier pick */
  reasons: string[];
  mcUsd: number | null;
};

export type HuntCapLadder = {
  tiers: Array<{
    tier: CapTier;
    picks: HuntCapPick[];
    emptyNote: string | null;
  }>;
  /** Best overall path: low → mid → high (one lead each when available) */
  path: HuntCapPick[];
  summary: string;
};

function mcOf(o: ResearchOpportunity): number | null {
  const v = o.intel?.marketCapUsd ?? o.marketCap;
  if (v == null || !Number.isFinite(v) || v <= 0) return null;
  return v;
}

function inTier(mc: number | null, tier: CapTier): boolean {
  if (mc == null) return false;
  if (tier.minMc != null && mc < tier.minMc) return false;
  if (tier.maxMc != null && mc >= tier.maxMc) return false;
  return true;
}

function scoreOf(o: ResearchOpportunity): number {
  return o.huntScore ?? o.riskAdjustedEdge ?? o.profitScore ?? 0;
}

function urgencyRank(u: ResearchOpportunity["urgency"]): number {
  if (u === "NOW") return 0;
  if (u === "SOON") return 1;
  if (u === "LATER") return 2;
  return 3;
}

function buildReasons(o: ResearchOpportunity, tier: CapTier): string[] {
  const out: string[] = [];
  const mc = mcOf(o);
  if (mc != null) {
    out.push(`${tier.label} MC $${fmtMc(mc)}`);
  }
  if (o.urgency) out.push(`Urgency ${o.urgency}`);
  if (o.huntReason) {
    for (const part of o.huntReason.split(" · ")) {
      const t = part.trim();
      if (t && !out.includes(t)) out.push(t);
    }
  }
  if (o.blindspot?.edges[0]?.why) out.push(o.blindspot.edges[0].why);
  else if (o.blindspot?.alphaClaim) out.push(o.blindspot.alphaClaim);
  if (o.council?.synthesis) out.push(o.council.synthesis.slice(0, 140));
  else if (o.profitThesis) out.push(o.profitThesis.slice(0, 140));
  if (o.onchain && !o.onchain.veto) {
    out.push(`On-chain safety ${o.onchain.safetyScore}`);
  }
  if (o.micro?.execQuality != null) {
    out.push(`Exec quality ${o.micro.execQuality}`);
  }
  if (o.action) out.push(`Action ${o.action}`);
  // Dedupe + cap
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const r of out) {
    const k = r.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(r);
    if (unique.length >= 5) break;
  }
  return unique;
}

export function fmtMc(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}

function sortHunt(a: ResearchOpportunity, b: ResearchOpportunity): number {
  const ua = urgencyRank(a.urgency);
  const ub = urgencyRank(b.urgency);
  if (ua !== ub) return ua - ub;
  return scoreOf(b) - scoreOf(a);
}

/**
 * Best research picks per market-cap band, ordered low → mid → high.
 */
export function buildHuntCapLadder(
  opportunities: ResearchOpportunity[],
  opts?: { perTier?: number },
): HuntCapLadder {
  const perTier = opts?.perTier ?? 3;
  const usable = opportunities.filter((o) => o.action !== "AVOID");

  const tiers = CAP_TIERS.map((tier) => {
    const inBand = usable
      .filter((o) => inTier(mcOf(o), tier))
      .sort(sortHunt)
      .slice(0, perTier);

    const picks: HuntCapPick[] = inBand.map((opportunity) => ({
      tier: tier.id,
      opportunity,
      score: Math.round(scoreOf(opportunity)),
      reasons: buildReasons(opportunity, tier),
      mcUsd: mcOf(opportunity),
    }));

    return {
      tier,
      picks,
      emptyNote: picks.length
        ? null
        : `No research-grade ${tier.label.toLowerCase()} (${tier.rangeLabel}) in this hunt.`,
    };
  });

  const path = tiers
    .map((t) => t.picks[0])
    .filter((p): p is HuntCapPick => Boolean(p));

  const bits = tiers.map((t) => {
    const lead = t.picks[0];
    return lead
      ? `${t.tier.label}: ${lead.opportunity.symbol} (${lead.score})`
      : `${t.tier.label}: —`;
  });

  return {
    tiers,
    path,
    summary: `Cap ladder · ${bits.join(" → ")}`,
  };
}
