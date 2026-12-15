"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ConnectWallet } from "./ConnectWallet";
import { TokenChart, type ChartPoint } from "./TokenChart";
import { api } from "@/lib/api-client";
import type { GemCard } from "@/lib/radar/types";
import { assessOpportunity } from "@/lib/assessment";

type DeskResponse = {
  desk: {
    riskPolicy: Record<string, unknown> | null;
    agentState: Record<string, unknown> | null;
  };
};

type AgentPayload = {
  agent: {
    enabled: boolean;
    dailyPnlSol: number;
    mode: "SCALP" | "SWING" | "HOLD";
  } | null;
  orders: Array<Record<string, unknown>>;
  solUsd?: number | null;
};

const SIZES = [0.05, 0.1, 0.25] as const;
const LIVE = process.env.NEXT_PUBLIC_CRAB_LIVE === "1";

function usd(n: number | null | undefined) {
  if (n == null) return "—";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
  if (n < 0.01) return `$${n.toPrecision(3)}`;
  return `$${n.toFixed(4)}`;
}

function pct(n: number | null | undefined) {
  if (n == null) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}

export function AppShell() {
  const [desk, setDesk] = useState<DeskResponse | null>(null);
  const [gems, setGems] = useState<GemCard[]>([]);
  const [selected, setSelected] = useState<GemCard | null>(null);
  const [q, setQ] = useState("");
  const [scanning, setScanning] = useState(false);
  const [agentData, setAgentData] = useState<AgentPayload | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [chart, setChart] = useState<ChartPoint[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [sizeSol, setSizeSol] = useState(0.1);
  const [solUsd, setSolUsd] = useState<number | null>(null);

  const rawAgent = agentData?.agent ?? desk?.desk.agentState;
  const agent = rawAgent as AgentPayload["agent"] | null | undefined;
  const killed = Boolean(desk?.desk.riskPolicy?.killSwitch);
  const pnl = agent?.dailyPnlSol ?? 0;
  const assessment = useMemo(
    () => (selected ? assessOpportunity(selected) : null),
    [selected],
  );

  const refreshDesk = useCallback(async () => {
    try {
      const d = await api<DeskResponse>("/api/desk");
      setDesk(d);
      const a = await api<AgentPayload>("/api/desk/agent");
      setAgentData(a);
      if (a.solUsd != null && a.solUsd > 0) setSolUsd(a.solUsd);
    } catch {
      setDesk(null);
    }
  }, []);

  const scan = useCallback(async (query?: string) => {
    setScanning(true);
    try {
      const data = await api<{ gems: GemCard[] }>(
        `/api/radar${query ? `?q=${encodeURIComponent(query)}` : ""}`,
      );
      const cleaned = (data.gems || []).filter((g) => {
        const sym = g.symbol?.toUpperCase();
        return sym !== "SOL" && sym !== "WSOL" && g.name !== "Solana" && !!g.mint;
      });
      setGems(cleaned);
      setSelected((prev) => {
        if (!cleaned.length) return null;
        if (prev?.mint) return cleaned.find((g) => g.mint === prev.mint) || cleaned[0];
        return cleaned[0];
      });
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Scan failed");
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    void scan();
    if (localStorage.getItem("crab_token")) void refreshDesk();
  }, [scan, refreshDesk]);

  useEffect(() => {
    if (!agent?.enabled) return;
    const id = window.setInterval(() => void scan(), 45_000);
    return () => window.clearInterval(id);
  }, [agent?.enabled, scan]);

  useEffect(() => {
    if (!selected?.mint) {
      setChart([]);
      return;
    }
    let cancelled = false;
    setChartLoading(true);
    const qs = new URLSearchParams({ mint: selected.mint, tf: "1h" });
    void api<{
      candles: Array<{ t: number; c: number }>;
      real?: boolean;
    }>(`/api/chart?${qs}`)
      .then((d) => {
        if (!cancelled) setChart(d.real === false ? [] : d.candles || []);
      })
      .catch(() => {
        if (!cancelled) setChart([]);
      })
      .finally(() => {
        if (!cancelled) setChartLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected]);

  async function executeTrade(side: "BUY" | "SELL") {
    if (!selected?.mint || !desk) return;
    if (killed) {
      setToast("Kill is on");
      return;
    }
    const mode = agent?.mode || "SCALP";
    setBusy(true);
    try {
      const res = await api<{ status: string }>("/api/desk/agent", {
        method: "POST",
        json: {
          action: "trade",
          side,
          mint: selected.mint,
          symbol: selected.symbol,
          amountSol: sizeSol,
          mode,
          reason: assessment?.whySurfaced || side,
          priceUsd: selected.priceUsd,
          solUsd: solUsd ?? undefined,
          coingeckoId: selected.coingeckoId,
          dryRun: !LIVE,
        },
      });
      setToast(`${side} ${selected.symbol} · ${res.status}`);
      await refreshDesk();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function toggleAgent() {
    if (!desk) return;
    await api("/api/desk/agent", {
      method: "PATCH",
      json: { enabled: !agent?.enabled },
    });
    await refreshDesk();
  }

  async function setAgentMode(mode: "SCALP" | "HOLD") {
    if (!desk) return;
    await api("/api/desk/agent", { method: "PATCH", json: { mode } });
    await refreshDesk();
  }

  async function toggleKill() {
    if (!desk) return;
    await api("/api/desk/policy", {
      method: "PATCH",
      json: { killSwitch: !killed },
    });
    await refreshDesk();
  }

  const ch = selected?.change24h ?? selected?.change1h ?? null;

  return (
        <div className="app">
          <header className="bar">
            <span className="logo">Crab</span>
            <div className="bar__mid">
              <span className="dot">{LIVE ? "Live" : "Paper"}</span>
              {desk ? (
                <span className={pnl >= 0 ? "up" : "down"}>
                  {pnl >= 0 ? "+" : ""}
                  {pnl.toFixed(3)} SOL
                </span>
              ) : null}
            </div>
            <ConnectWallet onAuthed={() => void refreshDesk()} />
          </header>

          <div className="layout">
            <aside className="list">
              <form
                className="search"
                onSubmit={(e) => {
                  e.preventDefault();
                  void scan(q.trim() || undefined);
                }}
              >
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search"
                />
              </form>
              <div className="list__scroll">
                {gems.map((g) => (
                  <button
                    key={g.mint}
                    type="button"
                    className={`row ${selected?.mint === g.mint ? "row--on" : ""}`}
                    onClick={() => setSelected(g)}
                  >
                    <span className="row__sym">{g.symbol}</span>
                    <span className={(g.change1h ?? g.change24h ?? 0) >= 0 ? "up" : "down"}>
                      {pct(g.change1h ?? g.change24h)}
                    </span>
                  </button>
                ))}
                {!gems.length ? (
                  <p className="quiet">{scanning ? "Loading…" : "No tokens"}</p>
                ) : null}
              </div>
            </aside>

            <main className="stage">
              {selected ? (
                <>
                  <div className="stage__head">
                    <div>
                      <h1>{selected.symbol}</h1>
                      <p>
                        {usd(selected.priceUsd)}
                        <span className={ch != null && ch >= 0 ? "up" : "down"}>
                          {" "}
                          {pct(ch)}
                        </span>
                      </p>
                    </div>
                    <p className="stage__liq">Liq {usd(selected.liquidityUsd)}</p>
                  </div>
                  <TokenChart points={chart} loading={chartLoading} />
                  {assessment ? (
                    <p className="note">{assessment.whySurfaced}</p>
                  ) : null}
                </>
              ) : (
                <p className="quiet quiet--center">Pick a token</p>
              )}
            </main>

            <aside className="trade">
              <div className="modes">
                <button
                  type="button"
                  className={agent?.mode === "SCALP" ? "on" : ""}
                  disabled={!desk}
                  onClick={() => void setAgentMode("SCALP")}
                >
                  Agent
                </button>
                <button
                  type="button"
                  className={agent?.mode === "HOLD" ? "on" : ""}
                  disabled={!desk}
                  onClick={() => void setAgentMode("HOLD")}
                >
                  Hold
                </button>
                <button
                  type="button"
                  className={killed ? "kill" : ""}
                  disabled={!desk}
                  onClick={() => void toggleKill()}
                >
                  Kill
                </button>
              </div>

              <button
                type="button"
                className={`agent ${agent?.enabled ? "agent--on" : ""}`}
                disabled={!desk || busy}
                onClick={() => void toggleAgent()}
              >
                {agent?.enabled ? "Agent running" : "Start agent"}
              </button>

              <label className="amt">
                Amount
                <input
                  type="number"
                  min={0.01}
                  step={0.01}
                  value={sizeSol}
                  onChange={(e) => setSizeSol(Number(e.target.value) || 0.05)}
                />
              </label>
              <div className="sizes">
                {SIZES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={sizeSol === s ? "on" : ""}
                    onClick={() => setSizeSol(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>

              <div className="actions">
                <button
                  type="button"
                  className="buy"
                  disabled={!desk || busy || killed || !selected?.mint}
                  onClick={() => void executeTrade("BUY")}
                >
                  Buy
                </button>
                <button
                  type="button"
                  className="sell"
                  disabled={!desk || busy || killed || !selected?.mint}
                  onClick={() => void executeTrade("SELL")}
                >
                  Sell
                </button>
              </div>

              <p className="hint">
                {!desk
                  ? "Connect to trade"
                  : killed
                    ? "Kill switch is on"
                    : LIVE
                      ? "Live"
                      : "Paper"}
              </p>
              {toast ? <p className="toast">{toast}</p> : null}

              {(agentData?.orders || []).length > 0 ? (
                <ul className="fills">
                  {(agentData?.orders || []).slice(0, 4).map((o) => (
                    <li key={String(o.id)}>
                      {String(o.side)} {String(o.symbol)}{" "}
                      <span>{String(o.status)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </aside>
          </div>
        </div>
  );
}