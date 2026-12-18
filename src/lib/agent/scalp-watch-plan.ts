export type ScalpTakeProfit = {
  priceUsd: number;
  /** Percent of the remaining position to sell when this price prints. */
  sellPct: number;
};

export type ScalpWatch = {
  id: string;
  query: string;
  mint: string;
  symbol: string;
  name: string;
  buyPriceUsd: number;
  sizeSol: number;
  watchHours: number;
  armedAt: string;
  expiresAt: string;
  stopLossPct: number;
  takeProfits: ScalpTakeProfit[];
  hits: number[];
  status: "watching" | "live" | "done" | "expired" | "stopped" | "failed";
  note?: string;
};

export function parseScalpWatches(raw: string | null | undefined): ScalpWatch[] {
  if (!raw) return [];
  try {
    const rows = JSON.parse(raw) as ScalpWatch[];
    if (!Array.isArray(rows)) return [];
    return rows.filter((row) => row && row.mint && row.id);
  } catch {
    return [];
  }
}
