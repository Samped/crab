"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConnectWallet } from "./ConnectWallet";
import { DataAttribution } from "./DataAttribution";
import {
  TokenChart,
  type ChartPoint,
  type ChartTimeframe,
} from "./TokenChart";
import { VizBar } from "./viz/VizBar";
import { VizPie } from "./viz/VizPie";
import { VizGauge } from "./viz/VizGauge";
import { api } from "@/lib/api-client";
import type { ResearchBrief, ResearchOpportunity } from "@/lib/research/types";
import { autoSizeSol } from "@/lib/research/autosize";
import {
  buildExitChecklist,
  getBankrollStage,
  stageProgress,
  urgencyAllowed,
} from "@/lib/research/bankroll";
import {
  DEFAULT_SCREENER_PREFS,
  applyScreenerPrefs,
  loadLocalScreenerPrefs,
  parseScreenerJson,
  saveLocalScreenerPrefs,
  type ScreenerPrefs,
} from "@/lib/desk/screener-prefs";
import {
  DeskConfigMenu,
  type DeskConfigTab,
  type DeskPolicyDraft,
} from "@/components/desk/DeskConfigMenu";
import type { SolanaBrowseToken } from "@/lib/solana/browse";
import { browseTokenToOpportunity } from "@/lib/solana/browse-to-op";
import {
  DEFAULT_SCALP_CONFIG,
  parseScalpConfigJson,
  type AgentScalpConfig,
} from "@/lib/agent/scalp-config";
import { parseScalpWatches, type ScalpWatch } from "@/lib/agent/scalp-watch-plan";

type DeskResponse = {
  desk: {
    riskPolicy: Record<string, unknown> | null;
    agentState: Record<string, unknown> | null;
  };
  sessionWallet?: { publicKey: string };
};

type AgentPosition = {
  id: string;
  mint: string;
  symbol: string;
  status: string;
  qty: number;
  entryPriceUsd: number;
  entrySol: number;
  markPriceUsd?: number | null;
  stopLossPct?: number | null;
  takeProfitPct?: number | null;
  realizedPnl?: number;
};

type AgentPayload = {
  agent: {
    enabled: boolean;
    dailyPnlSol: number;
    mode: "SCALP" | "SWING" | "HOLD";
    equityUsd?: number;
    tickMs?: number;
    maxConcurrent?: number | null;
    screenerJson?: string | null;
    scalpConfigJson?: string | null;
    scalpWatchJson?: string | null;
    lastRunAt?: string | null;
    lastTickJson?: string | null;
  } | null;
  positions?: AgentPosition[];
  sessionWallet?: { publicKey: string; balanceSol?: number | null };
  solUsd?: number | null;
  portfolio?: {
    equityUsd?: number | null;
    openSol?: number;
    unrealizedPnlSol?: number;
  };
  lastTick?: {
    at?: string;
    stageId?: string;
    durationMs?: number;
    entries?: Array<{ symbol: string; status: string }>;
    exits?: Array<{ symbol: string; status: string }>;
    rejects?: Array<{ symbol: string; status: string; reason?: string }>;
    openAfter?: number;
    live?: boolean;
  } | null;
  live?: boolean;
  dryRun?: boolean;
};

const LIVE = process.env.NEXT_PUBLIC_CRAB_LIVE === "1";

const FACTOR_COLORS: Record<string, string> = {
  momentum: "#22c55e",
  flow: "#3b82f6",
  pressure: "#f59e0b",
  liquidity: "#14b8a6",
  relativeStrength: "#8b5cf6",
  convexity: "#f97316",
  novelty: "#06b6d4",
  dataQuality: "#94a3b8",
  chaseRisk: "#ef4444",
};

const EDGE_PALETTE = ["#22c55e", "#3b82f6", "#8b5cf6", "#14b8a6", "#06b6d4"];
const TRAP_PALETTE = ["#ef4444", "#f97316", "#e11d48", "#dc2626"];
const PATTERN_PALETTE = [
  "#22c55e",
  "#3b82f6",
  "#8b5cf6",
  "#f59e0b",
  "#14b8a6",
  "#ef4444",
];

function usd(n: number | null | undefined) {
  if (n == null) return "—";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
  if (n < 0.01) return `$${n.toPrecision(3)}`;
  return `$${n.toFixed(4)}`;
}

function mc(n: number | null | undefined) {
  if (n == null || !(n > 0)) return "MC —";
  if (n >= 1_000_000_000) return `MC $${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `MC $${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `MC $${(n / 1_000).toFixed(1)}k`;
  return `MC $${Math.round(n)}`;
}

function pct(n: number | null | undefined) {
  if (n == null) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}

export function ResearchDesk() {
  const [brief, setBrief] = useState<ResearchBrief | null>(null);
  const [selected, setSelected] = useState<ResearchOpportunity | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [desk, setDesk] = useState<DeskResponse | null>(null);
  const [agentData, setAgentData] = useState<AgentPayload | null>(null);
  const [chart, setChart] = useState<ChartPoint[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartTf, setChartTf] = useState<ChartTimeframe>("1h");
  const [chartTfs, setChartTfs] = useState<ChartTimeframe[]>([]);
  const [sizeSol, setSizeSol] = useState(0.1);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [mode, setMode] = useState<"all" | "hunt" | "research">("all");
  const [liveHunt, setLiveHunt] = useState(false);
  const [alertsOn, setAlertsOn] = useState(false);
  const [browseTokens, setBrowseTokens] = useState<SolanaBrowseToken[]>([]);
  const [browseScanned, setBrowseScanned] = useState(0);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [autoSizeOn, setAutoSizeOn] = useState(true);
  const [sizeReason, setSizeReason] = useState<string | null>(null);
  const [sizeRefused, setSizeRefused] = useState(false);
  const [bankrollUsd, setBankrollUsd] = useState(0);
  const [solUsd, setSolUsd] = useState<number | null>(null);
  const [alertFlash, setAlertFlash] = useState<string | null>(null);
  const [panel, setPanel] = useState<"edge" | "charts" | "council" | "memo">(
    "edge",
  );
  const [execTickBusy, setExecTickBusy] = useState(false);
  const [lastTickMsg, setLastTickMsg] = useState<string | null>(null);
  const [configTab, setConfigTab] = useState<DeskConfigTab>(null);
  // Defaults only on SSR/first paint — localStorage applied after mount (hydration-safe)
  const [screener, setScreener] = useState<ScreenerPrefs>(() => ({
    ...DEFAULT_SCREENER_PREFS,
  }));
  const [policyBusy, setPolicyBusy] = useState(false);
  const [scalpConfig, setScalpConfig] = useState<AgentScalpConfig>(() => ({
    ...DEFAULT_SCALP_CONFIG,
  }));
  const seenNow = useRef<Set<string>>(new Set());
  const alertsReady = useRef(false);
  const tickLock = useRef(false);
  const [screenerReady, setScreenerReady] = useState(false);
  const remoteScreenerApplied = useRef(false);
  const scalpHydrated = useRef(false);

  const rawAgent = agentData?.agent ?? desk?.desk.agentState;
  const agent = rawAgent as AgentPayload["agent"] | null | undefined;
  const killed = Boolean(desk?.desk.riskPolicy?.killSwitch);

  const filteredOps = useMemo(
    () =>
      mode === "all"
        ? []
        : applyScreenerPrefs(brief?.opportunities || [], screener, ""),
    [brief?.opportunities, screener, mode],
  );

  const filteredBrowse = useMemo(() => {
    if (mode !== "all") return [];
    let list = [...browseTokens];
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter(
        (t) =>
          t.mint.toLowerCase().includes(s) ||
          t.symbol.toLowerCase().includes(s) ||
          t.name.toLowerCase().includes(s),
      );
    }
    // Client-side appearance filters (also sent to API)
    list = list.filter((t) => {
      if (
        screener.maxMarketCapUsd != null &&
        (t.marketCap == null || t.marketCap > screener.maxMarketCapUsd)
      ) {
        return false;
      }
      if (
        screener.minMarketCapUsd != null &&
        (t.marketCap == null || t.marketCap < screener.minMarketCapUsd)
      ) {
        return false;
      }
      if (
        screener.minVolume1hUsd != null &&
        (t.volume1h == null || t.volume1h < screener.minVolume1hUsd)
      ) {
        return false;
      }
      if (
        screener.minPressure != null &&
        (t.pressure1h == null || t.pressure1h < screener.minPressure)
      ) {
        return false;
      }
      if (
        screener.minLiquidityUsd != null &&
        (t.liquidityUsd == null || t.liquidityUsd < screener.minLiquidityUsd)
      ) {
        return false;
      }
      if (
        screener.maxAgeHours != null &&
        (t.ageHours == null || t.ageHours > screener.maxAgeHours)
      ) {
        return false;
      }
      return true;
    });
    const sort = screener.sortBy || "volume";
    list.sort((a, b) => {
      if (sort === "mc") return (b.marketCap ?? 0) - (a.marketCap ?? 0);
      if (sort === "pressure")
        return (b.pressure1h ?? 0) - (a.pressure1h ?? 0);
      if (sort === "change") return (b.change1h ?? 0) - (a.change1h ?? 0);
      if (sort === "age") return (a.ageHours ?? 1e9) - (b.ageHours ?? 1e9);
      return (b.volume1h ?? 0) - (a.volume1h ?? 0);
    });
    return list;
  }, [browseTokens, mode, q, screener]);

  const policyDraft: DeskPolicyDraft | null = useMemo(() => {
    const p = desk?.desk.riskPolicy;
    if (!p) return null;
    return {
      maxPositionSol: Number(p.maxPositionSol ?? 0.2),
      maxDailyLossSol: Number(p.maxDailyLossSol ?? 0.5),
      maxDrawdownPct: Number(p.maxDrawdownPct ?? 25),
      maxOpenPositions: Number(p.maxOpenPositions ?? 5),
      allowScalp: p.allowScalp !== false,
      allowSwing: p.allowSwing !== false,
      allowHold: p.allowHold !== false,
      killSwitch: Boolean(p.killSwitch),
      mintDenylistJson: String(p.mintDenylistJson ?? "[]"),
      venueAllowlistJson: String(p.venueAllowlistJson ?? '["jupiter"]'),
    };
  }, [desk?.desk.riskPolicy]);

  const factorBars = useMemo(() => {
    if (!selected?.factors) return [];
    return Object.entries(selected.factors).map(([label, value]) => ({
      label,
      value: Number(value),
      color: FACTOR_COLORS[label] || "var(--ink)",
    }));
  }, [selected]);

  const scenarioPie = useMemo(() => {
    if (!selected?.dossier?.scenarios) return [];
    return selected.dossier.scenarios.map((s) => ({
      label: s.name,
      value: s.probability,
      color:
        s.name === "bull" ? "#22c55e" : s.name === "bear" ? "#ef4444" : "#f59e0b",
    }));
  }, [selected]);

  const stancePie = useMemo(() => {
    if (!selected?.council?.specialists) return [];
    const counts = { BULL: 0, BEAR: 0, NEUTRAL: 0 };
    for (const s of selected.council.specialists) counts[s.stance] += 1;
    return [
      { label: "Bull", value: counts.BULL, color: "#22c55e" },
      { label: "Bear", value: counts.BEAR, color: "#ef4444" },
      { label: "Neutral", value: counts.NEUTRAL, color: "#94a3b8" },
    ].filter((x) => x.value > 0);
  }, [selected]);

  const quantBars = useMemo(() => {
    if (!selected?.quant) return [];
    return [
      { label: "flow", value: selected.quant.flowQuality, color: "#3b82f6" },
      { label: "peer", value: selected.quant.peerRs, color: "#8b5cf6" },
      { label: "persist", value: selected.quant.persistence, color: "#14b8a6" },
      { label: "IR", value: selected.quant.infoRatio, color: "#22c55e" },
      { label: "tox", value: selected.quant.toxicity, color: "#ef4444" },
    ];
  }, [selected]);

  const edgeBars = useMemo(() => {
    if (!selected?.blindspot) return [];
    return [
      ...selected.blindspot.edges.slice(0, 5).map((e, i) => ({
        label: e.label.split(" ")[0],
        value: e.strength,
        color: EDGE_PALETTE[i % EDGE_PALETTE.length],
      })),
      ...selected.blindspot.traps.slice(0, 4).map((t, i) => ({
        label: t.label.split(" ")[0],
        value: t.strength,
        color: TRAP_PALETTE[i % TRAP_PALETTE.length],
      })),
    ];
  }, [selected]);

  const blindPie = useMemo(() => {
    if (!selected?.blindspot) return [];
    const e = selected.blindspot.edges.reduce((s, x) => s + x.strength, 0);
    const t = selected.blindspot.traps.reduce((s, x) => s + x.strength, 0);
    return [
      { label: "Edges", value: Math.max(1, e), color: "#22c55e" },
      { label: "Traps", value: Math.max(1, t), color: "#ef4444" },
    ];
  }, [selected]);

  const ladder = useMemo(() => getBankrollStage(bankrollUsd), [bankrollUsd]);
  const ladderPct = useMemo(
    () => stageProgress(bankrollUsd, ladder),
    [bankrollUsd, ladder],
  );

  const exitChecklist = useMemo(() => {
    if (!selected) return [];
    return buildExitChecklist({
      stage: ladder,
      takeProfitPlan: selected.takeProfitPlan,
      invalidation: selected.invalidation,
      symbol: selected.symbol,
    });
  }, [selected, ladder]);

  const ladderChecks = useMemo(() => {
    if (!selected) return [];
    const safetyOk =
      !!selected.onchain &&
      !selected.onchain.veto &&
      selected.onchain.safetyScore >= ladder.minSafety;
    const execOk =
      !!selected.micro && selected.micro.execQuality >= ladder.minExec;
    const edgeOk = (selected.blindspot?.edges.some((e) => e.strength >= 55) ??
      false) ||
      (selected.urgency === "NOW" && selected.action === "ENTER");
    const urgOk = urgencyAllowed(ladder, selected.urgency);
    const sizeOk = !sizeRefused && sizeSol > 0;
    return [
      { id: "safety", label: "Safety", ok: safetyOk },
      { id: "exec", label: "Exec", ok: execOk },
      { id: "edge", label: "Edge", ok: edgeOk },
      { id: "urgency", label: ladder.minUrgency, ok: urgOk },
      { id: "size", label: "Size", ok: sizeOk },
      { id: "exit", label: "Exit", ok: !!selected.invalidation },
    ];
  }, [selected, ladder, sizeRefused, sizeSol]);

  const refreshDesk = useCallback(async () => {
    try {
      const d = await api<DeskResponse>("/api/desk");
      setDesk(d);
      const a = await api<AgentPayload>("/api/desk/agent");
      setAgentData(a);
      if (a.solUsd != null && a.solUsd > 0) setSolUsd(a.solUsd);
      const liveEq =
        a.portfolio?.equityUsd ??
        a.agent?.equityUsd ??
        null;
      if (liveEq != null && liveEq > 0) {
        setBankrollUsd(liveEq);
      }
      if (a.lastTick) {
        const e = a.lastTick.entries?.length ?? 0;
        const x = a.lastTick.exits?.length ?? 0;
        const r = a.lastTick.rejects?.length ?? 0;
        setLastTickMsg(
          `Tick ${a.lastTick.durationMs ?? "—"}ms · +${e} / −${x} / !${r} · open ${a.lastTick.openAfter ?? "—"}`,
        );
      }
    } catch {
      setDesk(null);
    }
  }, []);

  const runBrowse = useCallback(
    async (query?: string, quiet?: boolean) => {
      if (!quiet) setBrowseLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams();
        if (query) qs.set("q", query);
        if (screener.maxMarketCapUsd != null) {
          qs.set("maxMc", String(screener.maxMarketCapUsd));
        }
        if (screener.minMarketCapUsd != null) {
          qs.set("minMc", String(screener.minMarketCapUsd));
        }
        if (screener.minVolume1hUsd != null) {
          qs.set("minVol", String(screener.minVolume1hUsd));
        }
        if (screener.minPressure != null) {
          qs.set("minPressure", String(screener.minPressure));
        }
        if (screener.minLiquidityUsd != null) {
          qs.set("minLiq", String(screener.minLiquidityUsd));
        }
        if (screener.maxAgeHours != null) {
          qs.set("maxAge", String(screener.maxAgeHours));
        }
        qs.set("sort", screener.sortBy || "volume");
        qs.set("limit", query?.trim() ? "100" : "100");
        const data = await api<{
          tokens: SolanaBrowseToken[];
          scanned: number;
        }>(`/api/solana/tokens?${qs}`);
        setBrowseTokens(data.tokens || []);
        setBrowseScanned(data.scanned || 0);
        setSelected((prev) => {
          if (prev?.mint) {
            const still = (data.tokens || []).find((t) => t.mint === prev.mint);
            if (still) return browseTokenToOpportunity(still);
          }
          return data.tokens?.[0]
            ? browseTokenToOpportunity(data.tokens[0])
            : prev;
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Browse failed");
      } finally {
        if (!quiet) setBrowseLoading(false);
        setLoading(false);
      }
    },
    [screener],
  );

  const runBrowseRef = useRef(runBrowse);
  runBrowseRef.current = runBrowse;

  /** Stable key so All-mode useEffect deps never change length across HMR/renders */
  const allBrowseKey = useMemo(
    () =>
      [
        mode,
        q,
        screener.maxMarketCapUsd ?? "",
        screener.minMarketCapUsd ?? "",
        screener.minVolume1hUsd ?? "",
        screener.minPressure ?? "",
        screener.minLiquidityUsd ?? "",
        screener.maxAgeHours ?? "",
        screener.sortBy,
      ].join("\0"),
    [
      mode,
      q,
      screener.maxMarketCapUsd,
      screener.minMarketCapUsd,
      screener.minVolume1hUsd,
      screener.minPressure,
      screener.minLiquidityUsd,
      screener.maxAgeHours,
      screener.sortBy,
    ],
  );

  const runResearch = useCallback(
    async (
      query?: string,
      quiet?: boolean,
      modeOverride?: "all" | "hunt" | "research",
    ) => {
      const activeMode = modeOverride ?? mode;
      if (activeMode === "all") {
        await runBrowseRef.current(query, quiet);
        return;
      }
      if (!quiet) setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({ mode: activeMode });
        if (query) qs.set("q", query);
        qs.set("equityUsd", String(bankrollUsd));
        const data = await api<ResearchBrief>(`/api/research?${qs}`);
        setBrief(data);

        const nowHits = data.opportunities.filter((o) => o.urgency === "NOW");
        if (alertsReady.current && alertsOn && nowHits.length) {
          const fresh = nowHits.filter((o) => !seenNow.current.has(o.mint));
          for (const o of fresh) {
            seenNow.current.add(o.mint);
            const msg = `NOW ${o.symbol} · hunt ${o.huntScore ?? o.profitScore}`;
            setAlertFlash(msg);
            setToast(msg);
            if (
              typeof Notification !== "undefined" &&
              Notification.permission === "granted"
            ) {
              try {
                new Notification("Crab hunt", { body: msg });
              } catch {
                /* ignore */
              }
            }
            try {
              const Ctx =
                window.AudioContext ||
                (window as unknown as { webkitAudioContext: typeof AudioContext })
                  .webkitAudioContext;
              const ctx = new Ctx();
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              osc.frequency.value = 880;
              gain.gain.value = 0.04;
              osc.connect(gain);
              gain.connect(ctx.destination);
              osc.start();
              osc.stop(ctx.currentTime + 0.12);
            } catch {
              /* ignore */
            }
          }
        } else {
          for (const o of nowHits) seenNow.current.add(o.mint);
        }
        alertsReady.current = true;

        setSelected((prev) => {
          if (!data.opportunities.length) return null;
          // Explicit search → open the best-ranked match for that query
          if (query?.trim()) {
            return data.opportunities[0] || null;
          }
          if (prev?.mint) {
            return (
              data.opportunities.find((o) => o.mint === prev.mint) ||
              data.opportunities[0]
            );
          }
          return nowHits[0] || data.opportunities[0];
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Hunt failed");
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [mode, alertsOn, bankrollUsd],
  );

  useEffect(() => {
    void runResearch();
    if (localStorage.getItem("crab_token")) void refreshDesk();
  }, [runResearch, refreshDesk]);

  // Re-fetch Solana tape when search or appearance filters change in All.
  // Single string dep keeps useEffect array length stable (avoids HMR size mismatch).
  useEffect(() => {
    if (!allBrowseKey.startsWith(`all\0`)) return;
    const t = window.setTimeout(() => {
      void runBrowseRef.current(q.trim() || undefined, true);
    }, 420);
    return () => window.clearTimeout(t);
  }, [allBrowseKey, q]);

  useEffect(() => {
    if (!liveHunt || mode !== "hunt") return;
    const id = window.setInterval(
      () => void runResearch(q.trim() || undefined, true),
      60_000,
    );
    return () => window.clearInterval(id);
  }, [liveHunt, mode, q, runResearch]);

  useEffect(() => {
    if (!autoSizeOn || !selected) return;
    const { sol, reason, refused } = autoSizeSol(selected, {
      equityUsd: bankrollUsd,
      stage: ladder,
      solUsd: solUsd ?? undefined,
    });
    setSizeSol(sol);
    setSizeReason(reason);
    setSizeRefused(refused);
  }, [selected, autoSizeOn, bankrollUsd, ladder, solUsd]);

  useEffect(() => {
    if (!selected || !desk) return;
    const next = selected.style === "hold" ? "HOLD" : "SCALP";
    if (agent?.mode === next) return;
    void api("/api/desk/agent", { method: "PATCH", json: { mode: next } }).then(
      () => refreshDesk(),
    );
  }, [selected?.mint, selected?.style, desk, agent?.mode, refreshDesk]);

  useEffect(() => {
    if (!alertFlash) return;
    const id = window.setTimeout(() => setAlertFlash(null), 6000);
    return () => window.clearTimeout(id);
  }, [alertFlash]);

  useEffect(() => {
    if (!selected?.mint) {
      setChart([]);
      setChartTfs([]);
      return;
    }
    let cancelled = false;
    setChartLoading(true);
    const qs = new URLSearchParams({
      mint: selected.mint,
      tf: chartTf,
    });
    void api<{
      candles: Array<{
        t: number;
        c: number;
        o?: number;
        h?: number;
        l?: number;
        v?: number;
      }>;
      real?: boolean;
      error?: string;
      timeframe?: ChartTimeframe;
      availableTimeframes?: ChartTimeframe[];
    }>(`/api/chart?${qs}`)
      .then((d) => {
        if (cancelled) return;
        const available = d.availableTimeframes || [];
        setChartTfs(available);
        // Sync to API-resolved TF when current isn't served for this mint
        if (d.timeframe && d.timeframe !== chartTf) {
          setChartTf(d.timeframe);
          return; // refetch with corrected TF
        }
        // Never accept non-real / empty fabricated series
        setChart(d.real === false ? [] : d.candles || []);
      })
      .catch(() => {
        if (!cancelled) {
          setChart([]);
          setChartTfs([]);
        }
      })
      .finally(() => {
        if (!cancelled) setChartLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected, chartTf]);

  async function executeTrade(side: "BUY" | "SELL") {
    if (!selected?.mint || !desk) return;
    if (killed) {
      setToast("Kill is on");
      return;
    }
    setBusy(true);
    try {
      const tradeMode =
        agent?.mode || (selected.style === "hold" ? "HOLD" : "SCALP");
      const res = await api<{ status: string }>("/api/desk/agent", {
        method: "POST",
        json: {
          action: "trade",
          side,
          mint: selected.mint,
          symbol: selected.symbol,
          amountSol: sizeSol,
          mode: tradeMode,
          reason: selected.profitThesis,
          priceUsd: selected.priceUsd,
          solUsd: solUsd ?? undefined,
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

  async function setAgentMode(next: "SCALP" | "HOLD") {
    if (!desk) return;
    await api("/api/desk/agent", { method: "PATCH", json: { mode: next } });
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

  async function toggleAgent() {
    if (!desk) return;
    const next = !agent?.enabled;
    await api("/api/desk/agent", {
      method: "PATCH",
      json: {
        enabled: next,
        equityUsd: bankrollUsd,
        mode: "SCALP",
      },
    });
    setToast(next ? "Execution agent armed" : "Execution agent disarmed");
    await refreshDesk();
  }

  const runExecTick = useCallback(async () => {
    if (!desk || tickLock.current) return;
    tickLock.current = true;
    setExecTickBusy(true);
    try {
      const res = await api<{
        skipped?: boolean;
        reason?: string;
        durationMs?: number;
        entries?: unknown[];
        exits?: unknown[];
        rejects?: unknown[];
        openAfter?: number;
        stageId?: string;
      }>("/api/desk/agent", {
        method: "POST",
        json: { action: "tick", equityUsd: bankrollUsd },
      });
      if (res.skipped) {
        setLastTickMsg(`Skipped: ${res.reason}`);
      } else {
        setLastTickMsg(
          `${res.stageId} · ${res.durationMs}ms · +${res.entries?.length ?? 0} / −${res.exits?.length ?? 0} / !${res.rejects?.length ?? 0} · open ${res.openAfter ?? "—"}`,
        );
      }
      await refreshDesk();
    } catch (err) {
      setLastTickMsg(err instanceof Error ? err.message : "tick failed");
    } finally {
      tickLock.current = false;
      setExecTickBusy(false);
    }
  }, [desk, bankrollUsd, refreshDesk]);

  async function flattenAll() {
    if (!desk) return;
    setBusy(true);
    try {
      const res = await api<{ flattened: number }>("/api/desk/agent", {
        method: "POST",
        json: { action: "flatten" },
      });
      setToast(`Flattened ${res.flattened} position(s)`);
      await refreshDesk();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "flatten failed");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!agent?.enabled || killed || !desk) return;
    const ms = Math.max(8000, agent.tickMs ?? 12000);
    void runExecTick();
    const id = window.setInterval(() => void runExecTick(), ms);
    return () => window.clearInterval(id);
  }, [agent?.enabled, agent?.tickMs, killed, desk, runExecTick]);

  useEffect(() => {
    if (!desk) return;
    void api("/api/desk/agent", {
      method: "PATCH",
      json: { equityUsd: bankrollUsd },
    }).catch(() => undefined);
  }, [bankrollUsd, desk]);

  // Client-only: load localStorage after mount (matches SSR defaults on first paint)
  useEffect(() => {
    setScreener(loadLocalScreenerPrefs());
    setScreenerReady(true);
  }, []);

  // Prefer desk-persisted screener once when it arrives
  useEffect(() => {
    if (remoteScreenerApplied.current || !agent?.screenerJson) return;
    setScreener(parseScreenerJson(agent.screenerJson));
    remoteScreenerApplied.current = true;
  }, [agent?.screenerJson]);

  useEffect(() => {
    if (scalpHydrated.current) return;
    if (agent?.scalpConfigJson) {
      setScalpConfig(parseScalpConfigJson(agent.scalpConfigJson));
      scalpHydrated.current = true;
      return;
    }
    if (desk) scalpHydrated.current = true;
  }, [agent?.scalpConfigJson, desk]);

  useEffect(() => {
    // Wait until client prefs are loaded so we don't overwrite localStorage with defaults
    if (!screenerReady) return;
    saveLocalScreenerPrefs(screener);
    if (!desk) return;
    const t = window.setTimeout(() => {
      void api("/api/desk/agent", {
        method: "PATCH",
        json: { screenerJson: JSON.stringify(screener) },
      }).catch(() => undefined);
    }, 600);
    return () => window.clearTimeout(t);
  }, [screener, desk, screenerReady]);

  // Keep selection inside visible list when filters change
  useEffect(() => {
    if (!selected) return;
    if (mode === "all") {
      if (!filteredBrowse.some((t) => t.mint === selected.mint)) {
        setSelected(
          filteredBrowse[0]
            ? browseTokenToOpportunity(filteredBrowse[0])
            : null,
        );
      }
      return;
    }
    if (!filteredOps.some((o) => o.mint === selected.mint)) {
      setSelected(filteredOps[0] ?? null);
    }
  }, [filteredOps, filteredBrowse, selected, mode]);

  async function patchAgentConfig(body: Record<string, unknown>) {
    setBusy(true);
    try {
      await api("/api/desk/agent", { method: "PATCH", json: body });
      if (body.equityUsd != null) {
        setBankrollUsd(Math.max(1, Number(body.equityUsd) || 1));
      }
      await refreshDesk();
    } finally {
      setBusy(false);
    }
  }

  async function savePolicyConfig(draft: DeskPolicyDraft) {
    setPolicyBusy(true);
    try {
      await api("/api/desk/policy", { method: "PATCH", json: draft });
      await refreshDesk();
    } finally {
      setPolicyBusy(false);
    }
  }

  const scalpPlans = useMemo(
    () => parseScalpWatches(agent?.scalpWatchJson),
    [agent?.scalpWatchJson],
  );

  async function saveScalpPlans(plans: ScalpWatch[], arm: boolean) {
    setBusy(true);
    try {
      await api("/api/desk/agent", {
        method: "PATCH",
        json: {
          scalpWatchJson: plans,
          ...(arm ? { enabled: true, mode: "SCALP" } : {}),
        },
      });
      await refreshDesk();
    } finally {
      setBusy(false);
    }
  }

  async function saveScalpConfig(cfg: AgentScalpConfig) {
    setBusy(true);
    try {
      await api("/api/desk/agent", {
        method: "PATCH",
        json: {
          scalpConfigJson: cfg,
          tickMs: cfg.preferredTickMs,
          maxConcurrent: cfg.maxConcurrentOverride,
        },
      });
      setScalpConfig(cfg);
      await refreshDesk();
    } finally {
      setBusy(false);
    }
  }

  return (
        <div className="desk desk--viz">
          <header className="desk__bar">
            <div className="desk__brand">
              <Link href="/" className="desk__home">
                Crab
              </Link>
              <span className="desk__label">Hunt desk</span>
              <Link href="/docs" className="desk__dash-link">
                Docs
              </Link>
              <Link href="/app/dashboard" className="desk__dash-link">
                Dashboard
              </Link>
            </div>
            <DeskConfigMenu
              searchQ={q}
              onSearchQ={setQ}
              onSearchSubmit={() => void runResearch(q.trim() || undefined)}
              searchBusy={loading || browseLoading}
              prefs={screener}
              onPrefs={setScreener}
              tab={configTab}
              onTab={setConfigTab}
              agent={
                agent
                  ? {
                      enabled: Boolean(agent.enabled),
                      mode: agent.mode || "SCALP",
                      equityUsd: agent.equityUsd ?? bankrollUsd,
                      tickMs: agent.tickMs ?? 12000,
                      maxConcurrent: agent.maxConcurrent ?? null,
                      dailyPnlSol: agent.dailyPnlSol,
                    }
                  : null
              }
              onPatchAgent={patchAgentConfig}
              onTick={() => void runExecTick()}
              onFlatten={() => void flattenAll()}
              agentBusy={busy || execTickBusy}
              scalpConfig={scalpConfig}
              onScalpConfig={setScalpConfig}
              onSaveScalpConfig={saveScalpConfig}
              policy={policyDraft}
              onSavePolicy={savePolicyConfig}
              policyBusy={policyBusy}
              huntOpportunities={
                brief?.mode === "hunt" ? brief.opportunities : []
              }
              huntBusy={loading}
              huntLive={liveHunt}
              huntSummary={brief?.mode === "hunt" ? brief.summary : null}
              onOpenHunt={() => {
                setLiveHunt(false);
                if (mode === "hunt") {
                  void runResearch(q.trim() || undefined, false, "hunt");
                } else {
                  setMode("hunt");
                }
              }}
              onRunHunt={() => {
                setMode("hunt");
                void runResearch(q.trim() || undefined, false, "hunt");
              }}
              onToggleHuntLive={() => {
                setMode("hunt");
                setLiveHunt((v) => !v);
              }}
              onSelectHuntPick={(mint) => {
                setMode("hunt");
                const fromBrief = brief?.opportunities.find(
                  (o) => o.mint === mint,
                );
                if (fromBrief) setSelected(fromBrief);
                setConfigTab(null);
              }}
              scalpPlans={scalpPlans}
              onSaveScalpPlans={saveScalpPlans}
              deskReady={Boolean(desk)}
            />
            <div className="desk__meta">
              <span
                className="ladder-chip"
                title="Agent equity is the session wallet marked in USD. Wallet is the on-chain SOL balance."
              >
                Agent{" "}
                {agentData?.portfolio?.equityUsd != null &&
                agentData.portfolio.equityUsd > 0
                  ? `$${agentData.portfolio.equityUsd.toFixed(2)}`
                  : "—"}
                <em>
                  Wallet{" "}
                  {agentData?.sessionWallet?.balanceSol != null
                    ? `${agentData.sessionWallet.balanceSol.toFixed(4)} SOL`
                    : "—"}
                </em>
              </span>
              {brief ? (
                <span className={`bias bias--${brief.marketBias.toLowerCase()}`}>
                  {brief.regime.split("_").join(" ")}
                </span>
              ) : null}
              {liveHunt ? <span className="live-dot">Live</span> : null}
              <span className="desk__sim">{LIVE ? "Mainnet" : "Paper"}</span>
            </div>
            <ConnectWallet onAuthed={() => void refreshDesk()} />
          </header>

          {alertFlash ? <p className="desk__alert">{alertFlash}</p> : null}

          <div className="viz-layout">
            <aside className="viz-rail">
              <div className="desk__modes">
                <button
                  type="button"
                  className={mode === "all" ? "on" : ""}
                  onClick={() => {
                    setMode("all");
                    setLiveHunt(false);
                    setAlertsOn(false);
                  }}
                >
                  All
                </button>
                <button
                  type="button"
                  className={mode === "hunt" ? "on" : ""}
                  onClick={() => {
                    setMode("hunt");
                    setConfigTab("hunt");
                  }}
                >
                  Hunt
                </button>
                <button
                  type="button"
                  className={mode === "research" ? "on" : ""}
                  onClick={() => setMode("research")}
                >
                  Research
                </button>
                <button
                  type="button"
                  className={liveHunt ? "on" : ""}
                  disabled={mode === "all"}
                  onClick={() => {
                    if (mode === "all") return;
                    setLiveHunt((v) => !v);
                  }}
                >
                  Live
                </button>
                <button
                  type="button"
                  className={alertsOn ? "on" : ""}
                  disabled={mode === "all"}
                  onClick={() => {
                    if (mode === "all") return;
                    setAlertsOn((v) => !v);
                    if (
                      typeof Notification !== "undefined" &&
                      Notification.permission === "default"
                    ) {
                      void Notification.requestPermission();
                    }
                  }}
                >
                  Alert
                </button>
              </div>

              {mode === "all" ? (
                <div className="desk-appear">
                  <label>
                    Max MC
                    <input
                      type="number"
                      min={0}
                      placeholder="any"
                      value={screener.maxMarketCapUsd ?? ""}
                      onChange={(e) => {
                        const v = e.target.value.trim();
                        setScreener((p) => ({
                          ...p,
                          maxMarketCapUsd: v ? Number(v) : null,
                        }));
                      }}
                    />
                  </label>
                  <label>
                    Min vol
                    <input
                      type="number"
                      min={0}
                      placeholder="any"
                      value={screener.minVolume1hUsd ?? ""}
                      onChange={(e) => {
                        const v = e.target.value.trim();
                        setScreener((p) => ({
                          ...p,
                          minVolume1hUsd: v ? Number(v) : null,
                        }));
                      }}
                    />
                  </label>
                  <label>
                    Pressure
                    <input
                      type="number"
                      min={0}
                      max={1}
                      step={0.05}
                      placeholder="0.55"
                      value={screener.minPressure ?? ""}
                      onChange={(e) => {
                        const v = e.target.value.trim();
                        setScreener((p) => ({
                          ...p,
                          minPressure: v ? Number(v) : null,
                        }));
                      }}
                    />
                  </label>
                  <label>
                    Sort
                    <select
                      value={screener.sortBy}
                      onChange={(e) =>
                        setScreener((p) => ({
                          ...p,
                          sortBy: e.target
                            .value as typeof screener.sortBy,
                        }))
                      }
                    >
                      <option value="volume">Vol</option>
                      <option value="mc">MC</option>
                      <option value="pressure">Buy%</option>
                      <option value="change">1h</option>
                      <option value="age">New</option>
                    </select>
                  </label>
                </div>
              ) : (
                <label className="ladder-bankroll">
                  <span>Wallet equity USD</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={bankrollUsd > 0 ? Math.round(bankrollUsd) : ""}
                    readOnly
                    title="Live: session wallet SOL × Jupiter/CoinGecko SOL/USD"
                  />
                  <div className="ladder-bankroll__bar">
                    <i style={{ width: `${Math.max(4, ladderPct * 100)}%` }} />
                  </div>
                  <em>
                    {solUsd != null && solUsd > 0
                      ? `SOL/USD $${solUsd.toFixed(2)} · `
                      : "SOL/USD — · "}
                    Risk ≤{(ladder.riskPctMax * 100).toFixed(0)}% · max{" "}
                    {ladder.maxOpenPositions} pos · {ladder.minUrgency}+
                  </em>
                </label>
              )}

              {mode === "all" ? (
                <div className="viz-kpis">
                  <div>
                    <span>Solana</span>
                    <strong>{filteredBrowse.length}</strong>
                  </div>
                  <div>
                    <span>Scanned</span>
                    <strong>{browseScanned}</strong>
                  </div>
                  <div>
                    <span>Sort</span>
                    <strong>{screener.sortBy}</strong>
                  </div>
                </div>
              ) : brief?.universeStats ? (
                <div className="viz-kpis">
                  <div>
                    <span>Scan</span>
                    <strong>{brief.universeStats.scanned}</strong>
                  </div>
                  <div>
                    <span>NOW</span>
                    <strong>{brief.universeStats.nowTargets}</strong>
                  </div>
                  <div>
                    <span>Enter</span>
                    <strong>{brief.universeStats.enter}</strong>
                  </div>
                  {brief.calibration && brief.calibration.samples > 0 ? (
                    <div>
                      <span>Hit1h</span>
                      <strong>
                        {brief.calibration.enterHitRate1h != null
                          ? `${Math.round(brief.calibration.enterHitRate1h * 100)}%`
                          : "—"}
                      </strong>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="viz-list">
                {mode === "all"
                  ? filteredBrowse.map((t) => (
                      <button
                        key={t.mint}
                        type="button"
                        className={`viz-row ${selected?.mint === t.mint ? "viz-row--on" : ""}`}
                        onClick={() =>
                          setSelected(browseTokenToOpportunity(t))
                        }
                      >
                        <div className="viz-row__top">
                          <div className="viz-row__id">
                            <strong>{t.symbol}</strong>
                            <span className="viz-row__mc">
                              {mc(t.marketCap)}
                            </span>
                          </div>
                          <span>
                            {t.pressure1h != null
                              ? `${Math.round(t.pressure1h * 100)}% buy`
                              : "—"}
                          </span>
                        </div>
                        <div className="viz-row__bar">
                          <i
                            style={{
                              width: `${Math.max(
                                6,
                                Math.min(
                                  100,
                                  ((t.volume1h ?? 0) / 50_000) * 100,
                                ),
                              )}%`,
                            }}
                          />
                        </div>
                        <div className="viz-row__bot">
                          <span>
                            {t.volume1h != null
                              ? `V $${t.volume1h >= 1000 ? `${(t.volume1h / 1000).toFixed(1)}k` : Math.round(t.volume1h)}`
                              : "V —"}
                          </span>
                          <span className="viz-row__meta">
                            {t.ageHours != null
                              ? `${t.ageHours.toFixed(0)}h`
                              : null}
                          </span>
                          <span
                            className={(t.change1h ?? 0) >= 0 ? "up" : "down"}
                          >
                            {pct(t.change1h ?? t.change24h)}
                          </span>
                        </div>
                      </button>
                    ))
                  : filteredOps.map((o) => (
                      <button
                        key={o.mint}
                        type="button"
                        className={`viz-row ${selected?.mint === o.mint ? "viz-row--on" : ""}`}
                        onClick={() => setSelected(o)}
                      >
                        <div className="viz-row__top">
                          <div className="viz-row__id">
                            <strong>{o.symbol}</strong>
                            <span className="viz-row__mc">
                              {mc(o.marketCap)}
                            </span>
                          </div>
                          <span
                            className={
                              o.urgency
                                ? `op__urgency--${o.urgency.toLowerCase()}`
                                : ""
                            }
                          >
                            {o.urgency || o.action}
                          </span>
                        </div>
                        <div className="viz-row__bar">
                          <i
                            style={{
                              width: `${Math.max(6, o.huntScore ?? o.profitScore)}%`,
                            }}
                          />
                        </div>
                        <div className="viz-row__bot">
                          <span>{o.huntScore ?? o.profitScore}</span>
                          <span className="viz-row__meta">
                            {o.ageHours != null
                              ? `${o.ageHours.toFixed(0)}h · `
                              : null}
                            {o.onchain
                              ? o.onchain.veto
                                ? "VETO"
                                : `S${o.onchain.safetyScore}`
                              : null}
                            {o.micro ? ` · E${o.micro.execQuality}` : null}
                          </span>
                          <span
                            className={(o.change1h ?? 0) >= 0 ? "up" : "down"}
                          >
                            {pct(o.change1h ?? o.change24h)}
                          </span>
                        </div>
                      </button>
                    ))}
                {mode === "all" &&
                !browseLoading &&
                filteredBrowse.length === 0 ? (
                  <p className="quiet">
                    No Solana tokens match — widen MC / volume / pressure or
                    search a mint, name, or symbol
                  </p>
                ) : null}
                {mode !== "all" &&
                !loading &&
                brief &&
                filteredOps.length === 0 ? (
                  <p className="quiet">No tokens match filters</p>
                ) : null}
                {(loading || browseLoading) &&
                (mode === "all" ? !browseTokens.length : !brief) ? (
                  <p className="quiet">
                    {mode === "all" ? "Loading Solana…" : "Loading…"}
                  </p>
                ) : null}
                {error ? <p className="err">{error}</p> : null}
              </div>
            </aside>

            <main className="viz-main">
              {!selected ? (
                <p className="quiet quiet--center">
                  {loading ? "Hunting…" : "Pick a token"}
                </p>
              ) : (
                <>
                  <div className="viz-hero">
                    <div>
                      <p className="viz-hero__eye">{selected.headline}</p>
                      <h1>{selected.symbol}</h1>
                      <p className="viz-hero__price">
                        {usd(selected.priceUsd)}{" "}
                        <span
                          className={(selected.change1h ?? 0) >= 0 ? "up" : "down"}
                        >
                          {pct(selected.change1h)}
                        </span>
                      </p>
                    </div>
                    <div className="viz-gauges">
                      <VizGauge
                        label="Safety"
                        value={selected.onchain?.safetyScore ?? 0}
                        tone={selected.onchain?.veto ? "down" : "up"}
                      />
                      <VizGauge
                        label="Exec"
                        value={selected.micro?.execQuality ?? 0}
                        tone="gold"
                      />
                      <VizGauge
                        label="Hunt"
                        value={selected.huntScore ?? selected.riskAdjustedEdge}
                        tone="neutral"
                      />
                      <VizGauge
                        label="Edge"
                        value={selected.blindspot?.edgeScore ?? selected.profitScore}
                        tone="up"
                      />
                    </div>
                  </div>

                  {selected.onchain || selected.micro ? (
                    <p className="viz-alpha">
                      {[
                        selected.onchain?.veto ? "ON-CHAIN VETO" : selected.onchain?.summary,
                        selected.micro?.summary,
                        selected.blindspot?.alphaClaim,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  ) : selected.blindspot ? (
                    <p className="viz-alpha">{selected.blindspot.alphaClaim}</p>
                  ) : null}

                  <div className="ladder-checks">
                    {ladderChecks.map((c) => (
                      <span
                        key={c.id}
                        className={c.ok ? "ladder-checks__ok" : "ladder-checks__no"}
                      >
                        {c.ok ? "✓" : "·"} {c.label}
                      </span>
                    ))}
                  </div>

                  <TokenChart
                    points={chart}
                    loading={chartLoading}
                    storageKey={selected.mint}
                    timeframe={chartTf}
                    availableTimeframes={chartTfs}
                    onTimeframeChange={setChartTf}
                  />

                  <div className="viz-tabs">
                    <button
                      type="button"
                      className={panel === "edge" ? "on" : ""}
                      onClick={() => setPanel("edge")}
                    >
                      Blindspot
                    </button>
                    <button
                      type="button"
                      className={panel === "charts" ? "on" : ""}
                      onClick={() => setPanel("charts")}
                    >
                      Charts
                    </button>
                    <button
                      type="button"
                      className={panel === "council" ? "on" : ""}
                      onClick={() => setPanel("council")}
                    >
                      Council
                    </button>
                    <button
                      type="button"
                      className={panel === "memo" ? "on" : ""}
                      onClick={() => setPanel("memo")}
                    >
                      Memo
                    </button>
                  </div>

                  {panel === "edge" ? (
                    <div className="viz-edge">
                      {selected.intel ? (
                        <div className="viz-intel">
                          <header className="viz-intel__head">
                            <h4>Decision intel</h4>
                            <p>
                              Holders, hold-time estimate, MC, tape — for you
                              and the agent
                            </p>
                          </header>
                          <div className="viz-intel__grid">
                            {(
                              [
                                [
                                  "Market cap",
                                  selected.intel.marketCapUsd != null
                                    ? mc(selected.intel.marketCapUsd).replace(
                                        /^MC /,
                                        "",
                                      )
                                    : "—",
                                ],
                                [
                                  "FDV",
                                  selected.intel.fdvUsd != null
                                    ? usd(selected.intel.fdvUsd)
                                    : "—",
                                ],
                                [
                                  "Liquidity",
                                  selected.intel.liquidityUsd != null
                                    ? usd(selected.intel.liquidityUsd)
                                    : "—",
                                ],
                                [
                                  "Price",
                                  selected.intel.priceUsd != null
                                    ? usd(selected.intel.priceUsd)
                                    : "—",
                                ],
                                [
                                  "Holders (est.)",
                                  selected.intel.holdersEstimate != null
                                    ? `~${selected.intel.holdersEstimate.toLocaleString()}`
                                    : selected.intel.holdersSampled > 0
                                      ? `≥${selected.intel.holdersSampled}`
                                      : "—",
                                ],
                                [
                                  "Holders sampled",
                                  String(selected.intel.holdersSampled || "—"),
                                ],
                                [
                                  "Avg hold (est.)",
                                  selected.intel.avgHoldHoursEstimate != null
                                    ? selected.intel.avgHoldHoursEstimate < 1
                                      ? `${Math.round(selected.intel.avgHoldHoursEstimate * 60)}m`
                                      : `${selected.intel.avgHoldHoursEstimate}h`
                                    : "—",
                                ],
                                [
                                  "Age",
                                  selected.intel.ageHours != null
                                    ? selected.intel.ageHours < 1
                                      ? `${Math.round(selected.intel.ageHours * 60)}m`
                                      : `${selected.intel.ageHours.toFixed(1)}h`
                                    : "—",
                                ],
                                [
                                  "Vol 5m",
                                  selected.intel.volume5mUsd != null
                                    ? usd(selected.intel.volume5mUsd)
                                    : "—",
                                ],
                                [
                                  "Vol 1h",
                                  selected.intel.volume1hUsd != null
                                    ? usd(selected.intel.volume1hUsd)
                                    : "—",
                                ],
                                [
                                  "Vol 24h",
                                  selected.intel.volume24hUsd != null
                                    ? usd(selected.intel.volume24hUsd)
                                    : "—",
                                ],
                                [
                                  "Turnover 1h",
                                  selected.intel.turnover1h != null
                                    ? `${(selected.intel.turnover1h * 100).toFixed(1)}% MC`
                                    : "—",
                                ],
                                [
                                  "Δ 5m",
                                  pct(selected.intel.change5mPct),
                                ],
                                [
                                  "Δ 1h",
                                  pct(selected.intel.change1hPct),
                                ],
                                [
                                  "Δ 6h",
                                  pct(selected.intel.change6hPct),
                                ],
                                [
                                  "Δ 24h",
                                  pct(selected.intel.change24hPct),
                                ],
                                [
                                  "Buy pressure 5m",
                                  selected.intel.buyPressure5m != null
                                    ? `${Math.round(selected.intel.buyPressure5m * 100)}%`
                                    : "—",
                                ],
                                [
                                  "Buy pressure 1h",
                                  selected.intel.buyPressure1h != null
                                    ? `${Math.round(selected.intel.buyPressure1h * 100)}%`
                                    : "—",
                                ],
                                [
                                  "Vol / LP 1h",
                                  selected.intel.volToLiq1h != null
                                    ? `${selected.intel.volToLiq1h.toFixed(2)}×`
                                    : "—",
                                ],
                                [
                                  "Top 10%",
                                  selected.intel.top10Pct != null
                                    ? `${selected.intel.top10Pct}%`
                                    : "—",
                                ],
                                [
                                  "Top 1%",
                                  selected.intel.top1Pct != null
                                    ? `${selected.intel.top1Pct}%`
                                    : "—",
                                ],
                                [
                                  "Pools",
                                  selected.intel.poolCount != null
                                    ? String(selected.intel.poolCount)
                                    : "—",
                                ],
                                [
                                  "1 SOL impact",
                                  selected.intel.impact1SolPct != null
                                    ? `${selected.intel.impact1SolPct}%`
                                    : "—",
                                ],
                                [
                                  "0.1 SOL impact",
                                  selected.intel.impact01SolPct != null
                                    ? `${selected.intel.impact01SolPct}%`
                                    : "—",
                                ],
                                [
                                  "Safety",
                                  selected.intel.safetyScore != null
                                    ? String(selected.intel.safetyScore)
                                    : "—",
                                ],
                                [
                                  "Exec quality",
                                  selected.intel.execQuality != null
                                    ? String(selected.intel.execQuality)
                                    : "—",
                                ],
                                [
                                  "Mint",
                                  selected.intel.mintRenounced == null
                                    ? "—"
                                    : selected.intel.mintRenounced
                                      ? "Renounced"
                                      : "LIVE",
                                ],
                                [
                                  "Freeze",
                                  selected.intel.freezeRenounced == null
                                    ? "—"
                                    : selected.intel.freezeRenounced
                                      ? "Renounced"
                                      : "LIVE",
                                ],
                                [
                                  "LP in top",
                                  selected.intel.lpInTopHolders == null
                                    ? "—"
                                    : selected.intel.lpInTopHolders
                                      ? "Yes"
                                      : "No",
                                ],
                                [
                                  "Supply",
                                  selected.intel.supplyUi != null
                                    ? selected.intel.supplyUi.toLocaleString(
                                        undefined,
                                        { maximumFractionDigits: 0 },
                                      )
                                    : "—",
                                ],
                              ] as [string, string][]
                            ).map(([label, value]) => (
                              <div key={label} className="viz-intel__cell">
                                <span>{label}</span>
                                <strong
                                  className={
                                    label.startsWith("Δ") && value !== "—"
                                      ? value.startsWith("+")
                                        ? "up"
                                        : value.startsWith("-")
                                          ? "down"
                                          : undefined
                                      : selected.intel?.veto &&
                                          label === "Safety"
                                        ? "down"
                                        : undefined
                                  }
                                >
                                  {value}
                                </strong>
                              </div>
                            ))}
                          </div>
                          <p className="viz-intel__note">
                            {selected.intel.holdersNote}
                            {selected.intel.avgHoldNote
                              ? ` · ${selected.intel.avgHoldNote}`
                              : ""}
                            {selected.intel.veto ? " · ON-CHAIN VETO" : ""}
                            {selected.intel.flags.length
                              ? ` · ${selected.intel.flags.slice(0, 6).join(", ")}`
                              : ""}
                          </p>
                        </div>
                      ) : null}

                      {(selected.onchain || selected.micro) && (
                        <div className="viz-edge__chain">
                          {selected.onchain ? (
                            <div>
                              <h4>On-chain safety</h4>
                              <p>{selected.onchain.summary}</p>
                              <ul className="viz-edge__flags">
                                <li>
                                  Mint{" "}
                                  {selected.onchain.mintRenounced
                                    ? "renounced"
                                    : "LIVE"}
                                </li>
                                <li>
                                  Freeze{" "}
                                  {selected.onchain.freezeRenounced
                                    ? "renounced"
                                    : "LIVE"}
                                </li>
                                {selected.onchain.top10Pct != null ? (
                                  <li>Top10 {selected.onchain.top10Pct}%</li>
                                ) : null}
                                {selected.onchain.holderAccountsSampled != null ? (
                                  <li>
                                    Holder sample{" "}
                                    {selected.onchain.holderAccountsSampled}
                                  </li>
                                ) : null}
                                {selected.onchain.flags.map((f) => (
                                  <li key={f}>{f}</li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {selected.micro ? (
                            <div>
                              <h4>Execution</h4>
                              <p>{selected.micro.summary}</p>
                              <ul className="viz-edge__flags">
                                <li>{selected.micro.poolCount} pools</li>
                                <li>
                                  Liq $
                                  {Math.round(
                                    selected.micro.totalLiquidityUsd,
                                  ).toLocaleString()}
                                </li>
                                {selected.micro.impact1SolPct != null ? (
                                  <li>
                                    1 SOL impact {selected.micro.impact1SolPct}%
                                  </li>
                                ) : null}
                                {selected.micro.flags.map((f) => (
                                  <li key={f}>{f}</li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                      )}
                      {selected.blindspot ? (
                        <>
                          <div className="viz-grid">
                            <VizBar title="Blindspot signals" items={edgeBars} />
                            <VizPie title="Edge vs trap" slices={blindPie} />
                          </div>
                          <div className="viz-edge__list">
                            {selected.blindspot.edges.map((e) => (
                              <article
                                key={e.kind}
                                className="viz-edge__card viz-edge__card--up"
                              >
                                <header>
                                  <strong>{e.label}</strong>
                                  <span>{e.strength}</span>
                                </header>
                                <p>{e.why}</p>
                                <em>{e.play}</em>
                              </article>
                            ))}
                            {selected.blindspot.traps.map((t) => (
                              <article
                                key={t.kind}
                                className="viz-edge__card viz-edge__card--down"
                              >
                                <header>
                                  <strong>{t.label}</strong>
                                  <span>{t.strength}</span>
                                </header>
                                <p>{t.why}</p>
                                <em>{t.play}</em>
                              </article>
                            ))}
                            {!selected.blindspot.edges.length &&
                            !selected.blindspot.traps.length ? (
                              <p className="quiet">
                                No blindspot signals on this mint.
                              </p>
                            ) : null}
                          </div>
                        </>
                      ) : (
                        <p className="quiet">Blindspot layer not available.</p>
                      )}
                    </div>
                  ) : null}

                  {panel === "charts" ? (
                    <div className="viz-grid">
                      <VizBar title="Factors" items={factorBars} />
                      <VizBar
                        title="Quant"
                        items={quantBars}
                        horizontal={false}
                      />
                      <VizPie title="Scenarios" slices={scenarioPie} />
                      <VizPie title="Council stance" slices={stancePie} />
                    </div>
                  ) : null}

                  {panel === "council" && selected.council ? (
                    <div className="viz-council">
                      <p className="viz-council__syn">{selected.council.synthesis}</p>
                      {selected.council.specialists.map((s) => (
                        <div key={s.id} className="viz-spec">
                          <div className="viz-spec__top">
                            <span
                              className={`spec__stance spec__stance--${s.stance.toLowerCase()}`}
                            >
                              {s.stance}
                            </span>
                            <strong>{s.title}</strong>
                            <em>{s.conviction}</em>
                          </div>
                          <div className="viz-spec__meter">
                            <i style={{ width: `${s.conviction}%` }} />
                          </div>
                          <p>{s.summary}</p>
                          <details className="viz-spec__deep">
                            <summary>Deep dive</summary>
                            <p>{s.deepDive}</p>
                            {s.keyMetrics?.length ? (
                              <ul>
                                {s.keyMetrics.map((m) => (
                                  <li key={m.label}>
                                    <span>{m.label}</span>
                                    <strong>{m.value}</strong>
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                          </details>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {panel === "memo" ? (
                    <div className="viz-memo">
                      {selected.onchain ? (
                        <p>
                          <strong>On-chain:</strong> {selected.onchain.summary}
                          {selected.onchain.top10Pct != null
                            ? ` · top10 ${selected.onchain.top10Pct}%`
                            : ""}
                          {selected.onchain.mintRenounced
                            ? " · mint renounced"
                            : " · MINT LIVE"}
                        </p>
                      ) : null}
                      {selected.micro ? (
                        <p>
                          <strong>Exec:</strong> {selected.micro.summary}
                          {selected.micro.impact1SolPct != null
                            ? ` · 1SOL impact ${selected.micro.impact1SolPct}%`
                            : ""}
                        </p>
                      ) : null}
                      {brief?.calibration ? (
                        <p className="quiet">{brief.calibration.summary}</p>
                      ) : null}
                      <ol className="ladder-exits">
                        {exitChecklist.map((item) => (
                          <li key={item.step} data-kind={item.kind}>
                            <strong>{item.kind}</strong> {item.text}
                          </li>
                        ))}
                      </ol>
                      <p>{selected.setup}</p>
                      <p>{selected.takeProfitPlan}</p>
                      <p>{selected.invalidation}</p>
                      {selected.profitThesis ? (
                        <p className="viz-memo__thesis">{selected.profitThesis}</p>
                      ) : null}
                      {selected.dossier?.institutionalMemo ? (
                        <p>{selected.dossier.institutionalMemo}</p>
                      ) : null}
                      {selected.quant?.structureNotes?.length ? (
                        <ul className="viz-memo__notes">
                          {selected.quant.structureNotes.map((n) => (
                            <li key={n.slice(0, 40)}>{n}</li>
                          ))}
                        </ul>
                      ) : null}
                      {selected.dossier ? (
                        <p className="viz-memo__dna">
                          DNA {selected.dossier.profitDna} · scarcity{" "}
                          {selected.dossier.signalScarcity} · half-life{" "}
                          {selected.dossier.alphaHalfLifeMin}m · elast{" "}
                          {selected.dossier.liquidityElasticityPct}% · triang{" "}
                          {selected.dossier.triangulation}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}
            </main>

            <aside className="viz-trade">
              <div className="viz-trade__card">
                <h2>Execution agent · {ladder.id}</h2>
                <p className="ladder-trade-note">
                  Multi-trade agent · Hunt NOW · {ladder.styleNote}
                </p>

                {(() => {
                  const agentPk =
                    agentData?.sessionWallet?.publicKey ||
                    desk?.sessionWallet?.publicKey ||
                    "";
                  if (!agentPk) return null;
                  return (
                    <div className="exec-wallet">
                      <span>Agent wallet — send SOL here</span>
                      <code className="exec-wallet__full" title={agentPk}>
                        {agentPk}
                      </code>
                      <div className="exec-wallet__actions">
                        <button
                          type="button"
                          className="size-toggle"
                          onClick={() => {
                            void navigator.clipboard.writeText(agentPk);
                            setToast("Agent wallet copied — send SOL to it");
                          }}
                        >
                          Copy
                        </button>
                        <a
                          className="size-toggle"
                          href={`https://solscan.io/account/${agentPk}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Solscan
                        </a>
                      </div>
                      <em className="exec-wallet__step">
                        1) Connect Phantom → 2) Fund this address → 3) Agent →
                        Arm
                      </em>
                    </div>
                  );
                })()}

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
                  className={`agent-btn ${agent?.enabled ? "agent-btn--on" : ""}`}
                  disabled={!desk || busy || killed}
                  onClick={() => void toggleAgent()}
                >
                  {agent?.enabled
                    ? LIVE
                      ? "Armed — LIVE agent"
                      : "Armed — paper hunt"
                    : LIVE
                      ? "Arm LIVE agent"
                      : "Arm paper agent"}
                </button>

                <div className="size-row">
                  <button
                    type="button"
                    className="size-toggle"
                    disabled={!desk || execTickBusy || !agent?.enabled}
                    onClick={() => void runExecTick()}
                  >
                    {execTickBusy ? "Ticking…" : "Tick now"}
                  </button>
                  <button
                    type="button"
                    className="size-toggle"
                    disabled={
                      !desk ||
                      busy ||
                      !(agentData?.positions || []).some(
                        (p) => p.status === "OPEN",
                      )
                    }
                    onClick={() => void flattenAll()}
                  >
                    Flatten
                  </button>
                </div>

                <p className="exec-tick-status">
                  {lastTickMsg ||
                    (agent?.enabled
                      ? "Waiting for first tick…"
                      : "Arm to auto-buy/sell NOW names")}
                </p>
                <p className="hint">
                  PnL day {agent?.dailyPnlSol?.toFixed(3) ?? "0"} SOL ·{" "}
                  {!desk
                    ? "Connect wallet"
                    : killed
                      ? "Kill on — halted"
                      : LIVE && !agentData?.dryRun
                        ? "LIVE Jupiter"
                        : "Paper / dry-run"}
                </p>

                {(agentData?.positions || []).filter((p) => p.status === "OPEN")
                  .length > 0 ? (
                  <ul className="exec-positions">
                    {(agentData?.positions || [])
                      .filter((p) => p.status === "OPEN")
                      .map((p) => {
                        const mark = p.markPriceUsd ?? p.entryPriceUsd;
                        const ch =
                          p.entryPriceUsd > 0
                            ? ((mark - p.entryPriceUsd) / p.entryPriceUsd) * 100
                            : 0;
                        return (
                          <li key={p.id}>
                            <strong>{p.symbol}</strong>
                            <span className={ch >= 0 ? "up" : "down"}>
                              {pct(ch)}
                            </span>
                            <em>{p.entrySol.toFixed(3)} SOL</em>
                          </li>
                        );
                      })}
                  </ul>
                ) : null}

                <div className="size-row">
                  <button
                    type="button"
                    className={`size-toggle ${autoSizeOn ? "on" : ""}`}
                    onClick={() => setAutoSizeOn((v) => !v)}
                  >
                    Auto-size
                  </button>
                  {selected ? (
                    <button
                      type="button"
                      className="size-toggle"
                      onClick={() => {
                        const { sol, reason, refused } = autoSizeSol(selected, {
                          equityUsd: bankrollUsd,
                          stage: ladder,
                          solUsd: solUsd ?? undefined,
                        });
                        setSizeSol(sol);
                        setSizeReason(reason);
                        setSizeRefused(refused);
                        setAutoSizeOn(true);
                      }}
                    >
                      Recalc
                    </button>
                  ) : null}
                </div>

                <label className="amt">
                  Manual size (SOL)
                  <span
                    className={`amt__hint ${sizeRefused ? "amt__hint--refuse" : ""}`}
                  >
                    {sizeReason || "—"}
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={0.01}
                    value={sizeSol}
                    onChange={(e) => {
                      setAutoSizeOn(false);
                      setSizeRefused(false);
                      setSizeSol(Number(e.target.value) || 0);
                      setSizeReason("Manual");
                    }}
                  />
                </label>

                <div className="actions">
                  <button
                    type="button"
                    className="buy"
                    disabled={
                      !desk ||
                      busy ||
                      killed ||
                      !selected?.mint ||
                      sizeRefused ||
                      sizeSol <= 0
                    }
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

                {toast ? <p className="toast">{toast}</p> : null}
              </div>

              {brief?.patternsDetected?.length ? (
                <VizBar
                  title="Universe patterns"
                  items={brief.patternsDetected.slice(0, 6).map((p, i) => ({
                    label: p.label.split(" ")[0],
                    value: p.count * 12,
                    color: PATTERN_PALETTE[i % PATTERN_PALETTE.length],
                  }))}
                />
              ) : null}
            </aside>
          </div>
          <footer className="desk__foot">
            <DataAttribution />
          </footer>
        </div>
  );
}