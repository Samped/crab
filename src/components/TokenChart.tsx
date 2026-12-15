"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

export type ChartPoint = {
  t: number;
  c: number;
  o?: number;
  h?: number;
  l?: number;
  v?: number;
};

export type ChartTimeframe = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";

const TIMEFRAMES: Array<{ id: ChartTimeframe; label: string }> = [
  { id: "1m", label: "1m" },
  { id: "5m", label: "5m" },
  { id: "15m", label: "15m" },
  { id: "1h", label: "1H" },
  { id: "4h", label: "4H" },
  { id: "1d", label: "1D" },
];

type ChartStyle = "candle" | "line" | "area";
type DrawTool =
  | "cursor"
  | "cross"
  | "trend"
  | "ray"
  | "horiz"
  | "vert"
  | "fib"
  | "rect"
  | "measure";

type Pt = { x: number; y: number };
type Drawing =
  | { id: string; kind: "trend" | "ray" | "measure"; a: Pt; b: Pt }
  | { id: string; kind: "horiz"; y: number; label?: string }
  | { id: string; kind: "vert"; x: number }
  | { id: string; kind: "fib"; a: Pt; b: Pt }
  | { id: string; kind: "rect"; a: Pt; b: Pt };

const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

function fmtPrice(n: number) {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1) return n.toFixed(4);
  if (n >= 0.0001) return n.toFixed(6);
  return n.toPrecision(4);
}

function fmtTime(t: number, tf?: ChartTimeframe) {
  const d = new Date(t);
  if (tf === "1d") {
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  if (tf === "4h" || tf === "1h") {
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function uid() {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

export function TokenChart({
  points,
  loading,
  storageKey,
  timeframe = "1h",
  availableTimeframes,
  onTimeframeChange,
}: {
  points: ChartPoint[];
  loading?: boolean;
  /** Persist drawings across token switches when set */
  storageKey?: string;
  timeframe?: ChartTimeframe;
  /** Only show intervals the API can serve for this mint */
  availableTimeframes?: ChartTimeframe[];
  onTimeframeChange?: (tf: ChartTimeframe) => void;
}) {
  const gid = useId().replace(/:/g, "");
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [style, setStyle] = useState<ChartStyle>("candle");
  const [tool, setTool] = useState<DrawTool>("cross");
  const [showMa, setShowMa] = useState(true);
  const [showVol, setShowVol] = useState(true);
  const [snap, setSnap] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [draft, setDraft] = useState<Pt | null>(null);
  const [draftMove, setDraftMove] = useState<Pt | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  // Load persisted drawings
  useEffect(() => {
    if (!storageKey || typeof window === "undefined") return;
    try {
      const raw = localStorage.getItem(`crab_chart_draw_${storageKey}`);
      if (raw) setDrawings(JSON.parse(raw) as Drawing[]);
      else setDrawings([]);
    } catch {
      setDrawings([]);
    }
    setDraft(null);
    setDraftMove(null);
  }, [storageKey]);

  useEffect(() => {
    if (!storageKey || typeof window === "undefined") return;
    try {
      localStorage.setItem(
        `crab_chart_draw_${storageKey}`,
        JSON.stringify(drawings),
      );
    } catch {
      /* ignore */
    }
  }, [drawings, storageKey]);

  const model = useMemo(() => {
    if (!points.length) return null;
    const W = 760;
    const H = 340;
    const padL = 8;
    const padR = 62;
    const padT = 12;
    const volH = showVol ? 40 : 0;
    const padB = 18 + volH;
    const candles = points.map((p) => {
      const o = p.o ?? p.c;
      const h = p.h ?? Math.max(o, p.c);
      const l = p.l ?? Math.min(o, p.c);
      return { t: p.t, o, h, l, c: p.c, v: p.v ?? 0 };
    });

    const highs = candles.map((c) => c.h);
    const lows = candles.map((c) => c.l);
    let minV = Math.min(...lows);
    let maxV = Math.max(...highs);
    const span0 = maxV - minV || maxV * 0.01 || 1;
    minV -= span0 * 0.04;
    maxV += span0 * 0.04;
    const span = maxV - minV;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const xAt = (i: number) => {
      const n = Math.max(candles.length, 1);
      const slot = plotW / n;
      return padL + slot * (i + 0.5);
    };
    const yAt = (price: number) =>
      padT + (1 - (price - minV) / span) * plotH;
    const priceAt = (y: number) =>
      minV + (1 - (y - padT) / plotH) * span;
    const indexAt = (x: number) => {
      const n = Math.max(candles.length, 1);
      const slot = plotW / n;
      return clamp(Math.floor((x - padL) / slot), 0, candles.length - 1);
    };

    const coords = candles.map((c, i) => ({
      i,
      x: xAt(i),
      y: yAt(c.c),
      yo: yAt(c.o),
      yh: yAt(c.h),
      yl: yAt(c.l),
      ...c,
    }));

    const linePath = coords
      .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
      .join(" ");
    const last = coords[coords.length - 1];
    const areaPath = `${linePath} L${last.x.toFixed(2)} ${(padT + plotH).toFixed(2)} L${coords[0].x.toFixed(2)} ${(padT + plotH).toFixed(2)} Z`;

    const gridYs = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
      y: padT + f * plotH,
      label: maxV - f * span,
    }));

    const up = last.c >= coords[0].c;
    const change = coords[0].c
      ? ((last.c - coords[0].c) / coords[0].c) * 100
      : 0;

    const sma = (period: number) => {
      const out: Array<{ x: number; y: number } | null> = [];
      let sum = 0;
      for (let i = 0; i < candles.length; i++) {
        sum += candles[i].c;
        if (i >= period) sum -= candles[i - period].c;
        if (i >= period - 1) {
          out.push({ x: coords[i].x, y: yAt(sum / period) });
        } else out.push(null);
      }
      return out
        .filter((p): p is { x: number; y: number } => p != null)
        .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
        .join(" ");
    };

    const maxVol = Math.max(...candles.map((c) => c.v), 1);
    // Slot-based candles with gap — never overlap
    const n = Math.max(candles.length, 1);
    const slot = plotW / n;
    const candleW = clamp(slot * 0.62, 2.2, 14);
    const wickW = candleW < 4 ? 1 : 1.25;

    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      volH,
      coords,
      candles,
      linePath,
      areaPath,
      gridYs,
      slot,
      wickW,
      up,
      change,
      minV,
      maxV,
      span,
      last,
      xAt,
      yAt,
      priceAt,
      indexAt,
      sma7: sma(7),
      sma21: sma(21),
      maxVol,
      candleW,
      plotBottom: padT + plotH,
    };
  }, [points, showVol]);

  const toSvgPt = useCallback(
    (clientX: number, clientY: number): Pt | null => {
      const el = svgRef.current;
      if (!el || !model) return null;
      const rect = el.getBoundingClientRect();
      const x = ((clientX - rect.left) / rect.width) * model.W;
      const y = ((clientY - rect.top) / rect.height) * model.H;
      return { x, y };
    },
    [model],
  );

  const snapPt = useCallback(
    (pt: Pt): Pt => {
      if (!model || !snap) return pt;
      const i = model.indexAt(pt.x);
      const c = model.coords[i];
      // snap x to candle; y to nearest of o/h/l/c
      const ys = [c.y, c.yo, c.yh, c.yl];
      let best = c.y;
      let bestD = Infinity;
      for (const y of ys) {
        const d = Math.abs(y - pt.y);
        if (d < bestD) {
          bestD = d;
          best = y;
        }
      }
      return { x: c.x, y: best };
    },
    [model, snap],
  );

  const finishDrawing = useCallback(
    (a: Pt, b: Pt) => {
      const id = uid();
      let next: Drawing | null = null;
      if (tool === "trend" || tool === "ray" || tool === "measure") {
        next = { id, kind: tool, a, b };
      } else if (tool === "fib" || tool === "rect") {
        next = { id, kind: tool, a, b };
      } else if (tool === "horiz") {
        next = {
          id,
          kind: "horiz",
          y: a.y,
          label: model ? fmtPrice(model.priceAt(a.y)) : undefined,
        };
      } else if (tool === "vert") {
        next = { id, kind: "vert", x: a.x };
      }
      if (next) {
        setDrawings((d) => [...d, next!]);
        setHint(null);
      }
      setDraft(null);
      setDraftMove(null);
    },
    [tool, model],
  );

  const onPointerDown = (e: React.PointerEvent) => {
    if (!model) return;
    if (tool === "cursor" || tool === "cross") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const raw = toSvgPt(e.clientX, e.clientY);
    if (!raw) return;
    const pt = snapPt(raw);

    if (tool === "horiz" || tool === "vert") {
      finishDrawing(pt, pt);
      return;
    }

    if (draft) {
      finishDrawing(draft, pt);
      return;
    }
    setDraft(pt);
    setDraftMove(pt);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!model) return;
    const raw = toSvgPt(e.clientX, e.clientY);
    if (!raw) return;
    const pt = tool === "cursor" || tool === "cross" ? raw : snapPt(raw);
    setCursor(pt);

    const i = model.indexAt(pt.x);
    setHover(i);

    if (draft && tool !== "horiz" && tool !== "vert") {
      setDraftMove(snapPt(raw));
    }
  };

  const onPointerLeave = () => {
    if (tool === "cross" || tool === "cursor") {
      setHover(null);
      setCursor(null);
    }
  };

  const undo = () => {
    setDrawings((d) => d.slice(0, -1));
  };

  const clearAll = () => {
    setDrawings([]);
    setDraft(null);
    setDraftMove(null);
  };

  const pickTool = (id: DrawTool) => {
    setTool(id);
    setDraft(null);
    setDraftMove(null);
    if (id === "horiz" || id === "vert") setHint("Click to place");
    else if (id === "cursor" || id === "cross") setHint(null);
    else setHint("Click start, then end");
  };

  const drawingMode = tool !== "cursor" && tool !== "cross";
  const tfOptions =
    availableTimeframes && availableTimeframes.length
      ? TIMEFRAMES.filter((tf) => availableTimeframes.includes(tf.id))
      : TIMEFRAMES;

  const timeframeControls = (
    <div className="pchart__seg" role="group" aria-label="Timeframe">
      {tfOptions.length ? (
        tfOptions.map((tf) => (
          <button
            key={tf.id}
            type="button"
            className={timeframe === tf.id ? "on" : ""}
            onClick={() => onTimeframeChange?.(tf.id)}
          >
            {tf.label}
          </button>
        ))
      ) : (
        <span className="pchart__tf-none">
          {loading ? "Checking API…" : "No API intervals"}
        </span>
      )}
    </div>
  );

  if (loading && !model) {
    return (
      <div className="pchart pchart--pro">
        <div className="pchart__chrome">
          <div className="pchart__chrome-left">{timeframeControls}</div>
        </div>
        <div className="pchart pchart--empty" style={{ border: "none" }}>
          <span className="pchart__pulse" />
        </div>
      </div>
    );
  }

  if (!model) {
    return (
      <div className="pchart pchart--pro">
        <div className="pchart__chrome">
          <div className="pchart__chrome-left">{timeframeControls}</div>
        </div>
        <div className="pchart pchart--empty" style={{ border: "none" }}>
          No real OHLCV from API for this timeframe
        </div>
      </div>
    );
  }

  const hi = hover != null ? model.coords[hover] : null;
  const changeCls = model.up ? "up" : "down";

  return (
    <div className={`pchart pchart--pro ${drawingMode ? "pchart--draw" : ""}`}>
      <div className="pchart__chrome">
        <div className="pchart__chrome-left">
          {timeframeControls}
          <div
            className="pchart__seg pchart__seg--style"
            role="group"
            aria-label="Chart style"
          >
            {(
              [
                ["candle", "Candles"],
                ["line", "Line"],
                ["area", "Area"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={style === id ? "on" : ""}
                onClick={() => setStyle(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="pchart__rail" role="toolbar" aria-label="Draw">
          <IconBtn
            active={tool === "cross"}
            title="Crosshair"
            onClick={() => pickTool("cross")}
          >
            <IconCross />
          </IconBtn>
          <IconBtn
            active={tool === "trend"}
            title="Trend line"
            onClick={() => pickTool("trend")}
          >
            <IconTrend />
          </IconBtn>
          <IconBtn
            active={tool === "ray"}
            title="Ray"
            onClick={() => pickTool("ray")}
          >
            <IconRay />
          </IconBtn>
          <IconBtn
            active={tool === "horiz"}
            title="Horizontal"
            onClick={() => pickTool("horiz")}
          >
            <IconHoriz />
          </IconBtn>
          <IconBtn
            active={tool === "vert"}
            title="Vertical"
            onClick={() => pickTool("vert")}
          >
            <IconVert />
          </IconBtn>
          <IconBtn
            active={tool === "fib"}
            title="Fibonacci"
            onClick={() => pickTool("fib")}
          >
            <IconFib />
          </IconBtn>
          <IconBtn
            active={tool === "rect"}
            title="Rectangle"
            onClick={() => pickTool("rect")}
          >
            <IconRect />
          </IconBtn>
          <IconBtn
            active={tool === "measure"}
            title="Measure"
            onClick={() => pickTool("measure")}
          >
            <IconMeasure />
          </IconBtn>
          <span className="pchart__rail-gap" />
          <IconBtn
            active={showMa}
            title="Moving averages"
            onClick={() => setShowMa((v) => !v)}
          >
            <span className="pchart__txt">MA</span>
          </IconBtn>
          <IconBtn
            active={showVol}
            title="Volume"
            onClick={() => setShowVol((v) => !v)}
          >
            <span className="pchart__txt">Vol</span>
          </IconBtn>
          <IconBtn
            active={snap}
            title="Snap to candle"
            onClick={() => setSnap((v) => !v)}
          >
            <span className="pchart__txt">Snap</span>
          </IconBtn>
          <span className="pchart__rail-gap" />
          <IconBtn title="Undo" onClick={undo} disabled={!drawings.length}>
            <IconUndo />
          </IconBtn>
          <IconBtn title="Clear" onClick={clearAll} disabled={!drawings.length}>
            <IconClear />
          </IconBtn>
        </div>
      </div>

      <div className="pchart__meta">
        <div className="pchart__ohlc">
          {hi ? (
            <>
              <time>{fmtTime(hi.t, timeframe)}</time>
              <span>
                O <b>{fmtPrice(hi.o)}</b>
              </span>
              <span>
                H <b>{fmtPrice(hi.h)}</b>
              </span>
              <span>
                L <b>{fmtPrice(hi.l)}</b>
              </span>
              <span>
                C <b className={hi.c >= hi.o ? "up" : "down"}>{fmtPrice(hi.c)}</b>
              </span>
            </>
          ) : (
            <>
              <span className="pchart__live">
                <b>{fmtPrice(model.last.c)}</b>
                <em className={changeCls}>
                  {model.change >= 0 ? "+" : ""}
                  {model.change.toFixed(2)}%
                </em>
              </span>
            </>
          )}
        </div>
        {hint || draft ? (
          <span className="pchart__hint">
            {draft ? "Click end point" : hint}
          </span>
        ) : null}
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${model.W} ${model.H}`}
        className="pchart__svg"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        onPointerUp={() => {
          /* two-click tools complete on second down */
        }}
      >
        <defs>
          <linearGradient id={`fillUp-${gid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22c55e" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#22c55e" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`fillDown-${gid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ef4444" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#ef4444" stopOpacity="0" />
          </linearGradient>
          <clipPath id={`plot-${gid}`}>
            <rect
              x={model.padL}
              y={model.padT}
              width={model.plotW}
              height={model.plotH}
            />
          </clipPath>
        </defs>

        {model.gridYs.map((g, i) => (
          <g key={g.y}>
            <line
              x1={model.padL}
              x2={model.W - model.padR}
              y1={g.y}
              y2={g.y}
              className={i === 2 ? "pchart__grid pchart__grid--mid" : "pchart__grid"}
            />
            <text
              x={model.W - model.padR + 6}
              y={g.y + 3}
              className="pchart__ylab"
            >
              {fmtPrice(g.label)}
            </text>
          </g>
        ))}

        {/* volume */}
        {showVol
          ? model.coords.map((c) => {
              const vh = (c.v / model.maxVol) * (model.volH - 6);
              const bull = c.c >= c.o;
              return (
                <rect
                  key={`v-${c.i}`}
                  x={c.x - model.candleW / 2}
                  y={model.H - model.volH + (model.volH - vh) - 4}
                  width={model.candleW}
                  height={Math.max(1, vh)}
                  className={bull ? "pchart__vol pchart__vol--up" : "pchart__vol pchart__vol--down"}
                />
              );
            })
          : null}

        <g clipPath={`url(#plot-${gid})`}>
          {style === "area" ? (
            <path
              d={model.areaPath}
              fill={
                model.up
                  ? `url(#fillUp-${gid})`
                  : `url(#fillDown-${gid})`
              }
            />
          ) : null}

          {style === "line" || style === "area" ? (
            <path
              d={model.linePath}
              className={
                model.up
                  ? "pchart__line pchart__line--up"
                  : "pchart__line pchart__line--down"
              }
            />
          ) : null}

          {style === "candle"
            ? model.coords.map((c) => {
                const bull = c.c >= c.o;
                const bodyTop = Math.min(c.yo, c.y);
                const bodyH = Math.abs(c.y - c.yo);
                const flat = bodyH < 1.1;
                return (
                  <g
                    key={`c-${c.i}`}
                    className={bull ? "pchart__cndl--up" : "pchart__cndl--down"}
                  >
                    <line
                      x1={c.x}
                      x2={c.x}
                      y1={c.yh}
                      y2={c.yl}
                      className="pchart__wick"
                      strokeWidth={model.wickW}
                    />
                    {flat ? (
                      <line
                        x1={c.x - model.candleW / 2}
                        x2={c.x + model.candleW / 2}
                        y1={bodyTop}
                        y2={bodyTop}
                        className="pchart__doji"
                      />
                    ) : (
                      <rect
                        x={c.x - model.candleW / 2}
                        y={bodyTop}
                        width={model.candleW}
                        height={bodyH}
                        rx={Math.min(1.5, model.candleW * 0.12)}
                        className={
                          bull ? "pchart__body pchart__body--up" : "pchart__body pchart__body--down"
                        }
                      />
                    )}
                  </g>
                );
              })
            : null}

          {showMa && model.sma7 ? (
            <path d={model.sma7} className="pchart__ma pchart__ma--7" />
          ) : null}
          {showMa && model.sma21 ? (
            <path d={model.sma21} className="pchart__ma pchart__ma--21" />
          ) : null}

          {/* saved drawings */}
          {drawings.map((d) => (
            <DrawingShape
              key={d.id}
              d={d}
              priceAt={model.priceAt}
              plotL={model.padL}
              plotR={model.W - model.padR}
              plotT={model.padT}
              plotB={model.plotBottom}
            />
          ))}

          {/* draft */}
          {draft && draftMove ? (
            <DrawingShape
              d={
                tool === "horiz"
                  ? { id: "draft", kind: "horiz", y: draft.y }
                  : tool === "vert"
                    ? { id: "draft", kind: "vert", x: draft.x }
                    : tool === "fib"
                      ? { id: "draft", kind: "fib", a: draft, b: draftMove }
                      : tool === "rect"
                        ? { id: "draft", kind: "rect", a: draft, b: draftMove }
                        : {
                            id: "draft",
                            kind:
                              tool === "ray"
                                ? "ray"
                                : tool === "measure"
                                  ? "measure"
                                  : "trend",
                            a: draft,
                            b: draftMove,
                          }
              }
              priceAt={model.priceAt}
              plotL={model.padL}
              plotR={model.W - model.padR}
              plotT={model.padT}
              plotB={model.plotBottom}
              draft
            />
          ) : null}
        </g>

        {/* live last price tag */}
        <line
          x1={model.padL}
          x2={model.W - model.padR}
          y1={model.last.y}
          y2={model.last.y}
          className="pchart__lastline"
        />
        <rect
          x={model.W - model.padR + 2}
          y={model.last.y - 9}
          width={60}
          height={16}
          rx={3}
          className={model.up ? "pchart__lasttag pchart__lasttag--up" : "pchart__lasttag pchart__lasttag--down"}
        />
        <text
          x={model.W - model.padR + 6}
          y={model.last.y + 3}
          className="pchart__lasttxt"
        >
          {fmtPrice(model.last.c)}
        </text>

        {/* crosshair */}
        {(tool === "cross" || drawingMode) && cursor && hi ? (
          <g className="pchart__crosshair">
            <line
              x1={cursor.x}
              x2={cursor.x}
              y1={model.padT}
              y2={model.plotBottom}
              className="pchart__cross"
            />
            <line
              x1={model.padL}
              x2={model.W - model.padR}
              y1={cursor.y}
              y2={cursor.y}
              className="pchart__cross"
            />
            <circle cx={hi.x} cy={hi.y} r={3} className="pchart__hover" />
            <rect
              x={model.W - model.padR + 2}
              y={cursor.y - 9}
              width={60}
              height={16}
              rx={3}
              className="pchart__tag"
            />
            <text
              x={model.W - model.padR + 6}
              y={cursor.y + 3}
              className="pchart__tag-text"
            >
              {fmtPrice(model.priceAt(cursor.y))}
            </text>
          </g>
        ) : null}
      </svg>

      <div className="pchart__foot">
        <span>{points[0]?.t ? fmtTime(points[0].t, timeframe) : "—"}</span>
        <span className="pchart__tf-tag">{timeframe.toUpperCase()}</span>
        <span>
          {points[points.length - 1]?.t
            ? fmtTime(points[points.length - 1].t, timeframe)
            : "—"}
        </span>
      </div>
    </div>
  );
}

function IconBtn({
  children,
  active,
  title,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  active?: boolean;
  title: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`pchart__ico${active ? " on" : ""}`}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Ico({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
      {children}
    </svg>
  );
}

function IconCross() {
  return (
    <Ico>
      <path d="M8 2v12M2 8h12" stroke="currentColor" strokeWidth="1.4" />
    </Ico>
  );
}
function IconTrend() {
  return (
    <Ico>
      <path
        d="M2.5 12.5 13.5 3.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="2.5" cy="12.5" r="1.2" fill="currentColor" />
      <circle cx="13.5" cy="3.5" r="1.2" fill="currentColor" />
    </Ico>
  );
}
function IconRay() {
  return (
    <Ico>
      <path
        d="M2.5 11.5 14 3.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="2.5" cy="11.5" r="1.2" fill="currentColor" />
    </Ico>
  );
}
function IconHoriz() {
  return (
    <Ico>
      <path d="M1 8h14" stroke="currentColor" strokeWidth="1.4" />
    </Ico>
  );
}
function IconVert() {
  return (
    <Ico>
      <path d="M8 1v14" stroke="currentColor" strokeWidth="1.4" />
    </Ico>
  );
}
function IconFib() {
  return (
    <Ico>
      <path
        d="M2 3.5h12M2 8h12M2 12.5h12"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </Ico>
  );
}
function IconRect() {
  return (
    <Ico>
      <rect
        x="2.5"
        y="3.5"
        width="11"
        height="9"
        rx="1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
      />
    </Ico>
  );
}
function IconMeasure() {
  return (
    <Ico>
      <path
        d="M3 12 13 4"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeDasharray="2 2"
      />
      <path
        d="M3 12h3M13 4h-3"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </Ico>
  );
}
function IconUndo() {
  return (
    <Ico>
      <path
        d="M4.5 7.5H11a3 3 0 0 1 0 6H9"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M6.5 5 4 7.5 6.5 10"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Ico>
  );
}
function IconClear() {
  return (
    <Ico>
      <path
        d="M4 4.5h8l-.7 8.2a1 1 0 0 1-1 .8H5.7a1 1 0 0 1-1-.8L4 4.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path d="M6.5 2.5h3M3 4.5h10" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </Ico>
  );
}

function DrawingShape({
  d,
  priceAt,
  plotL,
  plotR,
  plotT,
  plotB,
  draft,
}: {
  d: Drawing;
  priceAt: (y: number) => number;
  plotL: number;
  plotR: number;
  plotT: number;
  plotB: number;
  draft?: boolean;
}) {
  const cls = draft ? "pchart__draw pchart__draw--draft" : "pchart__draw";

  if (d.kind === "horiz") {
    return (
      <g className={cls}>
        <line x1={plotL} x2={plotR} y1={d.y} y2={d.y} className="pchart__draw-line" />
        <text x={plotL + 4} y={d.y - 4} className="pchart__draw-lab">
          {d.label || fmtPrice(priceAt(d.y))}
        </text>
      </g>
    );
  }

  if (d.kind === "vert") {
    return (
      <g className={cls}>
        <line x1={d.x} x2={d.x} y1={plotT} y2={plotB} className="pchart__draw-line" />
      </g>
    );
  }

  if (d.kind === "trend" || d.kind === "ray" || d.kind === "measure") {
    let x2 = d.b.x;
    let y2 = d.b.y;
    if (d.kind === "ray") {
      const dx = d.b.x - d.a.x || 0.001;
      const dy = d.b.y - d.a.y;
      const scale = 2400 / Math.abs(dx);
      x2 = d.a.x + dx * scale;
      y2 = d.a.y + dy * scale;
    }
    const midX = (d.a.x + d.b.x) / 2;
    const midY = (d.a.y + d.b.y) / 2;
    const dp = priceAt(d.b.y) - priceAt(d.a.y);
    const pct =
      priceAt(d.a.y) !== 0 ? (dp / Math.abs(priceAt(d.a.y))) * 100 : 0;

    return (
      <g className={cls}>
        <line
          x1={d.a.x}
          y1={d.a.y}
          x2={x2}
          y2={y2}
          className={
            d.kind === "measure" ? "pchart__draw-line pchart__draw-line--measure" : "pchart__draw-line"
          }
        />
        <circle cx={d.a.x} cy={d.a.y} r={3} className="pchart__draw-dot" />
        <circle cx={d.b.x} cy={d.b.y} r={3} className="pchart__draw-dot" />
        {d.kind === "measure" ? (
          <text x={midX + 6} y={midY - 6} className="pchart__draw-lab">
            {dp >= 0 ? "+" : ""}
            {fmtPrice(dp)} ({pct >= 0 ? "+" : ""}
            {pct.toFixed(2)}%)
          </text>
        ) : null}
      </g>
    );
  }

  if (d.kind === "fib") {
    const top = Math.min(d.a.y, d.b.y);
    const bot = Math.max(d.a.y, d.b.y);
    const hi = Math.max(priceAt(d.a.y), priceAt(d.b.y));
    const lo = Math.min(priceAt(d.a.y), priceAt(d.b.y));
    const span = hi - lo || 1;
    return (
      <g className={cls}>
        {FIB_LEVELS.map((lv) => {
          const price = hi - span * lv;
          // map price back roughly via linear between a/b y
          const y = top + (bot - top) * lv;
          return (
            <g key={lv}>
              <line
                x1={plotL}
                x2={plotR}
                y1={y}
                y2={y}
                className="pchart__draw-line pchart__draw-line--fib"
              />
              <text x={plotL + 4} y={y - 3} className="pchart__draw-lab">
                {lv.toFixed(3)} · {fmtPrice(price)}
              </text>
            </g>
          );
        })}
      </g>
    );
  }

  if (d.kind === "rect") {
    const x = Math.min(d.a.x, d.b.x);
    const y = Math.min(d.a.y, d.b.y);
    const w = Math.abs(d.b.x - d.a.x);
    const h = Math.abs(d.b.y - d.a.y);
    return (
      <g className={cls}>
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          className="pchart__draw-rect"
        />
      </g>
    );
  }

  return null;
}
