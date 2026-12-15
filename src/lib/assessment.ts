import type { GemCard } from "./radar/types";

export type AssessmentCategory =
  | "RESEARCH_CANDIDATE"
  | "MONITOR"
  | "HIGH_UNCERTAINTY"
  | "INSUFFICIENT_EVIDENCE";

export type OpportunityAssessment = {
  category: AssessmentCategory;
  categoryLabel: string;
  priorityScore: number;
  whySurfaced: string;
  liquidityContext: string;
  activityContext: string;
  riskSummary: string;
  dataQuality: string;
  invalidation: string;
  suggestedStyle: GemCard["style"];
};

export function assessOpportunity(gem: GemCard): OpportunityAssessment {
  const hasMint = Boolean(gem.mint);
  const hasPrice = gem.priceUsd != null && gem.priceUsd > 0;
  const liq = gem.liquidityUsd ?? 0;
  const vol = gem.volume24h ?? gem.volume1h ?? 0;

  let category: AssessmentCategory = "MONITOR";
  if (!hasMint || !hasPrice) category = "INSUFFICIENT_EVIDENCE";
  else if (gem.flags.some((f) => /thin|danger|contract|no solana/i.test(f)))
    category = "HIGH_UNCERTAINTY";
  else if (gem.score >= 68 && liq >= 15_000) category = "RESEARCH_CANDIDATE";
  else if (gem.score >= 55) category = "MONITOR";
  else category = "HIGH_UNCERTAINTY";

  const labels: Record<AssessmentCategory, string> = {
    RESEARCH_CANDIDATE: "Research candidate",
    MONITOR: "Monitor",
    HIGH_UNCERTAINTY: "High uncertainty",
    INSUFFICIENT_EVIDENCE: "Insufficient evidence",
  };

  const whySurfaced =
    gem.thesis[0] ||
    "Surfaced by CLAW discovery filters on Solana long-tail activity.";

  const liquidityContext =
    liq > 0
      ? `Liquidity ~${Math.round(liq).toLocaleString()} USD. Score ${gem.liquidityScore}/10.`
      : "Liquidity data limited — treat size as research-only.";

  const activityContext =
    vol > 0
      ? `1h ${gem.change1h != null ? `${gem.change1h.toFixed(1)}%` : "—"} · 24h vol ~${Math.round(vol).toLocaleString()} USD.`
      : "Activity thin — verify on DexScreener before acting.";

  const riskSummary =
    gem.flags.length > 0
      ? gem.flags.slice(0, 3).join(" ")
      : "No major flags from available data.";

  const dataQuality = [
    `Source: ${gem.source}`,
    hasMint ? "Solana mint mapped" : "No mint",
    "Market data provided by CoinGecko",
    gem.dexUrl ? "Dex pair linked" : "Dex link pending",
  ].join(" · ");

  return {
    category,
    categoryLabel: labels[category],
    priorityScore: gem.score,
    whySurfaced,
    liquidityContext,
    activityContext,
    riskSummary,
    dataQuality,
    invalidation: gem.invalidation,
    suggestedStyle: gem.style,
  };
}

export function sidewaysAlternatives(
  gems: GemCard[],
  selected: GemCard,
  limit = 3,
): GemCard[] {
  return gems
    .filter((g) => g.mint && g.mint !== selected.mint)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}