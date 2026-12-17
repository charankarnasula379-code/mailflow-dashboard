import { getConfig } from "./config.js";

function assertBridgeConfigured() {
  const { appsScriptUrl, bridgeToken } = getConfig();
  if (!appsScriptUrl || !bridgeToken) {
    const err = new Error("Apps Script Bridge is not configured. Add APPS_SCRIPT_URL and BRIDGE_TOKEN to .env.");
    err.statusCode = 503;
    err.code = "SETUP_REQUIRED";
    throw err;
  }
  return { appsScriptUrl, bridgeToken };
}

async function parseAppsScriptResponse(response) {
  const rawText = await response.text();
  const contentType = (response.headers.get("content-type") || "").toLowerCase();

  if (rawText.trim().startsWith("<") || contentType.includes("text/html")) {
    const err = new Error(
      "Google Apps Script returned an HTML page instead of JSON. Confirm your Web App is deployed with 'Execute as: Me' and 'Who has access: Anyone', and that APPS_SCRIPT_URL ends with /exec."
    );
    err.statusCode = 502;
    err.code = "BRIDGE_HTML_RESPONSE";
    throw err;
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const err = new Error("Google Apps Script returned an unreadable non-JSON response.");
    err.statusCode = 502;
    err.code = "BRIDGE_INVALID_JSON";
    throw err;
  }

  if (!parsed || parsed.ok === false) {
    const err = new Error(parsed?.error || "Google Apps Script bridge returned an error.");
    err.statusCode = parsed?.code === "UNAUTHORIZED" ? 401 : 400;
    err.code = parsed?.code || "BRIDGE_ERROR";
    throw err;
  }

  return parsed.data;
}

export async function bridgeGetDashboard(tz) {
  const { appsScriptUrl, bridgeToken } = assertBridgeConfigured();
  const url = new URL(appsScriptUrl);
  url.searchParams.set("action", "dashboard");
  url.searchParams.set("token", bridgeToken);
  if (tz) url.searchParams.set("tz", tz);

  const response = await fetch(url.toString(), {
    method: "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(55000)
  });

  return parseAppsScriptResponse(response);
}

export async function bridgeGetEmailBody(row, tz) {
  const { appsScriptUrl, bridgeToken } = assertBridgeConfigured();
  const url = new URL(appsScriptUrl);
  url.searchParams.set("action", "email_body");
  url.searchParams.set("row", String(row));
  url.searchParams.set("token", bridgeToken);
  if (tz) url.searchParams.set("tz", tz);

  const response = await fetch(url.toString(), {
    method: "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(45000)
  });

  return parseAppsScriptResponse(response);
}

export async function bridgeCreateReplyDraft({ row, threadId, messageId, replyText }) {
  const { appsScriptUrl, bridgeToken } = assertBridgeConfigured();

  const response = await fetch(appsScriptUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    redirect: "follow",
    body: JSON.stringify({
      action: "create_reply_draft",
      token: bridgeToken,
      row,
      threadId: threadId || "",
      messageId: messageId || "",
      replyText: replyText || ""
    }),
    signal: AbortSignal.timeout(45000)
  });

  return parseAppsScriptResponse(response);
}

export async function bridgeMarkReplied({ row, threadId, messageId, tz }) {
  const { appsScriptUrl, bridgeToken } = assertBridgeConfigured();

  const response = await fetch(appsScriptUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    redirect: "follow",
    body: JSON.stringify({
      action: "mark_replied",
      token: bridgeToken,
      row,
      threadId: threadId || "",
      messageId: messageId || "",
      tz
    }),
    signal: AbortSignal.timeout(45000)
  });

  return parseAppsScriptResponse(response);
}

export async function bridgeSyncNow({ scanGmail = false, tz } = {}) {
  const { appsScriptUrl, bridgeToken } = assertBridgeConfigured();

  const response = await fetch(appsScriptUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    redirect: "follow",
    body: JSON.stringify({
      action: "sync_now",
      token: bridgeToken,
      scanGmail: Boolean(scanGmail),
      tz
    }),
    signal: AbortSignal.timeout(scanGmail ? 120000 : 55000)
  });

  return parseAppsScriptResponse(response);
}
