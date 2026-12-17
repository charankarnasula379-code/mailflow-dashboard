import express from "express";
import { getConfig, getSetupStatus, validateTimeZone } from "./config.js";
import {
  bridgeGetDashboard,
  bridgeGetEmailBody,
  bridgeCreateReplyDraft,
  bridgeMarkReplied,
  bridgeSyncNow
} from "./bridgeClient.js";
import { enrichDashboardMetrics } from "./metrics.js";
import { generateThreeReplies, invalidateReplyCache } from "./geminiReplies.js";

export function createApiApp() {
  const cfg = getConfig();
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "256kb" }));

  app.get("/api/status", (req, res) => {
    const tz = validateTimeZone(req.query.tz, cfg.timeZone);
    const setup = getSetupStatus();
    res.json({ ok: true, port: cfg.port, timeZone: tz, setup });
  });

  app.get("/api/dashboard", async (req, res) => {
    const tz = validateTimeZone(req.query.tz, cfg.timeZone);
    const setup = getSetupStatus();

    if (!setup.bridgeReady) {
      return res.json({
        ok: false,
        setupRequired: true,
        timeZone: tz,
        setup,
        error: "Connect your Google Apps Script bridge in .env (or hosting Environment Variables) to load live Gmail data."
      });
    }

    try {
      const rawData = await bridgeGetDashboard(tz);
      const data = enrichDashboardMetrics(rawData, tz);
      return res.json({ ok: true, timeZone: tz, setup, data });
    } catch (err) {
      return res.status(err.statusCode || 502).json({
        ok: false,
        code: err.code || "BRIDGE_ERROR",
        timeZone: tz,
        setup,
        error: err.message
      });
    }
  });

  app.get("/api/emails/:row/body", async (req, res) => {
    const row = parseInt(req.params.row, 10);
    if (isNaN(row) || row < 2) {
      return res.status(400).json({ ok: false, error: "Invalid row number." });
    }

    const tz = validateTimeZone(req.query.tz, cfg.timeZone);
    const setup = getSetupStatus();
    if (!setup.bridgeReady) {
      return res.status(503).json({ ok: false, setupRequired: true, setup, error: "Bridge not configured." });
    }

    try {
      const data = await bridgeGetEmailBody(row, tz);
      return res.json({ ok: true, data });
    } catch (err) {
      return res.status(err.statusCode || 502).json({
        ok: false,
        code: err.code || "BRIDGE_ERROR",
        error: err.message
      });
    }
  });

  app.post("/api/emails/:row/suggestions", async (req, res) => {
    const row = parseInt(req.params.row, 10);
    if (isNaN(row) || row < 2) {
      return res.status(400).json({ ok: false, error: "Invalid row number." });
    }

    const { email, bodyData, regenerate } = req.body || {};
    if (!email || typeof email !== "object") {
      return res.status(400).json({ ok: false, error: "Email metadata is required." });
    }

    try {
      const result = await generateThreeReplies({
        row,
        email,
        bodyData: bodyData || null,
        forceRegenerate: Boolean(regenerate)
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(err.statusCode || 502).json({
        ok: false,
        code: err.code || "GEMINI_ERROR",
        error: err.message
      });
    }
  });

  app.post("/api/emails/:row/draft", async (req, res) => {
    const row = parseInt(req.params.row, 10);
    if (isNaN(row) || row < 2) {
      return res.status(400).json({ ok: false, error: "Invalid row number." });
    }

    const { threadId, messageId, replyText } = req.body || {};
    const setup = getSetupStatus();
    if (!setup.bridgeReady) {
      return res.status(503).json({ ok: false, setupRequired: true, setup, error: "Bridge not configured." });
    }

    try {
      const data = await bridgeCreateReplyDraft({
        row,
        threadId: threadId || "",
        messageId: messageId || "",
        replyText: String(replyText || "")
      });
      return res.json({ ok: true, data });
    } catch (err) {
      return res.status(err.statusCode || 502).json({
        ok: false,
        code: err.code || "DRAFT_ERROR",
        error: err.message
      });
    }
  });

  app.post("/api/emails/:row/mark-replied", async (req, res) => {
    const row = parseInt(req.params.row, 10);
    if (isNaN(row) || row < 2) {
      return res.status(400).json({ ok: false, error: "Invalid row number." });
    }

    const tz = validateTimeZone(req.body?.tz || req.query.tz, cfg.timeZone);
    const { threadId, messageId } = req.body || {};

    try {
      const result = await bridgeMarkReplied({ row, threadId, messageId, tz });
      invalidateReplyCache(row);
      const enriched = result?.dashboard ? enrichDashboardMetrics(result.dashboard, tz) : null;
      return res.json({ ok: true, data: { ...result, dashboard: enriched } });
    } catch (err) {
      return res.status(err.statusCode || 502).json({
        ok: false,
        code: err.code || "MARK_REPLIED_ERROR",
        error: err.message
      });
    }
  });

  app.post("/api/sync", async (req, res) => {
    const tz = validateTimeZone(req.body?.tz || req.query.tz, cfg.timeZone);
    const setup = getSetupStatus();
    if (!setup.bridgeReady) {
      return res.status(503).json({ ok: false, setupRequired: true, setup, error: "Bridge not configured." });
    }

    const scanGmail = Boolean(req.body?.scanGmail);
    try {
      const result = await bridgeSyncNow({ scanGmail, tz });
      const enriched = result?.dashboard ? enrichDashboardMetrics(result.dashboard, tz) : null;
      return res.json({ ok: true, data: { ...result, dashboard: enriched } });
    } catch (err) {
      return res.status(err.statusCode || 502).json({
        ok: false,
        code: err.code || "SYNC_ERROR",
        error: err.message
      });
    }
  });

  return app;
}
