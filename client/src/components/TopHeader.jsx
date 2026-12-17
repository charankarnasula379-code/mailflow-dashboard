import React, { useEffect, useRef } from "react";
import { Calendar, Search, RefreshCw, Menu } from "lucide-react";

function getGreeting(tz) {
  try {
    const hourStr = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz || "Asia/Kolkata",
      hour: "2-digit",
      hour12: false
    }).format(new Date());
    const h = parseInt(hourStr, 10);
    if (h < 12) return "Good morning";
    if (h < 17) return "Good afternoon";
    return "Good evening";
  } catch {
    return "Good morning";
  }
}

const VIEW_HEADERS = {
  dashboard: { title: null, subtitle: "Your inbox at a glance" },
  reply_queue: { title: "Reply Queue", subtitle: "All emails waiting for your response" },
  priority_inbox: { title: "Priority Inbox", subtitle: "Focused triage by Urgent, High, Medium, and Low" },
  weekly_report: { title: "Weekly Report", subtitle: "Received vs. replied breakdown across the week" },
  monthly_report: { title: "Monthly Report", subtitle: "Monthly email volume, reply rates, and trends" },
  all_mail: { title: "All Mail", subtitle: "Complete searchable archive from Sheet9" },
  automations: { title: "Automations", subtitle: "Live status of your Google Apps Script email pipeline" },
  settings: { title: "Settings", subtitle: "Timezone, Apps Script Bridge connection, and preferences" }
};

export default function TopHeader({
  activeView,
  timeZone,
  todayLabel,
  searchQuery,
  onSearchChange,
  bridgeReady,
  syncing,
  onSyncNow,
  onOpenSettings,
  onOpenMobileMenu
}) {
  const searchInputRef = useRef(null);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const meta = VIEW_HEADERS[activeView] || VIEW_HEADERS.dashboard;
  const heading = meta.title || getGreeting(timeZone);

  const fallbackToday = (() => {
    try {
      return new Intl.DateTimeFormat("en-US", {
        timeZone: timeZone || "Asia/Kolkata",
        weekday: "short",
        month: "short",
        day: "numeric"
      }).format(new Date());
    } catch {
      return "Today";
    }
  })();

  return (
    <header className="mf-topbar">
      <div className="mf-topbar-left">
        <button
          type="button"
          className="mf-mobile-menu-btn"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
        >
          <Menu size={18} />
        </button>
        <div>
          <h1 className="mf-greeting">{heading}</h1>
          <p className="mf-subtitle">{meta.subtitle}</p>
        </div>
      </div>

      <div className="mf-topbar-right">
        <div className="mf-pill" title={`Configured timezone: ${timeZone}`}>
          <Calendar size={14} style={{ color: "var(--text-secondary)" }} />
          <span>Today · {todayLabel || fallbackToday}</span>
        </div>

        <div className="mf-search-box">
          <Search size={14} className="mf-search-icon" />
          <input
            ref={searchInputRef}
            type="text"
            className="mf-search-input"
            placeholder="Search mails, senders, or subjects..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="Search mails, senders, or subjects"
          />
          <span className="mf-kbd">Ctrl K</span>
        </div>

        <button
          type="button"
          className="mf-pill mf-pill-btn"
          onClick={bridgeReady ? onSyncNow : onOpenSettings}
          disabled={syncing}
          title={bridgeReady ? "Sync latest data from Gmail & Sheet9" : "Open Settings to connect Gmail Bridge"}
        >
          <span className={`mf-dot ${bridgeReady ? "" : "warn"}`} />
          <span>{syncing ? "Syncing..." : bridgeReady ? "Gmail Connected" : "Connect Gmail"}</span>
          {bridgeReady && <RefreshCw size={13} className={syncing ? "spin" : ""} style={{ color: "var(--text-muted)" }} />}
        </button>
      </div>
    </header>
  );
}
