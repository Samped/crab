#!/usr/bin/env node
/**
 * Pure unit checks for bankroll / hunter / autosize / vault discriminators.
 * Run: node scripts/test-unit.mjs
 */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

// Load compiled TS via tsx if available, else dynamic import from source via next build paths.
// Prefer running through node with ts-node/register — use inline reimplementation of pure fns
// by importing from dist is hard. Use child process with npx tsx.

const require = createRequire(import.meta.url);

let failed = 0;
function assert(cond, msg) {
  if (!cond) {
    console.error("✗", msg);
    failed++;
  } else {
    console.log("✓", msg);
  }
}

// ——— vault discriminators stable ———
function disc(name) {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}
assert(disc("initialize").length === 8, "initialize disc 8 bytes");
assert(disc("deposit").length === 8, "deposit disc 8 bytes");
assert(
  Buffer.compare(disc("initialize"), disc("deposit")) !== 0,
  "initialize ≠ deposit disc",
);

// ——— bankroll via tsx ———
async function main() {
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(
    "npx",
    [
      "--yes",
      "tsx",
      "-e",
      `
import { getBankrollStage, urgencyAllowed, stageProgress, DEFAULT_BANKROLL_USD } from "./src/lib/research/bankroll.ts";
import { autoSizeSol } from "./src/lib/research/autosize.ts";
import { scoreHunt } from "./src/lib/research/hunter.ts";
import { vaultDisc } from "./src/lib/vault/client.ts";
import { vaultPda, CRAB_VAULT_PROGRAM_ID } from "./src/lib/vault/program.ts";
import { PublicKey } from "@solana/web3.js";

function assert(c, m) { if (!c) { console.error("FAIL", m); process.exit(1); } console.log("OK", m); }

assert(DEFAULT_BANKROLL_USD === 10, "default bankroll 10");
assert(getBankrollStage(10).id === "S0", "10 → S0");
assert(getBankrollStage(50).id === "S1", "50 → S1");
assert(getBankrollStage(200).id === "S2", "200 → S2");
assert(getBankrollStage(1000).id === "S3", "1000 → S3");
assert(getBankrollStage(4000).id === "S4", "4000 → S4");
assert(getBankrollStage(-1).id === "S0", "negative → S0");

const s0 = getBankrollStage(10);
assert(urgencyAllowed(s0, "NOW") === true, "S0 allows NOW");
assert(urgencyAllowed(s0, "SOON") === false, "S0 blocks SOON");
assert(urgencyAllowed(s0, "LATER") === false, "S0 blocks LATER");
const s2 = getBankrollStage(250);
assert(urgencyAllowed(s2, "NOW") === true, "S2 allows NOW");
assert(urgencyAllowed(s2, "SOON") === true, "S2 allows SOON");
assert(urgencyAllowed(s2, "LATER") === false, "S2 blocks LATER");

const p = stageProgress(25, s0);
assert(p > 0 && p < 1, "S0 progress mid");

const base = {
  mint: "So11111111111111111111111111111111111111112",
  symbol: "TEST",
  name: "Test",
  priceUsd: 0.01,
  change5m: 5,
  change1h: 8,
  change6h: null,
  change24h: 20,
  liquidityUsd: 40_000,
  ageHours: 12,
  volume1h: 20_000,
  volume24h: 100_000,
  buySell5m: 0.65,
  buySell1h: 0.6,
  volToLiq1h: 0.5,
  marketCapUsd: 100_000,
  fdvUsd: null,
  pairAddress: null,
  dexId: "raydium",
  ageHours: 12,
  profitScore: 70,
  confidence: 65,
  riskAdjustedEdge: 60,
  confluence: 55,
  sizeHintPct: 3,
  action: "ENTER",
  style: "scalp",
  headline: "test",
  rankReason: "test",
  factors: { momentum: 70, flow: 65, liquidity: 60, novelty: 40, risk: 30 },
  patterns: ["MOMENTUM_IGNITION"],
  onchain: {
    mint: "So11111111111111111111111111111111111111112",
    decimals: 9, supplyUi: 1e9, mintAuthority: null, freezeAuthority: null,
    mintRenounced: true, freezeRenounced: true, top10Pct: 20, top1Pct: 5,
    holderAccountsSampled: 10, lpInTopHolders: true, safetyScore: 80,
    flags: [], veto: false, summary: "ok", source: "rpc",
  },
  micro: {
    poolCount: 2, totalLiquidityUsd: 40_000, primaryLiquidityUsd: 30_000,
    liquiditySharePrimary: 0.75, dexIds: ["raydium"], impact01SolPct: 0.5,
    impact1SolPct: 2, execQuality: 70, flags: [], summary: "ok", pairAddresses: [],
  },
  blindspot: null, quant: null, council: null, dossier: null,
};

const sized = autoSizeSol(base, { equityUsd: 10, solUsd: 140, riskBudgetSol: 0.2 });
assert(!sized.refused && sized.sol > 0, "autosize S0 produces size " + sized.sol);
assert(sized.sol <= 0.08, "S0 abs cap 0.08 got " + sized.sol);

const refused = autoSizeSol(
  { ...base, micro: { ...base.micro, impact1SolPct: 50 } },
  { equityUsd: 10, solUsd: 140 },
);
assert(refused.refused === true, "high impact refused");

const vetoed = autoSizeSol(
  { ...base, onchain: { ...base.onchain, veto: true } },
  { equityUsd: 10 },
);
assert(vetoed.refused === true, "onchain veto refused");

const hunt = scoreHunt(base, { stage: s0 });
assert(typeof hunt.huntScore === "number", "hunt score number");
assert(["NOW","SOON","LATER"].includes(hunt.urgency), "urgency enum");

const [pda] = vaultPda(new PublicKey("6EfswZP5Kgja1Ssw2LdPRP7a35AVLkHW6zdVwcu9eiUE"));
assert(pda.toBase58().length > 30, "vault pda");
assert(CRAB_VAULT_PROGRAM_ID.toBase58().startsWith("DV7"), "program id");
assert(vaultDisc("withdraw").length === 8, "withdraw disc");

console.log("ALL_UNIT_OK");
`,
    ],
    { cwd: "/home/samuel/Desktop/Crab", encoding: "utf8" },
  );
  process.stdout.write(r.stdout || "");
  process.stderr.write(r.stderr || "");
  if (r.status !== 0) process.exit(r.status || 1);
  if (failed) process.exit(1);
}

main();
