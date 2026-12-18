"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  SCREENER_PRESETS,
  countActiveFilters,
  type ScreenerPrefs,
} from "@/lib/desk/screener-prefs";
import {
  SCALP_PRESETS,
  mergeScalpConfig,
  type AgentScalpConfig,
} from "@/lib/agent/scalp-config";
import type { ResearchOpportunity } from "@/lib/research/types";
import type { ScalpWatch } from "@/lib/agent/scalp-watch-plan";
import { ScalpWatchPanel } from "./ScalpWatchPanel";
import {
  buildHuntCapLadder,
  fmtMc,
  type HuntCapPick,
} from "@/lib/research/hunt-cap-ladder";

export type DeskConfigTab = "filter" | "agent" | "policy" | "hunt" | "scalp" | null;

export type DeskAgentDraft = {
  enabled: boolean;
  mode: "SCALP" | "SWING" | "HOLD";
  equityUsd: number;
  tickMs: number;
  maxConcurrent: number | null;
  dailyPnlSol?: number;
  scalpConfig?: AgentScalpConfig;
};

export type DeskPolicyDraft = {
  maxPositionSol: number;
  maxDailyLossSol: number;
  maxDrawdownPct: number;
  maxOpenPositions: number;
  allowScalp: boolean;
  allowSwing: boolean;
  allowHold: boolean;
  killSwitch: boolean;
  mintDenylistJson: string;
  venueAllowlistJson: string;
};

type Props = {
  searchQ: string;
  onSearchQ: (v: string) => void;
  onSearchSubmit: () => void;
  searchBusy?: boolean;

  prefs: ScreenerPrefs;
  onPrefs: (next: ScreenerPrefs | ((p: ScreenerPrefs) => ScreenerPrefs)) => void;

  tab: DeskConfigTab;
  onTab: (t: DeskConfigTab) => void;

  agent: DeskAgentDraft | null;
  onPatchAgent: (body: Record<string, unknown>) => Promise<void>;
  onTick: () => void;
  onFlatten: () => void;
  agentBusy?: boolean;
  scalpConfig: AgentScalpConfig;
  onScalpConfig: (
    next: AgentScalpConfig | ((c: AgentScalpConfig) => AgentScalpConfig),
  ) => void;
  onSaveScalpConfig: (cfg: AgentScalpConfig) => Promise<void>;

  policy: DeskPolicyDraft | null;
  onSavePolicy: (draft: DeskPolicyDraft) => Promise<void>;
  policyBusy?: boolean;

  /** Hunt tab — research ladder low → mid → high cap */
  huntOpportunities?: ResearchOpportunity[];
  huntBusy?: boolean;
  huntLive?: boolean;
  huntSummary?: string | null;
  onOpenHunt: () => void;
  onRunHunt: () => void;
  onToggleHuntLive: () => void;
  onSelectHuntPick: (mint: string) => void;

  scalpPlans?: ScalpWatch[];
  onSaveScalpPlans?: (plans: ScalpWatch[], arm: boolean) => Promise<void>;

  deskReady: boolean;
};

function numOrNull(raw: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function HuntPickRow({
  pick,
  onSelect,
}: {
  pick: HuntCapPick;
  onSelect: () => void;
}) {
  const o = pick.opportunity;
  return (
    <li>
      <button type="button" className="desk-cfg__hunt-pick" onClick={onSelect}>
        <div className="desk-cfg__hunt-pick-top">
          <strong>{o.symbol}</strong>
          <span className="desk-cfg__hunt-score">{pick.score}</span>
          {o.urgency ? (
            <em className={`desk-cfg__hunt-urg desk-cfg__hunt-urg--${o.urgency.toLowerCase()}`}>
              {o.urgency}
            </em>
          ) : null}
          <span className="desk-cfg__hunt-mc">
            {pick.mcUsd != null ? `$${fmtMc(pick.mcUsd)}` : "MC —"}
          </span>
        </div>
        <p className="desk-cfg__hunt-thesis">
          {o.headline || o.profitThesis || o.rankReason}
        </p>
        <ul className="desk-cfg__hunt-reasons">
          {pick.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </button>
    </li>
  );
}

export function DeskConfigMenu({
  searchQ,
  onSearchQ,
  onSearchSubmit,
  searchBusy,
  prefs,
  onPrefs,
  tab,
  onTab,
  agent,
  onPatchAgent,
  onTick,
  onFlatten,
  agentBusy,
  scalpConfig,
  onScalpConfig,
  onSaveScalpConfig,
  policy,
  onSavePolicy,
  policyBusy,
  huntOpportunities = [],
  huntBusy,
  huntLive,
  huntSummary,
  onOpenHunt,
  onRunHunt,
  onToggleHuntLive,
  onSelectHuntPick,
  scalpPlans = [],
  onSaveScalpPlans,
  deskReady,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const searchId = useId();
  const [policyDraft, setPolicyDraft] = useState<DeskPolicyDraft | null>(null);
  const [savedFlash, setSavedFlash] = useState<string | null>(null);
  /** Avoid SSR/client badge mismatch (localStorage prefs / late desk payload) */
  const [badgesReady, setBadgesReady] = useState(false);
  const activeFilters = countActiveFilters(prefs);
  const huntLadder = useMemo(
    () => buildHuntCapLadder(huntOpportunities, { perTier: 3 }),
    [huntOpportunities],
  );

  useEffect(() => {
    setBadgesReady(true);
  }, []);

  function setScalp<K extends keyof AgentScalpConfig>(
    key: K,
    value: AgentScalpConfig[K],
  ) {
    onScalpConfig((c) => ({ ...c, [key]: value }));
  }

  useEffect(() => {
    if (policy) setPolicyDraft({ ...policy });
  }, [policy]);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) onTab(null);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onTab(null);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [onTab]);

  function setPref<K extends keyof ScreenerPrefs>(key: K, value: ScreenerPrefs[K]) {
    onPrefs((p) => ({ ...p, [key]: value }));
  }

  function applyPreset(id: string) {
    const preset = SCREENER_PRESETS.find((x) => x.id === id);
    if (!preset) return;
    onPrefs((p) => ({ ...p, ...preset.prefs }));
  }

  async function flash(msg: string) {
    setSavedFlash(msg);
    window.setTimeout(() => setSavedFlash(null), 1800);
  }

  return (
    <div className="desk-cfg" ref={rootRef}>
      <div className="desk-cfg__tabs" role="tablist" aria-label="Desk configuration">
        {(
          [
            [
              "filter",
              "Filter",
              badgesReady && activeFilters > 0 ? String(activeFilters) : null,
            ],
            [
              "agent",
              "Agent",
              badgesReady && agent?.enabled ? "ON" : null,
            ],
            [
              "policy",
              "Policy",
              badgesReady && policy?.killSwitch ? "KILL" : null,
            ],
            [
              "hunt",
              "Hunt",
              badgesReady && huntLive
                ? "LIVE"
                : badgesReady && huntLadder.path.length
                  ? String(huntLadder.path.length)
                  : null,
            ],
            [
              "scalp",
              "Scalp",
              badgesReady &&
              scalpPlans.some((plan) => plan.status === "watching" || plan.status === "live")
                ? String(
                    scalpPlans.filter(
                      (plan) => plan.status === "watching" || plan.status === "live",
                    ).length,
                  )
                : null,
            ],
          ] as const
        ).map(([id, label, badge]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "on" : ""}
            onClick={() => {
              const next = tab === id ? null : id;
              onTab(next);
              if (next === "hunt") onOpenHunt();
            }}
          >
            {label}
            {badge ? <em>{badge}</em> : null}
          </button>
        ))}
      </div>

      <form
        className="desk-cfg__search"
        onSubmit={(e) => {
          e.preventDefault();
          onSearchSubmit();
        }}
      >
        <label className="sr-only" htmlFor={searchId}>
          Search mint, name, or symbol
        </label>
        <input
          id={searchId}
          value={searchQ}
          onChange={(e) => onSearchQ(e.target.value)}
          placeholder="Search all Solana — mint, name, symbol"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" disabled={searchBusy}>
          {searchBusy ? "…" : "Go"}
        </button>
      </form>

      {tab ? (
        <div className="desk-cfg__panel" role="tabpanel">
          {tab === "filter" ? (
            <div className="desk-cfg__body">
              <header className="desk-cfg__head">
                <div>
                  <p className="desk-cfg__eye">Screener</p>
                  <h3>Filter noise · find gems</h3>
                </div>
                <button
                  type="button"
                  className="desk-cfg__ghost"
                  onClick={() =>
                    onPrefs({
                      maxMarketCapUsd: null,
                      minMarketCapUsd: null,
                      maxAgeHours: null,
                      minAgeHours: null,
                      minLiquidityUsd: null,
                      maxLiquidityUsd: null,
                      minVolume1hUsd: null,
                      minChange1hPct: null,
                      maxChange1hPct: null,
                      minHuntScore: null,
                      minProfitScore: null,
                      minSafetyScore: null,
                      minExecQuality: null,
                      maxImpact1SolPct: null,
                      urgency: "ALL",
                      action: "ALL",
                      requireNoVeto: false,
                      requireMintRenounced: false,
                      requireFreezeRenounced: false,
                      hideAvoid: true,
                      minPressure: null,
                      sortBy: "volume",
                    })
                  }
                >
                  Reset
                </button>
              </header>

              <p className="desk-cfg__hint" style={{ marginTop: 0 }}>
                Appearance — how Solana tokens show up in All. Search hits the
                whole chain; Hunt/Research still use the ranked desk.
              </p>

              <div className="desk-cfg__presets">
                {SCREENER_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    title={p.hint}
                    onClick={() => applyPreset(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="desk-cfg__grid desk-cfg__grid--focus">
                <label>
                  Max MC ($)
                  <input
                    type="number"
                    min={0}
                    placeholder="e.g. 45000"
                    value={prefs.maxMarketCapUsd ?? ""}
                    onChange={(e) =>
                      setPref("maxMarketCapUsd", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Min volume 1h ($)
                  <input
                    type="number"
                    min={0}
                    placeholder="e.g. 5000"
                    value={prefs.minVolume1hUsd ?? ""}
                    onChange={(e) =>
                      setPref("minVolume1hUsd", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Min pressure
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    placeholder="0.55 = 55% buys"
                    value={prefs.minPressure ?? ""}
                    onChange={(e) =>
                      setPref("minPressure", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Sort by
                  <select
                    value={prefs.sortBy}
                    onChange={(e) =>
                      setPref(
                        "sortBy",
                        e.target.value as ScreenerPrefs["sortBy"],
                      )
                    }
                  >
                    <option value="volume">Volume</option>
                    <option value="mc">Market cap</option>
                    <option value="pressure">Pressure</option>
                    <option value="change">1h change</option>
                    <option value="age">Newest</option>
                  </select>
                </label>
                <label>
                  Min MC ($)
                  <input
                    type="number"
                    min={0}
                    placeholder="—"
                    value={prefs.minMarketCapUsd ?? ""}
                    onChange={(e) =>
                      setPref("minMarketCapUsd", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Max age (h)
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    placeholder="e.g. 6"
                    value={prefs.maxAgeHours ?? ""}
                    onChange={(e) =>
                      setPref("maxAgeHours", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Min age (h)
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    value={prefs.minAgeHours ?? ""}
                    onChange={(e) =>
                      setPref("minAgeHours", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Min liquidity ($)
                  <input
                    type="number"
                    min={0}
                    placeholder="e.g. 10000"
                    value={prefs.minLiquidityUsd ?? ""}
                    onChange={(e) =>
                      setPref("minLiquidityUsd", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Max liquidity ($)
                  <input
                    type="number"
                    min={0}
                    value={prefs.maxLiquidityUsd ?? ""}
                    onChange={(e) =>
                      setPref("maxLiquidityUsd", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Min hunt score
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={prefs.minHuntScore ?? ""}
                    onChange={(e) =>
                      setPref("minHuntScore", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Min 1h %
                  <input
                    type="number"
                    step={0.1}
                    value={prefs.minChange1hPct ?? ""}
                    onChange={(e) =>
                      setPref("minChange1hPct", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Max 1h %
                  <input
                    type="number"
                    step={0.1}
                    value={prefs.maxChange1hPct ?? ""}
                    onChange={(e) =>
                      setPref("maxChange1hPct", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Min safety
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={prefs.minSafetyScore ?? ""}
                    onChange={(e) =>
                      setPref("minSafetyScore", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Min exec quality
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={prefs.minExecQuality ?? ""}
                    onChange={(e) =>
                      setPref("minExecQuality", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Max 1 SOL impact %
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={prefs.maxImpact1SolPct ?? ""}
                    onChange={(e) =>
                      setPref("maxImpact1SolPct", numOrNull(e.target.value))
                    }
                  />
                </label>
                <label>
                  Urgency
                  <select
                    value={prefs.urgency}
                    onChange={(e) =>
                      setPref(
                        "urgency",
                        e.target.value as ScreenerPrefs["urgency"],
                      )
                    }
                  >
                    <option value="ALL">All</option>
                    <option value="NOW">NOW</option>
                    <option value="SOON">SOON</option>
                    <option value="LATER">LATER</option>
                  </select>
                </label>
                <label>
                  Action
                  <select
                    value={prefs.action}
                    onChange={(e) =>
                      setPref(
                        "action",
                        e.target.value as ScreenerPrefs["action"],
                      )
                    }
                  >
                    <option value="ALL">All</option>
                    <option value="ENTER">ENTER</option>
                    <option value="WATCH">WATCH</option>
                    <option value="AVOID">AVOID</option>
                  </select>
                </label>
              </div>

              <div className="desk-cfg__checks">
                <label>
                  <input
                    type="checkbox"
                    checked={prefs.requireNoVeto}
                    onChange={(e) => setPref("requireNoVeto", e.target.checked)}
                  />
                  No on-chain veto
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={prefs.requireMintRenounced}
                    onChange={(e) =>
                      setPref("requireMintRenounced", e.target.checked)
                    }
                  />
                  Mint renounced
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={prefs.requireFreezeRenounced}
                    onChange={(e) =>
                      setPref("requireFreezeRenounced", e.target.checked)
                    }
                  />
                  Freeze renounced
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={prefs.hideAvoid}
                    onChange={(e) => setPref("hideAvoid", e.target.checked)}
                  />
                  Hide AVOID
                </label>
              </div>
            </div>
          ) : null}

          {tab === "agent" ? (
            <div className="desk-cfg__body">
              <header className="desk-cfg__head">
                <div>
                  <p className="desk-cfg__eye">Agent brain</p>
                  <h3>Customize agent</h3>
                </div>
                <button
                  type="button"
                  className="desk-cfg__primary"
                  disabled={!deskReady || agentBusy}
                  onClick={() =>
                    void onSaveScalpConfig(scalpConfig).then(() =>
                      flash("Agent config saved"),
                    )
                  }
                >
                  Save brain
                </button>
              </header>

              {!deskReady ? (
                <p className="desk-cfg__hint">
                  Connect wallet to arm and persist agent settings.
                </p>
              ) : (
                <>
                  <div className="desk-cfg__row">
                    <button
                      type="button"
                      className={`desk-cfg__primary ${agent?.enabled ? "on" : ""}`}
                      disabled={agentBusy || !agent}
                      onClick={() =>
                        void onPatchAgent({
                          enabled: !agent?.enabled,
                          tickMs: scalpConfig.preferredTickMs,
                          maxConcurrent:
                            scalpConfig.maxConcurrentOverride ??
                            agent?.maxConcurrent ??
                            null,
                          scalpConfigJson: scalpConfig,
                        }).then(() =>
                          flash(agent?.enabled ? "Paused" : "Armed"),
                        )
                      }
                    >
                      {agent?.enabled ? "Armed — pause" : "Arm with this brain"}
                    </button>
                    <button
                      type="button"
                      className="desk-cfg__ghost"
                      disabled={agentBusy || !agent?.enabled}
                      onClick={() => onTick()}
                    >
                      Tick now
                    </button>
                    <button
                      type="button"
                      className="desk-cfg__ghost"
                      disabled={agentBusy}
                      onClick={() => onFlatten()}
                    >
                      Flatten
                    </button>
                  </div>

                  <div className="desk-cfg__presets">
                    {SCALP_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        title={p.hint}
                        className={
                          scalpConfig.profile === p.id ? "on" : undefined
                        }
                        onClick={() =>
                          onScalpConfig(mergeScalpConfig(p.config))
                        }
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <p className="desk-cfg__hint" style={{ marginTop: 0 }}>
                    Memes move fast — tune profit margins, trails, and how wide
                    the agent may hunt. Full autonomy authorizes chain-wide
                    entries when armed.
                  </p>

                  <div className="desk-cfg__checks">
                    <label>
                      <input
                        type="checkbox"
                        checked={scalpConfig.fullAutonomy}
                        onChange={(e) =>
                          setScalp("fullAutonomy", e.target.checked)
                        }
                      />
                      Full autonomy (agent picks trades)
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={scalpConfig.ignoreCalibHalt}
                        onChange={(e) =>
                          setScalp("ignoreCalibHalt", e.target.checked)
                        }
                      />
                      Ignore calib halt
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={scalpConfig.aggressiveFadeKill}
                        onChange={(e) =>
                          setScalp("aggressiveFadeKill", e.target.checked)
                        }
                      />
                      Aggressive narrative fade sells
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={scalpConfig.allowMintAuthLive}
                        onChange={(e) =>
                          setScalp("allowMintAuthLive", e.target.checked)
                        }
                      />
                      Allow live mint authority
                    </label>
                  </div>

                  <p className="desk-cfg__eye" style={{ marginTop: "0.85rem" }}>
                    Hunt &amp; entries
                  </p>
                  <div className="desk-cfg__grid">
                    <label>
                      Hunt scope
                      <select
                        value={scalpConfig.huntScope}
                        onChange={(e) =>
                          setScalp(
                            "huntScope",
                            e.target.value as AgentScalpConfig["huntScope"],
                          )
                        }
                      >
                        <option value="selective">Selective (hunt desk)</option>
                        <option value="wide">Wide (+ hot tape)</option>
                        <option value="anywhere">
                          Anywhere on Solana
                        </option>
                      </select>
                    </label>
                    <label>
                      Urgency gate
                      <select
                        value={scalpConfig.urgencyGate}
                        onChange={(e) =>
                          setScalp(
                            "urgencyGate",
                            e.target.value as AgentScalpConfig["urgencyGate"],
                          )
                        }
                      >
                        <option value="NOW">NOW only</option>
                        <option value="NOW_SOON">NOW + SOON</option>
                        <option value="ENTER_ANY">Any ENTER/WATCH</option>
                      </select>
                    </label>
                    <label>
                      Hunt score floor
                      <input
                        type="number"
                        min={40}
                        max={95}
                        value={scalpConfig.huntScoreFloor}
                        onChange={(e) =>
                          setScalp(
                            "huntScoreFloor",
                            Number(e.target.value) || 70,
                          )
                        }
                      />
                    </label>
                    <label>
                      Size aggression
                      <input
                        type="number"
                        min={0.5}
                        max={2.5}
                        step={0.1}
                        value={scalpConfig.sizeAggression}
                        onChange={(e) =>
                          setScalp(
                            "sizeAggression",
                            Number(e.target.value) || 1,
                          )
                        }
                      />
                    </label>
                    <label>
                      Entries / tick
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={scalpConfig.maxEntriesPerTick}
                        onChange={(e) =>
                          setScalp(
                            "maxEntriesPerTick",
                            Math.max(1, Number(e.target.value) || 1),
                          )
                        }
                      />
                    </label>
                    <label>
                      Max concurrent
                      <input
                        type="number"
                        min={1}
                        max={10}
                        placeholder="stage"
                        value={scalpConfig.maxConcurrentOverride ?? ""}
                        onChange={(e) => {
                          const v = numOrNull(e.target.value);
                          setScalp(
                            "maxConcurrentOverride",
                            v == null
                              ? null
                              : Math.max(1, Math.min(10, v)),
                          );
                        }}
                      />
                    </label>
                    <label>
                      Min safety
                      <input
                        type="number"
                        min={30}
                        max={90}
                        value={scalpConfig.minSafety}
                        onChange={(e) =>
                          setScalp("minSafety", Number(e.target.value) || 60)
                        }
                      />
                    </label>
                    <label>
                      Min exec
                      <input
                        type="number"
                        min={20}
                        max={90}
                        value={scalpConfig.minExec}
                        onChange={(e) =>
                          setScalp("minExec", Number(e.target.value) || 50)
                        }
                      />
                    </label>
                    <label>
                      Min liquidity ($)
                      <input
                        type="number"
                        min={0}
                        value={scalpConfig.minLiquidityUsd}
                        onChange={(e) =>
                          setScalp(
                            "minLiquidityUsd",
                            Number(e.target.value) || 0,
                          )
                        }
                      />
                    </label>
                    <label>
                      Min entry pressure
                      <input
                        type="number"
                        min={0}
                        max={1}
                        step={0.05}
                        value={scalpConfig.minEntryPressure}
                        onChange={(e) =>
                          setScalp(
                            "minEntryPressure",
                            Number(e.target.value) || 0.5,
                          )
                        }
                      />
                    </label>
                    <label>
                      Cooloff after losses
                      <input
                        type="number"
                        min={0}
                        max={10}
                        value={scalpConfig.cooloffAfterLosses}
                        onChange={(e) =>
                          setScalp(
                            "cooloffAfterLosses",
                            Math.max(0, Number(e.target.value) || 0),
                          )
                        }
                      />
                    </label>
                    <label>
                      Preferred tick (ms)
                      <input
                        type="number"
                        min={8000}
                        max={120000}
                        step={1000}
                        value={scalpConfig.preferredTickMs}
                        onChange={(e) =>
                          setScalp(
                            "preferredTickMs",
                            Math.max(
                              8000,
                              Number(e.target.value) || 12000,
                            ),
                          )
                        }
                      />
                    </label>
                  </div>

                  <p className="desk-cfg__eye" style={{ marginTop: "0.85rem" }}>
                    Sell · profit margins (meme speed)
                  </p>
                  <div className="desk-cfg__grid">
                    <label>
                      Stop loss %
                      <input
                        type="number"
                        min={2}
                        max={40}
                        step={0.5}
                        value={scalpConfig.stopLossPct}
                        onChange={(e) =>
                          setScalp(
                            "stopLossPct",
                            Number(e.target.value) || 8,
                          )
                        }
                      />
                    </label>
                    <label>
                      Take profit %
                      <input
                        type="number"
                        min={4}
                        max={100}
                        step={1}
                        value={scalpConfig.takeProfitPct}
                        onChange={(e) =>
                          setScalp(
                            "takeProfitPct",
                            Number(e.target.value) || 18,
                          )
                        }
                      />
                    </label>
                    <label>
                      Partial TP at %
                      <input
                        type="number"
                        min={2}
                        max={50}
                        step={0.5}
                        value={scalpConfig.partialTpPct}
                        onChange={(e) =>
                          setScalp(
                            "partialTpPct",
                            Number(e.target.value) || 10,
                          )
                        }
                      />
                    </label>
                    <label>
                      Partial size (0–1)
                      <input
                        type="number"
                        min={0.1}
                        max={0.9}
                        step={0.05}
                        value={scalpConfig.partialFraction}
                        onChange={(e) =>
                          setScalp(
                            "partialFraction",
                            Number(e.target.value) || 0.4,
                          )
                        }
                      />
                    </label>
                    <label>
                      Trail activate %
                      <input
                        type="number"
                        min={3}
                        max={80}
                        step={1}
                        value={scalpConfig.trailActivatePct}
                        onChange={(e) =>
                          setScalp(
                            "trailActivatePct",
                            Number(e.target.value) || 12,
                          )
                        }
                      />
                    </label>
                    <label>
                      Trail giveback %
                      <input
                        type="number"
                        min={1}
                        max={30}
                        step={0.5}
                        value={scalpConfig.trailGivebackPct}
                        onChange={(e) =>
                          setScalp(
                            "trailGivebackPct",
                            Number(e.target.value) || 5,
                          )
                        }
                      />
                    </label>
                    <label>
                      Narrative peak %
                      <input
                        type="number"
                        min={5}
                        max={80}
                        value={scalpConfig.narrativePeakPct}
                        onChange={(e) =>
                          setScalp(
                            "narrativePeakPct",
                            Number(e.target.value) || 15,
                          )
                        }
                      />
                    </label>
                    <label>
                      Lock profit if fades to %
                      <input
                        type="number"
                        min={0}
                        max={40}
                        value={scalpConfig.minProfitLockPct}
                        onChange={(e) =>
                          setScalp(
                            "minProfitLockPct",
                            Number(e.target.value) || 5,
                          )
                        }
                      />
                    </label>
                    <label>
                      Max hold (min)
                      <input
                        type="number"
                        min={0}
                        max={240}
                        value={scalpConfig.maxHoldMinutes}
                        onChange={(e) =>
                          setScalp(
                            "maxHoldMinutes",
                            Math.max(0, Number(e.target.value) || 0),
                          )
                        }
                      />
                    </label>
                    <label>
                      Fade-kill below %
                      <input
                        type="number"
                        min={-5}
                        max={10}
                        step={0.5}
                        value={scalpConfig.fadeKillBelowPct}
                        onChange={(e) =>
                          setScalp(
                            "fadeKillBelowPct",
                            Number(e.target.value) || 0,
                          )
                        }
                      />
                    </label>
                    <label>
                      Respect winner ≥ %
                      <input
                        type="number"
                        min={0}
                        max={20}
                        value={scalpConfig.respectMinWinnerPct}
                        onChange={(e) =>
                          setScalp(
                            "respectMinWinnerPct",
                            Number(e.target.value) || 0,
                          )
                        }
                      />
                    </label>
                    <label>
                      Mode
                      <select
                        value={agent?.mode || "SCALP"}
                        disabled={agentBusy}
                        onChange={(e) =>
                          void onPatchAgent({ mode: e.target.value })
                        }
                      >
                        <option value="SCALP">Agent</option>
                        <option value="SWING">Swing</option>
                        <option value="HOLD">Hold</option>
                      </select>
                    </label>
                    <label>
                      Bankroll USD
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={agent?.equityUsd ?? 10}
                        disabled={agentBusy}
                        onChange={(e) =>
                          void onPatchAgent({
                            equityUsd: Math.max(
                              1,
                              Number(e.target.value) || 1,
                            ),
                          })
                        }
                      />
                    </label>
                  </div>

                  <p className="desk-cfg__hint">
                    Day PnL {agent?.dailyPnlSol?.toFixed(4) ?? "0"} SOL · profile{" "}
                    <strong>{scalpConfig.profile}</strong> · scope{" "}
                    {scalpConfig.huntScope}
                    {scalpConfig.fullAutonomy ? " · FULL AUTO" : ""}
                  </p>
                </>
              )}
            </div>
          ) : null}

          {tab === "hunt" ? (
            <div className="desk-cfg__body">
              <header className="desk-cfg__head">
                <div>
                  <p className="desk-cfg__eye">Research ladder</p>
                  <h3>Hunt · low → mid → high</h3>
                </div>
                <div className="desk-cfg__row">
                  <button
                    type="button"
                    className={`desk-cfg__ghost ${huntLive ? "on" : ""}`}
                    disabled={huntBusy}
                    onClick={() => onToggleHuntLive()}
                  >
                    {huntLive ? "Live on" : "Live"}
                  </button>
                  <button
                    type="button"
                    className="desk-cfg__primary"
                    disabled={huntBusy}
                    onClick={() => onRunHunt()}
                  >
                    {huntBusy ? "Hunting…" : "Run hunt"}
                  </button>
                </div>
              </header>

              <p className="desk-cfg__hint">
                Research agent picks the best from each market-cap band with
                on-chain, tape, and council reasons — start lottery, graduate to
                traction, then size into high cap.
              </p>

              {huntSummary ? (
                <p className="desk-cfg__hint desk-cfg__hunt-sum">{huntSummary}</p>
              ) : null}
              <p className="desk-cfg__hint">{huntLadder.summary}</p>

              {huntLadder.path.length > 0 ? (
                <ol className="desk-cfg__hunt-path">
                  {huntLadder.path.map((p, i) => (
                    <li key={`${p.tier}-${p.opportunity.mint}`}>
                      {i > 0 ? <span className="desk-cfg__hunt-arrow">→</span> : null}
                      <button
                        type="button"
                        className="desk-cfg__hunt-chip"
                        onClick={() => onSelectHuntPick(p.opportunity.mint)}
                      >
                        <em>{p.tier}</em>
                        <strong>{p.opportunity.symbol}</strong>
                        <span>{p.score}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : null}

              <div className="desk-cfg__hunt-tiers">
                {huntLadder.tiers.map(({ tier, picks, emptyNote }) => (
                  <section key={tier.id} className="desk-cfg__hunt-tier">
                    <header>
                      <h4>{tier.label}</h4>
                      <span>{tier.rangeLabel}</span>
                    </header>
                    {emptyNote ? (
                      <p className="desk-cfg__hint">{emptyNote}</p>
                    ) : (
                      <ul>
                        {picks.map((pick) => (
                          <HuntPickRow
                            key={pick.opportunity.mint}
                            pick={pick}
                            onSelect={() =>
                              onSelectHuntPick(pick.opportunity.mint)
                            }
                          />
                        ))}
                      </ul>
                    )}
                  </section>
                ))}
              </div>
            </div>
          ) : null}

          {tab === "policy" ? (
            <div className="desk-cfg__body">
              <header className="desk-cfg__head">
                <div>
                  <p className="desk-cfg__eye">Risk reach</p>
                  <h3>Trading policy</h3>
                </div>
                <button
                  type="button"
                  className="desk-cfg__primary"
                  disabled={!deskReady || policyBusy || !policyDraft}
                  onClick={() => {
                    if (!policyDraft) return;
                    void onSavePolicy(policyDraft).then(() => flash("Policy saved"));
                  }}
                >
                  Save
                </button>
              </header>

              {!deskReady || !policyDraft ? (
                <p className="desk-cfg__hint">Connect wallet to edit policy.</p>
              ) : (
                <>
                  <div className="desk-cfg__grid">
                    <label>
                      Max position (SOL)
                      <input
                        type="number"
                        step={0.01}
                        min={0}
                        value={policyDraft.maxPositionSol}
                        onChange={(e) =>
                          setPolicyDraft((d) =>
                            d
                              ? {
                                  ...d,
                                  maxPositionSol: Number(e.target.value) || 0,
                                }
                              : d,
                          )
                        }
                      />
                    </label>
                    <label>
                      Max daily loss (SOL)
                      <input
                        type="number"
                        step={0.01}
                        min={0}
                        value={policyDraft.maxDailyLossSol}
                        onChange={(e) =>
                          setPolicyDraft((d) =>
                            d
                              ? {
                                  ...d,
                                  maxDailyLossSol: Number(e.target.value) || 0,
                                }
                              : d,
                          )
                        }
                      />
                    </label>
                    <label>
                      Max drawdown %
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={policyDraft.maxDrawdownPct}
                        onChange={(e) =>
                          setPolicyDraft((d) =>
                            d
                              ? {
                                  ...d,
                                  maxDrawdownPct: Number(e.target.value) || 25,
                                }
                              : d,
                          )
                        }
                      />
                    </label>
                    <label>
                      Max open positions
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={policyDraft.maxOpenPositions}
                        onChange={(e) =>
                          setPolicyDraft((d) =>
                            d
                              ? {
                                  ...d,
                                  maxOpenPositions: Number(e.target.value) || 1,
                                }
                              : d,
                          )
                        }
                      />
                    </label>
                  </div>

                  <div className="desk-cfg__checks">
                    <label>
                      <input
                        type="checkbox"
                        checked={policyDraft.allowScalp}
                        onChange={(e) =>
                          setPolicyDraft((d) =>
                            d ? { ...d, allowScalp: e.target.checked } : d,
                          )
                        }
                      />
                      Allow Agent
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={policyDraft.allowSwing}
                        onChange={(e) =>
                          setPolicyDraft((d) =>
                            d ? { ...d, allowSwing: e.target.checked } : d,
                          )
                        }
                      />
                      Allow SWING
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={policyDraft.allowHold}
                        onChange={(e) =>
                          setPolicyDraft((d) =>
                            d ? { ...d, allowHold: e.target.checked } : d,
                          )
                        }
                      />
                      Allow HOLD
                    </label>
                    <label className="desk-cfg__kill">
                      <input
                        type="checkbox"
                        checked={policyDraft.killSwitch}
                        onChange={(e) =>
                          setPolicyDraft((d) =>
                            d ? { ...d, killSwitch: e.target.checked } : d,
                          )
                        }
                      />
                      Kill switch (exits only)
                    </label>
                  </div>

                  <label className="desk-cfg__wide">
                    Mint denylist (JSON array)
                    <textarea
                      rows={2}
                      value={policyDraft.mintDenylistJson}
                      onChange={(e) =>
                        setPolicyDraft((d) =>
                          d ? { ...d, mintDenylistJson: e.target.value } : d,
                        )
                      }
                      spellCheck={false}
                    />
                  </label>
                  <label className="desk-cfg__wide">
                    Venue allowlist (JSON array)
                    <textarea
                      rows={2}
                      value={policyDraft.venueAllowlistJson}
                      onChange={(e) =>
                        setPolicyDraft((d) =>
                          d ? { ...d, venueAllowlistJson: e.target.value } : d,
                        )
                      }
                      spellCheck={false}
                    />
                  </label>
                </>
              )}
            </div>
          ) : null}

          {tab === "scalp" ? (
            <ScalpWatchPanel
              plans={scalpPlans}
              busy={agentBusy}
              deskReady={deskReady}
              onSave={async (next, arm) => {
                if (!onSaveScalpPlans) return;
                await onSaveScalpPlans(next, arm);
                await flash(arm ? "Scalp watch armed" : "Scalp watch updated");
              }}
            />
          ) : null}

          {savedFlash ? <p className="desk-cfg__flash">{savedFlash}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
