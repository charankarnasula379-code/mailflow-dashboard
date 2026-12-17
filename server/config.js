import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

dotenv.config({ path: path.join(projectRoot, ".env") });

export function validateTimeZone(tz, fallback = "Asia/Kolkata") {
  const candidate = String(tz || "").trim();
  if (!candidate) return fallback;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return fallback;
  }
}

export function getConfig() {
  const port = parseInt(process.env.PORT || "7000", 10) || 7000;
  const timeZone = validateTimeZone(process.env.TIMEZONE || "Asia/Kolkata", "Asia/Kolkata");
  const appsScriptUrl = (process.env.APPS_SCRIPT_URL || "").trim();
  const bridgeToken = (process.env.BRIDGE_TOKEN || "").trim();
  const geminiApiKey = (process.env.GEMINI_API_KEY || "").trim();
  const geminiModel = (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim();

  return {
    port,
    timeZone,
    appsScriptUrl,
    bridgeToken,
    geminiApiKey,
    geminiModel,
    projectRoot
  };
}

function isPlaceholder(val) {
  return !val || /^PASTE_YOUR_/i.test(val.trim()) || /^YOUR_/i.test(val.trim());
}

export function getSetupStatus() {
  const cfg = getConfig();
  const hasUrl = Boolean(
    !isPlaceholder(cfg.appsScriptUrl) &&
    /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/i.test(cfg.appsScriptUrl)
  );
  const hasAnyUrl = Boolean(cfg.appsScriptUrl && !isPlaceholder(cfg.appsScriptUrl));
  const hasToken = Boolean(cfg.bridgeToken && !isPlaceholder(cfg.bridgeToken));
  const hasGemini = Boolean(cfg.geminiApiKey && !isPlaceholder(cfg.geminiApiKey));

  const checks = [
    {
      key: "APPS_SCRIPT_URL",
      label: "Apps Script Web App URL",
      present: hasAnyUrl,
      valid: hasUrl,
      hint:
        hasAnyUrl && !hasUrl
          ? "URL should start with https://script.google.com/macros/s/ and end with /exec"
          : "Deploy apps-script/DashboardBridge.gs as a Web App (Execute as: Me, Access: Anyone) and paste the /exec URL into .env."
    },
    {
      key: "BRIDGE_TOKEN",
      label: "Shared Bridge Token",
      present: hasToken,
      valid: hasToken,
      hint: "Set BRIDGE_TOKEN in Apps Script -> Project Settings -> Script Properties, and add the same secret to .env."
    },
    {
      key: "GEMINI_API_KEY",
      label: "Gemini API Key",
      present: hasGemini,
      valid: hasGemini,
      hint: "Add your Gemini API key to .env (server-side only) for generating 2–3 context-aware suggested replies."
    }
  ];

  const missing = checks.filter((c) => !c.valid).map((c) => c.key);

  return {
    ready: hasUrl && hasToken && hasGemini,
    bridgeReady: hasUrl && hasToken,
    geminiReady: hasGemini,
    timeZone: cfg.timeZone,
    missing,
    checks
  };
}
