#!/usr/bin/env node
/**
 * Pure risk/urgency escape-hatch checks (no DB).
 * Mirrors evaluateRisk BUY-only gates so SELLs cannot be trapped.
 */
import { spawnSync } from "node:child_process";

const r = spawnSync(
  "npx",
  [
    "--yes",
    "tsx",
    "-e",
    `
import { urgencyAllowed, getBankrollStage } from "./src/lib/research/bankroll.ts";
import { scoreHunt } from "./src/lib/research/hunter.ts";
import { autoSizeSol } from "./src/lib/research/autosize.ts";

function assert(c, m) { if (!c) { console.error("FAIL", m); process.exit(1); } console.log("OK", m); }

// urgency ladder
const s0 = getBankrollStage(10);
assert(urgencyAllowed(s0, "NOW"), "S0 NOW");
assert(!urgencyAllowed(s0, "SOON"), "S0 !SOON");
assert(!urgencyAllowed(s0, "LATER"), "S0 !LATER");
assert(!urgencyAllowed(s0, undefined), "undefined urgency blocked");

const s4 = getBankrollStage(5000);
assert(urgencyAllowed(s4, "NOW") && urgencyAllowed(s4, "SOON"), "S4 NOW+SOON");
assert(!urgencyAllowed(s4, "LATER"), "S4 !LATER");

// Hunter demotes SOON → LATER on S0
const base = {
  mint: "So11111111111111111111111111111111111111112",
  symbol: "X", name: "X", priceUsd: 1, change5m: 2, change1h: 3,
  change6h: null, change24h: 5, liquidityUsd: 30_000, volume1h: 10_000,
  volume24h: 50_000, buySell5m: 0.5, buySell1h: 0.5, volToLiq1h: 0.2,
  marketCapUsd: 1e5, fdvUsd: null, pairAddress: null, dexId: "raydium",
  ageHours: 24, profitScore: 50, confidence: 55, riskAdjustedEdge: 50,
  confluence: 50, sizeHintPct: 2, action: "WATCH", style: "scalp",
  headline: "t", rankReason: "t",
  factors: { momentum: 50, flow: 50, liquidity: 50, novelty: 40, risk: 40, chaseRisk: 40 },
  patterns: [], onchain: null, micro: null, blindspot: null, quant: null, council: null, dossier: null,
};
const soonish = scoreHunt(base, { stage: s0 });
assert(soonish.urgency !== "SOON", "S0 never leaves SOON urgency, got " + soonish.urgency);

// Autosize refuses veto even with hot tape
const hot = {
  ...base,
  action: "ENTER",
  sizeHintPct: 5,
  urgency: "NOW",
  onchain: {
    mint: base.mint, decimals: 9, supplyUi: 1e9, mintAuthority: "x", freezeAuthority: null,
    mintRenounced: false, freezeRenounced: true, top10Pct: 40, top1Pct: 10,
    holderAccountsSampled: 5, lpInTopHolders: false, safetyScore: 20,
    flags: ["mint_authority_live"], veto: true, summary: "bad", source: "rpc",
  },
  micro: {
    poolCount: 1, totalLiquidityUsd: 30_000, primaryLiquidityUsd: 30_000,
    liquiditySharePrimary: 1, dexIds: ["raydium"], impact01SolPct: 1,
    impact1SolPct: 2, execQuality: 70, flags: [], summary: "ok", pairAddresses: [],
  },
};
assert(autoSizeSol(hot, { equityUsd: 10 }).refused === true, "veto refuses size");

// Stage daily loss cap math sanity (mirror risk.ts)
const equityUsd = 10;
const solUsd = 140;
const stage = getBankrollStage(equityUsd);
const stageCapSol = (equityUsd * stage.dailyLossCapPct) / solUsd;
const policyMaxDaily = 1;
const dailyCapSol = Math.min(Math.abs(policyMaxDaily), Math.max(0.01, stageCapSol));
assert(dailyCapSol > 0 && dailyCapSol < 0.1, "S0 daily cap tiny got " + dailyCapSol);

console.log("ALL_RISK_OK");
`,
  ],
  { cwd: "/home/samuel/Desktop/Crab", encoding: "utf8" },
);
process.stdout.write(r.stdout || "");
process.stderr.write(r.stderr || "");
process.exit(r.status || 0);
