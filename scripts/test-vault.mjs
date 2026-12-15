#!/usr/bin/env node
/**
 * Live crab-vault v2 enforcement tests ondevnet.
 */
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_CRAB_VAULT_PROGRAM_ID ||
    "DV7c5f5QPeTUVw78BzGsXoC84rDKgjVb7gMDaKCEznjq",
);
const RPC =
  process.env.SOLANA_URL ||
  process.env.CRAB_VAULT_RPC_URL ||
  "https://api.devnet.solana.com";

function disc(name) {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}

function loadKeypair(path) {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

function vaultPda(owner) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), owner.toBuffer()],
    PROGRAM_ID,
  );
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`);
}

const results = [];
function ok(name, detail = "") {
  results.push({ name, pass: true, detail });
  console.log(`✓ ${name}${detail ? " — " + detail : ""}`);
}
function fail(name, err) {
  results.push({ name, pass: false, detail: String(err?.message || err) });
  console.error(`✗ ${name} — ${err?.message || err}`);
}

async function sendIx(conn, ix, signers, feePayer) {
  const tx = new Transaction().add(ix);
  if (feePayer) {
    tx.feePayer = feePayer.publicKey;
    const all = [feePayer, ...signers.filter((s) => !s.publicKey.equals(feePayer.publicKey))];
    return sendAndConfirmTransaction(conn, tx, all);
  }
  return sendAndConfirmTransaction(conn, tx, signers);
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const owner = loadKeypair(join(homedir(), ".config/solana/id.json"));
  const agent = Keypair.generate();
  const [vault] = vaultPda(owner.publicKey);

  // Use agent as both authority + wallet for return tests
  const agentWallet = agent;

  console.log("RPC", RPC);
  console.log("Program", PROGRAM_ID.toBase58());
  console.log("Owner", owner.publicKey.toBase58());
  console.log("Vault PDA", vault.toBase58());
  console.log("Agent", agent.publicKey.toBase58());

  const bal = await conn.getBalance(owner.publicKey);
  console.log("Owner balance", bal / LAMPORTS_PER_SOL, "SOL");
  assert(bal > 0.25 * LAMPORTS_PER_SOL, "need ≥0.25 SOL on deployer");

  await sendAndConfirmTransaction(
    conn,
    new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: owner.publicKey,
        toPubkey: agent.publicKey,
        lamports: 0.08 * LAMPORTS_PER_SOL,
      }),
    ),
    [owner],
  );
  ok("fund agent wallet");

  const maxPull = BigInt(50_000_000);
  const maxDay = BigInt(150_000_000);
  const maxOut = BigInt(80_000_000);
  const maxPulls = 20;

  const existing = await conn.getAccountInfo(vault);
  if (!existing) {
    const data = Buffer.alloc(8 + 8 + 8 + 8 + 4);
    disc("initialize").copy(data, 0);
    data.writeBigUInt64LE(maxPull, 8);
    data.writeBigUInt64LE(maxDay, 16);
    data.writeBigUInt64LE(maxOut, 24);
    data.writeUInt32LE(maxPulls, 32);
    const sig = await sendIx(
      conn,
      new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: owner.publicKey, isSigner: true, isWritable: true },
          { pubkey: agent.publicKey, isSigner: false, isWritable: false },
          { pubkey: vault, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data,
      }),
      [owner],
    );
    ok("initialize v2", sig);
  } else {
    // migrate → set agent → set limits → unpause / unhalt
    try {
      const data = Buffer.alloc(8 + 8 + 8 + 4);
      disc("migrate_v2").copy(data, 0);
      data.writeBigUInt64LE(maxDay, 8);
      data.writeBigUInt64LE(maxOut, 16);
      data.writeUInt32LE(maxPulls, 24);
      await sendIx(
        conn,
        new TransactionInstruction({
          programId: PROGRAM_ID,
          keys: [
            { pubkey: owner.publicKey, isSigner: true, isWritable: true },
            { pubkey: vault, isSigner: false, isWritable: true },
            {
              pubkey: SystemProgram.programId,
              isSigner: false,
              isWritable: false,
            },
          ],
          data,
        }),
        [owner],
      );
      ok("migrate_v2");
    } catch (e) {
      // already v2 size
      ok("migrate_v2 skipped/ok", String(e.message || e).slice(0, 60));
    }

    {
      const data = Buffer.alloc(40);
      disc("set_agent").copy(data, 0);
      agent.publicKey.toBuffer().copy(data, 8);
      await sendIx(
        conn,
        new TransactionInstruction({
          programId: PROGRAM_ID,
          keys: [
            { pubkey: owner.publicKey, isSigner: true, isWritable: false },
            { pubkey: vault, isSigner: false, isWritable: true },
          ],
          data,
        }),
        [owner],
      );
    }
    {
      const data = Buffer.alloc(8 + 8 + 8 + 8 + 4);
      disc("set_limits").copy(data, 0);
      data.writeBigUInt64LE(maxPull, 8);
      data.writeBigUInt64LE(maxDay, 16);
      data.writeBigUInt64LE(maxOut, 24);
      data.writeUInt32LE(maxPulls, 32);
      await sendIx(
        conn,
        new TransactionInstruction({
          programId: PROGRAM_ID,
          keys: [
            { pubkey: owner.publicKey, isSigner: true, isWritable: false },
            { pubkey: vault, isSigner: false, isWritable: true },
          ],
          data,
        }),
        [owner],
      );
    }
    for (const [name, flag] of [
      ["set_paused", 0],
      ["set_halt_entries", 0],
    ]) {
      const data = Buffer.alloc(9);
      disc(name).copy(data, 0);
      data.writeUInt8(flag, 8);
      await sendIx(
        conn,
        new TransactionInstruction({
          programId: PROGRAM_ID,
          keys: [
            { pubkey: owner.publicKey, isSigner: true, isWritable: false },
            { pubkey: vault, isSigner: false, isWritable: true },
          ],
          data,
        }),
        [owner],
      );
    }
    ok("rebind agent + limits + clear halt");
  }

  // deposit
  const beforeDeposit = await conn.getBalance(vault);
  const depositAmt = BigInt(120_000_000);
  {
    const data = Buffer.alloc(16);
    disc("deposit").copy(data, 0);
    data.writeBigUInt64LE(depositAmt, 8);
    await sendIx(
      conn,
      new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: owner.publicKey, isSigner: true, isWritable: true },
          { pubkey: vault, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data,
      }),
      [owner],
    );
    const after = await conn.getBalance(vault);
    assert(after === beforeDeposit + Number(depositAmt), "deposit bal");
    ok("deposit 0.12 SOL");
  }

  // agent_pull (owner pays fees so wallet credit is exact)
  const pullAmt = BigInt(20_000_000);
  const awBefore = await conn.getBalance(agentWallet.publicKey);
  {
    const data = Buffer.alloc(16);
    disc("agent_pull").copy(data, 0);
    data.writeBigUInt64LE(pullAmt, 8);
    await sendIx(
      conn,
      new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: agent.publicKey, isSigner: true, isWritable: false },
          { pubkey: agentWallet.publicKey, isSigner: false, isWritable: true },
          { pubkey: vault, isSigner: false, isWritable: true },
        ],
        data,
      }),
      [agent],
      owner,
    );
    const awAfter = await conn.getBalance(agentWallet.publicKey);
    assert(
      awAfter === awBefore + Number(pullAmt),
      `pull credit ${awAfter} != ${awBefore}+${pullAmt}`,
    );
    ok("agent_pull 0.02 SOL");
  }

  // over per-pull cap
  try {
    const data = Buffer.alloc(16);
    disc("agent_pull").copy(data, 0);
    data.writeBigUInt64LE(BigInt(60_000_000), 8);
    await sendIx(
      conn,
      new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: agent.publicKey, isSigner: true, isWritable: false },
          { pubkey: agentWallet.publicKey, isSigner: false, isWritable: true },
          { pubkey: vault, isSigner: false, isWritable: true },
        ],
        data,
      }),
      [agent],
    );
    fail("over-cap pull", new Error("expected failure"));
  } catch (e) {
    if (String(e.message || e).includes("expected failure")) fail("over-cap pull", e);
    else ok("over-cap pull rejected");
  }

  // halt_entries blocks pull
  {
    const data = Buffer.alloc(9);
    disc("set_halt_entries").copy(data, 0);
    data.writeUInt8(1, 8);
    await sendIx(
      conn,
      new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: owner.publicKey, isSigner: true, isWritable: false },
          { pubkey: vault, isSigner: false, isWritable: true },
        ],
        data,
      }),
      [owner],
    );
  }
  try {
    const data = Buffer.alloc(16);
    disc("agent_pull").copy(data, 0);
    data.writeBigUInt64LE(BigInt(1_000_000), 8);
    await sendIx(
      conn,
      new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: agent.publicKey, isSigner: true, isWritable: false },
          { pubkey: agentWallet.publicKey, isSigner: false, isWritable: true },
          { pubkey: vault, isSigner: false, isWritable: true },
        ],
        data,
      }),
      [agent],
    );
    fail("halted pull", new Error("expected failure"));
  } catch (e) {
    if (String(e.message || e).includes("expected failure")) fail("halted pull", e);
    else ok("halt_entries blocks pull");
  }
  {
    const data = Buffer.alloc(9);
    disc("set_halt_entries").copy(data, 0);
    data.writeUInt8(0, 8);
    await sendIx(
      conn,
      new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: owner.publicKey, isSigner: true, isWritable: false },
          { pubkey: vault, isSigner: false, isWritable: true },
        ],
        data,
      }),
      [owner],
    );
  }

  // agent_return settles outstanding
  const retAmt = BigInt(10_000_000);
  const vBefore = await conn.getBalance(vault);
  {
    const data = Buffer.alloc(16);
    disc("agent_return").copy(data, 0);
    data.writeBigUInt64LE(retAmt, 8);
    await sendIx(
      conn,
      new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: agent.publicKey, isSigner: true, isWritable: false },
          { pubkey: agentWallet.publicKey, isSigner: true, isWritable: true },
          { pubkey: vault, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data,
      }),
      [agent],
      owner,
    );
    const vAfter = await conn.getBalance(vault);
    assert(
      vAfter === vBefore + Number(retAmt),
      `return credited ${vAfter} != ${vBefore}+${retAmt}`,
    );
    ok("agent_return 0.01 SOL");
  }

  // wrong agent rejected
  try {
    const impostor = Keypair.generate();
    await sendAndConfirmTransaction(
      conn,
      new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: owner.publicKey,
          toPubkey: impostor.publicKey,
          lamports: 5_000_000,
        }),
      ),
      [owner],
    );
    const data = Buffer.alloc(16);
    disc("agent_pull").copy(data, 0);
    data.writeBigUInt64LE(BigInt(1_000_000), 8);
    await sendIx(
      conn,
      new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: impostor.publicKey, isSigner: true, isWritable: false },
          { pubkey: impostor.publicKey, isSigner: false, isWritable: true },
          { pubkey: vault, isSigner: false, isWritable: true },
        ],
        data,
      }),
      [impostor],
    );
    fail("auth reject", new Error("expected failure"));
  } catch (e) {
    if (String(e.message || e).includes("expected failure")) fail("auth reject", e);
    else ok("auth reject (wrong agent)");
  }

  // rent-safe withdraw
  try {
    const vBal = await conn.getBalance(vault);
    const rent = await conn.getMinimumBalanceForRentExemption(175);
    const tooMuch = BigInt(Math.max(0, vBal - 1000));
    if (Number(tooMuch) > vBal - rent) {
      const data = Buffer.alloc(16);
      disc("withdraw").copy(data, 0);
      data.writeBigUInt64LE(tooMuch, 8);
      await sendIx(
        conn,
        new TransactionInstruction({
          programId: PROGRAM_ID,
          keys: [
            { pubkey: owner.publicKey, isSigner: true, isWritable: true },
            { pubkey: vault, isSigner: false, isWritable: true },
          ],
          data,
        }),
        [owner],
      );
      fail("rent-safe", new Error("should have rejected"));
    } else {
      ok("rent-safe skipped");
    }
  } catch (e) {
    ok("rent-breaking withdraw rejected", String(e.message || e).slice(0, 70));
  }

  const failed = results.filter((r) => !r.pass);
  console.log("\n——— summary ———");
  console.log(`${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    for (const f of failed) console.error("FAIL", f.name, f.detail);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
