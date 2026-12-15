import { Keypair, PublicKey } from "@solana/web3.js";
import {
  agentPullFromVault,
  agentReturnToVault,
  fetchVaultState,
  isVaultConfigured,
  type VaultState,
} from "./client";
import { vaultPda } from "./program";

export type VaultGate =
  | { ok: true; state: VaultState; vault: string }
  | { ok: false; reason: string };

/**
 * On-chain gate before a new risk entry. Does not replace desk policy —
 * it hard-stops when the vault forbids pulls.
 */
export async function checkVaultAllowsEntry(
  owner: PublicKey,
): Promise<VaultGate> {
  if (!isVaultConfigured()) {
    return { ok: false, reason: "vault program not configured" };
  }
  const [vault] = vaultPda(owner);
  const state = await fetchVaultState(owner);
  if (!state) {
    return { ok: false, reason: "vault account missing — initialize/migrate" };
  }
  if (state.paused) {
    return { ok: false, reason: "vault paused on-chain" };
  }
  if (state.haltEntries) {
    return { ok: false, reason: "vault halt_entries — new pulls blocked" };
  }
  if (state.maxLamportsPerDay === BigInt(0)) {
    return {
      ok: false,
      reason: "vault not migrated to v2 limits — run migrate_v2",
    };
  }
  if (state.pullCountToday >= state.maxPullsPerDay) {
    return { ok: false, reason: "on-chain daily pull count exhausted" };
  }
  if (state.outstandingLamports >= state.maxOutstandingLamports) {
    return { ok: false, reason: "on-chain outstanding pull cap full" };
  }
  return { ok: true, state, vault: vault.toBase58() };
}

/** Pull trade size from vault into session wallet (enforced on-chain). */
export async function fundSessionFromVault(args: {
  owner: PublicKey;
  agentAuthority: Keypair;
  agentWallet: PublicKey;
  lamports: bigint;
}): Promise<{ signature: string }> {
  const gate = await checkVaultAllowsEntry(args.owner);
  if (!gate.ok) throw new Error(gate.reason);
  if (args.lamports > gate.state.maxLamportsPerPull) {
    throw new Error(
      `pull ${args.lamports} exceeds on-chain max_per_pull ${gate.state.maxLamportsPerPull}`,
    );
  }
  const remainingDay =
    gate.state.maxLamportsPerDay - gate.state.daySpentLamports;
  if (args.lamports > remainingDay) {
    throw new Error(
      `pull exceeds on-chain daily remaining ${remainingDay.toString()}`,
    );
  }
  const remainingOut =
    gate.state.maxOutstandingLamports - gate.state.outstandingLamports;
  if (args.lamports > remainingOut) {
    throw new Error(
      `pull exceeds on-chain outstanding room ${remainingOut.toString()}`,
    );
  }
  const signature = await agentPullFromVault({
    agentAuthority: args.agentAuthority,
    owner: args.owner,
    agentWallet: args.agentWallet,
    lamports: args.lamports,
  });
  return { signature };
}

/** Return unused SOL to vault after a trade / dry cancel. */
export async function settleSessionToVault(args: {
  owner: PublicKey;
  agentAuthority: Keypair;
  agentWallet: Keypair;
  lamports: bigint;
}): Promise<string> {
  return agentReturnToVault(args);
}

/**
 * Map desk scalp aggression → suggested on-chain limits (lamports).
 * Owner must still sign set_limits / migrate.
 */
export function suggestedLimitsFromScalp(args: {
  maxPositionSol: number;
  maxConcurrent: number;
  sizeAggression: number;
}): {
  maxLamportsPerPull: bigint;
  maxLamportsPerDay: bigint;
  maxOutstandingLamports: bigint;
  maxPullsPerDay: number;
} {
  const per =
    Math.max(0.01, args.maxPositionSol * Math.max(0.5, args.sizeAggression)) *
    1e9;
  const concurrent = Math.max(1, Math.min(10, args.maxConcurrent || 2));
  return {
    maxLamportsPerPull: BigInt(Math.floor(per)),
    maxLamportsPerDay: BigInt(Math.floor(per * concurrent * 8)),
    maxOutstandingLamports: BigInt(Math.floor(per * concurrent)),
    maxPullsPerDay: Math.max(3, concurrent * 12),
  };
}
