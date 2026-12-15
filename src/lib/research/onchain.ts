import { Connection, PublicKey } from "@solana/web3.js";
import { getMint, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { clamp } from "./math";

export type OnchainSafety = {
  mint: string;
  decimals: number | null;
  supplyUi: number | null;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  mintRenounced: boolean;
  freezeRenounced: boolean;
  top10Pct: number | null;
  top1Pct: number | null;
  holderAccountsSampled: number;
  lpInTopHolders: boolean;
  /** 0–100 safer is higher */
  safetyScore: number;
  /** Hard risk flags */
  flags: string[];
  veto: boolean;
  summary: string;
  source: "rpc" | "unavailable";
};

const cache = new Map<string, { at: number; value: OnchainSafety }>();
const TTL = 90_000;

function rpc(): Connection {
  const url =
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ||
    "https://api.mainnet-beta.solana.com";
  return new Connection(url, "confirmed");
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<null>((resolve) => {
        t = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    if (t) clearTimeout(t);
  }
}

/**
 * Live Solana mint + holder concentration — the layer Dex heat boards skip.
 */
export async function analyzeOnchainSafety(
  mint: string,
  poolAddresses: string[] = [],
): Promise<OnchainSafety> {
  const hit = cache.get(mint);
  if (hit && Date.now() - hit.at < TTL) return hit.value;

  const unavailable = (): OnchainSafety => ({
    mint,
    decimals: null,
    supplyUi: null,
    mintAuthority: null,
    freezeAuthority: null,
    mintRenounced: false,
    freezeRenounced: false,
    top10Pct: null,
    top1Pct: null,
    holderAccountsSampled: 0,
    lpInTopHolders: false,
    safetyScore: 40,
    flags: ["onchain_unavailable"],
    veto: false,
    summary: "On-chain probe unavailable — do not trust desk scores alone.",
    source: "unavailable",
  });

  try {
    const connection = rpc();
    const pk = new PublicKey(mint);
    const poolSet = new Set(poolAddresses.map((a) => a.toLowerCase()));

    let mintInfo = await withTimeout(getMint(connection, pk, "confirmed", TOKEN_PROGRAM_ID), 4500);
    if (!mintInfo) {
      mintInfo = await withTimeout(
        getMint(connection, pk, "confirmed", TOKEN_2022_PROGRAM_ID),
        4500,
      );
    }
    if (!mintInfo) {
      const u = unavailable();
      cache.set(mint, { at: Date.now(), value: u });
      return u;
    }

    const mintAuthority = mintInfo.mintAuthority?.toBase58() ?? null;
    const freezeAuthority = mintInfo.freezeAuthority?.toBase58() ?? null;
    const mintRenounced = !mintAuthority;
    const freezeRenounced = !freezeAuthority;
    const supplyUi = Number(mintInfo.supply) / 10 ** mintInfo.decimals;

    const largest = await withTimeout(
      connection.getTokenLargestAccounts(pk),
      4500,
    );
    const accounts = (largest?.value || []).filter(
      (a) => (a.uiAmount || 0) > 0,
    );
    let topAmt = 0;
    let top1 = 0;
    let lpInTopHolders = false;
    // Use full largest set (up to 20) for holder sample + top10 concentration
    const topN = accounts.slice(0, 10);
    for (let i = 0; i < topN.length; i++) {
      const a = topN[i]!;
      const ui = a.uiAmount || 0;
      const addr = a.address.toBase58().toLowerCase();
      if (poolSet.has(addr)) lpInTopHolders = true;
      topAmt += ui;
      if (i === 0) top1 = ui;
    }

    // Resolve owners for top accounts to match pool vaults better
    if (accounts.length && poolSet.size) {
      const infos = await withTimeout(
        connection.getMultipleAccountsInfo(
          accounts.slice(0, 8).map((a) => a.address),
        ),
        4000,
      );
      // Even without full parse, pair addresses sometimes appear as token accounts
      void infos;
      for (const a of accounts.slice(0, 10)) {
        if (poolSet.has(a.address.toBase58().toLowerCase())) {
          lpInTopHolders = true;
        }
      }
    }

    const top10Pct =
      supplyUi > 0 ? clamp((topAmt / supplyUi) * 100, 0, 100) : null;
    const top1Pct =
      supplyUi > 0 ? clamp((top1 / supplyUi) * 100, 0, 100) : null;

    const flags: string[] = [];
    if (!mintRenounced) flags.push("mint_authority_live");
    if (!freezeRenounced) flags.push("freeze_authority_live");
    if (top10Pct != null && top10Pct >= 55) flags.push("holder_concentration");
    if (top1Pct != null && top1Pct >= 25) flags.push("whale_dominance");
    if (!lpInTopHolders && poolAddresses.length) {
      flags.push("lp_not_in_top_holders");
    }

    let safetyScore = 55;
    if (mintRenounced) safetyScore += 18;
    else safetyScore -= 22;
    if (freezeRenounced) safetyScore += 12;
    else safetyScore -= 14;
    if (top10Pct != null) {
      if (top10Pct < 35) safetyScore += 12;
      else if (top10Pct < 50) safetyScore += 4;
      else if (top10Pct >= 70) safetyScore -= 22;
      else safetyScore -= 10;
    }
    if (top1Pct != null && top1Pct >= 30) safetyScore -= 15;
    if (lpInTopHolders) safetyScore += 6;
    safetyScore = clamp(safetyScore);

    // Hard contract veto: live mint+freeze, whale dominance, or mint+concentration
    const veto =
      (!mintRenounced && !freezeRenounced) ||
      (!mintRenounced && (top10Pct ?? 0) >= 55) ||
      (top1Pct != null && top1Pct >= 35) ||
      (!mintRenounced && (top10Pct ?? 0) >= 60) ||
      (!mintRenounced && !freezeRenounced && (top10Pct ?? 0) >= 50);

    const summary = [
      mintRenounced ? "Mint renounced" : "MINT AUTHORITY LIVE",
      freezeRenounced ? "freeze renounced" : "FREEZE LIVE",
      top10Pct != null ? `top10 ${top10Pct.toFixed(0)}%` : "top10 n/a",
      top1Pct != null ? `top1 ${top1Pct.toFixed(0)}%` : null,
      lpInTopHolders ? "LP seen in holders" : null,
      veto ? "HARD VETO" : null,
    ]
      .filter(Boolean)
      .join(" · ");

    const value: OnchainSafety = {
      mint,
      decimals: mintInfo.decimals,
      supplyUi,
      mintAuthority,
      freezeAuthority,
      mintRenounced,
      freezeRenounced,
      top10Pct: top10Pct != null ? Math.round(top10Pct * 10) / 10 : null,
      top1Pct: top1Pct != null ? Math.round(top1Pct * 10) / 10 : null,
      holderAccountsSampled: accounts.length,
      lpInTopHolders,
      safetyScore: Math.round(safetyScore),
      flags,
      veto,
      summary,
      source: "rpc",
    };
    cache.set(mint, { at: Date.now(), value });
    return value;
  } catch {
    const u = unavailable();
    cache.set(mint, { at: Date.now(), value: u });
    return u;
  }
}
