import {
  cgApiKey,
  cgFetch,
  fetchOnchainPools,
  gtFetch,
  pickStableQuotePool,
} from "@/lib/cg-client";
import { STABLE_MINTS } from "@/lib/solana/known-mints";

export type Candle = {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
};

/** TradingView-style intervals — real pool OHLCV only */
export type ChartTimeframe =
  | "1m"
  | "5m"
  | "15m"
  | "1h"
  | "4h"
  | "1d";

export const CHART_TIMEFRAMES: Array<{
  id: ChartTimeframe;
  label: string;
}> = [
  { id: "1m", label: "1m" },
  { id: "5m", label: "5m" },
  { id: "15m", label: "15m" },
  { id: "1h", label: "1H" },
  { id: "4h", label: "4H" },
  { id: "1d", label: "1D" },
];

type TfConfig = {
  timeframe: "minute" | "hour" | "day";
  aggregate: number;
  limit: number;
  ms: number;
};

const TF: Record<ChartTimeframe, TfConfig> = {
  "1m": { timeframe: "minute", aggregate: 1, limit: 180, ms: 60_000 },
  "5m": { timeframe: "minute", aggregate: 5, limit: 180, ms: 300_000 },
  "15m": { timeframe: "minute", aggregate: 15, limit: 180, ms: 900_000 },
  "1h": { timeframe: "hour", aggregate: 1, limit: 168, ms: 3_600_000 },
  "4h": { timeframe: "hour", aggregate: 4, limit: 180, ms: 14_400_000 },
  "1d": { timeframe: "day", aggregate: 1, limit: 120, ms: 86_400_000 },
};

type CacheEntry<T> = { at: number; value: T };
const poolCache = new Map<string, CacheEntry<string>>();
const candleCache = new Map<string, CacheEntry<Candle[]>>();
const POOL_TTL = 10 * 60_000;
const CANDLE_TTL = 45_000;

function normalizeOhlc(list: number[][]): Candle[] {
  const out: Candle[] = [];
  for (const row of list) {
    // [timestamp_sec, open, high, low, close, volume]
    const tSec = row[0];
    let o = row[1];
    let h = row[2];
    let l = row[3];
    let c = row[4];
    const v = row[5];
    if (!Number.isFinite(tSec) || ![o, h, l, c].every((x) => Number.isFinite(x))) {
      continue;
    }
    h = Math.max(h, o, c);
    l = Math.min(l, o, c);
    out.push({
      t: tSec > 1e12 ? tSec : tSec * 1000,
      o,
      h,
      l,
      c,
      v: Number.isFinite(v) ? v : undefined,
    });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Aggregate real finer candles into a coarser timeframe (still API-derived). */
export function aggregateCandles(src: Candle[], bucketMs: number): Candle[] {
  if (!src.length || bucketMs <= 0) return src;
  const sorted = [...src].sort((a, b) => a.t - b.t);
  const buckets = new Map<number, Candle>();
  for (const p of sorted) {
    const key = Math.floor(p.t / bucketMs) * bucketMs;
    const prev = buckets.get(key);
    if (!prev) {
      buckets.set(key, {
        t: key,
        o: p.o,
        h: p.h,
        l: p.l,
        c: p.c,
        v: p.v ?? 0,
      });
    } else {
      prev.h = Math.max(prev.h, p.h);
      prev.l = Math.min(prev.l, p.l);
      prev.c = p.c;
      prev.v = (prev.v ?? 0) + (p.v ?? 0);
    }
  }
  return [...buckets.values()].sort((a, b) => a.t - b.t);
}

async function resolvePoolAddress(mint: string): Promise<string | null> {
  const hit = poolCache.get(mint);
  if (hit && Date.now() - hit.at < POOL_TTL) return hit.value;

  const pools = await fetchOnchainPools(mint);
  if (!pools.length) return null;

  const stable = pickStableQuotePool(mint, pools, STABLE_MINTS);
  const addr =
    stable?.address ||
    [...pools].sort((a, b) => b.reserveUsd - a.reserveUsd)[0]?.address;
  if (addr) {
    poolCache.set(mint, { at: Date.now(), value: addr });
    return addr;
  }
  return null;
}

async function fetchOhlcvList(
  pool: string,
  cfg: TfConfig,
): Promise<Candle[]> {
  const qs = `aggregate=${cfg.aggregate}&limit=${cfg.limit}&currency=usd`;

  if (cgApiKey()) {
    try {
      const data = (await cgFetch(
        `/onchain/networks/solana/pools/${pool}/ohlcv/${cfg.timeframe}?${qs}`,
      )) as { data?: { attributes?: { ohlcv_list?: number[][] } } };
      const list = (data?.data?.attributes?.ohlcv_list || []) as number[][];
      const candles = normalizeOhlc(list);
      if (candles.length > 1) return candles;
    } catch {
      /* GT */
    }
  }

  try {
    const data = (await gtFetch(
      `/networks/solana/pools/${pool}/ohlcv/${cfg.timeframe}?${qs}`,
    )) as { data?: { attributes?: { ohlcv_list?: number[][] } } };
    const list = (data?.data?.attributes?.ohlcv_list || []) as number[][];
    const candles = normalizeOhlc(list);
    if (candles.length > 1) return candles;
  } catch {
    /* empty */
  }

  return [];
}

const AVAIL_TTL = 2 * 60_000;
const availCache = new Map<string, CacheEntry<ChartTimeframe[]>>();

const ALL_TFS: ChartTimeframe[] = ["1m", "5m", "15m", "1h", "4h", "1d"];

const TF_PREF: ChartTimeframe[] = ["1h", "15m", "5m", "1m", "4h", "1d"];

export function pickDefaultTimeframe(
  available: ChartTimeframe[],
): ChartTimeframe | null {
  if (!available.length) return null;
  return TF_PREF.find((tf) => available.includes(tf)) || available[0];
}

async function fetchCandlesForPool(
  pool: string,
  tf: ChartTimeframe,
): Promise<Candle[]> {
  const cfg = TF[tf];
  let candles = await fetchOhlcvList(pool, cfg);

  // Roll up from a finer *real* series if this interval is thin
  if (candles.length < 3) {
    const finer: ChartTimeframe =
      tf === "1d" || tf === "4h"
        ? "1h"
        : tf === "1h"
          ? "15m"
          : tf === "15m"
            ? "5m"
            : "1m";
    if (finer !== tf) {
      const fineCfg = { ...TF[finer], limit: Math.min(TF[finer].limit, 60) };
      const fine = await fetchOhlcvList(pool, fineCfg);
      if (fine.length > 2) {
        candles = aggregateCandles(fine, cfg.ms);
      }
    }
  }
  return candles.length > 1 ? candles : [];
}

/**
 * Which chart intervals the API can actually serve for this mint.
 * Probes each TF against real pool OHLCV (cached ~2m).
 */
export async function listAvailableTimeframes(
  mint: string,
): Promise<ChartTimeframe[]> {
  const hit = availCache.get(mint);
  if (hit && Date.now() - hit.at < AVAIL_TTL) return hit.value;

  const pool = await resolvePoolAddress(mint);
  if (!pool) {
    // Don't cache misses long — pool indexing can lag
    return [];
  }

  // Probe a few base intervals sequentially (avoids CG rate-limit storms)
  const probeOrder: ChartTimeframe[] = ["5m", "1m", "1h", "15m", "4h", "1d"];
  const available = new Set<ChartTimeframe>();

  for (const tf of probeOrder) {
    const cacheKey = `${mint}:${tf}`;
    const cached = candleCache.get(cacheKey);
    if (cached && cached.value.length > 1) {
      available.add(tf);
      continue;
    }

    const probeCfg: TfConfig = {
      ...TF[tf],
      limit: Math.min(TF[tf].limit, 16),
    };
    const candles = await fetchOhlcvList(pool, probeCfg);
    if (candles.length > 1) {
      available.add(tf);
      if (candles.length >= 8) {
        candleCache.set(cacheKey, { at: Date.now(), value: candles });
      }
    }
  }

  // Coarser intervals can always be rolled up from finer real series
  if (available.has("1m")) {
    available.add("5m");
    available.add("15m");
    available.add("1h");
  }
  if (available.has("5m")) {
    available.add("15m");
    available.add("1h");
    available.add("4h");
  }
  if (available.has("15m") || available.has("1h")) {
    available.add("1h");
    available.add("4h");
    available.add("1d");
  }
  if (available.has("4h")) {
    available.add("1d");
  }

  const ordered = ALL_TFS.filter((tf) => available.has(tf));
  // Only cache successful discoveries — never cache []
  if (ordered.length) {
    availCache.set(mint, { at: Date.now(), value: ordered });
  }
  return ordered;
}

/**
 * Real pool OHLCV only. No synthetic / spot-interpolated candles.
 * Returns [] when the API has no series for this mint+timeframe.
 */
export async function fetchMintChart(params: {
  mint: string;
  timeframe?: ChartTimeframe | string | null;
}): Promise<Candle[]> {
  const tf = (
    params.timeframe && params.timeframe in TF
      ? params.timeframe
      : "1h"
  ) as ChartTimeframe;
  const cacheKey = `${params.mint}:${tf}`;
  const cached = candleCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CANDLE_TTL) {
    return cached.value;
  }

  const pool = await resolvePoolAddress(params.mint);
  if (!pool) return [];

  const candles = await fetchCandlesForPool(pool, tf);

  if (candles.length > 1) {
    candleCache.set(cacheKey, { at: Date.now(), value: candles });
  }
  return candles;
}
