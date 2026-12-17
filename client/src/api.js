async function requestJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const payload = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!res.ok && !payload.setupRequired) {
    const err = new Error(payload.error || `Request failed (HTTP ${res.status})`);
    err.code = payload.code;
    err.setup = payload.setup;
    throw err;
  }
  return payload;
}

export function fetchDashboard(tz) {
  const qs = tz ? `?tz=${encodeURIComponent(tz)}` : "";
  return requestJson(`/api/dashboard${qs}`);
}

export function fetchEmailBody(row, tz) {
  const qs = tz ? `?tz=${encodeURIComponent(tz)}` : "";
  return requestJson(`/api/emails/${encodeURIComponent(row)}/body${qs}`);
}

export function fetchReplySuggestions(row, { email, bodyData, regenerate = false }) {
  return requestJson(`/api/emails/${encodeURIComponent(row)}/suggestions`, {
    method: "POST",
    body: JSON.stringify({ email, bodyData, regenerate })
  });
}

export function createPrefilledGmailDraft(row, { threadId, messageId, replyText }) {
  return requestJson(`/api/emails/${encodeURIComponent(row)}/draft`, {
    method: "POST",
    body: JSON.stringify({
      threadId: threadId || "",
      messageId: messageId || "",
      replyText: replyText || ""
    })
  });
}

export function markEmailReplied(row, { threadId, messageId, tz }) {
  return requestJson(`/api/emails/${encodeURIComponent(row)}/mark-replied`, {
    method: "POST",
    body: JSON.stringify({
      threadId: threadId || "",
      messageId: messageId || "",
      tz
    })
  });
}

export function triggerSyncNow({ scanGmail = false, tz } = {}) {
  return requestJson("/api/sync", {
    method: "POST",
    body: JSON.stringify({ scanGmail, tz })
  });
}
