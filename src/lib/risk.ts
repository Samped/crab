import type { RiskPolicy, TradeMode } from "@prisma/client";
import { prisma } from "./db";
import { getBankrollStage } from "./research/bankroll";

export type TradeIntentInput = {
  deskId: string;
  side: "BUY" | "SELL";
  mint: string;
  symbol: string;
  amountSol: number;
  mode: TradeMode;
  reason: string;
  /** Override equity for stage daily loss cap */
  equityUsd?: number;
  solUsd?: number;
};

export type RiskDecision =
  | { ok: true; policy: RiskPolicy }
  | { ok: false; reason: string; policy: RiskPolicy };

function parseJsonArray(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Risk gate for proposed orders.
 * SELLs are escape hatches: kill switch / daily loss / cooloff / size caps
 * must not trap open positions.
 */
export async function evaluateRisk(
  intent: TradeIntentInput,
): Promise<RiskDecision> {
  const policy = await prisma.riskPolicy.findUnique({
    where: { deskId: intent.deskId },
  });
  if (!policy) {
    return {
      ok: false,
      reason: "No risk policy configured",
      policy: null as unknown as RiskPolicy,
    };
  }

  const isBuy = intent.side === "BUY";

  // Kill switch blocks new risk only — always allow exits
  if (policy.killSwitch && isBuy) {
    return { ok: false, reason: "Kill switch is ON", policy };
  }

  const agent = await prisma.agentState.findUnique({
    where: { deskId: intent.deskId },
  });
  if (agent && !agent.enabled && isBuy) {
    return { ok: false, reason: "Agent is paused", policy };
  }

  if (isBuy && agent?.cooloffUntil) {
    if (agent.cooloffUntil.getTime() > Date.now()) {
      return {
        ok: false,
        reason: `Cooloff until ${agent.cooloffUntil.toISOString()} (${agent.consecLosses} losers)`,
        policy,
      };
    }
  }

  const denylist = parseJsonArray(policy.mintDenylistJson).map((m) =>
    m.toLowerCase(),
  );
  if (denylist.includes(intent.mint.toLowerCase())) {
    // Still allow SELL of a denylisted mint (exit toxic bag)
    if (isBuy) {
      return { ok: false, reason: "Mint is denylisted", policy };
    }
  }

  if (isBuy) {
    const venues = parseJsonArray(policy.venueAllowlistJson);
    if (venues.length && !venues.includes("jupiter")) {
      return { ok: false, reason: "Venue not allowlisted", policy };
    }

    if (intent.mode === "SCALP" && !policy.allowScalp) {
      return { ok: false, reason: "Agent mode disabled", policy };
    }
    if (intent.mode === "SWING" && !policy.allowSwing) {
      return { ok: false, reason: "Swing mode disabled", policy };
    }
    if (intent.mode === "HOLD" && !policy.allowHold) {
      return { ok: false, reason: "Hold mode disabled", policy };
    }

    if (intent.amountSol > policy.maxPositionSol) {
      return {
        ok: false,
        reason: `Size ${intent.amountSol} SOL exceeds maxPositionSol ${policy.maxPositionSol}`,
        policy,
      };
    }

    const equityUsd =
      intent.equityUsd && intent.equityUsd > 0
        ? intent.equityUsd
        : agent?.equityUsd && agent.equityUsd > 0
          ? agent.equityUsd
          : 0;
    const solUsd = intent.solUsd && intent.solUsd > 0 ? intent.solUsd : 0;
    if (!(solUsd > 0)) {
      return {
        ok: false,
        reason: "No live SOL/USD quote — cannot size risk",
        policy,
      };
    }
    if (!(equityUsd > 0)) {
      return {
        ok: false,
        reason: "No live equity from wallet/API — cannot size risk",
        policy,
      };
    }
    const stage = getBankrollStage(equityUsd);
    const stageCapSol = (equityUsd * stage.dailyLossCapPct) / solUsd;
    const dailyCapSol = Math.min(
      Math.abs(policy.maxDailyLossSol),
      Math.max(0.01, stageCapSol),
    );

    if (agent && agent.dailyPnlSol <= -dailyCapSol) {
      return {
        ok: false,
        reason: `Daily loss limit hit (${agent.dailyPnlSol.toFixed(4)} SOL ≤ −${dailyCapSol.toFixed(4)} · ${stage.id})`,
        policy,
      };
    }

    const openCount = await prisma.position.count({
      where: { deskId: intent.deskId, status: "OPEN" },
    });
    if (openCount >= policy.maxOpenPositions) {
      return {
        ok: false,
        reason: `Max open positions (${policy.maxOpenPositions}) reached`,
        policy,
      };
    }
  }

  return { ok: true, policy };
}

export async function setKillSwitch(deskId: string, on: boolean) {
  return prisma.riskPolicy.update({
    where: { deskId },
    data: { killSwitch: on },
  });
}
