import { prisma } from "@/lib/db";
import { runGemRadar } from "@/lib/radar/scorer";
import type { GemCard } from "@/lib/radar/types";
import { huntChainUniverse } from "./discovery";
import { enrichUniverse, type EnrichedMarket } from "./enrich";
import { buildFactorContext, scoreFactors } from "./factors";
import {
  PATTERN_LABELS,
  confluenceScore,
  detectPatternHits,
} from "./patterns";
import {
  detectRegime,
  regimeBias,
  regimeSummary,
} from "./regime";
import { pickStyle, scoreOpportunity } from "./scoring";
import { rankHuntTargets } from "./hunter";
import { buildHuntCapLadder } from "./hunt-cap-ladder";
import { buildEnterpriseDossier } from "./dossier";
import { computeQuantDeep } from "./quant";
import { runResearchCouncil } from "./council";
import { computeBlindspot } from "./blindspot";
import { buildDecisionIntel } from "./decision-intel";
import { analyzeOnchainSafety } from "./onchain";
import { analyzeMicrostructure } from "./microstructure";
import {
  getCalibration,
  labelOutcomes,
  recordOutcomeSignal,
} from "./outcomes";
import { BANKROLL_METHOD_LINES, getBankrollStage } from "./bankroll";
import { fetchSolUsd } from "@/lib/sol-price";
import type {
  ProfitPattern,
  ResearchBrief,
  ResearchOpportunity,
} from "./types";

async function persistResearchSnapshots(
  opportunities: ResearchOpportunity[],
): Promise<void> {
  const top = opportunities
    .filter((o) => o.action !== "AVOID")
    .slice(0, 24);
  if (!top.length) return;
  try {
    await Promise.all(
      top.map((o) =>
        prisma.gemSnapshot.create({
          data: {
            coingeckoId: o.mint ? `mint:${o.mint}` : o.symbol,
            mint: o.mint,
            symbol: o.symbol,
            name: o.name,
            score: o.huntScore ?? o.profitScore,
            style: o.style,
            priceUsd: o.priceUsd ?? undefined,
            change24h: o.change24h ?? undefined,
            volume24h: o.volume24h ?? undefined,
            marketCap: o.marketCap ?? undefined,
            liquidityScore: o.liquidityUsd
              ? Math.min(100, o.liquidityUsd / 5000)
              : undefined,
            thesisJson: JSON.stringify({
              action: o.action,
              blindspot: o.blindspot?.alphaClaim,
              edge: o.blindspot?.edgeScore,
              path: o.quant?.pathType,
            }),
            flagsJson: JSON.stringify({
              urgency: o.urgency,
              traps: o.blindspot?.traps.map((t) => t.kind) ?? [],
              edges: o.blindspot?.edges.map((e) => e.kind) ?? [],
            }),
          },
        }),
      ),
    );
  } catch {
    /* persistence is best-effort */
  }
}

async function analyzeOne(
  row: EnrichedMarket,
  universe: EnrichedMarket[],
  ctx: ReturnType<typeof buildFactorContext>,
  regime: ResearchBrief["regime"],
  calib: Awaited<ReturnType<typeof getCalibration>>,
): Promise<ResearchOpportunity | null> {
  const mint = row.gem.mint;
  if (!mint) return null;

  const { factors, evidence } = scoreFactors(row, ctx);
  const hits = detectPatternHits(
    row,
    factors,
    evidence.map((e) => e.id),
  );
  const confluence = confluenceScore(hits, factors);
  const style = pickStyle(hits, factors);
  const scored = scoreOpportunity(row, factors, hits, confluence, regime);
  const quant = await computeQuantDeep(row, universe, ctx);

  // Real microstructure first (pools + Jupiter) → feed pool addrs into on-chain
  const micro = await analyzeMicrostructure(mint, row.pair);
  const onchain = await analyzeOnchainSafety(mint, micro.pairAddresses);

  const blindspot = computeBlindspot({
    row,
    factors,
    hits,
    quant,
    regime,
    universe,
  });

  const council = runResearchCouncil({
    row,
    factors,
    hits,
    quant,
    regime,
    baseAction: scored.action,
    baseStyle: style,
    blindspot,
    onchain,
    micro,
  });

  // Council can upgrade/downgrade action; blend with on-chain + Jupiter + blindspot
  let action = council.recommendedAction;
  if (onchain.veto) action = "AVOID";
  const finalStyle = council.recommendedStyle;
  const profitScore = Math.round(
    (scored.profitScore * 0.32 +
      council.councilConfidence * 0.16 +
      quant.flowQuality * 0.08 +
      quant.infoRatio * 0.06 +
      blindspot.edgeScore * 0.14 +
      onchain.safetyScore * 0.12 +
      micro.execQuality * 0.12 -
      quant.toxicity * 0.06 -
      (blindspot.traps[0]?.strength ?? 0) * 0.05) *
      calib.enterMult,
  );
  const confidence = Math.round(
    (scored.confidence * 0.24 +
      council.councilConfidence * 0.22 +
      quant.persistence * 0.1 +
      blindspot.conviction * 0.12 +
      onchain.safetyScore * 0.16 +
      micro.execQuality * 0.12 +
      (quant.horizonConflict ? -8 : 5) -
      (blindspot.traps.some((t) => t.strength >= 70) ? 10 : 0) -
      (onchain.veto ? 25 : 0)) *
      calib.confidenceMult,
  );

  const g = row.gem;
  const topBlind = blindspot.edges[0]?.label || blindspot.traps[0]?.label;
  const headlineLead = onchain.veto
    ? "on-chain veto"
    : topBlind
      ? topBlind.toLowerCase()
      : quant.pathType.toLowerCase();

  return {
    id: mint,
    mint,
    symbol: g.symbol,
    name: g.name,
    priceUsd: g.priceUsd,
    change5m: row.change5m,
    change1h: g.change1h,
    change6h: row.change6h,
    change24h: g.change24h,
    volume5m: row.volume5m,
    volume1h: g.volume1h,
    volume24h: g.volume24h,
    liquidityUsd: g.liquidityUsd,
    marketCap: g.marketCap,
    ageHours: g.ageHours ?? null,
    buySell5m: row.buySell5m,
    buySell1h: row.buySell1h,
    txnIntensity1h: row.txnIntensity1h,
    volToLiq1h: row.volToLiq1h,
    profitScore: Math.max(0, Math.min(100, profitScore)),
    confidence: Math.max(0, Math.min(100, confidence)),
    expectedMovePct: scored.expectedMovePct,
    riskAdjustedEdge: Math.round(
      scored.riskAdjustedEdge * 0.4 +
        quant.flowQuality * 0.12 +
        blindspot.edgeScore * 0.15 +
        onchain.safetyScore * 0.15 +
        micro.execQuality * 0.18 -
        quant.toxicity * 0.12 -
        (blindspot.traps[0]?.strength ?? 0) * 0.06 -
        (micro.impact1SolPct ?? 0) * 1.5,
    ),
    sizeHintPct: scored.sizeHintPct,
    action,
    style: finalStyle,
    patterns: hits.map((h) => h.pattern),
    patternHits: hits,
    factors,
    evidence: evidence.sort((a, b) => b.weight - a.weight).slice(0, 10),
    confluence: Math.round(confluence),
    rankReason: `Council ${action} · safety ${onchain.safetyScore} · exec ${micro.execQuality} · blind ${blindspot.edgeScore}`,
    headline: `${g.symbol}: ${headlineLead} · ${action}`,
    profitThesis: council.synthesis,
    setup: council.setup,
    invalidation: council.invalidation,
    takeProfitPlan: council.takeProfitPlan,
    risks: council.residualRisks,
    expectedHorizon:
      finalStyle === "scalp" ? "5m–4h" : finalStyle === "hold" ? "4h–3d" : "1h–24h",
    coingeckoUrl: g.coingeckoUrl,
    dexUrl: g.dexUrl,
    source:
      g.source +
      (row.pair ? "+micro+onchain+jup+council+blind" : "+onchain+jup+council+blind"),
    quant,
    council: {
      specialists: council.specialists,
      agreement: council.agreement,
      dissent: council.dissent,
      synthesis: council.synthesis,
      deepThesis: council.deepThesis,
      residualRisks: council.residualRisks,
      councilConfidence: council.councilConfidence,
    },
    blindspot: {
      edgeScore: blindspot.edgeScore,
      invisibility: blindspot.invisibility,
      conviction: blindspot.conviction,
      alphaClaim: blindspot.alphaClaim,
      deepRead: blindspot.deepRead,
      plays: blindspot.plays,
      edges: blindspot.edges.map((e) => ({
        kind: e.kind,
        label: e.label,
        strength: e.strength,
        why: e.why,
        play: e.play,
      })),
      traps: blindspot.traps.map((t) => ({
        kind: t.kind,
        label: t.label,
        strength: t.strength,
        why: t.why,
        play: t.play,
      })),
    },
    intel: buildDecisionIntel({ row, onchain, micro }),
    onchain: {
      safetyScore: onchain.safetyScore,
      mintRenounced: onchain.mintRenounced,
      freezeRenounced: onchain.freezeRenounced,
      top10Pct: onchain.top10Pct,
      top1Pct: onchain.top1Pct,
      holderAccountsSampled: onchain.holderAccountsSampled,
      lpInTopHolders: onchain.lpInTopHolders,
      supplyUi: onchain.supplyUi,
      veto: onchain.veto,
      flags: onchain.flags,
      summary: onchain.summary,
      source: onchain.source,
    },
    micro: {
      poolCount: micro.poolCount,
      totalLiquidityUsd: micro.totalLiquidityUsd,
      impact01SolPct: micro.impact01SolPct,
      impact1SolPct: micro.impact1SolPct,
      execQuality: micro.execQuality,
      flags: micro.flags,
      summary: micro.summary,
    },
  };
}

function withDossiers(
  opportunities: ResearchOpportunity[],
  enriched: EnrichedMarket[],
  channels: string[],
  solUsd?: number | null,
): ResearchOpportunity[] {
  const freq = new Map<string, number>();
  for (const o of opportunities) {
    for (const p of o.patterns) freq.set(p, (freq.get(p) || 0) + 1);
  }
  const byMint = new Map(
    enriched.filter((e) => e.gem.mint).map((e) => [e.gem.mint!, e]),
  );

  return opportunities.map((o) => {
    const row = byMint.get(o.mint);
    if (!row) return o;
    const dossier = buildEnterpriseDossier({
      row,
      factors: o.factors,
      hits: o.patternHits,
      opportunity: o,
      universePatternFreq: freq,
      universeSize: Math.max(opportunities.length, 1),
      channels,
      solUsd,
    });
    if (o.blindspot) {
      dossier.institutionalMemo = [
        dossier.institutionalMemo,
        `BLINDSPOT edge ${o.blindspot.edgeScore} · invisibility ${o.blindspot.invisibility}.`,
        o.blindspot.alphaClaim,
        o.blindspot.edges[0]
          ? `Primary edge: ${o.blindspot.edges[0].label} — ${o.blindspot.edges[0].play}`
          : "",
        o.blindspot.traps[0]
          ? `Primary trap: ${o.blindspot.traps[0].label} — ${o.blindspot.traps[0].play}`
          : "",
      ]
        .filter(Boolean)
        .join(" ");
      dossier.auditTrail = [
        ...dossier.auditTrail,
        `BLINDSPOT edge=${o.blindspot.edgeScore} inv=${o.blindspot.invisibility} E=${o.blindspot.edges.map((e) => e.kind).join(",") || "none"} T=${o.blindspot.traps.map((t) => t.kind).join(",") || "none"}`,
      ];
    }
    return { ...o, dossier };
  });
}

async function assembleBrief(args: {
  mode: "research" | "hunt";
  gemsCount: number;
  enriched: EnrichedMarket[];
  opportunities: ResearchOpportunity[];
  channels: string[];
  methodology: string[];
  calibration?: ResearchBrief["calibration"];
  equityUsd?: number;
}): Promise<ResearchBrief> {
  const { regime, breadthMomentum, medianLiq, medianVol1h } = detectRegime(
    args.enriched,
  );

  const equityUsd =
    args.equityUsd != null && args.equityUsd > 0 ? args.equityUsd : 0;
  const stage = getBankrollStage(equityUsd);
  const solUsd = await fetchSolUsd();

  let opportunities = withDossiers(
    args.opportunities,
    args.enriched,
    args.channels,
    solUsd,
  );
  if (args.mode === "hunt") {
    opportunities = rankHuntTargets(opportunities, { stage });
  } else {
    opportunities = [...opportunities].sort((a, b) => {
      const ca = a.council?.councilConfidence ?? a.confidence;
      const cb = b.council?.councilConfidence ?? b.confidence;
      if (b.profitScore !== a.profitScore) return b.profitScore - a.profitScore;
      return cb - ca;
    });
  }

  const enter = opportunities.filter((o) => o.action === "ENTER");
  const watch = opportunities.filter((o) => o.action === "WATCH");
  const avoided = opportunities.filter((o) => o.action === "AVOID");
  const nowTargets = opportunities.filter((o) => o.urgency === "NOW").length;

  const patternCounts = new Map<ProfitPattern, number>();
  for (const o of opportunities) {
    for (const p of o.patterns) {
      patternCounts.set(p, (patternCounts.get(p) || 0) + 1);
    }
  }
  const patternsDetected = [...patternCounts.entries()]
    .map(([pattern, count]) => ({
      pattern,
      count,
      label: PATTERN_LABELS[pattern],
    }))
    .sort((a, b) => b.count - a.count);

  const top =
    opportunities.find((o) => o.urgency === "NOW") ||
    opportunities.find((o) => o.action === "ENTER") ||
    opportunities[0];
  const bias = regimeBias(regime);
  const blindHits = opportunities.filter(
    (o) => (o.blindspot?.edges.length ?? 0) > 0,
  ).length;

  const chainOk = opportunities.filter(
    (o) => o.onchain && !o.onchain.veto && o.onchain.safetyScore >= 60,
  ).length;

  const capLadder =
    args.mode === "hunt" ? buildHuntCapLadder(opportunities, { perTier: 1 }) : null;

  const summary =
    args.mode === "hunt"
      ? [
          `HUNT · LADDER ${stage.id} ${stage.label} ($${equityUsd.toFixed(0)} → $${stage.nextMilestoneUsd}) · ${regimeSummary(regime)}`,
          `${nowTargets} NOW / ${enter.length} ENTER / ${watch.length} WATCH · ${chainOk} chain-safe · ${blindHits} blindspot edges.`,
          `Risk ≤${(stage.riskPctMax * 100).toFixed(0)}% · max ${stage.maxOpenPositions} pos · urgency ≥ ${stage.minUrgency}.`,
          capLadder?.summary,
          top
            ? `Primary ${top.symbol} · safety ${top.onchain?.safetyScore ?? "—"} · exec ${top.micro?.execQuality ?? "—"} · hunt ${top.huntScore ?? top.profitScore}`
            : "No clear prey.",
          args.calibration?.summary || "",
        ]
          .filter(Boolean)
          .join(" ")
      : [
          `RESEARCH · 8-desk council (on-chain + Jupiter exec) · ${regimeSummary(regime)}`,
          `${enter.length} ENTER / ${watch.length} WATCH / ${avoided.length} AVOID · ${chainOk} pass safety.`,
          top
            ? `Lead ${top.symbol} · ${top.onchain?.summary?.slice(0, 80) || top.quant?.pathType} · profit ${top.profitScore}`
            : "No lead.",
          args.calibration?.summary || "",
        ]
          .filter(Boolean)
          .join(" ");

  const listed =
    args.mode === "hunt"
      ? opportunities.filter((o) => o.action !== "AVOID").slice(0, 32)
      : [...enter, ...watch].slice(0, 28);

  return {
    generatedAt: new Date().toISOString(),
    mode: args.mode,
    regime,
    marketBias: bias,
    summary,
    methodology: args.methodology,
    discoveryChannels: args.channels,
    universeStats: {
      scanned: args.gemsCount,
      enriched: args.enriched.filter((e) => e.pair).length,
      enter: enter.length,
      watch: watch.length,
      avoid: avoided.length,
      medianLiq: Math.round(medianLiq),
      medianVol1h: Math.round(medianVol1h),
      breadthMomentum: Math.round(breadthMomentum * 100) / 100,
      nowTargets,
    },
    patternsDetected,
    opportunities: listed,
    watchlist: watch.slice(0, 14),
    avoided: avoided.slice(0, 10),
    attribution: "Market data: CoinGecko + DexScreener · safety: Solana RPC · exec: Jupiter",
    calibration: args.calibration,
    bankroll: {
      equityUsd,
      stageId: stage.id,
      stageLabel: stage.label,
      riskPct: stage.riskPct,
      maxOpenPositions: stage.maxOpenPositions,
      minUrgency: stage.minUrgency,
      nextMilestoneUsd: stage.nextMilestoneUsd,
      styleNote: stage.styleNote,
    },
  };
}

async function analyzeUniverse(gems: GemCard[], enrichLimit: number) {
  const enriched = await enrichUniverse(gems, enrichLimit);
  const ctx = buildFactorContext(enriched);
  const { regime } = detectRegime(enriched);
  const calib = await getCalibration();

  // Label prior outcomes with current prices (real API marks only)
  const priceByMint = new Map<string, number>();
  for (const row of enriched) {
    if (row.gem.mint && row.gem.priceUsd && row.gem.priceUsd > 0) {
      priceByMint.set(row.gem.mint, row.gem.priceUsd);
    }
  }
  void labelOutcomes(priceByMint);

  // Cap parallel deep probes — on-chain + Jupiter are heavier
  const head = enriched.filter((e) => e.pair).slice(0, enrichLimit);
  const tail = enriched.filter((e) => !head.includes(e));
  const headOps = (
    await Promise.all(
      head.map((row) => analyzeOne(row, enriched, ctx, regime, calib)),
    )
  ).filter((o): o is ResearchOpportunity => o != null);
  const tailOps = (
    await Promise.all(
      tail.slice(0, 8).map((row) => analyzeOne(row, enriched, ctx, regime, calib)),
    )
  ).filter((o): o is ResearchOpportunity => o != null);

  const opportunities = [...headOps, ...tailOps];
  return { enriched, opportunities, calib };
}

function persistOutcomeSignals(ops: ResearchOpportunity[]) {
  for (const o of ops.slice(0, 24)) {
    void recordOutcomeSignal({
      mint: o.mint,
      symbol: o.symbol,
      action: o.action,
      profitScore: o.profitScore,
      huntScore: o.huntScore,
      confidence: o.confidence,
      priceUsd: o.priceUsd,
      safetyScore: o.onchain?.safetyScore,
      execQuality: o.micro?.execQuality,
    });
  }
}

const METHOD_CORE = [
  "Live Solana RPC: mint/freeze authority + top-holder concentration (hard veto)",
  "Jupiter quotes: real 0.1SOL / 1SOL price impact — not Dex volume cosplay",
  "Multi-pool liquidity map across Solana DexScreener pairs",
  "Blindspot engine: stealth, pressure leads, peer orphans, wash/mirage traps",
  "8-desk council: Momentum, Micro, Liquidity, RV, On-chain, Execution, Alpha Scout, Adversary",
  "Outcome calibration: ENTER/AVOID forward 1h/4h labels reweight confidence",
  "Quant path + persistence from prior desk snapshots",
  ...BANKROLL_METHOD_LINES,
];

export async function runProfitResearch(
  query?: string,
  equityUsd = 0,
): Promise<ResearchBrief> {
  const gems = await runGemRadar(query);
  // When user searched, deeply analyze the matched set (not a tiny random slice)
  const depth = query?.trim() ? Math.min(24, Math.max(8, gems.length)) : 18;
  const { enriched, opportunities, calib } = await analyzeUniverse(gems, depth);
  const brief = await assembleBrief({
    mode: "research",
    gemsCount: gems.length,
    enriched,
    opportunities,
    channels: ["radar:coingecko+dex"],
    methodology: METHOD_CORE,
    equityUsd,
    calibration: {
      samples: calib.samples,
      enterHitRate1h: calib.enterHitRate1h,
      enterAvgRet1h: calib.enterAvgRet1h,
      summary: calib.summary,
    },
  });
  void persistResearchSnapshots(brief.opportunities);
  persistOutcomeSignals(brief.opportunities);
  return brief;
}

export async function runProfitHunt(
  query?: string,
  equityUsd = 0,
): Promise<ResearchBrief> {
  const { gems, channels } = await huntChainUniverse(query);
  const depth = query?.trim() ? Math.min(28, Math.max(10, gems.length)) : 22;
  const { enriched, opportunities, calib } = await analyzeUniverse(gems, depth);
  const brief = await assembleBrief({
    mode: "hunt",
    gemsCount: gems.length,
    enriched,
    opportunities,
    channels,
    methodology: [
      "Wide-net hunt: boosts, profiles, multi-seed Dex, CoinGecko long-tail",
      ...METHOD_CORE,
      "Urgency NOW/SOON/LATER after on-chain + Jupiter + blindspot + bankroll stage gates",
    ],
    equityUsd,
    calibration: {
      samples: calib.samples,
      enterHitRate1h: calib.enterHitRate1h,
      enterAvgRet1h: calib.enterAvgRet1h,
      summary: calib.summary,
    },
  });
  void persistResearchSnapshots(brief.opportunities);
  persistOutcomeSignals(brief.opportunities);
  return brief;
}