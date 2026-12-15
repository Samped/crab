"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api-client";

type AgentPayload = {
  agent: {
    enabled: boolean;
    mode: "SCALP" | "SWING" | "HOLD";
    dailyPnlSol: number;
    lastRunAt?: string;
    killSwitch?: boolean;
  } | null;
  positions: Array<Record<string, unknown>>;
  orders: Array<Record<string, unknown>>;
};

export function AgentPanel({
  policyKill,
  onRefreshDesk,
}: {
  policyKill?: boolean;
  onRefreshDesk: () => void;
}) {
  const [data, setData] = useState<AgentPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const d = await api<AgentPayload>("/api/desk/agent");
    setData(d);
  }, []);

  useEffect(() => {
    void load().catch((e) => setMsg(String(e.message || e)));
  }, [load]);

  async function patchAgent(body: Record<string, unknown>) {
    setBusy(true);
    try {
      await api("/api/desk/agent", { method: "PATCH", json: body });
      await load();
      onRefreshDesk();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "failed");
    } finally {
      setBusy(false);
    }
  }

  async function tick() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await api<{ skipped?: boolean; reason?: string; result?: { status: string } }>(
        "/api/desk/agent",
        { method: "POST", json: { action: "tick" } },
      );
      setMsg(
        res.skipped
          ? `Skipped: ${res.reason}`
          : `Tick → ${res.result?.status || "done"}`,
      );
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "tick failed");
    } finally {
      setBusy(false);
    }
  }

  const agent = data?.agent;

  return (
    <section className="panel">
      <header className="panel__head">
        <div>
          <p className="eyebrow">Delegated Desk Agent</p>
          <h2>Auto agent / hold / exit</h2>
        </div>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy}
            onClick={() => patchAgent({ enabled: !agent?.enabled })}
          >
            {agent?.enabled ? "Pause agent" : "Enable agent"}
          </button>
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void tick()}>
            Run tick
          </button>
        </div>
      </header>

      {policyKill ? (
        <p className="banner danger">Kill switch is ON — no new risk accepted.</p>
      ) : null}
      {msg ? <p className="hint">{msg}</p> : null}

      <div className="stat-row">
        <div>
          <span>Mode</span>
          <select
            value={agent?.mode || "SCALP"}
            onChange={(e) => patchAgent({ mode: e.target.value })}
            disabled={busy}
          >
            <option value="SCALP">Agent</option>
            <option value="SWING">Swing</option>
            <option value="HOLD">Hold</option>
          </select>
        </div>
        <div>
          <span>Daily PnL (SOL)</span>
          <strong>{agent?.dailyPnlSol?.toFixed?.(4) ?? "0"}</strong>
        </div>
        <div>
          <span>Last run</span>
          <strong>
            {agent?.lastRunAt
              ? new Date(agent.lastRunAt).toLocaleTimeString()
              : "—"}
          </strong>
        </div>
      </div>

      <h3>Open / recent positions</h3>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Symbol</th>
              <th>Mode</th>
              <th>Status</th>
              <th>Entry SOL</th>
              <th>Realized</th>
            </tr>
          </thead>
          <tbody>
            {(data?.positions || []).map((p) => (
              <tr key={String(p.id)}>
                <td>{String(p.symbol)}</td>
                <td>
                  {p.mode === "SCALP"
                    ? "Agent"
                    : p.mode === "SWING"
                      ? "Swing"
                      : p.mode === "HOLD"
                        ? "Hold"
                        : String(p.mode)}
                </td>
                <td>{String(p.status)}</td>
                <td>{String(p.entrySol)}</td>
                <td>{String(p.realizedPnl)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Order ledger</h3>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Side</th>
              <th>Symbol</th>
              <th>Status</th>
              <th>SOL</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {(data?.orders || []).map((o) => (
              <tr key={String(o.id)}>
                <td>{String(o.side)}</td>
                <td>{String(o.symbol)}</td>
                <td>{String(o.status)}</td>
                <td>{String(o.amountSol)}</td>
                <td className="truncate">{String(o.reason)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
