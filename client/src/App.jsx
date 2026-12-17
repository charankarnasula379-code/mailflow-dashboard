import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  Mail,
  Inbox,
  Star,
  CornerUpLeft,
  Info,
  AlertCircle,
  Flag,
  Minus,
  ArrowRight,
  CheckCircle2
} from "lucide-react";
import {
  fetchDashboard,
  fetchEmailBody,
  fetchReplySuggestions,
  createPrefilledGmailDraft,
  markEmailReplied,
  triggerSyncNow
} from "./api.js";
import Sidebar from "./components/Sidebar.jsx";
import TopHeader from "./components/TopHeader.jsx";
import WeeklyActivityCard from "./components/WeeklyActivityCard.jsx";
import MonthlyOverviewCard from "./components/MonthlyOverviewCard.jsx";
import EmailDetailsCard from "./components/EmailDetailsCard.jsx";
import {
  WeeklyReportView,
  MonthlyReportView,
  AutomationsView,
  SettingsView
} from "./components/SubViews.jsx";

function formatShortReceived(email, todayYmd) {
  if (!email?.date) return "—";
  if (email.dateYmd && todayYmd && email.dateYmd === todayYmd) {
    const timePart = email.date.slice(11, 16);
    if (timePart) return `Today, ${timePart}`;
    return "Today";
  }
  return email.date;
}

export default function App() {
  const [activeView, setActiveView] = useState("dashboard");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [timeZone, setTimeZone] = useState(
    () => localStorage.getItem("mailflow_tz") || "Asia/Kolkata"
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [priorityTab, setPriorityTab] = useState("Urgent");
  const [allMailFilter, setAllMailFilter] = useState("All");
  const [weekSelection, setWeekSelection] = useState("thisWeek");
  const [selectedMonthKey, setSelectedMonthKey] = useState("");

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [setup, setSetup] = useState(null);
  const [setupRequired, setSetupRequired] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [dashboard, setDashboard] = useState(null);

  const [selectedRow, setSelectedRow] = useState(null);
  const [bodyState, setBodyState] = useState({ loading: false, error: "", data: null });
  const [suggestionsState, setSuggestionsState] = useState({
    loading: false,
    error: "",
    replies: [],
    cached: false,
    model: ""
  });
  const [openingGmail, setOpeningGmail] = useState(false);
  const [markingReplied, setMarkingReplied] = useState(false);
  const [toast, setToast] = useState(null);

  const bodyCacheRef = useRef(new Map());
  const suggestionsCacheRef = useRef(new Map());
  const activeRowRef = useRef(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((message, type = "success") => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, type });
    toastTimerRef.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const loadDashboard = useCallback(async (tzOverride) => {
    const activeTz = tzOverride || timeZone;
    setLoading(true);
    setErrorMessage("");
    try {
      const res = await fetchDashboard(activeTz);
      if (res.setup) setSetup(res.setup);
      if (res.setupRequired || !res.ok) {
        setSetupRequired(Boolean(res.setupRequired));
        setDashboard(null);
        setErrorMessage(res.setupRequired ? "" : res.error || "Unable to load Gmail data.");
        return;
      }
      setSetupRequired(false);
      setDashboard(res.data);
      if (res.data?.monthly?.currentMonthKey && !selectedMonthKey) {
        setSelectedMonthKey(res.data.monthly.currentMonthKey);
      }
    } catch (err) {
      if (err.setup) setSetup(err.setup);
      setErrorMessage(err.message || "Failed to connect to Apps Script bridge.");
    } finally {
      setLoading(false);
    }
  }, [timeZone, selectedMonthKey]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleTimeZoneChange = (newTz) => {
    localStorage.setItem("mailflow_tz", newTz);
    setTimeZone(newTz);
    loadDashboard(newTz);
  };

  const emails = dashboard?.emails || [];
  const kpis = dashboard?.kpis || {
    totalMails: 0,
    receivedToday: 0,
    important: 0,
    needsReply: 0
  };
  const priorityBreakdown = dashboard?.priorityBreakdown || {
    Urgent: 0,
    High: 0,
    Medium: 0,
    Low: 0
  };

  const matchesSearch = useCallback(
    (em) => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return `${em.sender} ${em.subject} ${em.summary} ${em.action}`.toLowerCase().includes(q);
    },
    [searchQuery]
  );

  const replyQueueEmails = useMemo(
    () => emails.filter((e) => e.replyStatus === "Pending" && matchesSearch(e)),
    [emails, matchesSearch]
  );

  const priorityEmails = useMemo(
    () => emails.filter((e) => e.priority === priorityTab && matchesSearch(e)),
    [emails, priorityTab, matchesSearch]
  );

  const allMailEmails = useMemo(() => {
    return emails.filter((e) => {
      if (allMailFilter !== "All" && e.priority !== allMailFilter) return false;
      return matchesSearch(e);
    });
  }, [emails, allMailFilter, matchesSearch]);

  const selectedEmail = useMemo(
    () => emails.find((e) => e.row === selectedRow) || null,
    [emails, selectedRow]
  );

  const loadEmailDetails = useCallback(
    async (email, { forceRegenerate = false } = {}) => {
      if (!email) return;
      const row = email.row;
      activeRowRef.current = row;

      let bodyData = bodyCacheRef.current.get(row) || null;
      if (bodyData) {
        setBodyState({ loading: false, error: "", data: bodyData });
      } else {
        setBodyState({ loading: true, error: "", data: null });
        try {
          const res = await fetchEmailBody(row, timeZone);
          if (activeRowRef.current !== row) return;
          bodyData = res.data;
          bodyCacheRef.current.set(row, bodyData);
          setBodyState({ loading: false, error: "", data: bodyData });
        } catch (err) {
          if (activeRowRef.current !== row) return;
          setBodyState({ loading: false, error: err.message || "Could not load Gmail message.", data: null });
        }
      }

      if (!setup?.geminiReady) {
        setSuggestionsState({ loading: false, error: "", replies: [], cached: false, model: "" });
        return;
      }

      if (!forceRegenerate && suggestionsCacheRef.current.has(row)) {
        const cached = suggestionsCacheRef.current.get(row);
        setSuggestionsState({ loading: false, error: "", ...cached, cached: true });
        return;
      }

      setSuggestionsState({ loading: true, error: "", replies: [], cached: false, model: "" });
      try {
        const sugRes = await fetchReplySuggestions(row, {
          email,
          bodyData,
          regenerate: forceRegenerate
        });
        if (activeRowRef.current !== row) return;
        const payload = {
          replies: sugRes.replies || [],
          cached: Boolean(sugRes.cached),
          model: sugRes.model || ""
        };
        suggestionsCacheRef.current.set(row, payload);
        setSuggestionsState({ loading: false, error: "", ...payload });
      } catch (err) {
        if (activeRowRef.current !== row) return;
        setSuggestionsState({
          loading: false,
          error: err.message || "Could not generate suggestions.",
          replies: [],
          cached: false,
          model: ""
        });
      }
    },
    [timeZone, setup?.geminiReady]
  );

  const handleSelectEmail = useCallback(
    (email) => {
      setSelectedRow(email.row);
      loadEmailDetails(email);
    },
    [loadEmailDetails]
  );

  // Auto-select first pending reply (or first email) once live data loads
  useEffect(() => {
    if (!selectedRow && emails.length > 0) {
      const first = replyQueueEmails[0] || emails[0];
      if (first) handleSelectEmail(first);
    }
  }, [emails, replyQueueEmails, selectedRow, handleSelectEmail]);

  // Opens prefilled Gmail reply composer (creates threaded Gmail Draft via bridge, NEVER sends automatically)
  const handleOpenSuggestionInGmail = useCallback(
    async (replyText) => {
      if (!selectedEmail) return;
      setOpeningGmail(true);
      try {
        const bodyData = bodyState.data;
        const res = await createPrefilledGmailDraft(selectedEmail.row, {
          threadId: bodyData?.threadId || selectedEmail.threadId || "",
          messageId: bodyData?.messageId || selectedEmail.messageId || "",
          replyText
        });
        const targetUrl = res.data?.gmailDraftUrl || res.data?.gmailUrl || res.data?.composeUrl;
        if (targetUrl) {
          window.open(targetUrl, "_blank", "noopener,noreferrer");
        }
        showToast("Opened prefilled reply draft in Gmail for your review (not sent).");
      } catch (err) {
        // Fallback: open prefilled Gmail compose URL directly if bridge draft fails
        const subj = /^re:/i.test(selectedEmail.subject)
          ? selectedEmail.subject
          : `Re: ${selectedEmail.subject}`;
        const rawTo = bodyState.data?.replyTo || bodyState.data?.from || selectedEmail.sender;
        const emailMatch = String(rawTo).match(/<([^>]+)>/);
        const toAddr = emailMatch ? emailMatch[1] : rawTo;
        const fallbackUrl =
          `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(toAddr)}` +
          `&su=${encodeURIComponent(subj)}&body=${encodeURIComponent(replyText || "")}`;
        window.open(fallbackUrl, "_blank", "noopener,noreferrer");
        showToast("Opened prefilled Gmail compose window for your review.");
      } finally {
        setOpeningGmail(false);
      }
    },
    [selectedEmail, bodyState.data, showToast]
  );

  const handleMarkReplied = useCallback(
    async (email) => {
      if (!email || markingReplied) return;
      setMarkingReplied(true);
      try {
        const res = await markEmailReplied(email.row, {
          threadId: bodyState.data?.threadId || email.threadId || "",
          messageId: bodyState.data?.messageId || email.messageId || "",
          tz: timeZone
        });
        suggestionsCacheRef.current.delete(email.row);
        if (res.data?.dashboard) setDashboard(res.data.dashboard);
        showToast("Marked as replied in Sheet9.");
      } catch (err) {
        showToast(err.message || "Could not update Sheet9 status.", "error");
      } finally {
        setMarkingReplied(false);
      }
    },
    [markingReplied, bodyState.data, timeZone, showToast]
  );

  const handleSync = useCallback(
    async (scanGmail = false) => {
      if (syncing) return;
      setSyncing(true);
      try {
        const res = await triggerSyncNow({ scanGmail, tz: timeZone });
        if (res.data?.dashboard) setDashboard(res.data.dashboard);
        showToast(scanGmail ? "Gmail scan complete — dashboard refreshed." : "Synced with live Gmail & Sheet9.");
      } catch (err) {
        showToast(err.message || "Sync failed.", "error");
      } finally {
        setSyncing(false);
      }
    },
    [syncing, timeZone, showToast]
  );

  const renderEmailTable = (rows, emptyTitle, emptySubtitle, maxRows = 100) => {
    if (loading && !dashboard) {
      return (
        <div style={{ padding: 18, display: "flex", flexDirection: "column", gap: 10 }}>
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="mf-skeleton" style={{ height: 42 }} />
          ))}
        </div>
      );
    }
    if (rows.length === 0) {
      return (
        <div className="mf-empty">
          <strong>{emptyTitle}</strong>
          <span>{emptySubtitle}</span>
        </div>
      );
    }
    return (
      <div className="mf-table-wrap">
        <table className="mf-table">
          <thead>
            <tr>
              <th>Sender</th>
              <th>Subject</th>
              <th>Received</th>
              <th>Priority</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, maxRows).map((em) => {
              const isSelected = em.row === selectedRow;
              return (
                <tr
                  key={em.row}
                  className={isSelected ? "selected" : ""}
                  onClick={() => handleSelectEmail(em)}
                >
                  <td className="mf-sender-cell">{em.sender}</td>
                  <td className="mf-subject-cell">
                    <div className="mf-subject-title">{em.subject}</div>
                    <div className="mf-subject-snippet">{em.summary || em.action}</div>
                  </td>
                  <td className="mf-date-cell">{formatShortReceived(em, dashboard?.todayYmd)}</td>
                  <td>
                    <span className={`mf-badge ${em.priority.toLowerCase()}`}>{em.priority}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="mf-layout">
      <Sidebar
        activeView={activeView}
        onNavigate={setActiveView}
        replyQueueCount={kpis.needsReply}
        importantCount={kpis.important}
        bridgeReady={Boolean(setup?.bridgeReady)}
        connectedEmail={dashboard?.connectedEmail}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <main className="mf-main">
        <TopHeader
          activeView={activeView}
          timeZone={timeZone}
          todayLabel={dashboard?.todayLabel}
          searchQuery={searchQuery}
          onSearchChange={(q) => {
            setSearchQuery(q);
            if (q && activeView === "weekly_report") setActiveView("all_mail");
          }}
          bridgeReady={Boolean(setup?.bridgeReady)}
          syncing={syncing}
          onSyncNow={() => handleSync(false)}
          onOpenSettings={() => setActiveView("settings")}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        {/* Connection Banner if .env is not configured yet or Bridge errored */}
        {(setupRequired || errorMessage) && activeView !== "settings" && (
          <div className={`mf-banner ${errorMessage ? "error" : ""}`}>
            <div>
              <div style={{ fontWeight: 600, color: "var(--navy)", marginBottom: 3 }}>
                {errorMessage ? "Connection issue with Apps Script Bridge" : "Connect your Apps Script Bridge to load live Gmail data"}
              </div>
              <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                {errorMessage ||
                  `Missing .env values: ${(setup?.missing || ["APPS_SCRIPT_URL", "BRIDGE_TOKEN", "GEMINI_API_KEY"]).join(", ")}. Numbers below will populate automatically once connected.`}
              </div>
            </div>
            <button
              type="button"
              className="mf-btn-primary"
              onClick={() => setActiveView("settings")}
            >
              Open Setup Guide
            </button>
          </div>
        )}

        {/* 1. DASHBOARD VIEW (Exact Reference Structure) */}
        {activeView === "dashboard" && (
          <>
            {/* Row 1: 4 KPI Stat Cards */}
            <section className="mf-kpi-grid" aria-label="Key metrics">
              <div className="mf-kpi-card">
                <span className="mf-kpi-icon blue">
                  <Mail size={19} />
                </span>
                <div className="mf-kpi-body">
                  <span className="mf-kpi-label">Total mails</span>
                  <span className="mf-kpi-value">
                    {dashboard ? kpis.totalMails.toLocaleString() : "—"}
                  </span>
                  <span className="mf-kpi-sub">All mail in connected account</span>
                </div>
              </div>

              <div className="mf-kpi-card">
                <span className="mf-kpi-icon sky">
                  <Inbox size={19} />
                </span>
                <div className="mf-kpi-body">
                  <span className="mf-kpi-label">Received today</span>
                  <div className="mf-kpi-value-row">
                    <span className="mf-kpi-value">
                      {dashboard ? kpis.receivedToday.toLocaleString() : "—"}
                    </span>
                    <span
                      title={`Current calendar day only (${timeZone}) — excludes yesterday & future-dated emails`}
                      style={{ color: "var(--text-muted)", display: "inline-flex" }}
                    >
                      <Info size={14} />
                    </span>
                  </div>
                  <span className="mf-kpi-sub">Since 12:00 AM today (current day only)</span>
                </div>
              </div>

              <button
                type="button"
                className="mf-kpi-card clickable"
                onClick={() => {
                  setPriorityTab("Urgent");
                  setActiveView("priority_inbox");
                }}
              >
                <span className="mf-kpi-icon amber">
                  <Star size={19} />
                </span>
                <div className="mf-kpi-body">
                  <span className="mf-kpi-label">Important</span>
                  <span className="mf-kpi-value">
                    {dashboard ? kpis.important.toLocaleString() : "—"}
                  </span>
                  <span className="mf-kpi-sub">Urgent + High priority</span>
                </div>
              </button>

              <button
                type="button"
                className="mf-kpi-card clickable"
                onClick={() => setActiveView("reply_queue")}
              >
                <span className="mf-kpi-icon indigo">
                  <CornerUpLeft size={19} />
                </span>
                <div className="mf-kpi-body">
                  <span className="mf-kpi-label">Needs reply</span>
                  <span className="mf-kpi-value">
                    {dashboard ? kpis.needsReply.toLocaleString() : "—"}
                  </span>
                  <span className="mf-kpi-sub">Waiting for your response</span>
                </div>
              </button>
            </section>

            {/* Row 2: Weekly Activity + Monthly Overview */}
            <div className="mf-analytics-grid">
              <WeeklyActivityCard
                weekly={dashboard?.weekly}
                weekSelection={weekSelection}
                onWeekSelectionChange={setWeekSelection}
                loading={loading && !dashboard}
                timeZone={timeZone}
              />
              <MonthlyOverviewCard
                monthly={dashboard?.monthly}
                selectedMonthKey={selectedMonthKey}
                onSelectMonth={setSelectedMonthKey}
                loading={loading && !dashboard}
              />
            </div>

            {/* Row 3: Priority Breakdown | Needs Your Reply | Email Details */}
            <div className="mf-bottom-grid">
              <section className="mf-card mf-priority-card" aria-label="Priority breakdown">
                <h2 className="mf-card-title" style={{ fontSize: 15 }}>Priority breakdown</h2>
                <div className="mf-priority-list">
                  {[
                    { key: "Urgent", bg: "#FEE2E2", fg: "#DC2626", icon: AlertCircle },
                    { key: "High", bg: "#FEF3C7", fg: "#D97706", icon: Flag },
                    { key: "Medium", bg: "#DBEAFE", fg: "#2563EB", icon: Flag },
                    { key: "Low", bg: "#F1F5F9", fg: "#64748B", icon: Minus }
                  ].map((p) => {
                    const Icon = p.icon;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        className="mf-priority-row"
                        onClick={() => {
                          setPriorityTab(p.key);
                          setActiveView("priority_inbox");
                        }}
                      >
                        <span className="mf-priority-left">
                          <span
                            className="mf-priority-chip"
                            style={{ background: p.bg, color: p.fg }}
                          >
                            <Icon size={13} />
                          </span>
                          <span>{p.key}</span>
                        </span>
                        <span className="mf-priority-count">
                          {dashboard ? (priorityBreakdown[p.key] || 0).toLocaleString() : "—"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="mf-card mf-queue-card" aria-label="Needs your reply">
                <div className="mf-queue-head">
                  <h2 className="mf-card-title">
                    Needs your reply{" "}
                    <span style={{ color: "var(--text-muted)", fontWeight: 500 }}>
                      ({replyQueueEmails.length})
                    </span>
                  </h2>
                  <button
                    type="button"
                    className="mf-link-btn"
                    onClick={() => setActiveView("reply_queue")}
                  >
                    <span>View all</span>
                    <ArrowRight size={14} />
                  </button>
                </div>

                {renderEmailTable(
                  replyQueueEmails,
                  setupRequired ? "Connect Gmail to load your Reply Queue" : "All caught up!",
                  setupRequired
                    ? "Open Settings to paste your Apps Script Web App URL & token."
                    : "No emails currently waiting for your response.",
                  8
                )}
              </section>

              <EmailDetailsCard
                email={selectedEmail}
                connectedEmail={dashboard?.connectedEmail}
                bodyState={bodyState}
                suggestionsState={suggestionsState}
                onRegenerateSuggestions={() =>
                  selectedEmail && loadEmailDetails(selectedEmail, { forceRegenerate: true })
                }
                onOpenSuggestionInGmail={handleOpenSuggestionInGmail}
                onMarkReplied={handleMarkReplied}
                openingGmail={openingGmail}
                markingReplied={markingReplied}
                geminiReady={Boolean(setup?.geminiReady)}
              />
            </div>
          </>
        )}

        {/* 2. REPLY QUEUE */}
        {activeView === "reply_queue" && (
          <div className="mf-split-page">
            <section className="mf-card mf-queue-card">
              <div className="mf-queue-head">
                <h2 className="mf-card-title">Pending Replies ({replyQueueEmails.length})</h2>
              </div>
              {renderEmailTable(
                replyQueueEmails,
                "Reply Queue is empty",
                "Every email requiring a response has been handled."
              )}
            </section>
            <EmailDetailsCard
              email={selectedEmail}
              connectedEmail={dashboard?.connectedEmail}
              bodyState={bodyState}
              suggestionsState={suggestionsState}
              onRegenerateSuggestions={() =>
                selectedEmail && loadEmailDetails(selectedEmail, { forceRegenerate: true })
              }
              onOpenSuggestionInGmail={handleOpenSuggestionInGmail}
              onMarkReplied={handleMarkReplied}
              openingGmail={openingGmail}
              markingReplied={markingReplied}
              geminiReady={Boolean(setup?.geminiReady)}
            />
          </div>
        )}

        {/* 3. PRIORITY INBOX */}
        {activeView === "priority_inbox" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="mf-tab-strip" role="tablist">
              {["Urgent", "High", "Medium", "Low"].map((p) => (
                <button
                  key={p}
                  type="button"
                  role="tab"
                  aria-selected={priorityTab === p}
                  className={`mf-tab-pill ${priorityTab === p ? "active" : ""}`}
                  onClick={() => setPriorityTab(p)}
                >
                  <span>{p}</span>
                  <span>({priorityBreakdown[p] || 0})</span>
                </button>
              ))}
            </div>

            <div className="mf-split-page">
              <section className="mf-card mf-queue-card">
                <div className="mf-queue-head">
                  <h2 className="mf-card-title">
                    {priorityTab} Priority ({priorityEmails.length})
                  </h2>
                </div>
                {renderEmailTable(
                  priorityEmails,
                  `No ${priorityTab} priority emails`,
                  "Try switching to another priority bucket above."
                )}
              </section>
              <EmailDetailsCard
                email={selectedEmail}
                connectedEmail={dashboard?.connectedEmail}
                bodyState={bodyState}
                suggestionsState={suggestionsState}
                onRegenerateSuggestions={() =>
                  selectedEmail && loadEmailDetails(selectedEmail, { forceRegenerate: true })
                }
                onOpenSuggestionInGmail={handleOpenSuggestionInGmail}
                onMarkReplied={handleMarkReplied}
                openingGmail={openingGmail}
                markingReplied={markingReplied}
                geminiReady={Boolean(setup?.geminiReady)}
              />
            </div>
          </div>
        )}

        {/* 4. WEEKLY REPORT */}
        {activeView === "weekly_report" && (
          <WeeklyReportView
            weekly={dashboard?.weekly}
            weekSelection={weekSelection}
            onWeekSelectionChange={setWeekSelection}
            loading={loading && !dashboard}
            timeZone={timeZone}
          />
        )}

        {/* 5. MONTHLY REPORT */}
        {activeView === "monthly_report" && (
          <MonthlyReportView
            monthly={dashboard?.monthly}
            selectedMonthKey={selectedMonthKey}
            onSelectMonth={setSelectedMonthKey}
            emails={emails}
            loading={loading && !dashboard}
            onOpenEmail={(em) => {
              handleSelectEmail(em);
              setActiveView("all_mail");
            }}
          />
        )}

        {/* 6. ALL MAIL */}
        {activeView === "all_mail" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="mf-tab-strip">
              {["All", "Urgent", "High", "Medium", "Low"].map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`mf-tab-pill ${allMailFilter === p ? "active" : ""}`}
                  onClick={() => setAllMailFilter(p)}
                >
                  {p}
                </button>
              ))}
            </div>
            <div className="mf-split-page">
              <section className="mf-card mf-queue-card">
                <div className="mf-queue-head">
                  <h2 className="mf-card-title">All Mail ({allMailEmails.length})</h2>
                </div>
                {renderEmailTable(
                  allMailEmails,
                  "No emails match your filter",
                  "Clear your search query or switch priority filter."
                )}
              </section>
              <EmailDetailsCard
                email={selectedEmail}
                connectedEmail={dashboard?.connectedEmail}
                bodyState={bodyState}
                suggestionsState={suggestionsState}
                onRegenerateSuggestions={() =>
                  selectedEmail && loadEmailDetails(selectedEmail, { forceRegenerate: true })
                }
                onOpenSuggestionInGmail={handleOpenSuggestionInGmail}
                onMarkReplied={handleMarkReplied}
                openingGmail={openingGmail}
                markingReplied={markingReplied}
                geminiReady={Boolean(setup?.geminiReady)}
              />
            </div>
          </div>
        )}

        {/* 7. AUTOMATIONS */}
        {activeView === "automations" && (
          <AutomationsView
            automations={dashboard?.automations}
            syncing={syncing}
            bridgeReady={Boolean(setup?.bridgeReady)}
            onSyncNow={() => handleSync(false)}
            onRunGmailScan={() => handleSync(true)}
          />
        )}

        {/* 8. SETTINGS */}
        {activeView === "settings" && (
          <SettingsView
            setup={setup}
            timeZone={timeZone}
            onTimeZoneChange={handleTimeZoneChange}
            connectedEmail={dashboard?.connectedEmail}
            onRetry={() => loadDashboard()}
            loading={loading}
          />
        )}
      </main>

      {toast && (
        <div className={`mf-toast ${toast.type === "error" ? "error" : ""}`} role="status">
          {toast.type === "error" ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
