export function clamp(n: number, lo = 0, hi = 100) {
  return Math.max(lo, Math.min(hi, n));
}

export function clamp01(n: number) {
  return Math.max(0, Math.min(1, n));
}

/** Smoothstep map of x in [a,b] → 0..1 */
export function rangeScore(x: number | null | undefined, a: number, b: number) {
  if (x == null || Number.isNaN(x)) return 0.5;
  if (b === a) return x >= b ? 1 : 0;
  return clamp01((x - a) / (b - a));
}

export function median(xs: number[]) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function percentileRank(value: number, universe: number[]) {
  if (!universe.length) return 0.5;
  const below = universe.filter((x) => x <= value).length;
  return below / universe.length;
}

export function safeDiv(a: number, b: number) {
  if (!b) return 0;
  return a / b;
}

export function buyRatio(buys?: number, sells?: number) {
  if (buys == null || sells == null) return null;
  const t = buys + sells;
  if (t <= 0) return null;
  return buys / t;
}