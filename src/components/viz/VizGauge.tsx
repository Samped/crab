"use client";

export function VizGauge({
  label,
  value,
  max = 100,
  tone = "neutral",
}: {
  label: string;
  value: number;
  max?: number;
  tone?: "up" | "down" | "neutral" | "gold";
}) {
  const pct = Math.max(0, Math.min(1, value / max));
  const r = 36;
  const c = 2 * Math.PI * r;
  const dash = c * pct;
  const color =
    tone === "up"
      ? "var(--buy)"
      : tone === "down"
        ? "var(--sell)"
        : tone === "gold"
          ? "#f59e0b"
          : "#94a3b8";

  return (
    <div className="viz-gauge">
      <svg viewBox="0 0 96 96" className="viz-gauge__svg">
        <circle cx="48" cy="48" r={r} className="viz-gauge__track" />
        <circle
          cx="48"
          cy="48"
          r={r}
          className="viz-gauge__val"
          style={{
            stroke: color,
            strokeDasharray: `${dash} ${c - dash}`,
          }}
        />
        <text x="48" y="52" textAnchor="middle" className="viz-gauge__num">
          {Math.round(value)}
        </text>
      </svg>
      <span className="viz-gauge__lab">{label}</span>
    </div>
  );
}