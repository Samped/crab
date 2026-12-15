import type { EnrichedMarket } from "./enrich";
import type { FactorScores, MarketRegime, PatternHit } from "./types";
import type { QuantDeep } from "./quant";
import { clamp, median, percentileRank } from "./math";

/**
 * Blindspot engine — edges most Dex scanners never score because they
 * only rank raw % change, volume, and social heat. Crab looks for
 * *asymmetric information*: stealth flow, fake prints, peer orphans,
 * early pressure flips, and regime-conditional setups.
 */

export type BlindspotKind =
  | "STEALTH_ACCUMULATION"
  | "PRESSURE_LEAD"
  | "PEER_ORPHAN"
  | "SECOND_LEG"
  | "LIQUIDITY_MIRAGE"
  | "WASH_PRINT"
  | "EXHAUSTION_FOMO"
  | "REGIME_EDGE"
  | "CONVEX_ASYMMETRY"
  | "INFORMATION_LAG"
  | "MICRO_TRAP"
  | "PERSISTENCE_ALPHA";

export type BlindspotSignal = {
  kind: BlindspotKind;
  label: string;
  /** Positive = profit edge others miss; negative = trap others chase */
  polarity: "edge" | "trap";
  strength: number;
  why: string;
  /** Actionable implication */
  play: string;
};

export type BlindspotReport = {
  /** Net proprietary edge 0–100 after traps */
  edgeScore: number;
  /** How invisible this setup is to naive scanners 0–100 */
  invisibility: number;
  /** Conviction that the blindspot is real 0–100 */
  conviction: number;
  signals: BlindspotSignal[];
  edges: BlindspotSignal[];
  traps: BlindspotSignal[];
  /** One-line alpha claim */
  alphaClaim: string;
  /** Deep memo for researchers */
  deepRead: string;
  /** Ordered plays */
  plays: string[];
};

const KIND_LABEL: Record<BlindspotKind, string> = {
  STEALTH_ACCUMULATION: "Stealth accumulation",
  PRESSURE_LEAD: "Pressure lead",
  PEER_ORPHAN: "Peer orphan",
  SECOND_LEG: "Second-leg setup",
  LIQUIDITY_MIRAGE: "Liquidity mirage",
  WASH_PRINT: "Wash print",
  EXHAUSTION_FOMO: "Exhaustion FOMO",
  REGIME_EDGE: "Regime-conditioned edge",
  CONVEX_ASYMMETRY: "Convex asymmetry",
  INFORMATION_LAG: "Information lag",
  MICRO_TRAP: "Micro trap",
  PERSISTENCE_ALPHA: "Persistence alpha",
};

function pairAgeHours(row: EnrichedMarket): number | null {
  const t = row.pair?.pairCreatedAt;
  if (!t) return null;
  return (Date.now() - t) / 3_600_000;
}

function detectStealth(row: EnrichedMarket): BlindspotSignal | null {
  const bs = row.buySell1h ?? 0.5;
  const bs5 = row.buySell5m ?? bs;
  const ch1 = row.gem.change1h ?? 0;
  const ch5 = row.change5m ?? 0;
  const rush = row.volToLiq1h ?? 0;
  // Buyers dominate but price has NOT exploded — classic accumulation
  if (bs >= 0.58 && bs5 >= 0.55 && ch1 > -2 && ch1 < 9 && rush >= 0.18) {
    const strength = clamp(
      45 + (bs - 0.5) * 120 + (bs5 - 0.5) * 80 + Math.min(20, rush * 25) - Math.max(0, ch1) * 2,
    );
    return {
      kind: "STEALTH_ACCUMULATION",
      label: KIND_LABEL.STEALTH_ACCUMULATION,
      polarity: "edge",
      strength: Math.round(strength),
      why: `Buy ratio 1h ${(bs * 100).toFixed(0)}% / 5m ${(bs5 * 100).toFixed(0)}% while 1h price only ${ch1.toFixed(1)}% — flow is absorbing supply without advertising a pump.`,
      play: "Enter before the tape goes vertical; invalidation is buy-ratio collapse <48% without a price pop.",
    };
  }
  // Quiet grind with mild positive pressure
  if (bs >= 0.54 && Math.abs(ch5) < 2 && ch1 >= 0 && ch1 < 6 && rush >= 0.12) {
    return {
      kind: "STEALTH_ACCUMULATION",
      label: KIND_LABEL.STEALTH_ACCUMULATION,
      polarity: "edge",
      strength: 58,
      why: "Muted prints with constructive pressure — scanners ranking 'hottest movers' skip this name.",
      play: "Scale in on flat prints; expect delayed repricing if rush holds.",
    };
  }
  return null;
}

function detectPressureLead(row: EnrichedMarket): BlindspotSignal | null {
  const bs = row.buySell1h ?? 0.5;
  const bs5 = row.buySell5m;
  if (bs5 == null) return null;
  const lead = bs5 - bs;
  const ch5 = row.change5m ?? 0;
  // 5m pressure flipping hard before price fully follows
  if (lead >= 0.1 && bs5 >= 0.6 && ch5 < 4) {
    return {
      kind: "PRESSURE_LEAD",
      label: KIND_LABEL.PRESSURE_LEAD,
      polarity: "edge",
      strength: Math.round(clamp(55 + lead * 180 + (bs5 - 0.5) * 60)),
      why: `5m buy ${(bs5 * 100).toFixed(0)}% leads 1h ${(bs * 100).toFixed(0)}% by ${(lead * 100).toFixed(0)}pp while 5m price only ${ch5.toFixed(1)}% — pressure is the lead indicator.`,
      play: "Front-run the hourly average; trail stop if 5m pressure mean-reverts to 1h.",
    };
  }
  if (lead <= -0.12 && bs >= 0.55 && (row.gem.change1h ?? 0) > 5) {
    return {
      kind: "PRESSURE_LEAD",
      label: KIND_LABEL.PRESSURE_LEAD,
      polarity: "trap",
      strength: Math.round(clamp(50 + Math.abs(lead) * 160)),
      why: `5m pressure rotting (${(bs5 * 100).toFixed(0)}%) while 1h still looks bid — late longs are catching the exit.`,
      play: "Do not chase greens; wait for 5m repair or fade into weakness.",
    };
  }
  return null;
}

function detectPeerOrphan(
  row: EnrichedMarket,
  quant: QuantDeep,
  universe: EnrichedMarket[],
): BlindspotSignal | null {
  if (quant.peerCohortSize < 3) return null;
  const peerCh1 = universe
    .filter((u) => {
      const m = u.gem.marketCap;
      const mine = row.gem.marketCap;
      if (!m || !mine) return false;
      return m >= mine * 0.35 && m <= mine * 2.8 && u.gem.mint !== row.gem.mint;
    })
    .map((u) => u.gem.change1h)
    .filter((x): x is number => x != null);
  const peerMed = median(peerCh1);
  const mine = row.gem.change1h ?? 0;
  // Outperforming a weak cohort = idiosyncratic alpha, not market beta
  if (quant.peerRs >= 72 && peerMed < 2 && mine > peerMed + 4) {
    return {
      kind: "PEER_ORPHAN",
      label: KIND_LABEL.PEER_ORPHAN,
      polarity: "edge",
      strength: Math.round(clamp(50 + (quant.peerRs - 50) * 0.9 + (mine - peerMed))),
      why: `1h RS ${quant.peerRs}th vs ${quant.peerCohortSize} peers while cohort median is ${peerMed.toFixed(1)}% — this is not riding beta.`,
      play: "Prefer idiosyncratic leaders over index beta names; size for solo liquidity.",
    };
  }
  // Weak name in hot cohort — lagging trap
  if (quant.peerRs <= 28 && peerMed > 6) {
    return {
      kind: "PEER_ORPHAN",
      label: KIND_LABEL.PEER_ORPHAN,
      polarity: "trap",
      strength: 62,
      why: `Laggard in a hot cohort (peer RS ${quant.peerRs}, cohort med +${peerMed.toFixed(1)}%) — scanners buying 'sector' will pad this.`,
      play: "Skip sector FOMO; demand own pressure proof before entry.",
    };
  }
  return null;
}

function detectSecondLeg(
  row: EnrichedMarket,
  quant: QuantDeep,
  hits: PatternHit[],
): BlindspotSignal | null {
  const ch1 = row.gem.change1h ?? 0;
  const ch24 = row.gem.change24h ?? 0;
  const ch5 = row.change5m ?? 0;
  const bs = row.buySell1h ?? 0.5;
  // Already moved 24h, cooled 1h/5m, but pressure intact — second leg others miss
  if (
    ch24 >= 18 &&
    ch1 > -3 &&
    ch1 < 10 &&
    Math.abs(ch5) < 3.5 &&
    bs >= 0.55 &&
    (quant.pathType === "GRIND" || quant.tfAlignment > 0.15)
  ) {
    return {
      kind: "SECOND_LEG",
      label: KIND_LABEL.SECOND_LEG,
      polarity: "edge",
      strength: Math.round(
        clamp(52 + (bs - 0.5) * 100 + Math.min(15, ch24 * 0.15) + (quant.persistence - 40) * 0.2),
      ),
      why: `+${ch24.toFixed(0)}% already on 24h but tape cooled (1h ${ch1.toFixed(1)}%, 5m ${ch5.toFixed(1)}%) with buy still ${(bs * 100).toFixed(0)}% — retail thinks 'missed it'; flow disagrees.`,
      play: "Buy the digestion; target prior impulse extension, not a fresh discovery moonshot.",
    };
  }
  if (
    hits.some((h) => h.pattern === "CONTINUATION_TREND" || h.pattern === "RELATIVE_STRENGTH_LEADER") &&
    quant.pathType === "GRIND" &&
    bs >= 0.56
  ) {
    return {
      kind: "SECOND_LEG",
      label: KIND_LABEL.SECOND_LEG,
      polarity: "edge",
      strength: 64,
      why: "Continuation + grind path — profits often come from the quiet second wave after the first chart screenshot went viral.",
      play: "Hold through chop while TF alignment stays non-negative.",
    };
  }
  return null;
}

function detectLiquidityMirage(row: EnrichedMarket): BlindspotSignal | null {
  const liq = row.gem.liquidityUsd ?? 0;
  const rush = row.volToLiq1h ?? 0;
  const vol1 = row.gem.volume1h ?? 0;
  // Huge turnover vs thin LP = mirage of liquidity
  if (liq > 0 && liq < 45_000 && rush >= 0.85) {
    return {
      kind: "LIQUIDITY_MIRAGE",
      label: KIND_LABEL.LIQUIDITY_MIRAGE,
      polarity: "trap",
      strength: Math.round(clamp(55 + rush * 20 + (45_000 - liq) / 2000)),
      why: `Vol/LP ${rush.toFixed(2)}× on only $${Math.round(liq).toLocaleString()} LP — volume looks liquid; exits will not be.`,
      play: "Cut size 50–80% or skip; never size as if Dex volume equals exit capacity.",
    };
  }
  if (liq < 12_000 && vol1 > liq * 1.2) {
    return {
      kind: "LIQUIDITY_MIRAGE",
      label: KIND_LABEL.LIQUIDITY_MIRAGE,
      polarity: "trap",
      strength: 72,
      why: "Paper volume >> book depth — classic retail trap printed as 'hot'.",
      play: "AVOID unless thesis is scalp-micro with hard kill.",
    };
  }
  return null;
}

function detectWash(row: EnrichedMarket): BlindspotSignal | null {
  const txn = row.txnIntensity1h ?? 0;
  const ch1 = Math.abs(row.gem.change1h ?? 0);
  const bs = row.buySell1h ?? 0.5;
  const rush = row.volToLiq1h ?? 0;
  // Lots of prints, little price discovery, suspiciously tidy buy ratio
  if (txn >= 400 && ch1 < 4 && rush >= 0.4 && bs > 0.48 && bs < 0.62) {
    return {
      kind: "WASH_PRINT",
      label: KIND_LABEL.WASH_PRINT,
      polarity: "trap",
      strength: Math.round(clamp(50 + Math.min(25, txn / 80) + rush * 8)),
      why: `${txn} txns/1h with only ${ch1.toFixed(1)}% absolute move — activity without discovery smells circular.`,
      play: "Ignore heat maps; demand directional pressure + displacement before risking.",
    };
  }
  return null;
}

function detectExhaustionFomo(
  row: EnrichedMarket,
  factors: FactorScores,
  quant: QuantDeep,
): BlindspotSignal | null {
  const ch1 = row.gem.change1h ?? 0;
  const ch5 = row.change5m ?? 0;
  const bs5 = row.buySell5m ?? 0.5;
  if (ch1 >= 22 && factors.chaseRisk >= 55) {
    const fading = ch5 < ch1 / 10 || bs5 < 0.5;
    return {
      kind: "EXHAUSTION_FOMO",
      label: KIND_LABEL.EXHAUSTION_FOMO,
      polarity: "trap",
      strength: Math.round(
        clamp(48 + factors.chaseRisk * 0.35 + Math.min(25, ch1 * 0.4) + (fading ? 12 : 0)),
      ),
      why: `+${ch1.toFixed(0)}% 1h with chaseRisk ${Math.round(factors.chaseRisk)}${fading ? " and 5m already fading" : ""} — every naive scanner ranks this #1; edge is usually gone.`,
      play: fading
        ? "Fade or stand down; do not market-buy the screenshot."
        : "Only scalp with tiny size and hair-trigger invalidation.",
    };
  }
  if (quant.pathType === "IMPULSE" && quant.toxicity >= 55 && ch1 > 15) {
    return {
      kind: "EXHAUSTION_FOMO",
      label: KIND_LABEL.EXHAUSTION_FOMO,
      polarity: "trap",
      strength: 68,
      why: "Impulse + elevated toxicity — late participation pays the informed exit.",
      play: "Wait for digestion or skip entirely.",
    };
  }
  return null;
}

function detectRegimeEdge(
  row: EnrichedMarket,
  regime: MarketRegime,
  quant: QuantDeep,
  hits: PatternHit[],
): BlindspotSignal | null {
  const bs = row.buySell1h ?? 0.5;
  if (regime === "ILLIQUID_CHOP" || regime === "SELECTIVE_LONG") {
    // In thin/selective markets, only peer leaders with clean flow are tradable
    if (quant.peerRs >= 70 && bs >= 0.58 && quant.toxicity < 45) {
      return {
        kind: "REGIME_EDGE",
        label: KIND_LABEL.REGIME_EDGE,
        polarity: "edge",
        strength: 70,
        why: `Regime ${regime.split("_").join(" ")} kills most longs — this name still shows peer leadership + clean flow. That scarcity is the edge.`,
        play: "Concentrate risk on regime survivors only; cut everything else.",
      };
    }
    if (hits.some((h) => h.pattern === "MOMENTUM_IGNITION") && quant.toxicity >= 40) {
      return {
        kind: "REGIME_EDGE",
        label: KIND_LABEL.REGIME_EDGE,
        polarity: "trap",
        strength: 60,
        why: "Momentum ignition inside defensive/chop regime is usually a head-fake.",
        play: "Ignore breakout screenshots until regime repairs.",
      };
    }
  }
  if (regime === "RISK_ON_MOMENTUM" && quant.pathType === "GRIND" && bs >= 0.55) {
    return {
      kind: "REGIME_EDGE",
      label: KIND_LABEL.REGIME_EDGE,
      polarity: "edge",
      strength: 63,
      why: "Risk-on regime + grind path — trend followers chase impulse names; grinders often pay better risk-adjusted.",
      play: "Prefer hold/swing over FOMO scalps while regime stays risk-on.",
    };
  }
  if (regime === "MEAN_REVERT" && hits.some((h) => h.pattern === "EXHAUSTION_FADE" || h.pattern === "MEAN_REVERSION_SCAVENGE")) {
    return {
      kind: "REGIME_EDGE",
      label: KIND_LABEL.REGIME_EDGE,
      polarity: "edge",
      strength: 66,
      why: "Mean-revert regime aligns with fade/scavenge patterns — directional longs are the crowded mistake.",
      play: "Lean fade setups; require pressure flip confirmation.",
    };
  }
  return null;
}

function detectConvex(
  row: EnrichedMarket,
  factors: FactorScores,
): BlindspotSignal | null {
  const age = pairAgeHours(row);
  const liq = row.gem.liquidityUsd ?? 0;
  const mcap = row.gem.marketCap ?? 0;
  if (
    factors.convexity >= 60 &&
    factors.novelty >= 55 &&
    factors.chaseRisk < 50 &&
    liq >= 15_000 &&
    liq < 120_000 &&
    (mcap === 0 || mcap < 8_000_000)
  ) {
    return {
      kind: "CONVEX_ASYMMETRY",
      label: KIND_LABEL.CONVEX_ASYMMETRY,
      polarity: "edge",
      strength: Math.round(
        clamp(50 + factors.convexity * 0.25 + factors.novelty * 0.2 - factors.chaseRisk * 0.15),
      ),
      why: `Convexity ${Math.round(factors.convexity)} + novelty ${Math.round(factors.novelty)} on mid-thin LP — asymmetric upside vs bounded entry risk${age != null ? ` (pair ~${age.toFixed(0)}h)` : ""}.`,
      play: "Small ticket, wide payoff; never size like a blue-chip.",
    };
  }
  return null;
}

function detectInfoLag(
  row: EnrichedMarket,
  factors: FactorScores,
  universe: EnrichedMarket[],
): BlindspotSignal | null {
  const src = row.gem.source || "";
  const multiChannel = src.includes("+") || src.includes("boost") || src.includes("gecko");
  const rushRank = percentileRank(
    row.volToLiq1h ?? 0,
    universe.map((u) => u.volToLiq1h ?? 0),
  );
  // Discovered via multi-channel but not yet the hottest rush name
  if (multiChannel && factors.chaseRisk < 45 && rushRank < 0.75 && factors.flow >= 55) {
    return {
      kind: "INFORMATION_LAG",
      label: KIND_LABEL.INFORMATION_LAG,
      polarity: "edge",
      strength: Math.round(clamp(55 + factors.flow * 0.2 - factors.chaseRisk * 0.15)),
      why: `Multi-channel discovery (${src}) with chase still contained — information is propagating before the crowd fully prices it.`,
      play: "Act while chaseRisk stays mid; exit when the name becomes every scanner's #1.",
    };
  }
  const age = pairAgeHours(row);
  if (age != null && age < 6 && factors.flow >= 58 && factors.chaseRisk < 55) {
    return {
      kind: "INFORMATION_LAG",
      label: KIND_LABEL.INFORMATION_LAG,
      polarity: "edge",
      strength: Math.round(clamp(58 + (6 - age) * 3)),
      why: `Pair age ~${age.toFixed(1)}h with constructive flow — early window before aggregator boards saturate.`,
      play: "Hunt-mode NOW bias; half-life is short.",
    };
  }
  return null;
}

function detectMicroTrap(row: EnrichedMarket, quant: QuantDeep): BlindspotSignal | null {
  const bs5 = row.buySell5m;
  const bs = row.buySell1h;
  const ch1 = row.gem.change1h ?? 0;
  if (bs5 != null && bs != null && bs5 < 0.42 && bs > 0.58 && ch1 > 6) {
    return {
      kind: "MICRO_TRAP",
      label: KIND_LABEL.MICRO_TRAP,
      polarity: "trap",
      strength: 74,
      why: "Hourly buy still looks strong while 5m has already flipped sell — classic bait for lagging bots.",
      play: "Hard veto on market buys; only re-enter after 5m repairs.",
    };
  }
  if (quant.horizonConflict && (row.buySell5m ?? 0.5) < 0.48) {
    return {
      kind: "MICRO_TRAP",
      label: KIND_LABEL.MICRO_TRAP,
      polarity: "trap",
      strength: 58,
      why: "Horizon conflict + soft 5m pressure — structure is arguing with itself.",
      play: "Stand aside until horizons reconcile.",
    };
  }
  return null;
}

function detectPersistenceAlpha(quant: QuantDeep): BlindspotSignal | null {
  if (quant.snapshotCount >= 4 && quant.persistence >= 65 && quant.toxicity < 50) {
    return {
      kind: "PERSISTENCE_ALPHA",
      label: KIND_LABEL.PERSISTENCE_ALPHA,
      polarity: "edge",
      strength: Math.round(clamp(50 + quant.persistence * 0.35 + quant.snapshotCount)),
      why: `Signal recurred across ${quant.snapshotCount} desk snapshots (persistence ${quant.persistence}) — not a one-print fluke.`,
      play: "Trust sized entries more than single-scan lottery tickets.",
    };
  }
  if (quant.snapshotCount >= 3 && quant.persistence <= 35) {
    return {
      kind: "PERSISTENCE_ALPHA",
      label: KIND_LABEL.PERSISTENCE_ALPHA,
      polarity: "trap",
      strength: 55,
      why: "History shows unstable scores — today's heat likely mean-reverts.",
      play: "Haircut confidence; require fresh micro confirmation.",
    };
  }
  return null;
}

export function computeBlindspot(args: {
  row: EnrichedMarket;
  factors: FactorScores;
  hits: PatternHit[];
  quant: QuantDeep;
  regime: MarketRegime;
  universe: EnrichedMarket[];
}): BlindspotReport {
  const { row, factors, hits, quant, regime, universe } = args;

  const raw = [
    detectStealth(row),
    detectPressureLead(row),
    detectPeerOrphan(row, quant, universe),
    detectSecondLeg(row, quant, hits),
    detectLiquidityMirage(row),
    detectWash(row),
    detectExhaustionFomo(row, factors, quant),
    detectRegimeEdge(row, regime, quant, hits),
    detectConvex(row, factors),
    detectInfoLag(row, factors, universe),
    detectMicroTrap(row, quant),
    detectPersistenceAlpha(quant),
  ].filter((s): s is BlindspotSignal => s != null);

  const edges = raw
    .filter((s) => s.polarity === "edge")
    .sort((a, b) => b.strength - a.strength);
  const traps = raw
    .filter((s) => s.polarity === "trap")
    .sort((a, b) => b.strength - a.strength);

  const edgePower = edges.reduce((s, x) => s + x.strength, 0);
  const trapPower = traps.reduce((s, x) => s + x.strength, 0);

  const edgeScore = clamp(
    38 +
      edgePower * 0.22 -
      trapPower * 0.28 +
      (edges.length >= 2 ? 8 : 0) -
      (traps.some((t) => t.strength >= 70) ? 12 : 0),
  );

  // Invisibility: high when edges exist but chase/rush aren't maxed (naive boards miss it)
  const chase = factors.chaseRisk;
  const rushPct = percentileRank(
    row.volToLiq1h ?? 0,
    universe.map((u) => u.volToLiq1h ?? 0),
  );
  const invisibility = clamp(
    edges.length * 12 +
      (100 - chase) * 0.35 +
      (1 - rushPct) * 25 +
      (edges.some((e) => e.kind === "STEALTH_ACCUMULATION" || e.kind === "SECOND_LEG")
        ? 15
        : 0) -
      traps.length * 8,
  );

  const conviction = clamp(
    40 +
      edges.slice(0, 3).reduce((s, e) => s + e.strength, 0) * 0.18 -
      traps.slice(0, 2).reduce((s, t) => s + t.strength, 0) * 0.15 +
      quant.infoRatio * 0.12 -
      quant.toxicity * 0.1,
  );

  const topEdge = edges[0];
  const topTrap = traps[0];

  const alphaClaim = topTrap && topTrap.strength >= (topEdge?.strength ?? 0) + 5
    ? `Trap first: ${topTrap.label.toLowerCase()} — ${topTrap.why.slice(0, 120)}`
    : topEdge
      ? `Blindspot alpha: ${topEdge.label.toLowerCase()} — ${topEdge.why.slice(0, 140)}`
      : "No proprietary blindspot — trade only if council + quant still clear a vanilla edge.";

  const plays = [
    ...edges.slice(0, 3).map((e) => e.play),
    ...traps.slice(0, 2).map((t) => `TRAP · ${t.play}`),
  ].slice(0, 5);

  const deepRead = [
    `BLINDSPOT REPORT · ${row.gem.symbol}`,
    `Edge score ${Math.round(edgeScore)} · invisibility ${Math.round(invisibility)} · conviction ${Math.round(conviction)}.`,
    `Naive scanners rank heat (% / volume / social). Crab ranks what they skip: stealth flow, pressure leads, peer orphans, second legs, wash, mirages, regime filters.`,
    edges.length
      ? `EDGES:\n${edges.map((e) => `• [${e.strength}] ${e.label}: ${e.why} → ${e.play}`).join("\n")}`
      : "EDGES: none fired.",
    traps.length
      ? `TRAPS:\n${traps.map((t) => `• [${t.strength}] ${t.label}: ${t.why} → ${t.play}`).join("\n")}`
      : "TRAPS: none fired.",
    alphaClaim,
  ].join("\n\n");

  return {
    edgeScore: Math.round(edgeScore),
    invisibility: Math.round(invisibility),
    conviction: Math.round(conviction),
    signals: [...edges, ...traps],
    edges,
    traps,
    alphaClaim,
    deepRead,
    plays,
  };
}
