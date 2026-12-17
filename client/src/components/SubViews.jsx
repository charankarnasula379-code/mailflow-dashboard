import React from "react";
import {
  Zap,
  Calendar,
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Clock,
  Globe
} from "lucide-react";
import WeeklyActivityCard from "./WeeklyActivityCard.jsx";
import MonthlyOverviewCard from "./MonthlyOverviewCard.jsx";

const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney"
];

export function WeeklyReportView({ weekly, weekSelection, onWeekSelectionChange, loading, timeZone }) {
  const data = weekly?.[weekSelection] || { days: [], totalReceived: 0, totalReplied: 0 };
  const days = data.days || [];
  const overallRate =
    data.totalReceived > 0 ? Math.round((data.totalReplied / data.totalReceived) * 100) : 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <WeeklyActivityCard
        weekly={weekly}
        weekSelection={weekSelection}
        onWeekSelectionChange={onWeekSelectionChange}
        loading={loading}
        timeZone={timeZone}
      />

      <section className="mf-card mf-queue-card">
        <div className="mf-queue-head">
          <h2 className="mf-card-title">Day-by-day breakdown ({timeZone})</h2>
          <span style={{ fontSize: 13, color: "var(--text-secondary)", fontWeight: 600 }}>
            Weekly reply rate: {overallRate}%
          </span>
        </div>
        <div className="mf-table-wrap">
          <table className="mf-table">
            <thead>
              <tr>
                <th>Day</th>
                <th>Date</th>
                <th>Received</th>
                <th>Replied</th>
                <th>Response ratio</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => {
                const pct = d.received > 0 ? Math.round((d.replied / d.received) * 100) : 0;
                return (
                  <tr key={d.day}>
                    <td className="mf-sender-cell">{d.day}</td>
                    <td className="mf-date-cell">{d.ymd || "—"}</td>
                    <td><strong>{d.received}</strong></td>
                    <td><strong>{d.replied}</strong></td>
                    <td>
                      <div className="mf-progress-row" style={{ maxWidth: 180 }}>
                        <div className="mf-progress-track">
                          <div className="mf-progress-fill" style={{ width: `${Math.min(100, pct)}%` }} />
                        </div>
                        <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{pct}%</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function MonthlyReportView({ monthly, selectedMonthKey, onSelectMonth, emails, loading, onOpenEmail }) {
  const months = monthly?.months || [];
  const active = months.find((m) => m.monthKey === selectedMonthKey) || months[0];
  const monthEmails = active
    ? emails.filter((e) => String(e.dateYmd || "").startsWith(active.monthKey))
    : [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="mf-analytics-grid">
        <MonthlyOverviewCard
          monthly={monthly}
          selectedMonthKey={selectedMonthKey}
          onSelectMonth={onSelectMonth}
          loading={loading}
        />

        <section className="mf-card mf-monthly-card">
          <div className="mf-card-head">
            <h2 className="mf-card-title">Priority mix ({active?.label || "Month"})</h2>
          </div>
          {active ? (
            <div className="mf-monthly-rows" style={{ marginBottom: 0 }}>
              {["Urgent", "High", "Medium", "Low"].map((p) => {
                const count = active.priorityBreakdown?.[p] || 0;
                const share = active.received > 0 ? Math.round((count / active.received) * 100) : 0;
                return (
                  <div key={p} className="mf-monthly-row">
                    <span className={`mf-badge ${p.toLowerCase()}`}>{p}</span>
                    <div className="mf-progress-row" style={{ flex: 1, maxWidth: 260 }}>
                      <div className="mf-progress-track">
                        <div className="mf-progress-fill" style={{ width: `${share}%` }} />
                      </div>
                      <span className="mf-monthly-num" style={{ minWidth: 32 }}>{count}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="mf-empty">No monthly statistics loaded yet.</div>
          )}
        </section>
      </div>

      <section className="mf-card mf-queue-card">
        <div className="mf-queue-head">
          <h2 className="mf-card-title">
            Emails in {active?.label || "Selected Month"} ({monthEmails.length})
          </h2>
        </div>
        {monthEmails.length === 0 ? (
          <div className="mf-empty">
            <strong>No tracked emails for this month</strong>
            <span>Emails logged into Sheet9 for this month will appear here automatically.</span>
          </div>
        ) : (
          <div className="mf-table-wrap">
            <table className="mf-table">
              <thead>
                <tr>
                  <th>Sender</th>
                  <th>Subject</th>
                  <th>Received</th>
                  <th>Priority</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {monthEmails.slice(0, 50).map((em) => (
                  <tr key={em.row} onClick={() => onOpenEmail(em)}>
                    <td className="mf-sender-cell">{em.sender}</td>
                    <td className="mf-subject-cell">
                      <div className="mf-subject-title">{em.subject}</div>
                      <div className="mf-subject-snippet">{em.summary || em.action}</div>
                    </td>
                    <td className="mf-date-cell">{em.date}</td>
                    <td><span className={`mf-badge ${em.priority.toLowerCase()}`}>{em.priority}</span></td>
                    <td>
                      {em.replyStatus === "Replied" ? (
                        <span className="mf-badge replied">Replied</span>
                      ) : em.replyStatus === "Pending" ? (
                        <span className="mf-badge high">Needs Reply</span>
                      ) : (
                        <span className="mf-badge low">No Reply</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export function AutomationsView({ automations, syncing, bridgeReady, onSyncNow, onRunGmailScan }) {
  const rules = [
    {
      icon: Clock,
      title: "5-Minute Inbox Scanner (processEmails)",
      desc: "Scans unread threads every 5 minutes, classifies Priority, Action, Summary, Deadline, and logs to Sheet9."
    },
    {
      icon: ShieldCheck,
      title: "OTP Skip & Security Alert Guard",
      desc: "Leaves pure OTP / 2FA codes unread in Gmail (AI-Skipped-OTP) while protecting real login/security alerts at High+ priority."
    },
    {
      icon: Calendar,
      title: "Calendar Deadlines & Daily Briefings",
      desc: `Auto-syncs interviews, exams, and bills to Google Calendar (${automations?.calendarEventsSynced ?? 0} synced) plus 8 AM Morning & 6 PM Evening briefings.`
    },
    {
      icon: Zap,
      title: "Safe Prefilled Reply Drafts",
      desc: "Clicking a suggested reply creates a threaded Gmail Draft and opens Gmail for review—nothing is ever sent automatically."
    }
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="mf-card" style={{ padding: 20, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
        <div>
          <h2 className="mf-card-title" style={{ marginBottom: 4 }}>Apps Script Pipeline Status</h2>
          <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
            Last updated: <strong>{automations?.lastUpdated || "—"}</strong> · Unread waiting:{" "}
            <strong>{automations?.unreadWaiting || "—"}</strong> · Tracked messages:{" "}
            <strong>{automations?.systemTrackedMessages ?? 0}</strong>
          </div>
          {automations?.latestScanDetail && (
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
              {automations.latestScanDetail}
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button
            type="button"
            className="mf-btn-secondary"
            disabled={syncing || !bridgeReady}
            onClick={onSyncNow}
          >
            <RefreshCw size={14} className={syncing ? "spin" : ""} />
            <span>Sync Sheet8 &amp; Sheet9</span>
          </button>
          <button
            type="button"
            className="mf-btn-primary"
            disabled={syncing || !bridgeReady}
            onClick={onRunGmailScan}
          >
            <Zap size={14} />
            <span>Run Gmail Scan Now</span>
          </button>
        </div>
      </div>

      <div className="mf-kpi-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
        {rules.map((r) => {
          const Icon = r.icon;
          return (
            <div key={r.title} className="mf-card" style={{ padding: 18, display: "flex", gap: 12 }}>
              <span className="mf-kpi-icon blue">
                <Icon size={18} />
              </span>
              <div>
                <div style={{ fontWeight: 600, color: "var(--navy)", marginBottom: 4 }}>{r.title}</div>
                <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>{r.desc}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SettingsView({ setup, timeZone, onTimeZoneChange, connectedEmail, onRetry, loading }) {
  const checks = setup?.checks || [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 860 }}>
      <section className="mf-card" style={{ padding: 20 }}>
        <h2 className="mf-card-title" style={{ marginBottom: 12 }}>
          <Globe size={17} style={{ color: "var(--blue)" }} />
          <span>Timezone &amp; Calendar Day Rules</span>
        </h2>
        <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--text-secondary)" }}>
          <strong>Received today</strong> strictly counts emails received from 12:00 AM to now on the current calendar day in this timezone (excluding yesterday and future-dated emails).
        </p>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <select
            className="mf-select"
            style={{ padding: "8px 12px", minWidth: 220 }}
            value={timeZone}
            onChange={(e) => onTimeZoneChange(e.target.value)}
            aria-label="Configured timezone"
          >
            {COMMON_TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
          {connectedEmail && (
            <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
              Connected account: <strong>{connectedEmail}</strong>
            </span>
          )}
        </div>
      </section>

      <section className="mf-card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="mf-card-head" style={{ marginBottom: 0 }}>
          <h2 className="mf-card-title">Apps Script Web App Bridge (.env)</h2>
          <button type="button" className="mf-btn-secondary" onClick={onRetry} disabled={loading}>
            <RefreshCw size={14} className={loading ? "spin" : ""} />
            <span>Test Connection</span>
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {checks.map((item) => (
            <div
              key={item.key}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 10,
                padding: "12px 14px",
                borderRadius: 10,
                border: `1px solid ${item.valid ? "#bbf7d0" : "#fde68a"}`,
                background: item.valid ? "#f0fdf4" : "#fffbeb"
              }}
            >
              {item.valid ? (
                <CheckCircle2 size={17} style={{ color: "var(--green)", flexShrink: 0, marginTop: 2 }} />
              ) : (
                <AlertCircle size={17} style={{ color: "var(--high)", flexShrink: 0, marginTop: 2 }} />
              )}
              <div>
                <div style={{ fontWeight: 600, fontSize: 13, color: "var(--navy)" }}>
                  <code>{item.key}</code> — {item.label}
                </div>
                <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 2 }}>
                  {item.hint}
                </div>
              </div>
            </div>
          ))}
        </div>

        <pre className="mf-code">{`# 1. Paste apps-script/DashboardBridge.gs into your Apps Script project
# 2. Set BRIDGE_TOKEN in Project Settings -> Script Properties
# 3. Deploy -> New deployment -> Web app (Execute as: Me | Access: Anyone)
# 4. Update .env in project root & restart npm start:

PORT=7000
TIMEZONE=Asia/Kolkata
APPS_SCRIPT_URL=https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec
BRIDGE_TOKEN=mail2026
GEMINI_API_KEY=your_gemini_api_key`}</pre>
      </section>
    </div>
  );
}
