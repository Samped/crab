#!/usr/bin/env node
/**
 * Build + deploy crab-vault to the configured Solana cluster.
 * Requires: rustc, solana CLI, cargo-build-sbf (solana-install), funded deployer key.
 *
 *   SOLANA_URL=https://api.devnet.solana.com npm run vault:deploy
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const cluster = process.env.SOLANA_URL || "https://api.devnet.solana.com";
const keypath =
  process.env.SOLANA_KEYPAIR || join(homedir(), ".config/solana/id.json");

function run(cmd, args, opts = {}) {
  console.log("$", cmd, args.join(" "));
  const r = spawnSync(cmd, args, { stdio: "inherit", cwd: root, ...opts });
  if (r.status !== 0) process.exit(r.status || 1);
}

function has(bin) {
  const r = spawnSync("which", [bin], { encoding: "utf8" });
  return r.status === 0;
}

if (!has("solana")) {
  console.error(
    "solana CLI missing. Install: https://docs.solana.com/cli/install-solana-cli-tools",
  );
  console.error(
    "Program source is ready at programs/crab-vault — install tooling then re-run.",
  );
  process.exit(1);
}

run("solana", ["config", "set", "--url", cluster]);
if (!existsSync(keypath)) {
  mkdirSync(join(homedir(), ".config/solana"), { recursive: true });
  run("solana-keygen", ["new", "--no-bip39-passphrase", "-o", keypath, "--force"]);
}

run("solana", ["balance"]);

const soDir = join(root, "target/deploy");
mkdirSync(soDir, { recursive: true });

if (has("anchor")) {
  run("anchor", ["build"]);
  run("anchor", ["deploy", "--provider.cluster", cluster]);
} else if (has("cargo-build-sbf") || has("cargo")) {
  run("cargo", ["build-sbf"], {
    cwd: join(root, "programs/crab-vault"),
    env: { ...process.env },
  });
  const so = join(soDir, "crab_vault.so");
  // cargo-build-sbf usually writes to target/deploy at workspace — try common paths
  const candidates = [
    so,
    join(root, "programs/crab-vault/target/deploy/crab_vault.so"),
    join(root, "target/sbpf-solana-solana/release/crab_vault.so"),
  ];
  const built = candidates.find((p) => existsSync(p));
  if (!built) {
    console.error("Built .so not found — install Anchor (`avm install 0.30.1`) and retry.");
    process.exit(1);
  }
  const kpOut = join(soDir, "crab_vault-keypair.json");
  if (!existsSync(kpOut)) {
    run("solana-keygen", ["new", "--no-bip39-passphrase", "-o", kpOut, "--force"]);
  }
  run("solana", ["program", "deploy", built, "--program-id", kpOut]);
} else {
  console.error("Need `anchor` or `cargo-build-sbf` to compile the vault.");
  process.exit(1);
}

// Persist program id into .env.local if we can read keypair pubkey
try {
  const kpFile = join(soDir, "crab_vault-keypair.json");
  if (existsSync(kpFile)) {
    const r = spawnSync("solana-keygen", ["pubkey", kpFile], {
      encoding: "utf8",
    });
    const pid = (r.stdout || "").trim();
    if (pid) {
      const envPath = join(root, ".env.local");
      let env = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
      if (/NEXT_PUBLIC_CRAB_VAULT_PROGRAM_ID=/.test(env)) {
        env = env.replace(
          /NEXT_PUBLIC_CRAB_VAULT_PROGRAM_ID=.*/g,
          `NEXT_PUBLIC_CRAB_VAULT_PROGRAM_ID=${pid}`,
        );
      } else {
        env += `\nNEXT_PUBLIC_CRAB_VAULT_PROGRAM_ID=${pid}\n`;
      }
      writeFileSync(envPath, env);
      console.log("Wrote NEXT_PUBLIC_CRAB_VAULT_PROGRAM_ID=", pid);
    }
  }
} catch (e) {
  console.warn("Could not write program id to .env.local", e);
}

console.log("Vault deploy finished.");
