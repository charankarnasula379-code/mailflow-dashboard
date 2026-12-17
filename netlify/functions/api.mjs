import { getConfig, getSetupStatus, validateTimeZone } from "../../server/config.js";
import {
  bridgeGetDashboard,
  bridgeGetEmailBody,
  bridgeCreateReplyDraft,
  bridgeMarkReplied,
  bridgeSyncNow
} from "../../server/bridgeClient.js";
import { enrichDashboardMetrics } from "../../server/metrics.js";
import { generateThreeReplies, invalidateReplyCache } from "../../server/geminiReplies.js";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

export default async function handler(req) {
  const cfg = getConfig();
  const url = new URL(req.url);
  const subPath = url.pathname.replace(/^\/\.netlify\/functions\/api/, "").replace(/^\/api/, "");
  const method = req.method.toUpperCase();
  const tz = validateTimeZone(url.searchParams.get("tz"), cfg.timeZone);
  const setup = getSetupStatus();

  try {
    if (method === "GET" && subPath === "/status") {
      return jsonRes({ ok: true, timeZone: tz, setup });
    }

    if (method === "GET" && subPath === "/dashboard") {
      if (!setup.bridgeReady) {
        return jsonRes({
          ok: false,
          setupRequired: true,
          timeZone: tz,
          setup,
          error: "Set APPS_SCRIPT_URL and BRIDGE_TOKEN in Netlify Environment Variables."
        });
      }
      const raw = await bridgeGetDashboard(tz);
      return jsonRes({ ok: true, timeZone: tz, setup, data: enrichDashboardMetrics(raw, tz) });
    }

    const bodyMatch = subPath.match(/^\/emails\/(\d+)\/body$/);
    if (method === "GET" && bodyMatch) {
      const row = parseInt(bodyMatch[1], 10);
      const data = await bridgeGetEmailBody(row, tz);
      return jsonRes({ ok: true, data });
    }

    const sugMatch = subPath.match(/^\/emails\/(\d+)\/suggestions$/);
    if (method === "POST" && sugMatch) {
      const row = parseInt(sugMatch[1], 10);
      const body = await req.json();
      const result = await generateThreeReplies({
        row,
        email: body.email,
        bodyData: body.bodyData || null,
        forceRegenerate: Boolean(body.regenerate)
      });
      return jsonRes({ ok: true, ...result });
    }

    const draftMatch = subPath.match(/^\/emails\/(\d+)\/draft$/);
    if (method === "POST" && draftMatch) {
      const row = parseInt(draftMatch[1], 10);
      const body = await req.json();
      const data = await bridgeCreateReplyDraft({
        row,
        threadId: body.threadId || "",
        messageId: body.messageId || "",
        replyText: String(body.replyText || "")
      });
      return jsonRes({ ok: true, data });
    }

    const markMatch = subPath.match(/^\/emails\/(\d+)\/mark-replied$/);
    if (method === "POST" && markMatch) {
      const row = parseInt(markMatch[1], 10);
      const body = await req.json();
      const bodyTz = validateTimeZone(body.tz || tz, cfg.timeZone);
      const result = await bridgeMarkReplied({
        row,
        threadId: body.threadId || "",
        messageId: body.messageId || "",
        tz: bodyTz
      });
      invalidateReplyCache(row);
      const enriched = result?.dashboard ? enrichDashboardMetrics(result.dashboard, bodyTz) : null;
      return jsonRes({ ok: true, data: { ...result, dashboard: enriched } });
    }

    if (method === "POST" && subPath === "/sync") {
      const body = await req.json().catch(() => ({}));
      const bodyTz = validateTimeZone(body.tz || tz, cfg.timeZone);
      const result = await bridgeSyncNow({ scanGmail: Boolean(body.scanGmail), tz: bodyTz });
      const enriched = result?.dashboard ? enrichDashboardMetrics(result.dashboard, bodyTz) : null;
      return jsonRes({ ok: true, data: { ...result, dashboard: enriched } });
    }

    return jsonRes({ ok: false, error: `Route not found: ${method} ${subPath}` }, 404);
  } catch (err) {
    return jsonRes({ ok: false, code: err.code || "FUNCTION_ERROR", error: err.message }, err.statusCode || 502);
  }
}

export const config = {
  path: "/api/*"
};
