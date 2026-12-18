"use client";

import { useState } from "react";
import { api } from "@/lib/api-client";
import type { ScalpTakeProfit, ScalpWatch } from "@/lib/agent/scalp-watch-plan";

type Hit = {
  mint: string;
  symbol: string;
  name: string;
  priceUsd: number | null;
};

const emptyLeg = (): ScalpTakeProfit => ({ priceUsd: 0, sellPct: 40 });

export function ScalpWatchPanel({
  plans,
  busy,
  deskReady,
  onSave,
}: {
  plans: ScalpWatch[];
  busy?: boolean;
  deskReady: boolean;
  onSave: (plans: ScalpWatch[], arm: boolean) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState<Hit | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [buyPrice, setBuyPrice] = useState("");
  const [sizeSol, setSizeSol] = useState("0.05");
  const [watchHours, setWatchHours] = useState("6");
  const [stopLossPct, setStopLossPct] = useState("8");
  const [legs, setLegs] = useState<ScalpTakeProfit[]>([emptyLeg()]);

  async function lookup() {
    const q = query.trim();
    if (!q) return;
    setLooking(true);
    setLookupError(null);
    try {
      const data = await api<{
        tokens: Array<{
          mint: string;
          symbol: string;
          name: string;
          priceUsd: number | null;
        }>;
      }>(`/api/solana/tokens?q=${encodeURIComponent(q)}&limit=8`);
      const tokens = data.tokens || [];
      const exact = tokens.find(
        (t) =>
          t.mint === q ||
          t.symbol.toLowerCase() === q.toLowerCase() ||
          t.name.toLowerCase() === q.toLowerCase(),
      );
      const token = exact || tokens[0];
      if (!token) {
        setHit(null);
        setLookupError("No Solana token matched that name, symbol, or contract");
        return;
      }
      setHit(token);
      if (token.priceUsd && token.priceUsd > 0) {
        setBuyPrice(String(token.priceUsd));
        setLegs((rows) =>
          rows.map((row, i) =>
            i === 0 && !(row.priceUsd > 0)
              ? { ...row, priceUsd: Number((token.priceUsd! * 1.2).toPrecision(6)) }
              : row,
          ),
        );
      }
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : "Lookup failed");
    } finally {
      setLooking(false);
    }
  }

  async function start() {
    if (!hit) {
      setLookupError("Look up a coin first");
      return;
    }
    const buy = Number(buyPrice);
    const size = Number(sizeSol);
    const hours = Number(watchHours);
    const stop = Number(stopLossPct);
    const takeProfits = legs
      .map((leg) => ({
        priceUsd: Number(leg.priceUsd),
        sellPct: Number(leg.sellPct),
      }))
      .filter((leg) => leg.priceUsd > 0 && leg.sellPct > 0 && leg.sellPct <= 100);
    if (!(buy > 0) || !(size > 0) || !(hours > 0) || !(stop > 0) || !takeProfits.length) {
      setLookupError("Set a buy price, size, watch window, stop, and at least one take profit");
      return;
    }
    const armedAt = new Date();
    const plan: ScalpWatch = {
      id: `sw-${armedAt.getTime()}`,
      query: query.trim(),
      mint: hit.mint,
      symbol: hit.symbol,
      name: hit.name,
      buyPriceUsd: buy,
      sizeSol: size,
      watchHours: hours,
      armedAt: armedAt.toISOString(),
      expiresAt: new Date(armedAt.getTime() + hours * 60 * 60 * 1000).toISOString(),
      stopLossPct: stop,
      takeProfits,
      hits: [],
      status: "watching",
      note: "Waiting for the buy price",
    };
    await onSave([plan, ...plans].slice(0, 12), true);
    setLookupError(null);
  }

  async function stopPlan(id: string) {
    await onSave(
      plans.map((plan) =>
        plan.id === id && (plan.status === "watching" || plan.status === "live")
          ? { ...plan, status: "stopped", note: "Stopped by you" }
          : plan,
      ),
      false,
    );
  }

  return (
    <div className="desk-cfg__body">
      <header className="desk-cfg__head">
        <div>
          <p className="desk-cfg__eye">Scalp</p>
          <h3>One coin. Your prices. The agent waits.</h3>
        </div>
      </header>
      <p className="desk-cfg__hint">
        Look up a name, symbol, or contract. Set the buy, each take-profit, the
        stop, and how long to watch for the entry. Starting the order arms the
        agent. It buys only inside the window, then sells on your levels.
      </p>

      <div className="desk-cfg__grid">
        <label>
          Coin
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="BONK, name, or mint"
            spellCheck={false}
          />
        </label>
        <label>
          &nbsp;
          <button type="button" disabled={looking || !query.trim()} onClick={() => void lookup()}>
            {looking ? "…" : "Look up"}
          </button>
        </label>
      </div>
      {hit ? (
        <p className="desk-cfg__hint">
          {hit.symbol} · {hit.name}
          {hit.priceUsd ? ` · now $${hit.priceUsd}` : ""} · {hit.mint.slice(0, 4)}…
          {hit.mint.slice(-4)}
        </p>
      ) : null}
      {lookupError ? <p className="desk-cfg__hint">{lookupError}</p> : null}

      <div className="desk-cfg__grid">
        <label>
          Buy at or below (USD)
          <input
            inputMode="decimal"
            value={buyPrice}
            onChange={(e) => setBuyPrice(e.target.value)}
            placeholder="0.00"
          />
        </label>
        <label>
          Size (SOL)
          <input
            inputMode="decimal"
            value={sizeSol}
            onChange={(e) => setSizeSol(e.target.value)}
          />
        </label>
        <label>
          Watch for entry (hours)
          <input
            inputMode="decimal"
            value={watchHours}
            onChange={(e) => setWatchHours(e.target.value)}
          />
        </label>
        <label>
          Stop loss %
          <input
            inputMode="decimal"
            value={stopLossPct}
            onChange={(e) => setStopLossPct(e.target.value)}
          />
        </label>
      </div>

      <p className="desk-cfg__eye">Take profits</p>
      {legs.map((leg, index) => (
        <div className="desk-cfg__grid" key={index}>
          <label>
            TP {index + 1} price (USD)
            <input
              inputMode="decimal"
              value={leg.priceUsd ? String(leg.priceUsd) : ""}
              onChange={(e) => {
                const priceUsd = Number(e.target.value);
                setLegs((rows) =>
                  rows.map((row, i) =>
                    i === index ? { ...row, priceUsd: Number.isFinite(priceUsd) ? priceUsd : 0 } : row,
                  ),
                );
              }}
            />
          </label>
          <label>
            Sell % of position
            <input
              inputMode="decimal"
              value={String(leg.sellPct)}
              onChange={(e) => {
                const sellPct = Number(e.target.value);
                setLegs((rows) =>
                  rows.map((row, i) =>
                    i === index ? { ...row, sellPct: Number.isFinite(sellPct) ? sellPct : 0 } : row,
                  ),
                );
              }}
            />
          </label>
        </div>
      ))}
      <div className="desk-cfg__row">
        <button
          type="button"
          disabled={legs.length >= 5}
          onClick={() => setLegs((rows) => [...rows, emptyLeg()])}
        >
          Add take profit
        </button>
        <button
          type="button"
          disabled={!deskReady || busy || !hit}
          onClick={() => void start()}
        >
          {busy ? "…" : "Start buy watch"}
        </button>
      </div>

      {plans.length ? (
        <ul className="desk-cfg__plans">
          {plans.map((plan) => (
            <li key={plan.id}>
              <strong>
                {plan.symbol} · {plan.status}
              </strong>
              <p>
                Buy ≤ ${plan.buyPriceUsd} · {plan.sizeSol} SOL · stop {plan.stopLossPct}% ·{" "}
                {plan.takeProfits.length} targets · until{" "}
                {new Date(plan.expiresAt).toLocaleString()}
              </p>
              {plan.note ? <p>{plan.note}</p> : null}
              {plan.status === "watching" || plan.status === "live" ? (
                <button type="button" disabled={busy} onClick={() => void stopPlan(plan.id)}>
                  Stop
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="desk-cfg__hint">No scalp orders yet.</p>
      )}
    </div>
  );
}
