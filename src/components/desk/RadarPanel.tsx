"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import { DataAttribution } from "../DataAttribution";
import type { GemCard } from "@/lib/radar/types";

export function RadarPanel({
  onTrade,
}: {
  onTrade: (gem: GemCard) => void;
}) {
  const [gems, setGems] = useState<GemCard[]>([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<GemCard | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(query?: string) {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ gems: GemCard[] }>(
        `/api/radar${query ? `?q=${encodeURIComponent(query)}` : ""}`,
      );
      setGems(data.gems || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Radar failed");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <section className="panel">
      <header className="panel__head">
        <div>
          <p className="eyebrow">Gem Radar</p>
          <h2>Underdog detector</h2>
        </div>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void load(q);
          }}
        >
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search long-tail…"
          />
          <button type="submit" className="btn btn--primary" disabled={loading}>
            {loading ? "Scanning…" : "Scan"}
          </button>
        </form>
      </header>

      {error ? <p className="hint">{error}</p> : null}
      <DataAttribution />

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Score</th>
              <th>Token</th>
              <th>Style</th>
              <th>24h</th>
              <th>Mcap</th>
              <th>Heat</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {gems.map((g) => (
              <tr key={g.coingeckoId} onClick={() => setSelected(g)}>
                <td>
                  <strong className={g.score >= 70 ? "good" : ""}>{g.score}</strong>
                </td>
                <td>
                  <div className="token-cell">
                    <strong>{g.symbol}</strong>
                    <span>{g.name}</span>
                  </div>
                </td>
                <td>
                  <span className="pill">
                    {g.style === "scalp"
                      ? "Agent"
                      : g.style === "swing"
                        ? "Swing"
                        : g.style === "hold"
                          ? "Hold"
                          : g.style}
                  </span>
                </td>
                <td>{g.change24h != null ? `${g.change24h.toFixed(1)}%` : "—"}</td>
                <td>
                  {g.marketCap != null
                    ? `$${Math.round(g.marketCap).toLocaleString()}`
                    : "—"}
                </td>
                <td>{g.bucketHeat}</td>
                <td>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={!g.mint}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTrade(g);
                    }}
                  >
                    Desk trade
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected ? (
        <aside className="drawer">
          <h3>
            {selected.symbol} · {selected.score}/100
          </h3>
          <ul>
            {selected.thesis.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          {selected.flags.length ? (
            <div className="flags">
              {selected.flags.map((f) => (
                <span key={f}>{f}</span>
              ))}
            </div>
          ) : null}
          <p className="hint">Invalidation: {selected.invalidation}</p>
          <a href={selected.coingeckoUrl} target="_blank" rel="noreferrer">
            CoinGecko ↗
          </a>
        </aside>
      ) : null}
    </section>
  );
}
