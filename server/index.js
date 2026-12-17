import express from "express";
import fs from "fs";
import path from "path";
import { getConfig, getSetupStatus } from "./config.js";
import { createApiApp } from "./app.js";

const isDevMode = process.argv.includes("--dev");

async function startServer() {
  const cfg = getConfig();
  const app = createApiApp();

  const distDir = path.join(cfg.projectRoot, "client", "dist");

  if (isDevMode || !fs.existsSync(path.join(distDir, "index.html"))) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      configFile: path.join(cfg.projectRoot, "vite.config.js"),
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(cfg.port, "127.0.0.1", () => {
    const setup = getSetupStatus();
    console.log(`\n  MailFlow Gmail Dashboard running at http://localhost:${cfg.port} (TZ: ${cfg.timeZone})`);
    if (!setup.ready) {
      console.log(`  Setup required — missing .env keys: ${setup.missing.join(", ")}`);
    } else {
      console.log("  All .env credentials detected. Ready to sync with Apps Script bridge.");
    }
  });
}

startServer().catch((err) => {
  console.error("Failed to start MailFlow Dashboard:", err);
  process.exit(1);
});
