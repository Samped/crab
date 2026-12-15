"use client";

import { useMemo } from "react";

export type VizPieSlice = {
  label: string;
  value: number;
  color: string;
};

export function VizPie({
  title,
  slices,
  size = 132,
}: {
  title?: string;
  slices: VizPieSlice[];
  size?: number;
}) {
  const model = useMemo(() => {
    const total = slices.reduce((s, x) => s + Math.max(0, x.value), 0) || 1;
    let angle = -Math.PI / 2;
    const r = size / 2 - 6;
    const cx = size / 2;
    const cy = size / 2;
    const arcs = slices.map((slice) => {
      const portion = Math.max(0, slice.value) / total;
      const sweep = portion * Math.PI * 2;
      const x1 = cx + r * Math.cos(angle);
      const y1 = cy + r * Math.sin(angle);
      angle += sweep;
      const x2 = cx + r * Math.cos(angle);
      const y2 = cy + r * Math.sin(angle);
      const large = sweep > Math.PI ? 1 : 0;
      const d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
      return { ...slice, d, portion };
    });
    return { arcs, total };
  }, [slices, size]);

  return (
    <div className="viz-card viz-card--pie">
      {title ? <h3 className="viz-card__title">{title}</h3> : null}
      <div className="viz-pie">
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          {model.arcs.map((a) => (
            <path key={a.label} d={a.d} fill={a.color} />
          ))}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={size / 2 - 28}
            fill="#1c1c1c"
          />
        </svg>
        <ul className="viz-pie__legend">
          {model.arcs.map((a) => (
            <li key={a.label}>
              <i style={{ background: a.color }} />
              <span>{a.label}</span>
              <strong>{Math.round(a.portion * 100)}%</strong>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}