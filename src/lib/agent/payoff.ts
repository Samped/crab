/**
 * Payoff gate for the aggressive agent.
 * A buy is allowed only when the room left in the push covers the stop
 * and the expected slippage by the required multiple. This does not
 * promise a profit. It refuses trades whose price is already used up.
 */

export type PayoffQuote = {
  upsidePct: number;
  downsidePct: number;
  slippagePct: number;
  ratio: number;
  pass: boolean;
  reason: string;
};

export function estimatePayoff(args: {
  change1h: number | null | undefined;
  change5m: number | null | undefined;
  pressure: number | null | undefined;
  liquidityUsd: number | null | undefined;
  sizeUsd: number;
  stopLossPct: number;
  /** Upside must be at least this many times the downside. */
  multiple: number;
}): PayoffQuote {
  const stop = args.stopLossPct > 0 ? args.stopLossPct : 7;
  const liq = args.liquidityUsd ?? 0;
  const size = args.sizeUsd > 0 ? args.sizeUsd : 15;
  const impactPct = liq > 0 ? (size / liq) * 100 : 8;
  const slippagePct = Math.min(8, Math.max(0.8, impactPct * 2));
  const downsidePct = stop + slippagePct;

  const ch1 = args.change1h ?? 0;
  const ch5 = args.change5m;
  const pressure = args.pressure ?? 0;
  const fiveMinAlive = ch5 == null || (ch5 >= 1 && ch5 <= 16);

  let upsidePct = 0;
  if (fiveMinAlive && pressure >= 0.66 && ch1 >= 4 && ch1 <= 22) {
    upsidePct = 18;
  } else if (fiveMinAlive && pressure >= 0.68 && ch1 > 22 && ch1 <= 40) {
    upsidePct = 11;
  } else if (
    ch5 != null &&
    ch5 >= 1.5 &&
    ch5 <= 8 &&
    pressure >= 0.72 &&
    ch1 > 40 &&
    ch1 <= 60
  ) {
    upsidePct = 7;
  }

  const multiple = args.multiple > 0 ? args.multiple : 2;
  const ratio = downsidePct > 0 ? upsidePct / downsidePct : 0;
  const pass = upsidePct > 0 && ratio + 1e-9 >= multiple;
  const room = `room +${upsidePct.toFixed(0)}% vs risk ${downsidePct.toFixed(1)}%`;
  return {
    upsidePct,
    downsidePct,
    slippagePct,
    ratio,
    pass,
    reason: pass
      ? `Payoff ${ratio.toFixed(1)}x · ${room}`
      : `Payoff ${ratio.toFixed(1)}x · ${room} · need ${multiple.toFixed(1)}x`,
  };
}
