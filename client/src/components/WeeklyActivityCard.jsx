import React from "react";
import { CheckSquare, Info, Mail, Check } from "lucide-react";

const DEFAULT_DAYS = [
  { day: "Mon", received: 0, replied: 0 },
  { day: "Tue", received: 0, replied: 0 },
  { day: "Wed", received: 0, replied: 0 },
  { day: "Thu", received: 0, replied: 0 },
  { day: "Fri", received: 0, replied: 0 },
  { day: "Sat", received: 0, replied: 0 },
  { day: "Sun", received: 0, replied: 0 }
];

export default function WeeklyActivityCard({
  weekly,
  weekSelection,
  onWeekSelectionChange,
  loading,
  timeZone
}) {
  const data = weekly?.[weekSelection] || {
    days: DEFAULT_DAYS,
    totalReceived: 0,
    totalReplied: 0
  };
  const days = data.days?.length === 7 ? data.days : DEFAULT_DAYS;

  const rawMax = Math.max(
    1,
    ...days.flatMap((d) => [d.received || 0, d.replied || 0])
  );
  // Compute clean Y-axis ceiling (e.g., 10, 20, 50, 100...)
  const step = rawMax <= 10 ? 2 : rawMax <= 40 ? 10 : rawMax <= 100 ? 20 : Math.ceil(rawMax / 5 / 10) * 10;
  const maxY = Math.max(step * 4, Math.ceil(rawMax / step) * step);
  const ticks = [];
  for (let v = 0; v <= maxY; v += step) ticks.push(v);

  const chartH = 160;
  const topPad = 24;
  const bottomPad = 26;
  const leftPad = 32;
  const groupW = 66;
  const chartW = leftPad + groupW * 7 + 12;

  return (
    <section className="mf-card mf-weekly-card" aria-label="Weekly activity">
      <div className="mf-card-head">
        <h2 className="mf-card-title">
          <CheckSquare size={17} style={{ color: "var(--blue)" }} />
          <span>Weekly activity</span>
          <span
            title={`Mon–Sun received vs. replied emails in ${timeZone}`}
            style={{ display: "inline-flex", color: "var(--text-muted)" }}
          >
            <Info size={14} />
          </span>
        </h2>

        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <div className="mf-legend">
            <span className="mf-legend-item">
              <span className="mf-legend-swatch" style={{ background: "#2563EB" }} />
              Received
            </span>
            <span className="mf-legend-item">
              <span className="mf-legend-swatch" style={{ background: "#93C5FD" }} />
              Replied
            </span>
          </div>

          <select
            className="mf-select"
            value={weekSelection}
            onChange={(e) => onWeekSelectionChange(e.target.value)}
            aria-label="Select week"
          >
            <option value="thisWeek">This week</option>
            <option value="lastWeek">Last week</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div style={{ padding: "24px 0", display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="mf-skeleton" style={{ height: 140 }} />
        </div>
      ) : (
        <div className="mf-weekly-inner">
          <div style={{ width: "100%", overflowX: "auto" }}>
            <svg
              viewBox={`0 0 ${chartW} ${topPad + chartH + bottomPad}`}
              style={{ width: "100%", height: "auto", minWidth: 360, display: "block" }}
              role="img"
              aria-label="Weekly received versus replied bar chart"
            >
              {/* Horizontal grid lines & Y-axis ticks */}
              {ticks.map((t) => {
                const y = topPad + chartH - (t / maxY) * chartH;
                return (
                  <g key={t}>
                    <line
                      x1={leftPad}
                      x2={chartW - 6}
                      y1={y}
                      y2={y}
                      stroke="#E9EEF5"
                      strokeWidth="1"
                    />
                    <text
                      x={leftPad - 8}
                      y={y + 4}
                      textAnchor="end"
                      fontSize="11"
                      fill="#64748B"
                    >
                      {t}
                    </text>
                  </g>
                );
              })}

              {/* Grouped bars (Received & Replied) */}
              {days.map((d, idx) => {
                const gx = leftPad + idx * groupW + 12;
                const barW = 19;
                const gap = 4;

                const recVal = d.received || 0;
                const repVal = d.replied || 0;
                const recH = recVal > 0 ? Math.max(4, (recVal / maxY) * chartH) : 0;
                const repH = repVal > 0 ? Math.max(4, (repVal / maxY) * chartH) : 0;
                const recY = topPad + chartH - recH;
                const repY = topPad + chartH - repH;

                return (
                  <g key={d.day}>
                    {recH > 0 && (
                      <rect
                        x={gx}
                        y={recY}
                        width={barW}
                        height={recH}
                        rx="4"
                        fill="#2563EB"
                      />
                    )}
                    <text
                      x={gx + barW / 2}
                      y={recY - 5}
                      textAnchor="middle"
                      fontSize="10.5"
                      fontWeight="600"
                      fill="#334155"
                    >
                      {recVal}
                    </text>

                    {repH > 0 && (
                      <rect
                        x={gx + barW + gap}
                        y={repY}
                        width={barW}
                        height={repH}
                        rx="4"
                        fill="#93C5FD"
                      />
                    )}
                    <text
                      x={gx + barW + gap + barW / 2}
                      y={repY - 5}
                      textAnchor="middle"
                      fontSize="10.5"
                      fontWeight="500"
                      fill="#64748B"
                    >
                      {repVal}
                    </text>

                    <text
                      x={gx + barW + gap / 2}
                      y={topPad + chartH + 18}
                      textAnchor="middle"
                      fontSize="12"
                      fontWeight="500"
                      fill="#475569"
                    >
                      {d.day}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="mf-weekly-summary">
            <div className="mf-weekly-summary-title">
              {weekSelection === "thisWeek" ? "This week total" : "Last week total"}
            </div>
            <div className="mf-weekly-stat">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Mail size={14} style={{ color: "var(--text-muted)" }} />
                Received
              </span>
              <strong>{data.totalReceived ?? 0}</strong>
            </div>
            <div className="mf-weekly-stat">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Check size={14} style={{ color: "var(--blue)" }} />
                Replied
              </span>
              <strong>{data.totalReplied ?? 0}</strong>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
