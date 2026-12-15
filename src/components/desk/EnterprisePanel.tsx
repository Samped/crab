"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";

export function EnterprisePanel({
  policy,
  onPolicy,
}: {
  policy: Record<string, unknown> | null;
  onPolicy: () => void;
}) {
  const [keys, setKeys] = useState<Array<{ id: string; name: string; prefix: string }>>([]);
  const [members, setMembers] = useState<Array<{ id: string; role: string; user: { wallet: string } }>>([]);
  const [inviteWallet, setInviteWallet] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    maxPositionSol: 0.2,
    maxDailyLossSol: 0.5,
    maxOpenPositions: 5,
    killSwitch: false,
  });

  useEffect(() => {
    if (policy) {
      setDraft({
        maxPositionSol: Number(policy.maxPositionSol ?? 0.2),
        maxDailyLossSol: Number(policy.maxDailyLossSol ?? 0.5),
        maxOpenPositions: Number(policy.maxOpenPositions ?? 5),
        killSwitch: Boolean(policy.killSwitch),
      });
    }
  }, [policy]);

  useEffect(() => {
    void api<{ keys: typeof keys }>("/api/enterprise/keys").then((d) => setKeys(d.keys));
    void api<{ members: typeof members }>("/api/enterprise/members").then((d) =>
      setMembers(d.members),
    );
  }, []);

  async function savePolicy() {
    await api("/api/desk/policy", { method: "PATCH", json: draft });
    onPolicy();
  }

  async function createKey() {
    const res = await api<{ key: { secret: string } }>("/api/enterprise/keys", {
      method: "POST",
      json: { name: "desk-api" },
    });
    setSecret(res.key.secret);
    const d = await api<{ keys: typeof keys }>("/api/enterprise/keys");
    setKeys(d.keys);
  }

  async function invite() {
    await api("/api/enterprise/members", {
      method: "POST",
      json: { wallet: inviteWallet, role: "TRADER" },
    });
    setInviteWallet("");
    const d = await api<{ members: typeof members }>("/api/enterprise/members");
    setMembers(d.members);
  }

  return (
    <section className="panel">
      <header className="panel__head">
        <div>
          <p className="eyebrow">Enterprise</p>
          <h2>Risk, seats, API, export</h2>
        </div>
      </header>

      <div className="cardish">
        <h3>Risk policy</h3>
        <div className="form-grid">
          <label>
            Max position (SOL)
            <input
              type="number"
              step="0.01"
              value={draft.maxPositionSol}
              onChange={(e) =>
                setDraft((d) => ({ ...d, maxPositionSol: Number(e.target.value) }))
              }
            />
          </label>
          <label>
            Max daily loss (SOL)
            <input
              type="number"
              step="0.01"
              value={draft.maxDailyLossSol}
              onChange={(e) =>
                setDraft((d) => ({ ...d, maxDailyLossSol: Number(e.target.value) }))
              }
            />
          </label>
          <label>
            Max open positions
            <input
              type="number"
              value={draft.maxOpenPositions}
              onChange={(e) =>
                setDraft((d) => ({ ...d, maxOpenPositions: Number(e.target.value) }))
              }
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={draft.killSwitch}
              onChange={(e) =>
                setDraft((d) => ({ ...d, killSwitch: e.target.checked }))
              }
            />
            Kill switch
          </label>
        </div>
        <button type="button" className="btn btn--primary" onClick={() => void savePolicy()}>
          Save policy
        </button>
      </div>

      <div className="cardish">
        <h3>Seats</h3>
        <ul>
          {members.map((m) => (
            <li key={m.id}>
              {m.user.wallet.slice(0, 4)}…{m.user.wallet.slice(-4)} · {m.role}
            </li>
          ))}
        </ul>
        <div className="inline-form">
          <input
            placeholder="Invite wallet"
            value={inviteWallet}
            onChange={(e) => setInviteWallet(e.target.value)}
          />
          <button type="button" className="btn btn--ghost" onClick={() => void invite()}>
            Add trader
          </button>
        </div>
      </div>

      <div className="cardish">
        <h3>API keys</h3>
        <ul>
          {keys.map((k) => (
            <li key={k.id}>
              {k.name} · {k.prefix}…
            </li>
          ))}
        </ul>
        <button type="button" className="btn btn--ghost" onClick={() => void createKey()}>
          Create key
        </button>
        {secret ? (
          <p className="hint">
            Copy now: <code>{secret}</code>
          </p>
        ) : null}
      </div>

      <div className="btn-row">
        <a className="btn btn--ghost" href="/api/enterprise/export?kind=audit">
          Export audit CSV
        </a>
        <a className="btn btn--ghost" href="/api/enterprise/export?kind=pnl">
          Export PnL CSV
        </a>
      </div>
    </section>
  );
}
