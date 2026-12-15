/** Canonical Solana bluechips — Dex search for these symbols is full of fakes. */

export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
export const USD1_MINT = "USD1ttGY1N17NEEHLmELoaybfttWSYcqeM9XdGE6ckx";

export const STABLE_MINTS = new Set([USDC_MINT, USDT_MINT, USD1_MINT]);

const CANONICAL: Record<string, string> = {
  SOL: WSOL_MINT,
  WSOL: WSOL_MINT,
  USDC: USDC_MINT,
  USDT: USDT_MINT,
};

export function canonicalMintForSymbol(symbol: string | undefined | null): string | null {
  if (!symbol) return null;
  return CANONICAL[symbol.trim().toUpperCase()] ?? null;
}

/** Drop SOL/USDC/USDT impersonators that aren't the real mint. */
export function isBluechipImpersonator(
  symbol: string | undefined | null,
  mint: string | undefined | null,
  name?: string | undefined | null,
): boolean {
  if (!mint) return false;
  const sym = (symbol || "").trim().toUpperCase();
  const nm = (name || "").trim().toUpperCase();

  const canonical = canonicalMintForSymbol(sym);
  if (canonical && mint !== canonical) return true;

  // Name cosplay: "Solana" / "Wrapped SOL" that isn't WSOL
  if (
    mint !== WSOL_MINT &&
    (nm === "SOLANA" ||
      nm === "WRAPPED SOL" ||
      nm === "WRAPPED SOLANA" ||
      /^SOLANA\b/.test(nm))
  ) {
    return true;
  }
  if (mint !== USDC_MINT && (sym === "USDC" || nm === "USD COIN")) return true;
  if (mint !== USDT_MINT && (sym === "USDT" || nm.includes("TETHER"))) return true;

  return false;
}

/**
 * Fake “SOL” pools often set liquidity ≈ market cap (wash / spoof depth).
 * Real WSOL/USDC majors never look like that at the pair level.
 */
export function looksLikeSpoofDepth(args: {
  liquidityUsd: number | null | undefined;
  marketCap: number | null | undefined;
}): boolean {
  const liq = args.liquidityUsd;
  const mc = args.marketCap;
  if (liq == null || mc == null || !(liq > 0) || !(mc > 0)) return false;
  if (mc < 50_000_000) return false;
  const ratio = liq / mc;
  return ratio > 0.97 && ratio < 1.03;
}
