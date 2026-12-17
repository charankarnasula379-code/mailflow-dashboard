import React from "react";
import {
  Home,
  MessageSquare,
  Layers,
  BarChart2,
  Calendar,
  Mail,
  Zap,
  Settings
} from "lucide-react";

function GmailLogo({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#EA4335" d="M2 6.5V18a2 2 0 0 0 2 2h2V10.5L12 15l6-4.5V20h2a2 2 0 0 0 2-2V6.5a2 2 0 0 0-3.2-1.6L12 10 5.2 4.9A2 2 0 0 0 2 6.5z" />
      <path fill="#4285F4" d="M2 6.5V18a2 2 0 0 0 2 2h2V10.5L2 7.5z" />
      <path fill="#34A853" d="M22 6.5V18a2 2 0 0 1-2 2h-2V10.5l4-3z" />
      <path fill="#FBBC05" d="M18 10.5V5.5l.8-.6A2 2 0 0 1 22 6.5v1z" />
    </svg>
  );
}

export default function Sidebar({
  activeView,
  onNavigate,
  replyQueueCount,
  importantCount,
  bridgeReady,
  connectedEmail,
  mobileOpen,
  onCloseMobile
}) {
  const primaryItems = [
    { id: "dashboard", label: "Dashboard", icon: Home },
    { id: "reply_queue", label: "Reply Queue", icon: MessageSquare, badge: replyQueueCount },
    { id: "priority_inbox", label: "Priority Inbox", icon: Layers, badge: importantCount },
    { id: "weekly_report", label: "Weekly Report", icon: BarChart2 },
    { id: "monthly_report", label: "Monthly Report", icon: Calendar },
    { id: "all_mail", label: "All Mail", icon: Mail }
  ];

  const secondaryItems = [
    { id: "automations", label: "Automations", icon: Zap },
    { id: "settings", label: "Settings", icon: Settings }
  ];

  const handleClick = (id) => {
    onNavigate(id);
    onCloseMobile();
  };

  return (
    <>
      <div
        className={`mf-drawer-backdrop ${mobileOpen ? "open" : ""}`}
        onClick={onCloseMobile}
      />
      <aside className={`mf-sidebar ${mobileOpen ? "open" : ""}`} aria-label="Primary navigation">
        <div className="mf-brand">
          <span className="mf-brand-icon">
            <Mail size={17} strokeWidth={2.2} />
          </span>
          <span className="mf-brand-name">MAILFLOW</span>
        </div>

        <nav className="mf-nav">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`mf-nav-item ${isActive ? "active" : ""}`}
                onClick={() => handleClick(item.id)}
              >
                <span className="mf-nav-left">
                  <Icon size={17} strokeWidth={1.9} />
                  <span>{item.label}</span>
                </span>
                {typeof item.badge === "number" && (
                  <span className="mf-nav-badge">{item.badge}</span>
                )}
              </button>
            );
          })}

          <div className="mf-nav-divider" />

          {secondaryItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`mf-nav-item ${isActive ? "active" : ""}`}
                onClick={() => handleClick(item.id)}
              >
                <span className="mf-nav-left">
                  <Icon size={17} strokeWidth={1.9} />
                  <span>{item.label}</span>
                </span>
              </button>
            );
          })}
        </nav>

        <div className="mf-account-card">
          <div className="mf-account-status">
            <span className={`mf-dot ${bridgeReady ? "" : "warn"}`} />
            <span>{bridgeReady ? "Gmail Connected" : "Setup Required"}</span>
          </div>
          <div className="mf-account-row">
            <div className="mf-account-email" title={connectedEmail || (bridgeReady ? "Apps Script Bridge Active" : "Configure .env bridge")}>
              <GmailLogo size={14} />
              <span>{connectedEmail || (bridgeReady ? "Gmail Bridge Active" : "Configure bridge in Settings")}</span>
            </div>
            <button
              type="button"
              className="mf-icon-btn"
              onClick={() => handleClick("settings")}
              title="Open Settings"
              aria-label="Open Settings"
            >
              <Settings size={14} />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
