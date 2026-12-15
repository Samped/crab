import type { EnrichedMarket } from "./enrich";
import { median } from "./math";
import type { MarketRegime } from "./types";

export function detectRegime(rows: EnrichedMarket[]): {
  regime: MarketRegime;
  breadthMomentum: number;
  medianLiq: number;
  medianVol1h: number;
} {
  const ch1s = rows
    .map((r) => r.gem.change1h)
    .filter((x): x is number => x != null);
  const rushes = rows
    .map((r) => r.volToLiq1h)
    .filter((x): x is number => x != null);
  const liqs = rows
    .map((r) => r.gem.liquidityUsd)
    .filter((x): x is number => x != null && x > 0);
  const vols = rows
    .map((r) => r.gem.volume1h)
    .filter((x): x is number => x != null && x > 0);

  const up = ch1s.filter((x) => x > 3).length;
  const down = ch1s.filter((x) => x < -5).length;
  const breadthMomentum = ch1s.length ? up / ch1s.length : 0.5;
  const medianLiq = median(liqs);
  const medianVol1h = median(vols);
  const medianRush = median(rushes);
  const medianCh1 = median(ch1s);

  let regime: MarketRegime = "SELECTIVE_LONG";
  if (medianLiq < 18_000 && medianRush < 0.2) regime = "ILLIQUID_CHOP";
  else if (breadthMomentum >= 0.55 && medianCh1 > 4 && medianRush > 0.25) {
    regime = "RISK_ON_MOMENTUM";
  }   else if (down > up && medianCh1 < -3) regime = "MEAN_REVERT";
  else if (breadthMomentum < 0.3 || medianRush < 0.12) {
    regime = "SELECTIVE_LONG";
  }

  return { regime, breadthMomentum, medianLiq, medianVol1h };
}

export function regimeBias(
  regime: MarketRegime,
): "RISK_ON" | "MIXED" {
  if (regime === "RISK_ON_MOMENTUM") return "RISK_ON";
  return "MIXED";
}

export function regimeSummary(regime: MarketRegime): string {
  switch (regime) {
    case "RISK_ON_MOMENTUM":
      return "Universe breadth and flow favor momentum continuation — prioritize rush + pressure confluence.";
    case "MEAN_REVERT":
      return "Tape skewed to dumps — scavenge only where LP and residual buy pressure survive.";
    case "ILLIQUID_CHOP":
      return "Liquidity thin across scan — edge decays to fees/slippage; raise entry bar.";
    default:
      return "Selective regime — only take multi-factor confluence with executable liquidity.";
  }
}