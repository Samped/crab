"use client";

export type VizBarItem = {
  label: string;
  value: number;
  color?: string;
};

export function VizBar({
  title,
  items,
  max = 100,
  horizontal = true,
}: {
  title?: string;
  items: VizBarItem[];
  max?: number;
  horizontal?: boolean;
}) {
  if (!items.length) return null;
  const ceiling = Math.max(max, ...items.map((i) => i.value), 1);

  if (!horizontal) {
    return (
      <div className="viz-card">
        {title ? <h3 className="viz-card__title">{title}</h3> : null}
        <div className="viz-vbar">
          {items.map((item) => (
            <div key={item.label} className="viz-vbar__col">
              <div className="viz-vbar__track">
                <div
                  className="viz-vbar__fill"
                  style={{
                    height: `${(item.value / ceiling) * 100}%`,
                    background: item.color || "var(--ink)",
                  }}
                />
              </div>
              <span className="viz-vbar__val">{Math.round(item.value)}</span>
              <span className="viz-vbar__lab">{item.label}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="viz-card">
      {title ? <h3 className="viz-card__title">{title}</h3> : null}
      <div className="viz-hbar">
        {items.map((item) => (
          <div key={item.label} className="viz-hbar__row">
            <span className="viz-hbar__lab">{item.label}</span>
            <div className="viz-hbar__track">
              <div
                className="viz-hbar__fill"
                style={{
                  width: `${Math.max(2, (item.value / ceiling) * 100)}%`,
                  background: item.color || "var(--ink)",
                }}
              />
            </div>
            <span className="viz-hbar__val">{Math.round(item.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}