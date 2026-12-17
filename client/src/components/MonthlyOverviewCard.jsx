import React from "react";
import { Calendar, Mail, Check, CornerUpLeft } from "lucide-react";

function DeltaBadge({ value, invertColor = false }) {
  if (value === null || value === undefined) {
    return <span className="mf-delta neutral">—</span>;
  }
  const isPositive = value >= 0;
  const cls = invertColor
    ? isPositive
      ? "down"
      : "up"
    : isPositive
      ? "up"
      : "down";
  const arrow = isPositive ? "↑" : "↓";
  const sign = isPositive ? "+" : "";
  return (
    <span className={`mf-delta ${cls}`}>
      {arrow} {sign}
      {value}%
    </span>
  );
}

export default function MonthlyOverviewCard({
  monthly,
  selectedMonthKey,
  onSelectMonth,
  loading
}) {
  const months = monthly?.months || [];
  const activeMonth =
    months.find((m) => m.monthKey === selectedMonthKey) ||
    months[0] || {
      monthKey: "",
      label: "Current Month",
      received: 0,
      replied: 0,
      pendingReply: 0,
      replyRatePct: 0,
      deltas: { receivedPct: null, repliedPct: null, pendingPct: null }
    };

  const isCurrent = activeMonth.monthKey === monthly?.currentMonthKey;

  return (
    <section className="mf-card mf-monthly-card" aria-label="Monthly overview">
      <div className="mf-card-head">
        <h2 className="mf-card-title">
          <Calendar size={17} style={{ color: "var(--blue)" }} />
          <span>Monthly overview</span>
        </h2>

        <select
          className="mf-select"
          value={activeMonth.monthKey}
          onChange={(e) => onSelectMonth(e.target.value)}
          disabled={months.length === 0}
          aria-label="Select month"
        >
          {months.length === 0 ? (
            <option value="">No months yet</option>
          ) : (
            months.map((m) => (
              <option key={m.monthKey} value={m.monthKey}>
                {m.label}
              </option>
            ))
          )}
        </select>
      </div>

      {loading ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 6 }}>
          <div className="mf-skeleton" style={{ height: 22 }} />
          <div className="mf-skeleton" style={{ height: 22 }} />
          <div className="mf-skeleton" style={{ height: 22 }} />
          <div className="mf-skeleton" style={{ height: 12 }} />
        </div>
      ) : (
        <>
          <div className="mf-monthly-rows">
            <div className="mf-monthly-row">
              <span className="mf-monthly-label">
                <Mail size={15} style={{ color: "var(--text-muted)" }} />
                <span>{isCurrent ? "Received (MTD)" : "Received"}</span>
              </span>
              <span className="mf-monthly-right">
                <span className="mf-monthly-num">{activeMonth.received.toLocaleString()}</span>
                <DeltaBadge value={activeMonth.deltas?.receivedPct} />
              </span>
            </div>

            <div className="mf-monthly-row">
              <span className="mf-monthly-label">
                <Check size={15} style={{ color: "var(--text-muted)" }} />
                <span>{isCurrent ? "Replied (MTD)" : "Replied"}</span>
              </span>
              <span className="mf-monthly-right">
                <span className="mf-monthly-num">{activeMonth.replied.toLocaleString()}</span>
                <DeltaBadge value={activeMonth.deltas?.repliedPct} />
              </span>
            </div>

            <div className="mf-monthly-row">
              <span className="mf-monthly-label">
                <CornerUpLeft size={15} style={{ color: "var(--text-muted)" }} />
                <span>Pending reply</span>
              </span>
              <span className="mf-monthly-right">
                <span className="mf-monthly-num">{activeMonth.pendingReply.toLocaleString()}</span>
                <DeltaBadge value={activeMonth.deltas?.pendingPct} invertColor />
              </span>
            </div>
          </div>

          <div className="mf-progress-row">
            <div className="mf-progress-track" role="progressbar" aria-valuenow={activeMonth.replyRatePct} aria-valuemin={0} aria-valuemax={100}>
              <div
                className="mf-progress-fill"
                style={{ width: `${Math.min(100, Math.max(0, activeMonth.replyRatePct || 0))}%` }}
              />
            </div>
            <span className="mf-progress-label">{activeMonth.replyRatePct || 0}% replied</span>
          </div>
        </>
      )}
    </section>
  );
}
