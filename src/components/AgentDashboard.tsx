"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ConnectWallet } from "./ConnectWallet";
import { DataAttribution } from "./DataAttribution";
import { api } from "@/lib/api-client";
import { transferFromPhantom } from "@/lib/solana/phantom-transfer";

type Position = {
  id: string;
  mint: string;
  symbol: string;
  status: string;
  mode: string;
  qty: number;
  entryPriceUsd: number;
  entrySol: number;
  markPriceUsd?: number | null;
  unrealizedPnl?: number;
  realizedPnl?: number;
  stopLossPct?: number | null;
  takeProfitPct?: number | null;
  thesis?: string | null;
  openedAt?: string;
  closedAt?: string | null;
};

type Order = {
  id: string;
  side: string;
  status: string;
  mint: string;
  symbol: string;
  amountSol: number;
  mode: string;
  reason: string;
  signature?: string | null;
  createdAt: string;
};

type FillReceipt = {
  id: string;
  signature: string;
  amountIn: string;
  amountOut: string;
  createdAt: string;
  order: {
    side: string;
    symbol: string;
    amountSol: number;
    status: string;
    mode: string;
  };
};

type AuditReceipt = {
  id: string;
  action: string;
  detail: string;
  createdAt: string;
};

type Policy = {
  maxPositionSol: number;
  maxDailyLossSol: number;
  maxDrawdownPct: number;
  maxOpenPositions: number;
  allowScalp: boolean;
  killSwitch: boolean;
};

type LastTick = {
  at?: string;
  stageId?: string;
  durationMs?: number;
  entries?: Array<{ symbol: string; status: string }>;
  exits?: Array<{ symbol: string; status: string }>;
  rejects?: Array<{ symbol: string; status: string; reason?: string }>;
  openAfter?: number;
  live?: boolean;
} | null;

type AgentPayload = {
  agent: {
    enabled: boolean;
    dailyPnlSol: number;
    mode: "SCALP" | "SWING" | "HOLD";
    equityUsd?: number;
    tickMs?: number;
    maxConcurrent?: number | null;
    lastRunAt?: string | null;
    peakEquitySol?: number;
    cooloffUntil?: string | null;
  } | null;
  positions?: Position[];
  orders?: Order[];
  fills?: FillReceipt[];
  audits?: AuditReceipt[];
  policy?: Policy | null;
  sessionWallet?: { publicKey: string; balanceSol?: number | null };
  ownerWallet?: string;
  ownerBalanceSol?: number | null;
  solUsd?: number | null;
  portfolio?: {
    openCount: number;
    openSol: number;
    unrealizedPnlSol: number;
    realizedPnlSol: number;
    dailyPnlSol: number;
    equityUsd?: number | null;
  };
  lastTick?: LastTick;
  live?: boolean;
  dryRun?: boolean;
  refreshedAt?: string;
};

const LIVE = process.env.NEXT_PUBLIC_CRAB_LIVE === "1";

function modeLabel(mode: string | undefined | null) {
  if (mode === "SCALP") return "Agent";
  if (mode === "SWING") return "Swing";
  if (mode === "HOLD") return "Hold";
  return mode || "—";
}

function pct(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}

function sol(n: number | null | undefined, digits = 3) {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n.toFixed(digits)} SOL`;
}

function shortPk(pk: string) {
  if (pk.length < 12) return pk;
  return `${pk.slice(0, 4)}…${pk.slice(-4)}`;
}

function timeAgo(iso: string | null | undefined) {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

export function AgentDashboard() {
  const [data, setData] = useState<AgentPayload | null>(null);
  const [authed, setAuthed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const [agentAmount, setAgentAmount] = useState("");
  const [agentTo, setAgentTo] = useState("");
  const [phantomAmount, setPhantomAmount] = useState("");
  const [phantomTo, setPhantomTo] = useState("");

  const agent = data?.agent;
  const killed = Boolean(data?.policy?.killSwitch);
  const walletPk = data?.sessionWallet?.publicKey || "";
  const balanceSol = data?.sessionWallet?.balanceSol ?? null;
  const ownerWallet = data?.ownerWallet || "";
  const ownerBalanceSol = data?.ownerBalanceSol ?? null;
  const portfolio = data?.portfolio;
  const lastTick = data?.lastTick ?? null;

  const openPositions = useMemo(
    () => (data?.positions || []).filter((p) => p.status === "OPEN"),
    [data?.positions],
  );
  const closedPositions = useMemo(
    () => (data?.positions || []).filter((p) => p.status !== "OPEN").slice(0, 12),
    [data?.positions],
  );
  const orders = data?.orders || [];

  const receipts = useMemo(() => {
    type Row = {
      id: string;
      at: string;
      title: string;
      detail: string;
      signature: string | null;
    };
    const rows: Row[] = [];
    const seen = new Set<string>();

    for (const fill of data?.fills || []) {
      seen.add(fill.signature);
      rows.push({
        id: `fill-${fill.id}`,
        at: fill.createdAt,
        title: `${fill.order.side} ${fill.order.symbol}`,
        detail: `${fill.order.amountSol.toFixed(4)} SOL · ${fill.order.status} · in ${fill.amountIn} · out ${fill.amountOut}`,
        signature: fill.signature,
      });
    }

    for (const audit of data?.audits || []) {
      let parsed: { signature?: string; to?: string; lamports?: number } = {};
      try {
        parsed = JSON.parse(audit.detail) as typeof parsed;
      } catch {
        parsed = {};
      }
      if (!parsed.signature || seen.has(parsed.signature)) continue;
      if (audit.action !== "session_wallet.withdraw") continue;
      seen.add(parsed.signature);
      const solAmt =
        parsed.lamports != null ? (parsed.lamports / 1_000_000_000).toFixed(4) : "—";
      rows.push({
        id: `audit-${audit.id}`,
        at: audit.createdAt,
        title: "Withdraw",
        detail: `${solAmt} SOL → ${parsed.to ? shortPk(parsed.to) : "wallet"}`,
        signature: parsed.signature,
      });
    }

    for (const order of orders) {
      if (order.signature && seen.has(order.signature)) continue;
      rows.push({
        id: `order-${order.id}`,
        at: order.createdAt,
        title: `${order.side} ${order.symbol}`,
        detail: `${order.amountSol.toFixed(4)} SOL · ${order.status} · ${order.reason}`,
        signature: order.signature || null,
      });
    }

    return rows
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
      .slice(0, 40);
  }, [data?.fills, data?.audits, orders]);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2800);
  }, []);

  const refresh = useCallback(async (quiet?: boolean) => {
    if (!localStorage.getItem("crab_token")) {
      setAuthed(false);
      setData(null);
      return;
    }
    setAuthed(true);
    try {
      const payload = await api<AgentPayload>("/api/desk/agent");
      setData(payload);
      setError(null);
      setClock(Date.now());
    } catch (err) {
      if (!quiet) {
        setError(err instanceof Error ? err.message : "Failed to load desk");
      }
      if (err instanceof Error && err.message === "UNAUTHORIZED") {
        setAuthed(false);
        setData(null);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (ownerWallet) setAgentTo((current) => current || ownerWallet);
  }, [ownerWallet]);

  // Live polling — faster while armed / open positions
  useEffect(() => {
    if (!authed) return;
    const armed = Boolean(agent?.enabled);
    const open = openPositions.length > 0;
    const ms = armed || open ? 5_000 : 15_000;
    const id = window.setInterval(() => void refresh(true), ms);
    return () => window.clearInterval(id);
  }, [authed, agent?.enabled, openPositions.length, refresh]);

  useEffect(() => {
    const id = window.setInterval(() => setClock(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, []);

  async function run(action: () => Promise<void>, okMsg: string) {
    setBusy(true);
    try {
      await action();
      await refresh(true);
      flash(okMsg);
    } catch (err) {
      flash(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  async function toggleAgent() {
    await run(
      () =>
        api("/api/desk/agent", {
          method: "PATCH",
          json: { enabled: !agent?.enabled },
        }).then(() => undefined),
      agent?.enabled ? "Agent paused" : "Agent armed",
    );
  }

  async function setMode(mode: "SCALP" | "HOLD") {
    await run(
      () =>
        api("/api/desk/agent", { method: "PATCH", json: { mode } }).then(
          () => undefined,
        ),
      `Mode · ${modeLabel(mode)}`,
    );
  }

  async function toggleKill() {
    await run(
      () =>
        api("/api/desk/policy", {
          method: "PATCH",
          json: { killSwitch: !killed },
        }).then(() => undefined),
      killed ? "Kill cleared" : "Kill switch ON — exits only",
    );
  }

  async function flattenAll() {
    await run(
      () =>
        api("/api/desk/agent", {
          method: "POST",
          json: { action: "flatten" },
        }).then(() => undefined),
      "Flatten submitted",
    );
  }

  function maxWithdraw(balance: number | null) {
    if (balance == null) return "";
    const max = balance - 0.00001;
    return max > 0 ? max.toFixed(6) : "";
  }

  async function withdrawAgent() {
    await run(
      () =>
        api("/api/desk/withdraw", {
          method: "POST",
          json: { amountSol: Number(agentAmount), to: agentTo },
        }).then(() => {
          setAgentAmount("");
        }),
      "Agent withdrawal sent",
    );
  }

  async function withdrawPhantom() {
    await run(
      () =>
        transferFromPhantom({
          to: phantomTo,
          amountSol: Number(phantomAmount),
        }).then(() => {
          setPhantomAmount("");
        }),
      "Connected wallet withdrawal sent",
    );
  }

  async function tickNow() {
    await run(
      () =>
        api("/api/desk/agent", {
          method: "POST",
          json: { action: "tick", equityUsd: agent?.equityUsd },
        }).then(() => undefined),
      "Tick complete",
    );
  }

  const dailyPnl = portfolio?.dailyPnlSol ?? agent?.dailyPnlSol ?? 0;
  const unrealized = portfolio?.unrealizedPnlSol ?? 0;
  const openSol = portfolio?.openSol ?? 0;
  const polling =
    authed && (Boolean(agent?.enabled) || openPositions.length > 0);

  return (
    <div className="adash">
      <header className="adash__bar">
        <div className="adash__brand">
          <Link href="/" className="adash__home">
            Crab
          </Link>
          <span className="adash__label">Dashboard</span>
          {polling ? <span className="adash__live-dot">Live</span> : null}
        </div>
        <nav className="adash__nav">
          <Link href="/app">Hunt desk</Link>
          <Link href="/docs">Docs</Link>
          <Link href="/app/dashboard" className="on">
            Dashboard
          </Link>
        </nav>
        <div className="adash__bar-meta">
          <span className="adash__sim">{LIVE && !data?.dryRun ? "Mainnet" : "Paper"}</span>
          <ConnectWallet onAuthed={() => void refresh()} />
        </div>
      </header>

      {toast ? <p className="adash__toast">{toast}</p> : null}
      {error ? <p className="adash__err">{error}</p> : null}

      {!authed ? (
        <section className="adash__gate">
          <h1>Your agent command center</h1>
          <p>
            Connect Phantom to see portfolio, trades, agent wallet, and kill
            controls in real time.
          </p>
        </section>
      ) : (
        <main className="adash__main">
          <section className="adash__status">
            <div className="adash__status-lead">
              <p className="adash__eye">Agent status</p>
              <h1>
                {killed
                  ? "Killed"
                  : agent?.enabled
                    ? "Trading"
                    : "Paused"}
              </h1>
              <p className="adash__sub">
                {modeLabel(agent?.mode)} · last run{" "}
                {timeAgo(agent?.lastRunAt)}
                {data?.refreshedAt
                  ? ` · refreshed ${timeAgo(data.refreshedAt)}`
                  : null}
                <span className="sr-only">{clock}</span>
              </p>
            </div>

            <div className="adash__controls">
              <div className="adash__modes">
                <button
                  type="button"
                  className={agent?.mode === "SCALP" ? "on" : ""}
                  disabled={busy}
                  onClick={() => void setMode("SCALP")}
                >
                  Agent
                </button>
                <button
                  type="button"
                  className={agent?.mode === "HOLD" ? "on" : ""}
                  disabled={busy}
                  onClick={() => void setMode("HOLD")}
                >
                  Hold
                </button>
                <button
                  type="button"
                  className={killed ? "kill" : ""}
                  disabled={busy}
                  onClick={() => void toggleKill()}
                >
                  {killed ? "Clear kill" : "Kill"}
                </button>
              </div>
              <button
                type="button"
                className={`adash__arm ${agent?.enabled ? "on" : ""}`}
                disabled={busy || killed}
                onClick={() => void toggleAgent()}
              >
                {agent?.enabled
                  ? LIVE
                    ? "Armed — LIVE"
                    : "Armed — paper"
                  : LIVE
                    ? "Arm LIVE agent"
                    : "Arm paper agent"}
              </button>
              <div className="adash__actions">
                <button
                  type="button"
                  disabled={busy || !agent?.enabled}
                  onClick={() => void tickNow()}
                >
                  Tick now
                </button>
                <button
                  type="button"
                  disabled={busy || openPositions.length === 0}
                  onClick={() => void flattenAll()}
                >
                  Flatten all
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void refresh()}
                >
                  Refresh
                </button>
              </div>
            </div>
          </section>

          <section className="adash__kpis" aria-label="Portfolio snapshot">
            <div>
              <span>Day PnL</span>
              <strong className={dailyPnl >= 0 ? "up" : "down"}>
                {sol(dailyPnl, 4)}
              </strong>
            </div>
            <div>
              <span>Unrealized</span>
              <strong className={unrealized >= 0 ? "up" : "down"}>
                {sol(unrealized, 4)}
              </strong>
            </div>
            <div>
              <span>Open risk</span>
              <strong>{sol(openSol)}</strong>
              <em>{openPositions.length} positions</em>
            </div>
            <div>
              <span>Wallet SOL</span>
              <strong>{balanceSol != null ? sol(balanceSol) : "—"}</strong>
              <em>{LIVE && !data?.dryRun ? "on-chain" : "RPC / paper"}</em>
            </div>
            <div>
              <span>Wallet equity</span>
              <strong>
                {(() => {
                  const eq =
                    portfolio?.equityUsd ?? agent?.equityUsd ?? null;
                  return eq != null && eq > 0
                    ? `$${eq.toFixed(2)}`
                    : "—";
                })()}
              </strong>
              <em>
                {balanceSol != null && data?.solUsd != null && data.solUsd > 0
                  ? `${balanceSol.toFixed(4)} SOL × $${data.solUsd.toFixed(2)}`
                  : data?.solUsd != null && data.solUsd > 0
                    ? `SOL/USD $${data.solUsd.toFixed(2)}`
                    : "awaiting live SOL/USD"}
              </em>
            </div>
            <div>
              <span>SOL/USD</span>
              <strong>
                {data?.solUsd != null && data.solUsd > 0
                  ? `$${data.solUsd.toFixed(2)}`
                  : "—"}
              </strong>
              <em>CoinGecko spot</em>
            </div>
            <div>
              <span>Policy</span>
              <strong>
                max {data?.policy?.maxPositionSol ?? "—"} SOL
              </strong>
              <em>
                {data?.policy?.maxOpenPositions ?? "—"} open · DD{" "}
                {data?.policy?.maxDrawdownPct ?? "—"}%
              </em>
            </div>
          </section>

          <div className="adash__grid">
            <section className="adash__panel">
              <header>
                <h2>Agent wallet</h2>
                <p>Fund this address — the agent spends from here</p>
              </header>
              {walletPk ? (
                <>
                  <code className="adash__pk">{walletPk}</code>
                  <div className="adash__row">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(walletPk);
                        flash("Wallet copied");
                      }}
                    >
                      Copy {shortPk(walletPk)}
                    </button>
                    <a
                      href={`https://solscan.io/account/${walletPk}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Solscan
                    </a>
                  </div>
                  <p className="adash__hint">
                    Balance {balanceSol != null ? sol(balanceSol, 4) : "loading…"}{" "}
                    · Connect Phantom → send SOL → Arm
                  </p>
                  <form
                    className="adash__withdraw"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void withdrawAgent();
                    }}
                  >
                    <label>
                      Withdraw SOL
                      <input
                        inputMode="decimal"
                        value={agentAmount}
                        onChange={(e) => setAgentAmount(e.target.value)}
                        placeholder="0.00"
                      />
                    </label>
                    <label>
                      Destination
                      <input
                        value={agentTo}
                        onChange={(e) => setAgentTo(e.target.value)}
                        placeholder="Connected wallet"
                        spellCheck={false}
                      />
                    </label>
                    <div className="adash__row">
                      <button
                        type="button"
                        disabled={busy || balanceSol == null}
                        onClick={() => setAgentAmount(maxWithdraw(balanceSol))}
                      >
                        Max
                      </button>
                      <button type="submit" disabled={busy || !agentAmount || !agentTo}>
                        Withdraw
                      </button>
                    </div>
                  </form>
                </>
              ) : (
                <p className="adash__hint">No session wallet yet.</p>
              )}
            </section>

            <section className="adash__panel">
              <header>
                <h2>Connected wallet</h2>
                <p>Phantom signs this send. Crab never holds this key.</p>
              </header>
              {ownerWallet ? (
                <>
                  <code className="adash__pk">{ownerWallet}</code>
                  <p className="adash__hint">
                    Balance{" "}
                    {ownerBalanceSol != null ? sol(ownerBalanceSol, 4) : "loading…"}
                  </p>
                  <form
                    className="adash__withdraw"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void withdrawPhantom();
                    }}
                  >
                    <label>
                      Withdraw SOL
                      <input
                        inputMode="decimal"
                        value={phantomAmount}
                        onChange={(e) => setPhantomAmount(e.target.value)}
                        placeholder="0.00"
                      />
                    </label>
                    <label>
                      Destination
                      <input
                        value={phantomTo}
                        onChange={(e) => setPhantomTo(e.target.value)}
                        placeholder="Destination address"
                        spellCheck={false}
                      />
                    </label>
                    <div className="adash__row">
                      <button
                        type="button"
                        disabled={busy || ownerBalanceSol == null}
                        onClick={() =>
                          setPhantomAmount(maxWithdraw(ownerBalanceSol))
                        }
                      >
                        Max
                      </button>
                      <button
                        type="submit"
                        disabled={busy || !phantomAmount || !phantomTo}
                      >
                        Withdraw
                      </button>
                    </div>
                  </form>
                </>
              ) : (
                <p className="adash__hint">Connect Phantom to withdraw.</p>
              )}
            </section>

            <section className="adash__panel">
              <header>
                <h2>Last tick</h2>
                <p>
                  {lastTick?.at
                    ? `${timeAgo(lastTick.at)}${lastTick.durationMs != null ? ` · ${lastTick.durationMs}ms` : ""}`
                    : "Waiting for first tick"}
                </p>
              </header>
              {lastTick ? (
                <ul className="adash__tick">
                  <li>
                    <span>Stage</span>
                    <strong>{lastTick.stageId || "—"}</strong>
                  </li>
                  <li>
                    <span>Entries</span>
                    <strong>
                      {(lastTick.entries || [])
                        .map((e) => `${e.symbol} ${e.status}`)
                        .join(", ") || "—"}
                    </strong>
                  </li>
                  <li>
                    <span>Exits</span>
                    <strong>
                      {(lastTick.exits || [])
                        .map((e) => `${e.symbol} ${e.status}`)
                        .join(", ") || "—"}
                    </strong>
                  </li>
                  <li>
                    <span>Rejects</span>
                    <strong>
                      {(lastTick.rejects || [])
                        .slice(0, 4)
                        .map((e) => `${e.symbol}${e.reason ? `: ${e.reason}` : ""}`)
                        .join(" · ") || "—"}
                    </strong>
                  </li>
                  <li>
                    <span>Open after</span>
                    <strong>{lastTick.openAfter ?? "—"}</strong>
                  </li>
                </ul>
              ) : (
                <p className="adash__hint">
                  Arm the agent or hit Tick now to see activity.
                </p>
              )}
            </section>
          </div>

          <section className="adash__panel adash__panel--wide">
            <header>
              <h2>Open portfolio</h2>
              <p>
                {openPositions.length
                  ? "Marks update on each agent tick / refresh"
                  : "No open positions"}
              </p>
            </header>
            {openPositions.length ? (
              <div className="adash__table-wrap">
                <table className="adash__table">
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>Mode</th>
                      <th>Entry</th>
                      <th>Mark</th>
                      <th>Change</th>
                      <th>Size</th>
                      <th>uPnL</th>
                      <th>SL / TP</th>
                      <th>Opened</th>
                    </tr>
                  </thead>
                  <tbody>
                    {openPositions.map((p) => {
                      const mark = p.markPriceUsd ?? p.entryPriceUsd;
                      const ch =
                        p.entryPriceUsd > 0
                          ? ((mark - p.entryPriceUsd) / p.entryPriceUsd) * 100
                          : 0;
                      return (
                        <tr key={p.id}>
                          <td data-label="Symbol">
                            <strong>{p.symbol}</strong>
                            {p.thesis ? (
                              <em className="adash__thesis">{p.thesis}</em>
                            ) : null}
                          </td>
                          <td data-label="Mode">{modeLabel(p.mode)}</td>
                          <td data-label="Entry">${p.entryPriceUsd.toPrecision(4)}</td>
                          <td data-label="Mark">${mark.toPrecision(4)}</td>
                          <td data-label="Change" className={ch >= 0 ? "up" : "down"}>{pct(ch)}</td>
                          <td data-label="Size">{p.entrySol.toFixed(3)} SOL</td>
                          <td
                            data-label="uPnL"
                            className={
                              (p.unrealizedPnl ?? 0) >= 0 ? "up" : "down"
                            }
                          >
                            {sol(p.unrealizedPnl ?? 0, 4)}
                          </td>
                          <td data-label="SL / TP">
                            {p.stopLossPct != null ? `${p.stopLossPct}%` : "—"} /{" "}
                            {p.takeProfitPct != null
                              ? `${p.takeProfitPct}%`
                              : "—"}
                          </td>
                          <td data-label="Opened">{timeAgo(p.openedAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="adash__hint">
                When the agent buys, positions land here with live marks.
              </p>
            )}
          </section>

          <div className="adash__grid">
            <section className="adash__panel">
              <header>
                <h2>Trade ledger</h2>
                <p>Orders the agent proposed and filled</p>
              </header>
              {orders.length ? (
                <ul className="adash__ledger">
                  {orders.slice(0, 24).map((o) => (
                    <li key={o.id}>
                      <div>
                        <strong className={o.side === "BUY" ? "up" : "down"}>
                          {o.side}
                        </strong>{" "}
                        <span>{o.symbol}</span>
                        <em>{o.amountSol.toFixed(3)} SOL</em>
                      </div>
                      <p>
                        {o.status} · {modeLabel(o.mode)} · {timeAgo(o.createdAt)}
                      </p>
                      <p className="adash__reason">{o.reason}</p>
                      {o.signature ? (
                        <a
                          href={`https://solscan.io/tx/${o.signature}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Tx {o.signature.slice(0, 8)}…
                        </a>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="adash__hint">No orders yet.</p>
              )}
            </section>

            <section className="adash__panel">
              <header>
                <h2>Closed / recent</h2>
                <p>Realized exits from the agent</p>
              </header>
              {closedPositions.length ? (
                <ul className="adash__ledger">
                  {closedPositions.map((p) => (
                    <li key={p.id}>
                      <div>
                        <strong>{p.symbol}</strong>
                        <em
                          className={
                            (p.realizedPnl ?? 0) >= 0 ? "up" : "down"
                          }
                        >
                          {sol(p.realizedPnl ?? 0, 4)}
                        </em>
                      </div>
                      <p>
                        {p.status} · {modeLabel(p.mode)} · closed{" "}
                        {timeAgo(p.closedAt)}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="adash__hint">No closed positions yet.</p>
              )}
            </section>
          </div>

          <section className="adash__panel adash__receipts">
            <header>
              <h2>Receipts</h2>
              <p>Every agent action, with the Solana transaction when one was sent</p>
            </header>
            {receipts.length ? (
              <div>
                {receipts.map((row) => (
                  <article className="adash__receipt" key={row.id}>
                    <header>
                      <strong>{row.title}</strong>
                      <span>{row.detail}</span>
                      <em>{timeAgo(row.at)}</em>
                    </header>
                    {row.signature ? (
                      <div className="adash__hash">
                        <code>{row.signature}</code>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(row.signature || "");
                            flash("Transaction copied");
                          }}
                        >
                          Copy
                        </button>
                        <a
                          href={`https://solscan.io/tx/${row.signature}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Verify
                        </a>
                      </div>
                    ) : (
                      <p className="adash__hint">
                        No chain transaction. This action stayed on the desk.
                      </p>
                    )}
                  </article>
                ))}
              </div>
            ) : (
              <p className="adash__hint">
                Receipts show up here after the agent proposes, fills, or withdraws.
              </p>
            )}
          </section>

          {killed ? (
            <p className="adash__banner">
              Kill switch is ON — agent may exit risk but will not open new
              trades. Clear Kill when ready.
            </p>
          ) : null}
        </main>
      )}
      <footer className="adash__foot">
        <DataAttribution />
      </footer>
    </div>
  );
}
