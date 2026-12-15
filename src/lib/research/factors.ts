import type { EvidenceItem, FactorScores } from "./types";
import type { EnrichedMarket } from "./enrich";
import { clamp, percentileRank, rangeScore } from "./math";

export type FactorContext = {
  ch1Universe: number[];
  volLiqUniverse: number[];
  liqUniverse: number[];
};

export function buildFactorContext(rows: EnrichedMarket[]): FactorContext {
  return {
    ch1Universe: rows
      .map((r) => r.gem.change1h)
      .filter((x): x is number => x != null),
    volLiqUniverse: rows
      .map((r) => r.volToLiq1h)
      .filter((x): x is number => x != null),
    liqUniverse: rows
      .map((r) => r.gem.liquidityUsd)
      .filter((x): x is number => x != null && x > 0),
  };
}

export function scoreFactors(
  row: EnrichedMarket,
  ctx: FactorContext,
): { factors: FactorScores; evidence: EvidenceItem[] } {
  const g = row.gem;
  const evidence: EvidenceItem[] = [];
  let eid = 0;
  const push = (
    claim: string,
    weight: number,
    polarity: EvidenceItem["polarity"],
    source: string,
  ) => {
    eid += 1;
    evidence.push({ id: `e${eid}`, claim, weight, polarity, source });
  };

  const ch1 = g.change1h;
  const ch24 = g.change24h;
  const ch5 = row.change5m;
  const ch6 = row.change6h;
  const bs1 = row.buySell1h;
  const bs5 = row.buySell5m;
  const liq = g.liquidityUsd;
  const mcap = g.marketCap;
  const age = g.ageHours;
  const rush = row.volToLiq1h;

  // Momentum: multi-horizon stack
  let momentum = 40;
  if (ch5 != null) momentum += (rangeScore(ch5, -5, 12) - 0.5) * 30;
  if (ch1 != null) momentum += (rangeScore(ch1, -15, 25) - 0.5) * 40;
  if (ch6 != null) momentum += (rangeScore(ch6, -20, 40) - 0.5) * 20;
  if (ch24 != null) momentum += (rangeScore(ch24, -30, 60) - 0.5) * 20;
  if (row.priceAccel != null && row.priceAccel > 1) {
    momentum += 8;
    push(`Price accelerating on 5m vs 1h pace (+${row.priceAccel.toFixed(1)}).`, 0.7, "bull", "microstructure");
  }
  if (ch1 != null && ctx.ch1Universe.length > 3) {
    const rs = percentileRank(ch1, ctx.ch1Universe);
    if (rs >= 0.8) push(`1h return in top ${Math.round((1 - rs) * 100) || 1}% of scan universe.`, 0.85, "bull", "relative");
  }

  // Flow density
  let flow = 35;
  if (rush != null) {
    flow += (rangeScore(rush, 0.05, 1.5) - 0.3) * 70;
    if (rush >= 0.5) {
      push(`1h volume/liquidity ${rush.toFixed(2)}× — attention rush.`, 0.9, "bull", "flow");
    } else if (rush < 0.08) {
      push(`Thin flow vs LP (${rush.toFixed(2)}×) — hard to realize edge.`, 0.6, "bear", "flow");
    }
  }
  if (row.volumeAccel != null && row.volumeAccel > 1.4) {
    flow += 10;
    push(`5m volume accelerating vs hourly baseline (${row.volumeAccel.toFixed(1)}×).`, 0.75, "bull", "flow");
  }
  if (row.txnIntensity1h != null) {
    flow += (rangeScore(row.txnIntensity1h, 20, 400) - 0.4) * 25;
  }

  // Buy pressure
  let pressure = 45;
  if (bs1 != null) {
    pressure = 20 + bs1 * 80;
    if (bs1 >= 0.62) {
      push(`1h buy-side ${(bs1 * 100).toFixed(0)}% of prints.`, 0.85, "bull", "tape");
    } else if (bs1 <= 0.4) {
      push(`1h sell-dominant tape (${(bs1 * 100).toFixed(0)}% buys).`, 0.85, "bear", "tape");
    }
  }
  if (bs5 != null) {
    pressure = pressure * 0.65 + (20 + bs5 * 80) * 0.35;
    if (bs5 >= 0.65 && (bs1 ?? 0) >= 0.55) {
      push("5m and 1h buy pressure aligned — short-horizon confirmation.", 0.8, "bull", "tape");
    }
  }

  // Liquidity / execution quality
  let liquidity = 30;
  if (liq != null) {
    liquidity = 15 + rangeScore(Math.log10(liq + 1), 3.5, 5.5) * 75;
    if (liq < 10_000) {
      push(`Liquidity $${Math.round(liq).toLocaleString()} — slippage can erase edge.`, 0.95, "bear", "execution");
    } else if (liq >= 80_000) {
      push(`Liquidity $${Math.round(liq).toLocaleString()} — executable for desk size.`, 0.7, "bull", "execution");
    }
  }

  // Convexity (small float with activity)
  let convexity = 40;
  if (mcap != null && mcap > 0) {
    if (mcap < 2_000_000) convexity = 78;
    else if (mcap < 10_000_000) convexity = 68;
    else if (mcap < 50_000_000) convexity = 55;
    else if (mcap < 200_000_000) convexity = 40;
    else convexity = 22;
    if (mcap < 15_000_000 && (g.volume24h ?? 0) > 80_000) {
      push(`Small-cap float ($${Math.round(mcap / 1000)}k mcap) with real 24h volume.`, 0.7, "bull", "structure");
    }
  }

  // Novelty
  let novelty = 40;
  if (age != null) {
    if (age < 3) {
      novelty = 82;
      push(`Fresh pair (~${age.toFixed(1)}h) — discovery window, elevated contract risk.`, 0.8, "neutral", "novelty");
    } else if (age < 24) novelty = 65;
    else if (age < 72) novelty = 50;
    else novelty = 35;
  }

  // Data quality
  let dataQuality = 35;
  if (g.source === "fused") dataQuality += 25;
  if (g.source === "dex") dataQuality += 15;
  if (row.pair) dataQuality += 15;
  if (g.priceUsd != null) dataQuality += 8;
  if (liq != null) dataQuality += 8;
  if (bs1 != null) dataQuality += 6;
  if (ch5 != null) dataQuality += 5;
  dataQuality = clamp(dataQuality);

  // Chase / late entry risk
  let chaseRisk = 25;
  if (ch1 != null && ch1 > 25) chaseRisk += 25;
  if (ch1 != null && ch1 > 45) chaseRisk += 20;
  if (ch5 != null && ch5 > 15 && (bs5 ?? 1) < 0.5) chaseRisk += 15;
  if (ch24 != null && ch1 != null && ch24 > 80 && ch1 < 2) chaseRisk += 12;
  if (chaseRisk >= 50) {
    push("Chase risk elevated — move already extended on short horizons.", 0.8, "bear", "risk");
  }

  // Relative strength vs universe
  const relativeStrength =
    ch1 != null && ctx.ch1Universe.length
      ? clamp(percentileRank(ch1, ctx.ch1Universe) * 100)
      : 50;

  for (const f of g.flags) {
    push(f, 0.55, /thin|danger|dump|sell|chase/i.test(f) ? "bear" : "neutral", "radar");
  }

  return {
    factors: {
      momentum: clamp(momentum),
      flow: clamp(flow),
      pressure: clamp(pressure),
      liquidity: clamp(liquidity),
      convexity: clamp(convexity),
      novelty: clamp(novelty),
      dataQuality: clamp(dataQuality),
      chaseRisk: clamp(chaseRisk),
      relativeStrength: clamp(relativeStrength),
    },
    evidence,
  };
}