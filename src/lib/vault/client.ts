import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { createHash } from "node:crypto";
import { CRAB_VAULT_PROGRAM_ID, vaultPda } from "./program";

/** Anchor 8-byte discriminators (sha256("global:<name>")[0..8]) */
export function vaultDisc(name: string): Buffer {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}

export type VaultState = {
  owner: PublicKey;
  agentAuthority: PublicKey;
  bump: number;
  maxLamportsPerPull: bigint;
  totalDeposited: bigint;
  totalWithdrawn: bigint;
  paused: boolean;
  maxLamportsPerDay: bigint;
  maxOutstandingLamports: bigint;
  daySpentLamports: bigint;
  dayIndex: number;
  outstandingLamports: bigint;
  haltEntries: boolean;
  maxPullsPerDay: number;
  pullCountToday: number;
};

export function conn() {
  return new Connection(
    process.env.CRAB_VAULT_RPC_URL ||
      process.env.SOLANA_URL ||
      "https://api.devnet.solana.com",
    "confirmed",
  );
}

export function isVaultConfigured(): boolean {
  const id = process.env.NEXT_PUBLIC_CRAB_VAULT_PROGRAM_ID;
  return Boolean(id && id.length >= 32);
}

async function send(
  ix: TransactionInstruction,
  signers: Keypair[],
): Promise<string> {
  return sendAndConfirmTransaction(conn(), new Transaction().add(ix), signers);
}

function ownerKeys(owner: PublicKey, vault: PublicKey) {
  return [
    { pubkey: owner, isSigner: true, isWritable: false },
    { pubkey: vault, isSigner: false, isWritable: true },
  ];
}

/** Decode on-chain vault account (v2 layout; v1 prefix-compatible). */
export function decodeVaultState(data: Buffer): VaultState {
  let o = 8; // skip discriminator
  const owner = new PublicKey(data.subarray(o, o + 32));
  o += 32;
  const agentAuthority = new PublicKey(data.subarray(o, o + 32));
  o += 32;
  const bump = data.readUInt8(o);
  o += 1;
  const maxLamportsPerPull = data.readBigUInt64LE(o);
  o += 8;
  const totalDeposited = data.readBigUInt64LE(o);
  o += 8;
  const totalWithdrawn = data.readBigUInt64LE(o);
  o += 8;
  const paused = data.readUInt8(o) !== 0;
  o += 1;

  // v2 fields (zeros if not migrated)
  const maxLamportsPerDay =
    data.length >= o + 8 ? data.readBigUInt64LE(o) : BigInt(0);
  o += 8;
  const maxOutstandingLamports =
    data.length >= o + 8 ? data.readBigUInt64LE(o) : BigInt(0);
  o += 8;
  const daySpentLamports =
    data.length >= o + 8 ? data.readBigUInt64LE(o) : BigInt(0);
  o += 8;
  const dayIndex = data.length >= o + 4 ? data.readUInt32LE(o) : 0;
  o += 4;
  const outstandingLamports =
    data.length >= o + 8 ? data.readBigUInt64LE(o) : BigInt(0);
  o += 8;
  const haltEntries = data.length >= o + 1 ? data.readUInt8(o) !== 0 : false;
  o += 1;
  const maxPullsPerDay = data.length >= o + 4 ? data.readUInt32LE(o) : 0;
  o += 4;
  const pullCountToday = data.length >= o + 4 ? data.readUInt32LE(o) : 0;

  return {
    owner,
    agentAuthority,
    bump,
    maxLamportsPerPull,
    totalDeposited,
    totalWithdrawn,
    paused,
    maxLamportsPerDay,
    maxOutstandingLamports,
    daySpentLamports,
    dayIndex,
    outstandingLamports,
    haltEntries,
    maxPullsPerDay,
    pullCountToday,
  };
}

export async function fetchVaultState(
  owner: PublicKey,
): Promise<VaultState | null> {
  const [vault] = vaultPda(owner);
  const info = await conn().getAccountInfo(vault);
  if (!info) return null;
  return decodeVaultState(Buffer.from(info.data));
}

export async function initializeVault(args: {
  owner: Keypair;
  agentAuthority: PublicKey;
  maxLamportsPerPull: bigint;
  maxLamportsPerDay: bigint;
  maxOutstandingLamports: bigint;
  maxPullsPerDay: number;
}): Promise<{ vault: string; signature: string }> {
  const [vault] = vaultPda(args.owner.publicKey);
  const data = Buffer.alloc(8 + 8 + 8 + 8 + 4);
  vaultDisc("initialize").copy(data, 0);
  data.writeBigUInt64LE(args.maxLamportsPerPull, 8);
  data.writeBigUInt64LE(args.maxLamportsPerDay, 16);
  data.writeBigUInt64LE(args.maxOutstandingLamports, 24);
  data.writeUInt32LE(args.maxPullsPerDay, 32);

  const signature = await send(
    new TransactionInstruction({
      programId: CRAB_VAULT_PROGRAM_ID,
      keys: [
        { pubkey: args.owner.publicKey, isSigner: true, isWritable: true },
        { pubkey: args.agentAuthority, isSigner: false, isWritable: false },
        { pubkey: vault, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    }),
    [args.owner],
  );
  return { vault: vault.toBase58(), signature };
}

export async function migrateVaultV2(args: {
  owner: Keypair;
  maxLamportsPerDay: bigint;
  maxOutstandingLamports: bigint;
  maxPullsPerDay: number;
}): Promise<string> {
  const [vault] = vaultPda(args.owner.publicKey);
  const data = Buffer.alloc(8 + 8 + 8 + 4);
  vaultDisc("migrate_v2").copy(data, 0);
  data.writeBigUInt64LE(args.maxLamportsPerDay, 8);
  data.writeBigUInt64LE(args.maxOutstandingLamports, 16);
  data.writeUInt32LE(args.maxPullsPerDay, 24);

  return send(
    new TransactionInstruction({
      programId: CRAB_VAULT_PROGRAM_ID,
      keys: [
        { pubkey: args.owner.publicKey, isSigner: true, isWritable: true },
        { pubkey: vault, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    }),
    [args.owner],
  );
}

export async function depositToVault(args: {
  payer: Keypair;
  owner: PublicKey;
  lamports: bigint;
}): Promise<string> {
  const [vault] = vaultPda(args.owner);
  const data = Buffer.alloc(16);
  vaultDisc("deposit").copy(data, 0);
  data.writeBigUInt64LE(args.lamports, 8);

  return send(
    new TransactionInstruction({
      programId: CRAB_VAULT_PROGRAM_ID,
      keys: [
        { pubkey: args.payer.publicKey, isSigner: true, isWritable: true },
        { pubkey: vault, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    }),
    [args.payer],
  );
}

export async function withdrawFromVault(args: {
  owner: Keypair;
  lamports: bigint;
}): Promise<string> {
  const [vault] = vaultPda(args.owner.publicKey);
  const data = Buffer.alloc(16);
  vaultDisc("withdraw").copy(data, 0);
  data.writeBigUInt64LE(args.lamports, 8);

  return send(
    new TransactionInstruction({
      programId: CRAB_VAULT_PROGRAM_ID,
      keys: [
        { pubkey: args.owner.publicKey, isSigner: true, isWritable: true },
        { pubkey: vault, isSigner: false, isWritable: true },
      ],
      data,
    }),
    [args.owner],
  );
}

export async function agentPullFromVault(args: {
  agentAuthority: Keypair;
  owner: PublicKey;
  agentWallet: PublicKey;
  lamports: bigint;
}): Promise<string> {
  const [vault] = vaultPda(args.owner);
  const data = Buffer.alloc(16);
  vaultDisc("agent_pull").copy(data, 0);
  data.writeBigUInt64LE(args.lamports, 8);

  return send(
    new TransactionInstruction({
      programId: CRAB_VAULT_PROGRAM_ID,
      keys: [
        {
          pubkey: args.agentAuthority.publicKey,
          isSigner: true,
          isWritable: false,
        },
        { pubkey: args.agentWallet, isSigner: false, isWritable: true },
        { pubkey: vault, isSigner: false, isWritable: true },
      ],
      data,
    }),
    [args.agentAuthority],
  );
}

export async function agentReturnToVault(args: {
  agentAuthority: Keypair;
  agentWallet: Keypair;
  owner: PublicKey;
  lamports: bigint;
}): Promise<string> {
  const [vault] = vaultPda(args.owner);
  const data = Buffer.alloc(16);
  vaultDisc("agent_return").copy(data, 0);
  data.writeBigUInt64LE(args.lamports, 8);

  const signers =
    args.agentAuthority.publicKey.equals(args.agentWallet.publicKey)
      ? [args.agentWallet]
      : [args.agentAuthority, args.agentWallet];

  return send(
    new TransactionInstruction({
      programId: CRAB_VAULT_PROGRAM_ID,
      keys: [
        {
          pubkey: args.agentAuthority.publicKey,
          isSigner: true,
          isWritable: false,
        },
        {
          pubkey: args.agentWallet.publicKey,
          isSigner: true,
          isWritable: true,
        },
        { pubkey: vault, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    }),
    signers,
  );
}

export async function setVaultPaused(args: {
  owner: Keypair;
  paused: boolean;
}): Promise<string> {
  const [vault] = vaultPda(args.owner.publicKey);
  const data = Buffer.alloc(9);
  vaultDisc("set_paused").copy(data, 0);
  data.writeUInt8(args.paused ? 1 : 0, 8);

  return send(
    new TransactionInstruction({
      programId: CRAB_VAULT_PROGRAM_ID,
      keys: ownerKeys(args.owner.publicKey, vault),
      data,
    }),
    [args.owner],
  );
}

export async function setVaultHaltEntries(args: {
  owner: Keypair;
  halt: boolean;
}): Promise<string> {
  const [vault] = vaultPda(args.owner.publicKey);
  const data = Buffer.alloc(9);
  vaultDisc("set_halt_entries").copy(data, 0);
  data.writeUInt8(args.halt ? 1 : 0, 8);

  return send(
    new TransactionInstruction({
      programId: CRAB_VAULT_PROGRAM_ID,
      keys: ownerKeys(args.owner.publicKey, vault),
      data,
    }),
    [args.owner],
  );
}

export async function setVaultCap(args: {
  owner: Keypair;
  maxLamportsPerPull: bigint;
}): Promise<string> {
  const [vault] = vaultPda(args.owner.publicKey);
  const data = Buffer.alloc(16);
  vaultDisc("set_cap").copy(data, 0);
  data.writeBigUInt64LE(args.maxLamportsPerPull, 8);

  return send(
    new TransactionInstruction({
      programId: CRAB_VAULT_PROGRAM_ID,
      keys: ownerKeys(args.owner.publicKey, vault),
      data,
    }),
    [args.owner],
  );
}

export async function setVaultLimits(args: {
  owner: Keypair;
  maxLamportsPerPull: bigint;
  maxLamportsPerDay: bigint;
  maxOutstandingLamports: bigint;
  maxPullsPerDay: number;
}): Promise<string> {
  const [vault] = vaultPda(args.owner.publicKey);
  const data = Buffer.alloc(8 + 8 + 8 + 8 + 4);
  vaultDisc("set_limits").copy(data, 0);
  data.writeBigUInt64LE(args.maxLamportsPerPull, 8);
  data.writeBigUInt64LE(args.maxLamportsPerDay, 16);
  data.writeBigUInt64LE(args.maxOutstandingLamports, 24);
  data.writeUInt32LE(args.maxPullsPerDay, 32);

  return send(
    new TransactionInstruction({
      programId: CRAB_VAULT_PROGRAM_ID,
      keys: ownerKeys(args.owner.publicKey, vault),
      data,
    }),
    [args.owner],
  );
}

export async function setVaultAgent(args: {
  owner: Keypair;
  agent: PublicKey;
}): Promise<string> {
  const [vault] = vaultPda(args.owner.publicKey);
  const data = Buffer.alloc(40);
  vaultDisc("set_agent").copy(data, 0);
  args.agent.toBuffer().copy(data, 8);

  return send(
    new TransactionInstruction({
      programId: CRAB_VAULT_PROGRAM_ID,
      keys: ownerKeys(args.owner.publicKey, vault),
      data,
    }),
    [args.owner],
  );
}
