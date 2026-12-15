import type { EnrichedMarket } from "./enrich";
import type { FactorScores, PatternHit, ProfitAction, ProfitStyle } from "./types";
import type { QuantDeep } from "./quant";
import type { MarketRegime } from "./types";
import type { BlindspotReport } from "./blindspot";
import type { OnchainSafety } from "./onchain";
import type { MicrostructureDeep } from "./microstructure";
import { clamp } from "./math";

export type SpecialistId =
  | "MOMENTUM"
  | "MICROSTRUCTURE"
  | "LIQUIDITY"
  | "RELATIVE_VALUE"
  | "ADVERSARY"
  | "ALPHA_SCOUT"
  | "ONCHAIN"
  | "EXECUTION";

export type SpecialistBrief = {
  id: SpecialistId;
  title: string;
  stance: "BULL" | "BEAR" | "NEUTRAL";
  conviction: number;
  summary: string;
  deepDive: string;
  keyMetrics: Array<{ label: string; value: string }>;
};

export type CouncilDeliberation = {
  specialists: SpecialistBrief[];
  agreement: number;
  dissent: string[];
  synthesis: string;
  deepThesis: string;
  setup: string;
  invalidation: string;
  takeProfitPlan: string;
  residualRisks: string[];
  recommendedAction: ProfitAction;
  recommendedStyle: ProfitStyle;
  councilConfidence: number;
};

function specialistMomentum(
  row: EnrichedMarket,
  quant: QuantDeep,
  hits: PatternHit[],
): SpecialistBrief {
  const g = row.gem;
  const aligned = quant.tfAlignment;
  let conviction = 45 + aligned * 30 + (quant.pathScore - 50) * 0.35;
  let stance: SpecialistBrief["stance"] = "NEUTRAL";
  if (aligned > 0.25 && (g.change1h ?? 0) > 0) stance = "BULL";
  if (aligned < -0.25 || (g.change1h ?? 0) < -8) stance = "BEAR";
  if (quant.horizonConflict) conviction -= 12;
  if (hits.some((h) => h.pattern === "ACCELERATION_STACK")) conviction += 10;
  if (hits.some((h) => h.pattern === "EXHAUSTION_FADE")) {
    stance = "BEAR";
    conviction += 8;
  }
  conviction = clamp(conviction);

  const deepDive = [
    `Horizon map: 5m ${quant.alignmentMatrix.m5}, 1h ${quant.alignmentMatrix.h1}, 6h ${quant.alignmentMatrix.h6}, 24h ${quant.alignmentMatrix.h24}.`,
    `Alignment score ${(aligned * 100).toFixed(0)}/100 scale; path classified as ${quant.pathType} (pathScore ${quant.pathScore}).`,
    quant.horizonConflict
      ? "I flag a structural conflict: short-horizon tape disagrees with higher-timeframe direction. That usually means either a late scalp or a trap for trend followers."
      : "Horizons are coherent enough that a directional book can lean without fighting every timeframe.",
    `Displacement: 5m ${row.change5m?.toFixed(2) ?? "n/a"}%, 1h ${g.change1h?.toFixed(2) ?? "n/a"}%, accel ${row.priceAccel?.toFixed(2) ?? "n/a"}.`,
    stance === "BULL"
      ? "Momentum desk view: edge is in riding continuation while alignment holds — not in inventing a mean-reversion story."
      : stance === "BEAR"
        ? "Momentum desk view: structure does not support aggressive longs; fade or stand down unless flow flips."
        : "Momentum desk view: no clean vector — wait for alignment repair.",
  ].join(" ");

  return {
    id: "MOMENTUM",
    title: "Momentum structure",
    stance,
    conviction: Math.round(conviction),
    summary: `${quant.pathType} path · TF alignment ${aligned >= 0 ? "+" : ""}${(aligned * 100).toFixed(0)}`,
    deepDive,
    keyMetrics: [
      { label: "TF align", value: aligned.toFixed(2) },
      { label: "Path", value: quant.pathType },
      { label: "1h z", value: String(quant.zReturn1h) },
    ],
  };
}

function specialistMicro(
  row: EnrichedMarket,
  quant: QuantDeep,
  factors: FactorScores,
): SpecialistBrief {
  const bs = row.buySell1h;
  const bs5 = row.buySell5m;
  const rush = row.volToLiq1h;
  let conviction = quant.flowQuality * 0.7 + factors.pressure * 0.25;
  let stance: SpecialistBrief["stance"] = "NEUTRAL";
  if ((bs ?? 0.5) >= 0.58 && (rush ?? 0) >= 0.25) stance = "BULL";
  if ((bs ?? 0.5) <= 0.42 || quant.toxicity >= 65) stance = "BEAR";
  if (bs5 != null && bs != null && bs5 < 0.45 && bs > 0.55) conviction -= 15;
  conviction = clamp(conviction);

  const deepDive = [
    `Microstructure read: 1h buy ratio ${bs != null ? `${(bs * 100).toFixed(0)}%` : "n/a"}, 5m ${bs5 != null ? `${(bs5 * 100).toFixed(0)}%` : "n/a"}, vol/LP ${rush != null ? `${rush.toFixed(2)}×` : "n/a"}.`,
    `Txn intensity 1h ${row.txnIntensity1h ?? "n/a"}; volume accel ${row.volumeAccel?.toFixed(2) ?? "n/a"}× vs hourly baseline.`,
    `Flow quality ${quant.flowQuality} and toxicity ${quant.toxicity} — ${quant.toxicity >= 55 ? "prints look crowded/fragile" : "flow is not obviously toxic"}.`,
    bs5 != null && bs != null && Math.abs(bs5 - bs) > 0.12
      ? `Pressure divergence: 5m (${(bs5 * 100).toFixed(0)}%) vs 1h (${(bs * 100).toFixed(0)}%) — short-term participants are changing their mind faster than the hourly average.`
      : "5m and 1h pressure are not violently diverging.",
    stance === "BULL"
      ? "Micro view: aggressive buyers still dominate and rush supports a tradable pocket — size for slippage, not fantasy fills."
      : stance === "BEAR"
        ? "Micro view: sellers or toxicity dominate; chasing greens here is paying the spread to exit liquidity."
        : "Micro view: mixed tape — need a cleaner pressure print before committing risk.",
  ].join(" ");

  return {
    id: "MICROSTRUCTURE",
    title: "Order-flow / micro",
    stance,
    conviction: Math.round(conviction),
    summary: `FlowQ ${quant.flowQuality} · tox ${quant.toxicity}`,
    deepDive,
    keyMetrics: [
      { label: "Buy 1h", value: bs != null ? `${(bs * 100).toFixed(0)}%` : "—" },
      { label: "Rush", value: rush != null ? `${rush.toFixed(2)}×` : "—" },
      { label: "Toxicity", value: String(quant.toxicity) },
    ],
  };
}

function specialistLiq(row: EnrichedMarket, quant: QuantDeep): SpecialistBrief {
  const liq = row.gem.liquidityUsd ?? 0;
  const mcap = row.gem.marketCap;
  let stance: SpecialistBrief["stance"] = "NEUTRAL";
  let conviction = quant.zLiquidity * 0.55 + (liq >= 40_000 ? 25 : liq >= 15_000 ? 10 : 0);
  if (liq >= 40_000 && quant.toxicity < 60) stance = "BULL";
  if (liq < 12_000) {
    stance = "BEAR";
    conviction = Math.max(conviction, 60);
  }
  conviction = clamp(conviction);

  const deepDive = [
    `Liquidity desk: LP ≈ $${Math.round(liq).toLocaleString()} (universe z ${quant.zLiquidity}).`,
    mcap
      ? `Mcap ≈ $${Math.round(mcap).toLocaleString()}; vol/mcap 24h ${mcap && row.gem.volume24h ? ((row.gem.volume24h / mcap) * 100).toFixed(1) : "n/a"}%.`
      : "Mcap sparse — treat float assumptions as soft.",
    liq < 20_000
      ? "For enterprise risk: this name is not desk-scalable. Any modeled edge is partly an illusion until you simulate exit impact."
      : liq < 60_000
        ? "Tradable for small tickets; scale-out rules matter more than entry cleverness."
        : "Depth supports iterative entries/exits — good for systematic harvest if thesis holds.",
    `Elasticity reminder: thin books convert 'correct thesis' into negative PnL via slippage. My vote weights executable profit, not paper alpha.`,
  ].join(" ");

  return {
    id: "LIQUIDITY",
    title: "Liquidity risk",
    stance,
    conviction: Math.round(conviction),
    summary: `LP $${liq >= 1000 ? `${Math.round(liq / 1000)}k` : Math.round(liq)} · z ${quant.zLiquidity}`,
    deepDive,
    keyMetrics: [
      { label: "LP", value: `$${Math.round(liq).toLocaleString()}` },
      { label: "Liq z", value: String(quant.zLiquidity) },
      { label: "IR", value: String(quant.infoRatio) },
    ],
  };
}

function specialistRV(row: EnrichedMarket, quant: QuantDeep): SpecialistBrief {
  let stance: SpecialistBrief["stance"] = "NEUTRAL";
  let conviction = 40 + (quant.peerRs - 50) * 0.5 + (quant.persistence - 50) * 0.25;
  if (quant.peerRs >= 70 && quant.persistence >= 55) stance = "BULL";
  if (quant.peerRs <= 30) stance = "BEAR";
  conviction = clamp(conviction);

  const deepDive = [
    `Relative value: vs ${quant.peerCohortSize || "few"} mcap-similar Solana names, 1h RS = ${quant.peerRs}.`,
    `Persistence of desk signal history = ${quant.persistence} over ${quant.snapshotCount} snapshots.`,
    quant.peerRs >= 70
      ? "This is outperforming its float cohort — leadership often precedes second-leg expansions if flow stays constructive."
      : quant.peerRs <= 35
        ? "Laggard vs peers — either a value trap dump or a delayed catch-up; do not assume mean-reversion without pressure proof."
        : "Middle of the cohort — no RV edge; rely on micro/momentum specialists.",
    `Info ratio proxy ${quant.infoRatio} (edge vs instability). Below ~40 I discount RV narratives.`,
  ].join(" ");

  return {
    id: "RELATIVE_VALUE",
    title: "Relative value",
    stance,
    conviction: Math.round(conviction),
    summary: `Peer RS ${quant.peerRs} · persist ${quant.persistence}`,
    deepDive,
    keyMetrics: [
      { label: "Peer RS", value: String(quant.peerRs) },
      { label: "Persist", value: String(quant.persistence) },
      { label: "Cohort", value: String(quant.peerCohortSize) },
    ],
  };
}

function specialistAlphaScout(
  row: EnrichedMarket,
  blindspot: BlindspotReport,
): SpecialistBrief {
  const topEdge = blindspot.edges[0];
  const topTrap = blindspot.traps[0];
  let stance: SpecialistBrief["stance"] = "NEUTRAL";
  let conviction = blindspot.conviction;

  if (
    blindspot.edgeScore >= 58 &&
    topEdge &&
    (!topTrap || topTrap.strength < topEdge.strength + 8)
  ) {
    stance = "BULL";
    conviction = clamp(conviction + blindspot.invisibility * 0.15);
  }
  if (topTrap && topTrap.strength >= 65 && blindspot.edgeScore < 55) {
    stance = "BEAR";
    conviction = clamp(Math.max(conviction, topTrap.strength));
  }
  if (topTrap && topTrap.strength >= 72) {
    stance = "BEAR";
    conviction = clamp(topTrap.strength);
  }

  const deepDive = [
    "Alpha scout — I hunt what heat-rankers never score: stealth flow, pressure leads, peer orphans, second legs, wash, mirages, regime filters.",
    `Blindspot edge ${blindspot.edgeScore} · invisibility ${blindspot.invisibility} (higher = less visible to naive boards).`,
    blindspot.alphaClaim,
    blindspot.edges.length
      ? `Live edges: ${blindspot.edges
          .slice(0, 3)
          .map((e) => `${e.label}(${e.strength})`)
          .join(", ")}.`
      : "No constructive blindspot edges.",
    blindspot.traps.length
      ? `Live traps: ${blindspot.traps
          .slice(0, 3)
          .map((t) => `${t.label}(${t.strength})`)
          .join(", ")}.`
      : "No major traps.",
    topEdge ? `Primary play: ${topEdge.play}` : "",
    `Deep: ${blindspot.deepRead.slice(0, 600)}`,
  ]
    .filter(Boolean)
    .join(" ");

  return {
    id: "ALPHA_SCOUT",
    title: "Alpha scout (blindspot)",
    stance,
    conviction: Math.round(conviction),
    summary: topEdge
      ? `${topEdge.label} · inv ${blindspot.invisibility}`
      : topTrap
        ? `Trap: ${topTrap.label}`
        : `Edge ${blindspot.edgeScore}`,
    deepDive,
    keyMetrics: [
      { label: "Edge", value: String(blindspot.edgeScore) },
      { label: "Invisible", value: String(blindspot.invisibility) },
      {
        label: "Signals",
        value: `${blindspot.edges.length}E/${blindspot.traps.length}T`,
      },
    ],
  };
}

function specialistOnchain(onchain: OnchainSafety): SpecialistBrief {
  let stance: SpecialistBrief["stance"] = "NEUTRAL";
  let conviction = onchain.safetyScore;
  if (onchain.veto || onchain.safetyScore < 35) {
    stance = "BEAR";
    conviction = Math.max(conviction, 78);
  } else if (
    onchain.mintRenounced &&
    onchain.freezeRenounced &&
    onchain.safetyScore >= 70
  ) {
    stance = "BULL";
  } else if (!onchain.mintRenounced) {
    stance = "BEAR";
    conviction = Math.max(conviction, 62);
  }

  return {
    id: "ONCHAIN",
    title: "On-chain safety",
    stance,
    conviction: Math.round(clamp(conviction)),
    summary: onchain.summary,
    deepDive: [
      "On-chain desk — mint/freeze authorities and holder concentration from live Solana RPC.",
      `Mint renounced: ${onchain.mintRenounced}. Freeze renounced: ${onchain.freezeRenounced}.`,
      `Top10 ${onchain.top10Pct ?? "n/a"}% · Top1 ${onchain.top1Pct ?? "n/a"}% · sampled ${onchain.holderAccountsSampled}.`,
      onchain.flags.length
        ? `Flags: ${onchain.flags.join(", ")}.`
        : "No hard authority/concentration flags.",
      onchain.veto
        ? "HARD VETO — do not ENTER on tape alone while authorities/whales dominate."
        : "No hard veto; still size for residual contract risk.",
    ].join(" "),
    keyMetrics: [
      { label: "Safety", value: String(onchain.safetyScore) },
      {
        label: "Mint",
        value: onchain.mintRenounced ? "renounced" : "LIVE",
      },
      {
        label: "Top10",
        value: onchain.top10Pct != null ? `${onchain.top10Pct}%` : "—",
      },
    ],
  };
}

function specialistExec(micro: MicrostructureDeep): SpecialistBrief {
  let stance: SpecialistBrief["stance"] = "NEUTRAL";
  let conviction = micro.execQuality;
  if (micro.execQuality >= 68 && (micro.impact1SolPct ?? 99) < 3) {
    stance = "BULL";
  }
  if (
    micro.execQuality < 40 ||
    (micro.impact1SolPct != null && micro.impact1SolPct >= 8) ||
    micro.flags.includes("thin_aggregate_lp")
  ) {
    stance = "BEAR";
    conviction = Math.max(conviction, 65);
  }

  return {
    id: "EXECUTION",
    title: "Execution / Jupiter",
    stance,
    conviction: Math.round(clamp(conviction)),
    summary: micro.summary,
    deepDive: [
      "Execution desk — multi-pool liquidity + live Jupiter price impact, not Dex volume cosplay.",
      `Pools ${micro.poolCount} · aggregate LP $${micro.totalLiquidityUsd.toLocaleString()} · primary share ${(micro.liquiditySharePrimary * 100).toFixed(0)}%.`,
      `Impact 0.1SOL ${micro.impact01SolPct ?? "n/a"}% · 1SOL ${micro.impact1SolPct ?? "n/a"}%.`,
      micro.flags.length ? `Flags: ${micro.flags.join(", ")}.` : "Impact path looks tradable.",
      stance === "BEAR"
        ? "Paper edge dies in slippage — cut size or AVOID."
        : "Executable enough for desk-sized tickets if thesis holds.",
    ].join(" "),
    keyMetrics: [
      { label: "ExecQ", value: String(micro.execQuality) },
      {
        label: "1SOL Δ",
        value:
          micro.impact1SolPct != null ? `${micro.impact1SolPct}%` : "—",
      },
      { label: "Pools", value: String(micro.poolCount) },
    ],
  };
}

function specialistAdversary(
  row: EnrichedMarket,
  quant: QuantDeep,
  factors: FactorScores,
  hits: PatternHit[],
): SpecialistBrief {
  const risks: string[] = [];
  if (quant.toxicity >= 50) risks.push("toxic/crowded tape");
  if (quant.horizonConflict) risks.push("timeframe conflict");
  if (factors.chaseRisk >= 55) risks.push("chase extension");
  if ((row.gem.liquidityUsd ?? 0) < 18_000) risks.push("exit liquidity");
  if (hits.some((h) => h.pattern === "FRESH_PAIR_DISCOVERY")) {
    risks.push("new-pair contract/unknowns");
  }
  if ((row.gem.change1h ?? 0) > 25) risks.push("already vertical 1h");

  const bearForce = risks.length * 12 + quant.toxicity * 0.35 + factors.chaseRisk * 0.25;
  const conviction = clamp(35 + bearForce * 0.5);
  const stance: SpecialistBrief["stance"] =
    risks.length >= 3 ? "BEAR" : risks.length === 0 ? "NEUTRAL" : "BEAR";

  const deepDive = [
    "Adversarial review — my job is to kill bad longs before capital does.",
    risks.length
      ? `Primary attack vectors: ${risks.join("; ")}.`
      : "No dominant kill-shot; residual market risk still applies.",
    `If this trade fails, it likely fails via: ${(row.gem.liquidityUsd ?? 0) < 25_000 ? "slippage on exit" : "pressure flip"} after ${quant.pathType === "IMPULSE" ? "impulse exhaustion" : "thesis drift"}.`,
    `I veto ENTER unless confluence overwhelms these objections. Conviction in the veto: ${Math.round(conviction)}.`,
    quant.structureNotes[0] ? `Structure note absorbed: ${quant.structureNotes[0]}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    id: "ADVERSARY",
    title: "Devil’s advocate",
    stance,
    conviction: Math.round(conviction),
    summary: risks.slice(0, 2).join(" · ") || "No hard veto",
    deepDive,
    keyMetrics: [
      { label: "Risks", value: String(risks.length) },
      { label: "Chase", value: String(Math.round(factors.chaseRisk)) },
      { label: "Tox", value: String(quant.toxicity) },
    ],
  };
}

export function runResearchCouncil(args: {
  row: EnrichedMarket;
  factors: FactorScores;
  hits: PatternHit[];
  quant: QuantDeep;
  regime: MarketRegime;
  baseAction: ProfitAction;
  baseStyle: ProfitStyle;
  blindspot: BlindspotReport;
  onchain: OnchainSafety;
  micro: MicrostructureDeep;
}): CouncilDeliberation {
  const {
    row,
    factors,
    hits,
    quant,
    regime,
    baseAction,
    baseStyle,
    blindspot,
    onchain,
    micro,
  } = args;
  const specialists = [
    specialistMomentum(row, quant, hits),
    specialistMicro(row, quant, factors),
    specialistLiq(row, quant),
    specialistRV(row, quant),
    specialistOnchain(onchain),
    specialistExec(micro),
    specialistAlphaScout(row, blindspot),
    specialistAdversary(row, quant, factors, hits),
  ];

  const bulls = specialists.filter((s) => s.stance === "BULL");
  const bears = specialists.filter((s) => s.stance === "BEAR");
  const agreement = clamp(
    100 -
      Math.abs(bulls.length - bears.length) * 8 -
      (specialists.some((s) => s.id === "ADVERSARY" && s.conviction > 70)
        ? 10
        : 0) -
      (blindspot.traps.some((t) => t.strength >= 70) ? 8 : 0) -
      (onchain.veto ? 12 : 0),
  );

  const dissent: string[] = [];
  for (const s of specialists) {
    if (s.stance === "BEAR" && s.conviction >= 55) {
      dissent.push(`${s.title}: ${s.summary}`);
    }
  }

  const bullPower = bulls.reduce((a, s) => a + s.conviction, 0);
  const bearPower = bears.reduce((a, s) => a + s.conviction, 0);
  const adv = specialists.find((s) => s.id === "ADVERSARY")!;
  const scout = specialists.find((s) => s.id === "ALPHA_SCOUT")!;
  const chain = specialists.find((s) => s.id === "ONCHAIN")!;
  const exec = specialists.find((s) => s.id === "EXECUTION")!;

  let recommendedAction: ProfitAction = baseAction;
  // Blindspot edges can upgrade a WATCH when traps + on-chain are quiet
  if (
    scout.stance === "BULL" &&
    blindspot.edgeScore >= 62 &&
    blindspot.invisibility >= 55 &&
    !blindspot.traps.some((t) => t.strength >= 70) &&
    !onchain.veto &&
    onchain.safetyScore >= 50 &&
    micro.execQuality >= 48 &&
    (row.gem.liquidityUsd ?? 0) >= 12_000 &&
    adv.conviction < 70
  ) {
    recommendedAction = "ENTER";
  } else if (
    bullPower > bearPower * 1.1 &&
    adv.conviction < 72 &&
    !onchain.veto &&
    chain.stance !== "BEAR" &&
    (row.gem.liquidityUsd ?? 0) >= 12_000 &&
    micro.execQuality >= 42
  ) {
    recommendedAction =
      hits.length >= 2 || blindspot.edges.length >= 1 ? "ENTER" : "WATCH";
  } else if (
    bearPower > bullPower ||
    adv.conviction >= 75 ||
    onchain.veto ||
    blindspot.traps.some((t) => t.strength >= 72) ||
    (micro.impact1SolPct != null && micro.impact1SolPct >= 12)
  ) {
    recommendedAction =
      bullPower > 180 && scout.stance === "BULL" && !onchain.veto
        ? "WATCH"
        : "AVOID";
  } else {
    recommendedAction = "WATCH";
  }

  // Hard gates competitors often skip
  if ((row.gem.liquidityUsd ?? 0) < 7_000) recommendedAction = "AVOID";
  if (onchain.veto) recommendedAction = "AVOID";
  if (micro.execQuality < 28) recommendedAction = "AVOID";

  let recommendedStyle = baseStyle;
  if (quant.pathType === "IMPULSE") recommendedStyle = "scalp";
  if (quant.pathType === "GRIND" && quant.tfAlignment > 0.25) {
    recommendedStyle = "hold";
  }
  if (blindspot.edges.some((e) => e.kind === "STEALTH_ACCUMULATION" || e.kind === "SECOND_LEG")) {
    recommendedStyle = recommendedStyle === "scalp" ? "swing" : recommendedStyle;
  }

  const councilConfidence = clamp(
    meanConv(specialists) * 0.25 +
      agreement * 0.15 +
      quant.flowQuality * 0.1 +
      quant.infoRatio * 0.1 +
      blindspot.edgeScore * 0.12 +
      onchain.safetyScore * 0.12 +
      micro.execQuality * 0.12 -
      adv.conviction * 0.12 -
      (blindspot.traps[0]?.strength ?? 0) * 0.06 -
      (onchain.veto ? 20 : 0),
  );

  const nNeutral = specialists.length - bulls.length - bears.length;
  const synthesis = [
    `Council under regime ${regime.split("_").join(" ")}: ${bulls.length} bull / ${bears.length} bear / ${nNeutral} neutral (8 desks: tape + on-chain + Jupiter exec).`,
    `Net conviction bull ${Math.round(bullPower)} vs bear ${Math.round(bearPower)}; agreement ${Math.round(agreement)}.`,
    `On-chain ${onchain.safetyScore} · exec ${micro.execQuality} · blindspot ${blindspot.edgeScore}.`,
    `Deliberated action ${recommendedAction} (${recommendedStyle}) with council confidence ${Math.round(councilConfidence)}.`,
    dissent.length ? `Open dissent: ${dissent.join(" | ")}` : "No severe dissent on file.",
  ].join(" ");

  const deepThesis = [
    `${row.gem.symbol} deep research synthesis.`,
    quant.structureNotes.slice(0, 3).join(" "),
    `ONCHAIN: ${onchain.summary}`,
    `EXEC: ${micro.summary} (exec desk ${exec.stance} ${exec.conviction})`,
    blindspot.deepRead,
    specialists
      .map((s) => `[${s.title} · ${s.stance} ${s.conviction}] ${s.deepDive}`)
      .join("\n\n"),
    `Quant stack: flowQuality=${quant.flowQuality}, toxicity=${quant.toxicity}, peerRs=${quant.peerRs}, persistence=${quant.persistence}, infoRatio=${quant.infoRatio}, TF alignment=${quant.tfAlignment.toFixed(2)}.`,
    synthesis,
  ].join("\n\n");

  const setup =
    recommendedAction === "AVOID"
      ? `No enterprise entry. ${blindspot.traps[0] ? `Primary trap: ${blindspot.traps[0].label}.` : "Stalk only — wait for pressure/LP/alignment repair."}`
      : blindspot.plays[0]
        ? `${blindspot.plays[0]} Path=${quant.pathType}. Style=${recommendedStyle}.`
        : recommendedStyle === "scalp"
          ? `Scalp protocol: enter only if 5m buy ratio holds ≥55% and rush does not collapse; starter size small; hard stop on pressure flip. Path=${quant.pathType}.`
          : recommendedStyle === "hold"
            ? `Hold protocol: scale on dips while TF alignment stays non-negative and peer RS ≥50; trail invalidation on 6h structure break.`
            : `Swing protocol: wait for pullback with 1h pressure still constructive; add only if toxicity stays <60.`;

  const invalidation =
    blindspot.traps[0]?.strength >= 60
      ? `Kill immediately if trap strengthens: ${blindspot.traps[0].play}`
      : quant.horizonConflict
        ? "Invalidate if short-horizon pressure cannot resolve the higher-timeframe conflict within 1–2h."
        : recommendedStyle === "scalp"
          ? "Kill if 5m buy ratio flips <45%, vol/LP drops >40% from entry print, or LP drains >20%."
          : "Invalidate on loss of peer leadership + 6h structure break, or toxicity spike >70 with sell-dominant 1h.";

  const takeProfitPlan =
    recommendedStyle === "scalp"
      ? "Scale ⅓ at first stall after +3–6%, ⅓ into extension, leave runner only if 5m pressure stays bid."
      : blindspot.edges.some((e) => e.kind === "SECOND_LEG" || e.kind === "STEALTH_ACCUMULATION")
        ? "Let digestion complete; take first partial into second-leg extension, trail remainder on 1h pressure."
        : "Ladder partials into modeled base/bull bands; never let a grind turn into an unplanned baghold after TF alignment fails.";

  const residualRisks = [
    ...onchain.flags.slice(0, 2),
    ...micro.flags.slice(0, 2),
    ...blindspot.traps.slice(0, 2).map((t) => `${t.label}: ${t.why.slice(0, 100)}`),
    ...quant.structureNotes.filter((n) => /conflict|toxic|thin|slip/i.test(n)).slice(0, 1),
    ...dissent.slice(0, 1),
    "Council output is probabilistic research — not a guaranteed profit.",
  ].slice(0, 7);

  return {
    specialists,
    agreement: Math.round(agreement),
    dissent,
    synthesis,
    deepThesis,
    setup,
    invalidation,
    takeProfitPlan,
    residualRisks,
    recommendedAction,
    recommendedStyle,
    councilConfidence: Math.round(councilConfidence),
  };
}

function meanConv(specs: SpecialistBrief[]) {
  return specs.reduce((a, s) => a + s.conviction, 0) / specs.length;
}