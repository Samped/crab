import type { TradeMode } from "@prisma/client";
import { markPriceUsd } from "./marks";
import type { TickAction } from "./orchestrator";
import { parseScalpWatches } from "./scalp-watch-plan";
import { prisma } from "../db";

export type { ScalpTakeProfit, ScalpWatch } from "./scalp-watch-plan";
export { parseScalpWatches } from "./scalp-watch-plan";

export async function runScalpWatches(args: {
  deskId: string;
  plansJson: string | null | undefined;
  solUsd: number;
  entriesAllowed: boolean;
  equityUsd: number;
  mode: TradeMode;
}): Promise<{ actions: TickAction[] }> {
  const plans = parseScalpWatches(args.plansJson);
  if (!plans.length) return { actions: [] };

  const actions: TickAction[] = [];
  const now = Date.now();
  let changed = false;

  const opens = await prisma.position.findMany({
    where: { deskId: args.deskId, status: "OPEN" },
    select: { mint: true, entryPriceUsd: true },
  });
  const openByMint = new Map(opens.map((p) => [p.mint, p]));

  for (const plan of plans) {
    if (plan.status === "watching" && now > new Date(plan.expiresAt).getTime()) {
      plan.status = "expired";
      plan.note = "Entry window ended before the buy price printed";
      changed = true;
      actions.push({
        side: "BUY",
        mint: plan.mint,
        symbol: plan.symbol,
        status: "EXPIRED",
        reason: plan.note,
      });
      continue;
    }

    const price = await markPriceUsd(plan.mint, 0);
    if (!(price > 0)) continue;

    if (plan.status === "watching") {
      if (!args.entriesAllowed) continue;
      if (openByMint.has(plan.mint)) {
        plan.status = "live";
        plan.note = "Position already open";
        changed = true;
        continue;
      }
      const limit = plan.buyPriceUsd > 0 ? plan.buyPriceUsd : price;
      if (price > limit) {
        const note = `Watching · $${price.toPrecision(4)} above buy $${limit.toPrecision(4)}`;
        if (plan.note !== note) {
          plan.note = note;
          changed = true;
        }
        continue;
      }
      const { proposeAndMaybeExecute } = await import("./orchestrator");
      const result = await proposeAndMaybeExecute({
        deskId: args.deskId,
        side: "BUY",
        mint: plan.mint,
        symbol: plan.symbol,
        amountSol: plan.sizeSol,
        mode: args.mode,
        reason: `Scalp watch ${plan.symbol} @ $${price.toPrecision(4)} (limit $${limit.toPrecision(4)})`,
        priceUsd: price,
        solUsd: args.solUsd,
        equityUsd: args.equityUsd,
        priority: "scalp",
        stopLossPct: plan.stopLossPct,
        takeProfitPct: 500,
      });
      actions.push({
        side: "BUY",
        mint: plan.mint,
        symbol: plan.symbol,
        status: result.status,
        reason: result.reason,
        signature: result.signature,
      });
      if (
        result.status === "FILLED" ||
        result.status === "SUBMITTED" ||
        result.status === "DRY_RUN"
      ) {
        plan.status = "live";
        plan.note = `Bought @ $${price.toPrecision(4)}`;
        openByMint.set(plan.mint, { mint: plan.mint, entryPriceUsd: price });
      } else {
        plan.note = result.reason || result.status;
      }
      changed = true;
      continue;
    }

    if (plan.status !== "live") continue;

    const open = openByMint.get(plan.mint);
    if (!open) {
      plan.status = plan.hits.length ? "done" : "failed";
      plan.note = plan.hits.length
        ? "Position closed"
        : "Buy did not leave an open position";
      changed = true;
      continue;
    }

    const entry = open.entryPriceUsd > 0 ? open.entryPriceUsd : price;
    const lossPct = ((entry - price) / entry) * 100;
    if (lossPct >= plan.stopLossPct) {
      const { proposeAndMaybeExecute } = await import("./orchestrator");
      const result = await proposeAndMaybeExecute({
        deskId: args.deskId,
        side: "SELL",
        mint: plan.mint,
        symbol: plan.symbol,
        amountSol: plan.sizeSol,
        mode: args.mode,
        reason: `Scalp stop −${lossPct.toFixed(1)}% (SL ${plan.stopLossPct}%)`,
        priceUsd: price,
        solUsd: args.solUsd,
        equityUsd: args.equityUsd,
        priority: "scalp",
        sellFraction: 1,
      });
      actions.push({
        side: "SELL",
        mint: plan.mint,
        symbol: plan.symbol,
        status: result.status,
        reason: result.reason,
        signature: result.signature,
      });
      if (
        result.status === "FILLED" ||
        result.status === "SUBMITTED" ||
        result.status === "DRY_RUN"
      ) {
        plan.status = "stopped";
        plan.note = `Stopped @ $${price.toPrecision(4)}`;
        openByMint.delete(plan.mint);
      }
      changed = true;
      continue;
    }

    for (let i = 0; i < plan.takeProfits.length; i++) {
      if (plan.hits.includes(i)) continue;
      const leg = plan.takeProfits[i];
      if (!(leg.priceUsd > 0) || price < leg.priceUsd) continue;
      const fraction = Math.min(1, Math.max(0.05, leg.sellPct / 100));
      const { proposeAndMaybeExecute } = await import("./orchestrator");
      const result = await proposeAndMaybeExecute({
        deskId: args.deskId,
        side: "SELL",
        mint: plan.mint,
        symbol: plan.symbol,
        amountSol: plan.sizeSol * fraction,
        mode: args.mode,
        reason: `Scalp TP ${i + 1} @ $${price.toPrecision(4)} · sell ${leg.sellPct}%`,
        priceUsd: price,
        solUsd: args.solUsd,
        equityUsd: args.equityUsd,
        priority: "scalp",
        sellFraction: fraction,
      });
      actions.push({
        side: "SELL",
        mint: plan.mint,
        symbol: plan.symbol,
        status: result.status,
        reason: result.reason,
        signature: result.signature,
      });
      if (
        result.status === "FILLED" ||
        result.status === "SUBMITTED" ||
        result.status === "DRY_RUN"
      ) {
        plan.hits.push(i);
        plan.note = `TP ${i + 1} filled @ $${price.toPrecision(4)}`;
        if (fraction >= 0.999 || plan.hits.length >= plan.takeProfits.length) {
          plan.status = "done";
          openByMint.delete(plan.mint);
        }
      }
      changed = true;
      break;
    }
  }

  if (changed) {
    await prisma.agentState.update({
      where: { deskId: args.deskId },
      data: { scalpWatchJson: JSON.stringify(plans.slice(0, 12)) },
    });
  }

  return { actions };
}
