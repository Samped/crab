import type { TradeMode } from "@prisma/client";
import { prisma } from "../db";
import { evaluateRisk } from "../risk";
import { audit } from "../audit";
import {
  executeDelegatedSwap,
  getTokenBalanceRaw,
  type ExecPriority,
} from "./executor";
import { markPriceUsd } from "./marks";
import { ensureSessionWallet, loadSessionKeypair } from "../session-wallet";
import { runProfitHunt } from "../research/agent";
import { autoSizeSol } from "../research/autosize";
import { getBankrollStage, urgencyAllowed } from "../research/bankroll";
import { analyzeOnchainSafety } from "../research/onchain";
import { analyzeMicrostructure } from "../research/microstructure";
import { getCalibration } from "../research/outcomes";
import {
  parseScalpConfigJson,
  presetById,
  type AgentScalpConfig,
} from "./scalp-config";
import { heatMissReason, isLowCapRunner, lowCapRunnerScore } from "./low-cap";
import { estimatePayoff } from "./payoff";
import { parseScalpWatches, runScalpWatches } from "./scalp-watch";
import { decideScalpExit } from "./exit-intelligence";
import { browseSolanaTokens } from "../solana/browse";
import { browseTokenToOpportunity } from "../solana/browse-to-op";
import type { ResearchOpportunity } from "../research/types";
import { fetchSolUsd } from "../sol-price";

const LIVE = process.env.NEXT_PUBLIC_CRAB_LIVE === "1";
const COOLOFF_MS = 30 * 60 * 1000;

export type TickAction = {
  side: "BUY" | "SELL";
  mint: string;
  symbol: string;
  status: string;
  reason?: string;
  signature?: string;
  latencyMs?: number;
};

export type ExecutionTickResult = {
  skipped?: boolean;
  reason?: string;
  stageId?: string;
  equityUsd?: number;
  openBefore?: number;
  openAfter?: number;
  entries: TickAction[];
  exits: TickAction[];
  rejects: TickAction[];
  durationMs: number;
};

export async function proposeAndMaybeExecute(params: {
  deskId: string;
  side: "BUY" | "SELL";
  mint: string;
  symbol: string;
  amountSol: number;
  mode: TradeMode;
  reason: string;
  priceUsd?: number;
  solUsd?: number;
  coingeckoId?: string;
  dryRun?: boolean;
  priority?: ExecPriority;
  stopLossPct?: number;
  takeProfitPct?: number;
  /** 0–1 fraction of wallet token balance to sell (partial TP) */
  sellFraction?: number;
  equityUsd?: number;
}) {
  await ensureSessionWallet(params.deskId);
  const priority =
    params.priority ?? (params.mode === "SCALP" ? "scalp" : "normal");
  const liveSol =
    params.solUsd && params.solUsd > 0
      ? params.solUsd
      : await fetchSolUsd();
  if (liveSol == null || liveSol <= 0) {
    return {
      orderId: null,
      status: "REFUSED",
      reason: "No live SOL/USD quote from CoinGecko/DexScreener",
    };
  }
  const solUsd = liveSol;
  const sellFraction =
    params.sellFraction != null
      ? Math.min(1, Math.max(0.01, params.sellFraction))
      : 1;
  const isPartialSell = params.side === "SELL" && sellFraction < 0.999;

  const order = await prisma.order.create({
    data: {
      deskId: params.deskId,
      side: params.side,
      status: "PROPOSED",
      mint: params.mint,
      symbol: params.symbol,
      amountSol: params.amountSol * (isPartialSell ? sellFraction : 1),
      mode: params.mode,
      reason: params.reason,
    },
  });

  const decision = await evaluateRisk({
    deskId: params.deskId,
    side: params.side,
    mint: params.mint,
    symbol: params.symbol,
    amountSol: params.amountSol,
    mode: params.mode,
    reason: params.reason,
    equityUsd: params.equityUsd,
    solUsd,
  });

  if (!decision.ok) {
    await prisma.order.update({
      where: { id: order.id },
      data: { status: "RISK_REJECTED", riskNotes: decision.reason },
    });
    await audit(params.deskId, "order.risk_rejected", {
      orderId: order.id,
      reason: decision.reason,
    });
    return {
      orderId: order.id,
      status: "RISK_REJECTED" as const,
      reason: decision.reason,
    };
  }

  const forceDry =
    params.dryRun || process.env.CRAB_DRY_RUN === "1" || !LIVE;

  // Optional on-chain vault gate for live BUYs (CRAB_VAULT_OWNER = vault owner pubkey)
  if (
    !forceDry &&
    params.side === "BUY" &&
    process.env.CRAB_VAULT_ENFORCE === "1" &&
    process.env.CRAB_VAULT_OWNER
  ) {
    try {
      const { checkVaultAllowsEntry, fundSessionFromVault } = await import(
        "../vault/enforce"
      );
      const { PublicKey } = await import("@solana/web3.js");
      const ownerPk = new PublicKey(process.env.CRAB_VAULT_OWNER);
      const gate = await checkVaultAllowsEntry(ownerPk);
      if (!gate.ok) {
        await prisma.order.update({
          where: { id: order.id },
          data: { status: "RISK_REJECTED", riskNotes: gate.reason },
        });
        return {
          orderId: order.id,
          status: "RISK_REJECTED" as const,
          reason: `vault: ${gate.reason}`,
        };
      }
      const kp = await loadSessionKeypair(params.deskId);
      const lamports = BigInt(Math.floor(params.amountSol * 1e9));
      await fundSessionFromVault({
        owner: ownerPk,
        agentAuthority: kp,
        agentWallet: kp.publicKey,
        lamports,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "vault fund failed";
      await prisma.order.update({
        where: { id: order.id },
        data: { status: "FAILED", riskNotes: message },
      });
      return { orderId: order.id, status: "FAILED" as const, reason: message };
    }
  }

  if (forceDry) {
    await prisma.order.update({
      where: { id: order.id },
      data: { status: "SUBMITTED", riskNotes: "dry-run" },
    });

    if (params.side === "BUY") {
      const qtyApprox =
        params.priceUsd && params.priceUsd > 0
          ? (params.amountSol * solUsd) / params.priceUsd
          : 0;
      await prisma.position.create({
        data: {
          deskId: params.deskId,
          mint: params.mint,
          symbol: params.symbol,
          mode: params.mode,
          qty: qtyApprox,
          entryPriceUsd: params.priceUsd || 0,
          entrySol: params.amountSol,
          markPriceUsd: params.priceUsd,
          peakPriceUsd: params.priceUsd || 0,
          stopLossPct: params.stopLossPct ?? (params.mode === "SCALP" ? 8 : 15),
          takeProfitPct:
            params.takeProfitPct ?? (params.mode === "SCALP" ? 18 : 35),
          thesis: params.reason,
          coingeckoId: params.coingeckoId,
          orders: { connect: { id: order.id } },
        },
      });
    } else if (isPartialSell) {
      await applyPartialClose({
        deskId: params.deskId,
        mint: params.mint,
        priceUsd: params.priceUsd,
        solUsd,
        fraction: sellFraction,
      });
    } else {
      await closePositionBook({
        deskId: params.deskId,
        mint: params.mint,
        priceUsd: params.priceUsd,
        solUsd,
      });
    }

    return { orderId: order.id, status: "DRY_RUN" as const };
  }

  try {
    await prisma.order.update({
      where: { id: order.id },
      data: { status: "SUBMITTED" },
    });

    let tokenRawAmount: bigint | undefined;
    if (params.side === "SELL" && isPartialSell) {
      const kp = await loadSessionKeypair(params.deskId);
      const bal = await getTokenBalanceRaw(kp.publicKey, params.mint);
      const fracBps = BigInt(Math.round(sellFraction * 10_000));
      tokenRawAmount = (bal.amount * fracBps) / BigInt(10_000);
    }

    const result = await executeDelegatedSwap({
      deskId: params.deskId,
      orderId: order.id,
      side: params.side,
      mint: params.mint,
      amountSol: params.amountSol,
      priceUsd: params.priceUsd,
      solUsd,
      priority,
      tokenRawAmount,
    });

    if (params.side === "BUY") {
      let qtyApprox =
        params.priceUsd && params.priceUsd > 0
          ? (params.amountSol * solUsd) / params.priceUsd
          : 0;
      const out = Number(result.outAmount);
      if (out > 0 && result.decimals != null) {
        qtyApprox = out / 10 ** result.decimals;
      } else if (out > 0 && params.priceUsd && params.priceUsd > 0) {
        qtyApprox = out / 1e6;
      }
      await prisma.position.create({
        data: {
          deskId: params.deskId,
          mint: params.mint,
          symbol: params.symbol,
          mode: params.mode,
          qty: qtyApprox,
          entryPriceUsd: params.priceUsd || 0,
          entrySol: params.amountSol,
          markPriceUsd: params.priceUsd,
          peakPriceUsd: params.priceUsd || 0,
          stopLossPct: params.stopLossPct ?? (params.mode === "SCALP" ? 8 : 15),
          takeProfitPct:
            params.takeProfitPct ?? (params.mode === "SCALP" ? 18 : 35),
          thesis: params.reason,
          coingeckoId: params.coingeckoId,
          orders: { connect: { id: order.id } },
        },
      });
    } else if (isPartialSell) {
      await applyPartialClose({
        deskId: params.deskId,
        mint: params.mint,
        priceUsd: params.priceUsd,
        solUsd,
        fraction: sellFraction,
      });
    } else {
      await closePositionBook({
        deskId: params.deskId,
        mint: params.mint,
        priceUsd: params.priceUsd,
        solUsd,
      });
    }

    return {
      orderId: order.id,
      status: "FILLED" as const,
      signature: result.signature,
      latencyMs: result.latencyMs,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "execute failed";
    await prisma.order.update({
      where: { id: order.id },
      data: { status: "FAILED", riskNotes: message },
    });
    await audit(params.deskId, "order.failed", { orderId: order.id, message });
    return { orderId: order.id, status: "FAILED" as const, reason: message };
  }
}

async function recordClosedPnl(
  deskId: string,
  pnlSol: number,
  cooloffAfterLosses = 3,
) {
  const agent = await prisma.agentState.findUnique({ where: { deskId } });
  if (!agent) return;

  let consecLosses = agent.consecLosses;
  let cooloffUntil = agent.cooloffUntil;
  const threshold = Math.max(0, cooloffAfterLosses);
  if (pnlSol < 0) {
    consecLosses += 1;
    if (threshold > 0 && consecLosses >= threshold) {
      cooloffUntil = new Date(Date.now() + COOLOFF_MS);
      consecLosses = 0;
    }
  } else if (pnlSol > 0) {
    consecLosses = 0;
    cooloffUntil = null;
  }

  await prisma.agentState.update({
    where: { deskId },
    data: {
      dailyPnlSol: { increment: pnlSol },
      consecLosses,
      cooloffUntil,
    },
  });
}

function passesUrgencyGate(
  cfg: AgentScalpConfig,
  o: ResearchOpportunity,
): boolean {
  if (cfg.urgencyGate === "ENTER_ANY") {
    return o.action === "ENTER" || o.action === "WATCH";
  }
  if (cfg.urgencyGate === "NOW_SOON") {
    return (
      o.action === "ENTER" &&
      (o.urgency === "NOW" || o.urgency === "SOON")
    );
  }
  return o.action === "ENTER" && o.urgency === "NOW";
}

async function applyPartialClose(args: {
  deskId: string;
  mint: string;
  priceUsd?: number;
  solUsd: number;
  fraction: number;
  cooloffAfterLosses?: number;
}) {
  const open = await prisma.position.findFirst({
    where: { deskId: args.deskId, mint: args.mint, status: "OPEN" },
  });
  if (!open) return;
  const mark = args.priceUsd || open.markPriceUsd || open.entryPriceUsd;
  const soldQty = open.qty * args.fraction;
  const soldSol = open.entrySol * args.fraction;
  const pnlUsd = (mark - open.entryPriceUsd) * soldQty;
  const pnlSol = args.solUsd > 0 ? pnlUsd / args.solUsd : 0;

  await prisma.position.update({
    where: { id: open.id },
    data: {
      qty: Math.max(0, open.qty - soldQty),
      entrySol: Math.max(0, open.entrySol - soldSol),
      markPriceUsd: mark,
      realizedPnl: open.realizedPnl + pnlSol,
      partialTaken: true,
      // Trail stop up after partial: tighten to half prior SL distance from entry
      stopLossPct:
        open.stopLossPct != null
          ? Math.max(4, open.stopLossPct * 0.55)
          : open.stopLossPct,
    },
  });
  await recordClosedPnl(args.deskId, pnlSol, args.cooloffAfterLosses);
}

async function closePositionBook(args: {
  deskId: string;
  mint: string;
  priceUsd?: number;
  solUsd: number;
  cooloffAfterLosses?: number;
}) {
  const open = await prisma.position.findFirst({
    where: {
      deskId: args.deskId,
      mint: args.mint,
      status: "OPEN",
    },
  });
  if (!open) return;
  const mark = args.priceUsd || open.markPriceUsd || open.entryPriceUsd;
  const pnlUsd = (mark - open.entryPriceUsd) * open.qty;
  const pnlSol = args.solUsd > 0 ? pnlUsd / args.solUsd : 0;
  await prisma.position.update({
    where: { id: open.id },
    data: {
      status: "CLOSED",
      closedAt: new Date(),
      markPriceUsd: mark,
      peakPriceUsd: Math.max(open.peakPriceUsd ?? mark, mark),
      realizedPnl: open.realizedPnl + pnlSol,
    },
  });
  await recordClosedPnl(args.deskId, pnlSol, args.cooloffAfterLosses);
}

/**
 * Pro execution tick: exits first (partial TP → full TP/SL/kill), then NOW entries.
 */
export async function runExecutionTick(
  deskId: string,
  opts: { equityUsd?: number } = {},
): Promise<ExecutionTickResult> {
  const started = Date.now();
  const entries: TickAction[] = [];
  const exits: TickAction[] = [];
  const rejects: TickAction[] = [];

  const agent = await prisma.agentState.findUnique({ where: { deskId } });
  const policy = await prisma.riskPolicy.findUnique({ where: { deskId } });
  if (!agent || !policy) {
    return {
      skipped: true,
      reason: "missing state",
      entries,
      exits,
      rejects,
      durationMs: Date.now() - started,
    };
  }
  // Entries require armed + no kill. Exits always run so stops/TPs are not trapped.
  const entriesAllowed = agent.enabled && !policy.killSwitch;
  let scalp = parseScalpConfigJson(agent.scalpConfigJson);
  if (scalp.profile === "aggressive_meme") {
    const fast = presetById("aggressive_meme");
    scalp = {
      ...scalp,
      huntScope: "wide",
      fullAutonomy: true,
      urgencyGate: "NOW_SOON",
      minSafety: fast.minSafety,
      minExec: fast.minExec,
      minLiquidityUsd: fast.minLiquidityUsd,
      minEntryPressure: fast.minEntryPressure,
      huntScoreFloor: fast.huntScoreFloor,
      maxEntriesPerTick: fast.maxEntriesPerTick,
      maxConcurrentOverride: fast.maxConcurrentOverride,
      sizeAggression: fast.sizeAggression,
      ignoreCalibHalt: true,
      stopLossPct: fast.stopLossPct,
      takeProfitPct: fast.takeProfitPct,
      partialTpPct: fast.partialTpPct,
      partialFraction: fast.partialFraction,
      trailActivatePct: fast.trailActivatePct,
      trailGivebackPct: fast.trailGivebackPct,
      maxHoldMinutes: fast.maxHoldMinutes,
      narrativePeakPct: fast.narrativePeakPct,
      minProfitLockPct: fast.minProfitLockPct,
      aggressiveFadeKill: true,
    };
  }

  // Reset daily PnL window once per UTC day
  const resetAt = agent.dailyPnlResetAt.getTime();
  const dayMs = 24 * 60 * 60 * 1000;
  if (Date.now() - resetAt > dayMs) {
    await prisma.agentState.update({
      where: { deskId },
      data: { dailyPnlSol: 0, dailyPnlResetAt: new Date(), consecLosses: 0 },
    });
    agent.dailyPnlSol = 0;
  }

  const solUsd = await fetchSolUsd();
  if (solUsd == null || solUsd <= 0) {
    return {
      skipped: true,
      reason: "No live SOL/USD quote from CoinGecko/DexScreener",
      entries,
      exits,
      rejects,
      durationMs: Date.now() - started,
    };
  }

  // Live equity: wallet SOL × SOL/USD. Caller/stored equity only if wallet empty.
  let equityUsd = 0;
  try {
    const wallet = await ensureSessionWallet(deskId);
    const { getConnection } = await import("../jupiter");
    const { PublicKey } = await import("@solana/web3.js");
    const lamports = await getConnection().getBalance(
      new PublicKey(wallet.publicKey),
      "confirmed",
    );
    const balanceSol = lamports / 1_000_000_000;
    if (balanceSol > 0) equityUsd = balanceSol * solUsd;
  } catch {
    /* fall through */
  }
  if (!(equityUsd > 0) && opts.equityUsd != null && opts.equityUsd > 0) {
    equityUsd = opts.equityUsd;
  }
  if (!(equityUsd > 0) && agent.equityUsd > 0) {
    equityUsd = agent.equityUsd;
  }
  if (!(equityUsd > 0)) {
    return {
      skipped: true,
      reason: "No live equity (fund session wallet or set equity from API)",
      entries,
      exits,
      rejects,
      durationMs: Date.now() - started,
    };
  }
  const stage = getBankrollStage(equityUsd);
  const maxConcurrent = Math.min(
    policy.maxOpenPositions,
    scalp.maxConcurrentOverride ??
      agent.maxConcurrent ??
      stage.maxOpenPositions,
  );

  await prisma.agentState.update({
    where: { deskId },
    data: {
      lastRunAt: new Date(),
      equityUsd,
    },
  });

  const openBefore = await prisma.position.count({
    where: { deskId, status: "OPEN" },
  });

  const opens = await prisma.position.findMany({
    where: { deskId, status: "OPEN" },
  });

  const watchMints = new Set(
    parseScalpWatches(agent.scalpWatchJson)
      .filter((w) => w.status === "watching" || w.status === "live")
      .map((w) => w.mint),
  );

  const exitJobs = opens.map(async (pos) => {
    if (watchMints.has(pos.mint)) return null;
    const priceUsd = await markPriceUsd(
      pos.mint,
      pos.markPriceUsd || pos.entryPriceUsd,
    );
    const peakPriceUsd = Math.max(
      pos.peakPriceUsd ?? pos.entryPriceUsd,
      pos.markPriceUsd ?? pos.entryPriceUsd,
      priceUsd,
    );

    await prisma.position.update({
      where: { id: pos.id },
      data: { markPriceUsd: priceUsd, peakPriceUsd },
    });

    const changePct =
      pos.entryPriceUsd > 0
        ? ((priceUsd - pos.entryPriceUsd) / pos.entryPriceUsd) * 100
        : 0;

    const sl =
      scalp.profile === "aggressive_meme"
        ? Math.min(pos.stopLossPct ?? scalp.stopLossPct, scalp.stopLossPct)
        : (pos.stopLossPct ?? scalp.stopLossPct);
    const tp = pos.takeProfitPct ?? scalp.takeProfitPct;

    let thesisKill = false;
    try {
      const micro = await analyzeMicrostructure(pos.mint);
      const onchain = await analyzeOnchainSafety(pos.mint, micro.pairAddresses);
      const minSafety = Math.min(stage.minSafety, scalp.minSafety);
      const minExec = Math.min(stage.minExec, scalp.minExec);
      if (onchain.veto || onchain.safetyScore < minSafety - 8) {
        thesisKill = true;
      }
      if (micro.execQuality < Math.max(22, minExec - 18)) {
        thesisKill = true;
      }
      if (
        (pos.mode === "SCALP" || scalp.aggressiveFadeKill) &&
        micro.execQuality < minExec - 6 &&
        changePct < scalp.fadeKillBelowPct
      ) {
        thesisKill = true;
      }
    } catch {
      /* ignore probe errors */
    }

    const decision = decideScalpExit({
      cfg: scalp,
      entryPriceUsd: pos.entryPriceUsd,
      markPriceUsd: priceUsd,
      peakPriceUsd,
      stopLossPct: sl,
      takeProfitPct: tp,
      partialTaken: pos.partialTaken,
      openedAt: pos.openedAt,
      thesisKill,
    });
    if (!decision) return null;

    const isPartial = decision.sellFraction < 0.999;
    const result = await proposeAndMaybeExecute({
      deskId,
      side: "SELL",
      mint: pos.mint,
      symbol: pos.symbol,
      amountSol: pos.entrySol,
      mode: pos.mode,
      reason: decision.reason,
      priceUsd,
      solUsd,
      priority: "scalp",
      sellFraction: decision.sellFraction,
      equityUsd,
    });

    const action: TickAction = {
      side: "SELL",
      mint: pos.mint,
      symbol: pos.symbol,
      status: result.status,
      reason: "reason" in result ? result.reason : decision.reason,
      signature: "signature" in result ? result.signature : undefined,
      latencyMs: "latencyMs" in result ? result.latencyMs : undefined,
    };
    return action;
  });

  const exitResults = await Promise.all(exitJobs);
  for (const a of exitResults) {
    if (!a) continue;
    if (a.status === "FILLED" || a.status === "DRY_RUN") exits.push(a);
    else rejects.push(a);
  }

  const watched = await runScalpWatches({
    deskId,
    plansJson: agent.scalpWatchJson,
    solUsd,
    entriesAllowed,
    equityUsd,
    mode: agent.mode,
  });
  for (const action of watched.actions) {
    if (
      action.status === "FILLED" ||
      action.status === "DRY_RUN" ||
      action.status === "SUBMITTED"
    ) {
      if (action.side === "BUY") entries.push(action);
      else exits.push(action);
    } else if (action.status === "EXPIRED") {
      rejects.push(action);
    } else if (action.status && action.status !== "WATCHING") {
      rejects.push(action);
    }
  }

  const openNow = await prisma.position.count({
    where: { deskId, status: "OPEN" },
  });
  const slots = entriesAllowed
    ? Math.max(0, maxConcurrent - openNow)
    : 0;

  if (!entriesAllowed) {
    rejects.push({
      side: "BUY",
      mint: "-",
      symbol: "-",
      status: "BLOCKED",
      reason: policy.killSwitch ? "kill switch — exits only" : "agent paused — exits only",
    });
  }

  if (slots > 0) {
    if (agent.cooloffUntil && agent.cooloffUntil.getTime() > Date.now()) {
      rejects.push({
        side: "BUY",
        mint: "-",
        symbol: "-",
        status: "COOLOFF",
        reason: `Cooloff until ${agent.cooloffUntil.toISOString()}`,
      });
    } else {
      const held = new Set(
        (
          await prisma.position.findMany({
            where: { deskId, status: "OPEN" },
            select: { mint: true },
          })
        ).map((p) => p.mint),
      );

      const aggressiveProfile = scalp.profile === "aggressive_meme";
      let brief;
      if (aggressiveProfile) {
        // Heat tape is the book. The full hunt is slow and mostly not underdogs.
        brief = null;
      } else {
        try {
          brief = await runProfitHunt(undefined, equityUsd);
        } catch (err) {
          const message = err instanceof Error ? err.message : "hunt failed";
          rejects.push({
            side: "BUY",
            mint: "-",
            symbol: "-",
            status: "FAILED",
            reason: message,
          });
          brief = null;
        }
      }

      const calib = await getCalibration();
      const stageFloor = stage.id === "S0" || stage.id === "S1" ? 72 : 68;
      const huntFloor = Math.min(stageFloor, scalp.huntScoreFloor);
      const calibTight =
        !scalp.ignoreCalibHalt &&
        calib.samples >= 20 &&
        calib.enterHitRate1h != null &&
        calib.enterHitRate1h < 0.45;
      const effectiveFloor = calibTight ? huntFloor + 6 : huntFloor;
      const minSafety = aggressiveProfile
        ? Math.max(scalp.minSafety, stage.minSafety)
        : Math.min(stage.minSafety, scalp.minSafety);
      const minExec = aggressiveProfile
        ? Math.max(scalp.minExec, stage.minExec)
        : Math.min(stage.minExec, scalp.minExec);
      const minLiq = aggressiveProfile
        ? Math.max(12_000, scalp.minLiquidityUsd)
        : Math.min(
            stage.id === "S0" ? 20_000 : 12_000,
            scalp.minLiquidityUsd,
          );

      if (
        !aggressiveProfile &&
        !scalp.ignoreCalibHalt &&
        calib.samples >= 30 &&
        calib.enterHitRate1h != null &&
        calib.enterHitRate1h < 0.38
      ) {
        rejects.push({
          side: "BUY",
          mint: "-",
          symbol: "-",
          status: "CALIB_HALT",
          reason: `Calibration halt: ENTER 1h hit ${(calib.enterHitRate1h * 100).toFixed(0)}% on ${calib.samples} labels`,
        });
      } else {
        let pool = [...(brief?.opportunities || [])];

        // Wide / anywhere: also pull hot Solana tape for full-autonomy hunting
        if (scalp.huntScope === "wide" || scalp.huntScope === "anywhere") {
          try {
            const aggressive = aggressiveProfile;
            const { tokens } = await browseSolanaTokens({
              universe: aggressive ? "heat" : "broad",
              sort: aggressive ? "heat" : "volume",
              limit: aggressive ? 80 : scalp.huntScope === "anywhere" ? 60 : 25,
              minPressure: aggressive ? 0.52 : scalp.minEntryPressure,
              minMarketCapUsd: aggressive ? 12_000 : null,
              maxMarketCapUsd: aggressive ? 2_500_000 : null,
              minLiquidityUsd: aggressive ? 5_000 : minLiq * 0.6,
              maxAgeHours:
                aggressive ? 168 : scalp.profile === "full_auto" ? 48 : null,
            });
            for (const t of tokens) {
              if (held.has(t.mint)) continue;
              if (pool.some((o) => o.mint === t.mint)) continue;
              const stub = browseTokenToOpportunity(t);
              const heat = aggressive
                ? lowCapRunnerScore(stub)
                : Math.min(40, (t.volume1h ?? 0) / 2_000) +
                  Math.min(30, (t.pressure1h ?? 0.5) * 40) +
                  Math.min(20, Math.max(0, t.change1h ?? 0)) +
                  (t.ageHours != null && t.ageHours < 12 ? 10 : 0);
              stub.huntScore = Math.round(
                Math.min(95, aggressive ? 58 + heat * 0.35 : 45 + heat),
              );
              stub.urgency =
                (t.pressure1h ?? 0) >= 0.64 &&
                ((t.change5m ?? 0) >= 1 || (t.change1h ?? 0) >= 6)
                  ? "NOW"
                  : "SOON";
              stub.action = "ENTER";
              pool.push(stub);
            }
          } catch {
            /* tape optional */
          }
        }

        const entrySlots = Math.min(slots, scalp.maxEntriesPerTick);
        let payoffMultiple = 2;
        let payoffSizeCut = 1;
        if (aggressiveProfile) {
          const recent = await prisma.position.findMany({
            where: { deskId, status: "CLOSED" },
            orderBy: { closedAt: "desc" },
            take: 8,
            select: { realizedPnl: true },
          });
          const booked = recent.reduce((sum, row) => sum + row.realizedPnl, 0);
          if (recent.length >= 4 && booked < 0) {
            payoffMultiple = 2.2;
            payoffSizeCut = 0.7;
          }
        }
        const planSol = Math.min(
          policy.maxPositionSol,
          (equityUsd / solUsd) * (stage.riskPct || 0.1),
        );
        const planSizeUsd = Math.max(5, planSol * solUsd * scalp.sizeAggression);
        const payoffByMint = new Map(
          aggressiveProfile
            ? pool.map((o) => [
                o.mint,
                estimatePayoff({
                  change1h: o.change1h,
                  change5m: o.change5m,
                  pressure: o.buySell1h,
                  liquidityUsd: o.liquidityUsd,
                  sizeUsd: planSizeUsd,
                  stopLossPct: scalp.stopLossPct,
                  multiple: payoffMultiple,
                }),
              ] as const)
            : [],
        );
        const candidates = pool
          .filter((o) => {
            if (held.has(o.mint)) return false;
            if (!passesUrgencyGate(scalp, o)) return false;
            if (
              !scalp.fullAutonomy &&
              o.urgency &&
              !urgencyAllowed(stage, o.urgency)
            ) {
              return false;
            }
            if ((o.huntScore ?? o.profitScore ?? 0) < effectiveFloor) {
              return false;
            }
            if ((o.liquidityUsd ?? 0) < minLiq) return false;
            if (o.onchain?.veto) return false;
            if (o.onchain && o.onchain.safetyScore < minSafety) return false;
            if (o.micro && o.micro.execQuality < minExec) return false;
            if (
              !scalp.allowMintAuthLive &&
              o.onchain?.flags?.includes("mint_authority_live")
            ) {
              return false;
            }
            if (aggressiveProfile && !isLowCapRunner(o)) return false;
            if (aggressiveProfile && !payoffByMint.get(o.mint)?.pass) return false;
            return true;
          })
          .sort((a, b) => {
            if (!aggressiveProfile) {
              return (b.huntScore ?? b.profitScore) - (a.huntScore ?? a.profitScore);
            }
            const ratio =
              (payoffByMint.get(b.mint)?.ratio ?? 0) -
              (payoffByMint.get(a.mint)?.ratio ?? 0);
            if (Math.abs(ratio) > 0.05) return ratio;
            return lowCapRunnerScore(b) - lowCapRunnerScore(a);
          })
          .slice(0, entrySlots);

        if (aggressiveProfile && candidates.length === 0) {
          const ranked = [...pool].sort((a, b) => {
            const ratio =
              (payoffByMint.get(b.mint)?.ratio ?? 0) -
              (payoffByMint.get(a.mint)?.ratio ?? 0);
            if (Math.abs(ratio) > 0.05) return ratio;
            return lowCapRunnerScore(b) - lowCapRunnerScore(a);
          });
          const runner = ranked.find((o) => isLowCapRunner(o));
          const closest = runner || ranked[0];
          const pay = closest ? payoffByMint.get(closest.mint) : undefined;
          rejects.push({
            side: "BUY",
            mint: closest?.mint || "-",
            symbol: closest?.symbol || "-",
            status: "NO_EDGE",
            reason: !closest
              ? "Heat tape was empty"
              : runner && pay
                ? `No buy in ${pool.length} names. ${closest.symbol} skipped. ${pay.reason}`
                : `No buy in ${pool.length} names. Closest: ${heatMissReason(closest)}`,
          });
        }

        const stopLossPct = scalp.stopLossPct;
        const takeProfitPct = scalp.takeProfitPct;

        const entryJobs = candidates.map(async (o) => {
          // Enrich tape stubs with live safety before sizing
          let op = o;
          if (!o.onchain || !o.micro) {
            try {
              const micro = await analyzeMicrostructure(o.mint);
              const onchain = await analyzeOnchainSafety(
                o.mint,
                micro.pairAddresses,
              );
              if (onchain.veto) {
                return {
                  side: "BUY" as const,
                  mint: o.mint,
                  symbol: o.symbol,
                  status: "REFUSED",
                  reason: "on-chain veto (tape)",
                };
              }
              if (onchain.safetyScore < minSafety) {
                return {
                  side: "BUY" as const,
                  mint: o.mint,
                  symbol: o.symbol,
                  status: "REFUSED",
                  reason: `safety ${onchain.safetyScore} < ${minSafety}`,
                };
              }
              if (micro.execQuality < minExec) {
                return {
                  side: "BUY" as const,
                  mint: o.mint,
                  symbol: o.symbol,
                  status: "REFUSED",
                  reason: `exec ${micro.execQuality} < ${minExec}`,
                };
              }
              op = { ...o, onchain, micro };
            } catch (err) {
              return {
                side: "BUY" as const,
                mint: o.mint,
                symbol: o.symbol,
                status: "REFUSED",
                reason:
                  err instanceof Error ? err.message : "enrich failed",
              };
            }
          }

          const sized = autoSizeSol(op, {
            equityUsd,
            stage,
            solUsd,
            riskBudgetSol: policy.maxPositionSol,
          });
          if (sized.refused || sized.sol <= 0) {
            return {
              side: "BUY" as const,
              mint: o.mint,
              symbol: o.symbol,
              status: "REFUSED",
              reason: sized.reason,
            };
          }

          let amountSol = Math.min(
            sized.sol * scalp.sizeAggression * payoffSizeCut,
            policy.maxPositionSol,
          );
          amountSol = Math.round(Math.max(0.01, amountSol) * 1000) / 1000;
          if (calibTight) {
            amountSol = Math.round(amountSol * 0.75 * 1000) / 1000;
          }
          const pay = payoffByMint.get(o.mint);
          const targetPct =
            pay && pay.upsidePct > 0 ? pay.upsidePct : takeProfitPct;

          const result = await proposeAndMaybeExecute({
            deskId,
            side: "BUY",
            mint: o.mint,
            symbol: o.symbol,
            amountSol,
            mode: agent.mode,
            reason: `Agent ${scalp.profile}/${stage.id}: ${o.huntReason || o.headline || o.symbol}${
              pay ? ` · ${pay.reason}` : ""
            }${
              scalp.profile === "aggressive_meme" && o.marketCap
                ? ` · low-cap $${Math.round(o.marketCap).toLocaleString()}`
                : ""
            } · ${sized.reason}`,
            priceUsd: o.priceUsd ?? undefined,
            solUsd,
            priority: "scalp",
            stopLossPct,
            takeProfitPct: targetPct,
            equityUsd,
          });

          return {
            side: "BUY" as const,
            mint: o.mint,
            symbol: o.symbol,
            status: result.status,
            reason: "reason" in result ? result.reason : sized.reason,
            signature: "signature" in result ? result.signature : undefined,
            latencyMs: "latencyMs" in result ? result.latencyMs : undefined,
          } satisfies TickAction;
        });

        const entryResults = await Promise.all(entryJobs);
        for (const a of entryResults) {
          if (a.status === "FILLED" || a.status === "DRY_RUN") entries.push(a);
          else rejects.push(a);
        }
      }
    }
  }

  const openAfter = await prisma.position.count({
    where: { deskId, status: "OPEN" },
  });

  const summary: ExecutionTickResult = {
    stageId: stage.id,
    equityUsd,
    openBefore,
    openAfter,
    entries,
    exits,
    rejects,
    durationMs: Date.now() - started,
  };

  await prisma.agentState.update({
    where: { deskId },
    data: {
      lastTickJson: JSON.stringify({
        ...summary,
        at: new Date().toISOString(),
        live: LIVE && process.env.CRAB_DRY_RUN !== "1",
        stage: stage.id,
        scalpProfile: scalp.profile,
        huntScope: scalp.huntScope,
        fullAutonomy: scalp.fullAutonomy,
      }),
    },
  });

  await audit(deskId, "agent.execution_tick", summary);
  return summary;
}

/** @deprecated use runExecutionTick */
export async function runAgentTick(deskId: string) {
  return runExecutionTick(deskId);
}
