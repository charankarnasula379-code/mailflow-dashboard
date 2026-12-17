import React, { useState, useEffect } from "react";
import {
  Mail,
  Zap,
  Check,
  Pencil,
  ExternalLink,
  Info,
  Paperclip,
  RefreshCw,
  CheckCircle2,
  ChevronDown,
  ChevronUp
} from "lucide-react";

function getInitials(name) {
  const clean = String(name || "?")
    .replace(/<[^>]+>/g, "")
    .replace(/["']/g, "")
    .trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase() || "?";
}

function splitSender(rawFrom, fallbackName) {
  const raw = String(rawFrom || fallbackName || "Unknown");
  const match = raw.match(/^(.+?)\s*<([^>]+)>/);
  if (match) {
    return {
      name: match[1].replace(/^["']+|["']+$/g, "").trim(),
      email: match[2].trim()
    };
  }
  if (raw.includes("@")) return { name: fallbackName || raw, email: raw };
  return { name: raw.replace(/^["']+|["']+$/g, ""), email: "" };
}

function formatFileSize(bytes) {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function EmailDetailsCard({
  email,
  connectedEmail,
  bodyState,
  suggestionsState,
  onRegenerateSuggestions,
  onOpenSuggestionInGmail,
  onMarkReplied,
  openingGmail,
  markingReplied,
  geminiReady
}) {
  const [selectedSuggestionId, setSelectedSuggestionId] = useState(null);
  const [customMode, setCustomMode] = useState(false);
  const [customText, setCustomText] = useState("");
  const [showThread, setShowThread] = useState(false);

  useEffect(() => {
    setSelectedSuggestionId(null);
    setCustomMode(false);
    setCustomText("");
    setShowThread(false);
  }, [email?.row]);

  // Auto-select first suggestion visually once loaded (without opening Gmail automatically)
  useEffect(() => {
    if (!selectedSuggestionId && suggestionsState?.replies?.length > 0) {
      setSelectedSuggestionId(suggestionsState.replies[0].id);
    }
  }, [suggestionsState?.replies, selectedSuggestionId]);

  if (!email) {
    return (
      <section className="mf-card mf-detail-card" aria-label="Email details">
        <div className="mf-card-head" style={{ marginBottom: 0 }}>
          <h2 className="mf-card-title">
            <Mail size={16} style={{ color: "var(--blue)" }} />
            <span>Email details</span>
          </h2>
        </div>
        <div className="mf-empty">
          <strong>Select an email</strong>
          <span>
            Choose any message to inspect the full text, attachments, and context-aware suggested replies.
          </span>
        </div>
      </section>
    );
  }

  const bodyData = bodyState?.data;
  const senderInfo = splitSender(bodyData?.from, email.sender);
  const attachments = Array.isArray(bodyData?.attachments) ? bodyData.attachments : [];
  const threadMessages = Array.isArray(bodyData?.threadMessages) ? bodyData.threadMessages : [];
  const replies = suggestionsState?.replies || [];
  const activeSuggestion = replies.find((r) => r.id === selectedSuggestionId) || replies[0] || null;

  const handleSuggestionClick = (suggestion) => {
    setSelectedSuggestionId(suggestion.id);
    setCustomMode(false);
    // Opens prefilled Gmail reply composer for review — NEVER sends automatically
    onOpenSuggestionInGmail(suggestion.body);
  };

  const handleOpenInGmailClick = () => {
    const textToPrefill = customMode
      ? customText
      : activeSuggestion?.body || "";
    onOpenSuggestionInGmail(textToPrefill);
  };

  return (
    <section className="mf-card mf-detail-card" aria-label="Email details">
      <div className="mf-card-head" style={{ marginBottom: 0 }}>
        <h2 className="mf-card-title">
          <Mail size={16} style={{ color: "var(--blue)" }} />
          <span>Email details</span>
        </h2>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {email.replyStatus === "Pending" && (
            <button
              type="button"
              className="mf-btn-secondary"
              style={{ padding: "5px 10px", fontSize: 12 }}
              onClick={() => onMarkReplied(email)}
              disabled={markingReplied}
              title="Mark as replied after sending in Gmail"
            >
              <CheckCircle2 size={13} />
              <span>{markingReplied ? "Saving..." : "Mark replied"}</span>
            </button>
          )}
          {email.replyStatus === "Replied" && (
            <span className="mf-badge replied">
              <CheckCircle2 size={12} /> Replied
            </span>
          )}
        </div>
      </div>

      {/* Sender & Date */}
      <div className="mf-detail-sender-row">
        <div className="mf-avatar-wrap">
          <div className="mf-avatar">{getInitials(senderInfo.name)}</div>
          <div style={{ minWidth: 0 }}>
            <div className="mf-detail-from-name">{senderInfo.name}</div>
            {senderInfo.email && <div className="mf-detail-from-email">{senderInfo.email}</div>}
          </div>
        </div>
        <span className="mf-date-cell">{bodyData?.date || email.date}</span>
      </div>

      <div className="mf-detail-to">
        To: {bodyData?.to || connectedEmail || "Me"}
        {email.deadline && email.deadline !== "None" && (
          <span style={{ marginLeft: 10, color: "var(--urgent)", fontWeight: 600 }}>
            · Deadline: {email.deadline}
          </span>
        )}
      </div>

      {/* Subject */}
      <h3 className="mf-detail-subject">{email.subject}</h3>

      {/* Complete Message */}
      {bodyState.loading ? (
        <div className="mf-detail-body" aria-busy="true">
          <div className="mf-skeleton" style={{ width: "86%", marginBottom: 8 }} />
          <div className="mf-skeleton" style={{ width: "94%", marginBottom: 8 }} />
          <div className="mf-skeleton" style={{ width: "68%" }} />
        </div>
      ) : bodyState.error ? (
        <div className="mf-banner error" style={{ padding: "10px 12px" }}>
          <span style={{ fontSize: 12.5 }}>{bodyState.error}</span>
        </div>
      ) : (
        <div className="mf-detail-body">
          {bodyData?.plainBody || email.summary || "(No plain-text message body available.)"}
        </div>
      )}

      {/* Attachments */}
      {attachments.length > 0 && (
        <div className="mf-attachments" aria-label="Email attachments">
          {attachments.map((att, idx) => (
            <span key={`${att.name}-${idx}`} className="mf-attachment-pill">
              <Paperclip size={13} style={{ color: "var(--blue)" }} />
              <span>{att.name}</span>
              {att.size > 0 && (
                <span style={{ color: "var(--text-muted)", fontSize: 11 }}>
                  ({formatFileSize(att.size)})
                </span>
              )}
            </span>
          ))}
        </div>
      )}

      {/* Collapsible Thread History */}
      {threadMessages.length > 1 && (
        <div>
          <button
            type="button"
            className="mf-link-btn"
            style={{ fontSize: 12 }}
            onClick={() => setShowThread((v) => !v)}
          >
            {showThread ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            <span>
              {showThread
                ? `Hide thread history (${threadMessages.length} messages)`
                : `View thread history (${threadMessages.length} messages)`}
            </span>
          </button>
          {showThread && (
            <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 8 }}>
              {threadMessages.map((tm) => (
                <div
                  key={tm.messageId}
                  style={{
                    background: "var(--surface-subtle)",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    padding: "8px 10px",
                    fontSize: 12
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", color: "var(--text-muted)", marginBottom: 4 }}>
                    <strong>{tm.isFromMe ? "You" : tm.from}</strong>
                    <span>{tm.date}</span>
                  </div>
                  <div style={{ whiteSpace: "pre-wrap", maxHeight: 110, overflowY: "auto" }}>{tm.body}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Suggested Replies */}
      <div className="mf-suggestions-head">
        <span className="mf-suggestions-title">
          <Zap size={14} style={{ color: "var(--navy)" }} />
          <span>Suggested replies</span>
        </span>
        {geminiReady && (
          <button
            type="button"
            className="mf-icon-btn"
            onClick={onRegenerateSuggestions}
            disabled={suggestionsState.loading || openingGmail}
            title="Regenerate suggested replies"
            aria-label="Regenerate suggested replies"
          >
            <RefreshCw size={13} className={suggestionsState.loading ? "spin" : ""} />
          </button>
        )}
      </div>

      {!geminiReady ? (
        <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
          Add <code>GEMINI_API_KEY</code> to <code>.env</code> to enable context-aware suggested replies.
        </div>
      ) : suggestionsState.loading ? (
        <div className="mf-suggestion-list" aria-busy="true">
          <div className="mf-skeleton" style={{ height: 38 }} />
          <div className="mf-skeleton" style={{ height: 38 }} />
          <div className="mf-skeleton" style={{ height: 38 }} />
        </div>
      ) : suggestionsState.error ? (
        <div style={{ fontSize: 12.5, color: "var(--urgent)" }}>{suggestionsState.error}</div>
      ) : (
        <div className="mf-suggestion-list">
          {replies.map((sug) => {
            const isSelected = !customMode && selectedSuggestionId === sug.id;
            return (
              <button
                key={sug.id}
                type="button"
                className={`mf-suggestion-btn ${isSelected ? "selected" : ""}`}
                disabled={openingGmail}
                onClick={() => handleSuggestionClick(sug)}
                title="Click to open prefilled Gmail reply composer (never auto-sent)"
              >
                {isSelected && (
                  <Check size={15} style={{ color: "var(--blue)", flexShrink: 0, marginTop: 2 }} />
                )}
                <span>{sug.preview}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Optional Write My Own Reply Editor (still opens in Gmail — never auto-sends) */}
      {customMode && (
        <textarea
          className="mf-custom-reply-box"
          placeholder="Write your reply here, then click Open in Gmail to review and send..."
          value={customText}
          onChange={(e) => setCustomText(e.target.value)}
        />
      )}

      {/* Action Buttons matching reference image */}
      <div className="mf-detail-actions">
        <button
          type="button"
          className="mf-btn-secondary"
          onClick={() => {
            if (!customMode && activeSuggestion && !customText) {
              setCustomText(activeSuggestion.body);
            }
            setCustomMode((v) => !v);
          }}
        >
          <Pencil size={14} />
          <span>{customMode ? "Use suggestions" : "Write my own reply"}</span>
        </button>

        <button
          type="button"
          className="mf-btn-secondary"
          onClick={handleOpenInGmailClick}
          disabled={openingGmail}
        >
          <ExternalLink size={14} style={{ color: "var(--blue)" }} />
          <span>{openingGmail ? "Opening..." : "Open in Gmail"}</span>
        </button>
      </div>

      <div className="mf-safety-note">
        <Info size={13} style={{ flexShrink: 0 }} />
        <span>Opens a prefilled Gmail reply for review. Nothing is sent automatically.</span>
      </div>
    </section>
  );
}
