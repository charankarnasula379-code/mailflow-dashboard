const SHEET_ID = "1tlr0jgl3jj3t4uaG21jxklxvviNg2jpz0cMxfpRt69I";
const SHEET_NAME = "Sheet9";
const PREVIOUS_SHEET_NAME = "Sheet7";
const DASHBOARD_NAME = "Sheet8";
const SYSTEM_SHEET_NAME = "_System";

const AI_LABEL = "AI-Processed";
const AI_FAILED_LABEL = "AI-Failed";
const AI_OTP_LABEL = "AI-Skipped-OTP";
const AI_BRIEFING_LABEL = "AI-Self-Briefing";
const SEARCH_Q = "is:unread -label:" + AI_FAILED_LABEL + " -label:" + AI_OTP_LABEL + " -label:" + AI_BRIEFING_LABEL;

const BATCH_SIZE = 10;
const MAX_MESSAGES_PER_THREAD = 2;
const MAX_MESSAGES_PER_RUN = 4;
const MAX_MESSAGE_FAILURES = 3;
const MAX_RUN_SECONDS = 210;
const TRIGGER_MINUTES = 5;

const EXPECTED_HEADERS = [
  "Date", "Sender", "Subject", "Priority", "Reason",
  "Action", "Summary", "Deadline", "Reply Needed"
];

const SYSTEM_HEADERS = ["MessageID", "ProcessedAt", "Status", "Model", "Attempts"];

const PRIORITY_COLORS = {
  "Urgent": "#F4CCCC",
  "High":   "#FCE5CD",
  "Medium": "#FFF2CC",
  "Low":    "#D9EAD3"
};

// ── Main entry point ──────────────────────────────────────────────────────────

function processEmails() {
  var startTime = new Date().getTime();
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (e) {
    Logger.log("Lock unavailable. Another run is in progress.");
    return;
  }

  try {
    var ss = SpreadsheetApp.openById(SHEET_ID);
    var sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) {
      Logger.log(SHEET_NAME + " not found. Creating and migrating via setupSheet9()...");
      sheet = setupSheet9();
    }

    if (!validateHeaders(sheet)) {
      return;
    }

    var systemSheet = getOrCreateSystemSheet(ss);
    var systemState = loadSystemState(systemSheet);

    var processedLabel = GmailApp.getUserLabelByName(AI_LABEL) || GmailApp.createLabel(AI_LABEL);
    var failedLabel = GmailApp.getUserLabelByName(AI_FAILED_LABEL) || GmailApp.createLabel(AI_FAILED_LABEL);
    var otpLabel = GmailApp.getUserLabelByName(AI_OTP_LABEL) || GmailApp.createLabel(AI_OTP_LABEL);
    var briefingLabel = GmailApp.getUserLabelByName(AI_BRIEFING_LABEL) || GmailApp.createLabel(AI_BRIEFING_LABEL);
    var threads = GmailApp.search(SEARCH_Q, 0, BATCH_SIZE);

    var runMetrics = {
      attempted: 0, success: 0, skipped: 0, skippedOtp: 0, failed: 0, quarantined: 0,
      fallbackCalls: 0, rateLimitEvents: 0, rateLimitStopped: false,
      totalInputTokens: 0, totalOutputTokens: 0, totalTokens: 0,
      totalLatencyMs: 0, primarySuccesses: 0, fallbackSuccesses: 0
    };

    if (threads.length === 0) {
      Logger.log("No unread emails to process.");
      var emptyDuration = (new Date().getTime() - startTime) / 1000;
      try { updateDashboard(ss, runMetrics, emptyDuration); } catch (e) { Logger.log("Dashboard update failed: " + e); }
      return;
    }

    Logger.log("Found " + threads.length + " thread(s). Message cap: " + MAX_MESSAGES_PER_RUN);

    for (var t = 0; t < threads.length; t++) {
      if (runMetrics.rateLimitStopped) {
        Logger.log("Stopped early due to Gemini HTTP 429 rate limit. Remaining emails will process next cycle.");
        break;
      }

      if (runMetrics.attempted >= MAX_MESSAGES_PER_RUN) {
        Logger.log("Message cap reached (" + MAX_MESSAGES_PER_RUN + "). Stopping.");
        break;
      }

      var elapsed = (new Date().getTime() - startTime) / 1000;
      if (elapsed > MAX_RUN_SECONDS) {
        Logger.log("Approaching execution limit (" + Math.round(elapsed) + "s). Stopping early.");
        break;
      }

      try {
        processThread(
          ss, threads[t], sheet, systemSheet,
          processedLabel, failedLabel, otpLabel, briefingLabel, systemState,
          startTime, runMetrics
        );
      } catch (e) {
        Logger.log("Unhandled error on thread " + threads[t].getId() + ": " + e);
        runMetrics.failed++;
      }

      if (runMetrics.rateLimitStopped) break;
      Utilities.sleep(800);
    }

    var avgLatency = runMetrics.attempted > 0
      ? Math.round(runMetrics.totalLatencyMs / runMetrics.attempted) : 0;

    Logger.log(
      "Run complete. Cap: " + MAX_MESSAGES_PER_RUN +
      " | Attempted: " + runMetrics.attempted +
      " | Success: " + runMetrics.success +
      " | Skipped: " + runMetrics.skipped +
      " | OTPs Skipped: " + runMetrics.skippedOtp +
      " | Failed: " + runMetrics.failed +
      " | Quarantined: " + runMetrics.quarantined +
      " | Fallbacks: " + runMetrics.fallbackCalls +
      " | Avg API Latency: " + avgLatency + "ms"
    );

    var runDuration = (new Date().getTime() - startTime) / 1000;
    try {
      updateDashboard(ss, runMetrics, runDuration);
    } catch (e) {
      Logger.log("Dashboard update failed: " + e);
    }

  } finally {
    lock.releaseLock();
  }
}

// ── Refresh dashboard manually without scanning Gmail ─────────────────────────

function refreshDashboardOnly() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var emptyMetrics = {
    attempted: 0, success: 0, skipped: 0, skippedOtp: 0, failed: 0, quarantined: 0,
    fallbackCalls: 0, rateLimitEvents: 0, rateLimitStopped: false,
    totalInputTokens: 0, totalOutputTokens: 0, totalTokens: 0,
    totalLatencyMs: 0, primarySuccesses: 0, fallbackSuccesses: 0
  };
  updateDashboard(ss, emptyMetrics, 0);
}

// ── One-click recovery for any previously quarantined AI-Failed threads ───────

function unquarantineFailedEmails() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var failedLabel = GmailApp.getUserLabelByName(AI_FAILED_LABEL);
  var removedThreads = 0;
  if (failedLabel) {
    var threads = failedLabel.getThreads(0, 50);
    for (var i = 0; i < threads.length; i++) {
      threads[i].removeLabel(failedLabel);
      removedThreads++;
    }
  }
  var systemSheet = ss.getSheetByName(SYSTEM_SHEET_NAME);
  var resetRows = 0;
  if (systemSheet && systemSheet.getLastRow() > 1) {
    var lastRow = systemSheet.getLastRow();
    var vals = systemSheet.getRange(2, 1, lastRow - 1, 5).getValues();
    for (var r = 0; r < vals.length; r++) {
      var st = (vals[r][2] || "").toString().trim();
      if (st === "FAILED" || st === "RETRY") {
        systemSheet.getRange(r + 2, 3, 1, 3).setValues([["RESET", "manual", 0]]);
        resetRows++;
      }
    }
    SpreadsheetApp.flush();
  }
  Logger.log("Unquarantined " + removedThreads + " Gmail thread(s) and reset " + resetRows + " _System failure record(s).");
}

// ── Header validation (auto-upgrades 8-col sheet to 9-col with Reply Needed) ──

function validateHeaders(sheet) {
  if (sheet.getLastRow() === 0) {
    Logger.log("Sheet is empty. Running setupSheet9() headers...");
    setupSheet9();
    return true;
  }

  var lastCol = sheet.getLastColumn();
  if (lastCol === EXPECTED_HEADERS.length - 1) {
    var newColCell = sheet.getRange(1, EXPECTED_HEADERS.length);
    newColCell.setValue("Reply Needed").setFontWeight("bold").setBackground("#CFE2F3").setFontColor("#000000");
    sheet.setColumnWidth(EXPECTED_HEADERS.length, 105);
    lastCol = EXPECTED_HEADERS.length;
  }

  if (lastCol < EXPECTED_HEADERS.length) {
    Logger.log("Sheet has only " + lastCol + " columns. Expected " + EXPECTED_HEADERS.length + ". Run setupSheet9().");
    return false;
  }

  var found = sheet.getRange(1, 1, 1, EXPECTED_HEADERS.length).getValues()[0];
  for (var h = 0; h < EXPECTED_HEADERS.length; h++) {
    if (found[h].toString().trim() !== EXPECTED_HEADERS[h]) {
      Logger.log("Column " + (h + 1) + " mismatch — expected: '" +
        EXPECTED_HEADERS[h] + "' found: '" + found[h] + "'.");
      return false;
    }
  }

  return true;
}

// ── Idempotency & Retry State (_System sheet) ─────────────────────────────────

function getOrCreateSystemSheet(ss) {
  var sheet = ss.getSheetByName(SYSTEM_SHEET_NAME);
  if (sheet) {
    if (sheet.getLastColumn() < SYSTEM_HEADERS.length ||
        sheet.getRange(1, 5).getValue().toString().trim() !== "Attempts") {
      sheet.getRange(1, 5).setValue("Attempts").setFontWeight("bold").setBackground("#E8EAED");
      sheet.setColumnWidth(5, 80);
    }
    return sheet;
  }

  sheet = ss.insertSheet(SYSTEM_SHEET_NAME);
  var headerRange = sheet.getRange(1, 1, 1, SYSTEM_HEADERS.length);
  headerRange.setValues([SYSTEM_HEADERS]);
  headerRange.setFontWeight("bold");
  headerRange.setBackground("#E8EAED");
  sheet.setColumnWidth(1, 200);
  sheet.setColumnWidth(2, 160);
  sheet.setColumnWidth(3, 100);
  sheet.setColumnWidth(4, 150);
  sheet.setColumnWidth(5, 80);
  sheet.hideSheet();

  migrateFromScriptProperties(sheet);
  Logger.log("_System sheet created and initialized.");
  return sheet;
}

function migrateFromScriptProperties(systemSheet) {
  var prop = PropertiesService.getScriptProperties().getProperty("PROCESSED_MSG_IDS");
  if (!prop) return;

  try {
    var ids = JSON.parse(prop);
    if (!Array.isArray(ids) || ids.length === 0) {
      PropertiesService.getScriptProperties().deleteProperty("PROCESSED_MSG_IDS");
      return;
    }

    var rows = [];
    for (var i = 0; i < ids.length; i++) {
      if (ids[i]) {
        rows.push([ids[i].toString(), "migrated", "OK", "unknown", 1]);
      }
    }

    if (rows.length > 0) {
      systemSheet.getRange(2, 1, rows.length, 5).setValues(rows);
      SpreadsheetApp.flush();
    }

    PropertiesService.getScriptProperties().deleteProperty("PROCESSED_MSG_IDS");
    Logger.log("Migrated " + rows.length + " IDs from ScriptProperties to _System sheet.");
  } catch (e) {
    Logger.log("ScriptProperties migration error (non-fatal): " + e);
  }
}

function loadSystemState(systemSheet) {
  var state = {};
  var lastRow = systemSheet.getLastRow();
  if (lastRow <= 1) return state;

  var colCount = Math.min(Math.max(systemSheet.getLastColumn(), 4), 5);
  var values = systemSheet.getRange(2, 1, lastRow - 1, colCount).getValues();
  for (var i = 0; i < values.length; i++) {
    var id = values[i][0] ? values[i][0].toString().trim() : "";
    if (!id) continue;
    var status = (values[i][2] || "OK").toString().trim();
    var attempts = colCount >= 5 && values[i][4] !== "" && values[i][4] !== null ? parseInt(values[i][4], 10) || 0 : 1;
    state[id] = {
      row: i + 2,
      status: status,
      attempts: attempts
    };
  }
  return state;
}

function recordSystemFailure(systemSheet, systemState, messageId, model) {
  var timeZone = Session.getScriptTimeZone();
  var nowStr = Utilities.formatDate(new Date(), timeZone, "yyyy-MM-dd HH:mm:ss");
  var entry = systemState[messageId];
  var attempts = entry ? (entry.attempts + 1) : 1;
  var newStatus = attempts >= MAX_MESSAGE_FAILURES ? "FAILED" : "RETRY";
  var rowValues = [messageId, nowStr, newStatus, model || "none", attempts];

  if (entry && entry.row) {
    systemSheet.getRange(entry.row, 1, 1, 5).setValues([rowValues]);
    entry.status = newStatus;
    entry.attempts = attempts;
  } else {
    systemSheet.appendRow(rowValues);
    systemState[messageId] = {
      row: systemSheet.getLastRow(),
      status: newStatus,
      attempts: attempts
    };
  }
  SpreadsheetApp.flush();
  return { status: newStatus, attempts: attempts };
}

function recordSystemSkipOtp(systemSheet, systemState, messageId, source) {
  var timeZone = Session.getScriptTimeZone();
  var nowStr = Utilities.formatDate(new Date(), timeZone, "yyyy-MM-dd HH:mm:ss");
  var entry = systemState[messageId];
  var attempts = entry ? (entry.attempts + 1) : 1;
  var rowValues = [messageId, nowStr, "SKIPPED_OTP", source || "otp-filter", attempts];

  if (entry && entry.row) {
    systemSheet.getRange(entry.row, 1, 1, 5).setValues([rowValues]);
    entry.status = "SKIPPED_OTP";
    entry.attempts = attempts;
  } else {
    systemSheet.appendRow(rowValues);
    systemState[messageId] = {
      row: systemSheet.getLastRow(),
      status: "SKIPPED_OTP",
      attempts: attempts
    };
  }
  SpreadsheetApp.flush();
}

// ── Security Alert & OTP Filtering ────────────────────────────────────────────

function isSecurityAlertEmail(subject, bodyText) {
  var text = ((subject || "") + " " + (bodyText || "")).toLowerCase();
  var securityKeywords = [
    "security alert", "critical security alert", "security notification",
    "suspicious login", "suspicious activity",
    "unauthorized access", "unauthorized login",
    "account compromised", "account breach", "data breach",
    "password reset", "password changed", "password was changed",
    "sign-in attempt", "new sign-in", "new sign in",
    "new login", "logged in from", "unrecognized device", "new device",
    "unusual activity", "recovery email", "recovery phone",
    "account data", "app has been authorized", "oauth application",
    "granted access", "third-party access",
    "2-step verification turned off", "two-step verification",
    "two-factor authentication disabled"
  ];
  for (var s = 0; s < securityKeywords.length; s++) {
    if (text.indexOf(securityKeywords[s]) !== -1) {
      return true;
    }
  }
  return false;
}

function isOtpEmail(subject, bodyText) {
  // Never filter out real security alerts (unauthorized login, password changed, app access, etc.)
  if (isSecurityAlertEmail(subject, bodyText)) return false;

  var subj = (subject || "").trim();
  var subjLower = subj.toLowerCase();
  var bodyLower = (bodyText || "").toLowerCase();
  var combined = subjLower + " " + bodyLower;

  if (/\b(otp|one[- ]time (password|passcode|code|pin)|verification code|security code|login code|sign[- ]in code|auth(entication)? code|2fa code|mfa code|confirmation code|passcode)\b/i.test(subjLower)) {
    return true;
  }

  if (/^\s*\d{4,8}\s*[:\-–|]/.test(subj) && /\b(verify|code|otp|login|sign[- ]in|confirm|account|passcode)\b/i.test(subjLower)) {
    return true;
  }

  if (/\b(verify your (email|account|identity|login)|confirm your email|email verification)\b/i.test(subjLower) &&
      /\b\d{4,8}\b/.test(bodyLower) &&
      /\b(code|otp|pin|passcode|expires in)\b/i.test(bodyLower)) {
    return true;
  }

  if (/\b(your (one[- ]time )?(verification|security|login|sign[- ]in|confirmation|authentication|2fa|mfa|otp) code|one[- ]time (password|passcode|pin)\b|enter (this|the) (verification )?(code|otp)|use (this|the) (verification )?(code|otp)|your otp is)\b/i.test(combined) &&
      /\b\d{4,8}\b/.test(combined)) {
    return true;
  }

  return false;
}

// ── Thread processing (multiple messages + OTP, self-loop & rate-limit safety) ─

function processThread(ss, thread, sheet, systemSheet, processedLabel, failedLabel, otpLabel, briefingLabel, systemState, startTime, runMetrics) {
  var messages = thread.getMessages();
  if (!messages || messages.length === 0) return;

  var apiCallsInThread = 0;
  var threadHasNewSuccess = false;
  var threadHasSkippedOtp = false;
  var threadIsSelfBriefing = false;
  var allUnreadQuarantined = true;
  var allUnreadOtpOrDone = true;
  var sawUnread = false;

  for (var m = 0; m < messages.length; m++) {
    if (runMetrics.rateLimitStopped) {
      allUnreadQuarantined = false;
      allUnreadOtpOrDone = false;
      break;
    }

    if (runMetrics.attempted >= MAX_MESSAGES_PER_RUN) {
      Logger.log("Message cap (" + MAX_MESSAGES_PER_RUN + ") reached during thread. Remaining deferred.");
      allUnreadQuarantined = false;
      allUnreadOtpOrDone = false;
      break;
    }

    if (!messages[m].isUnread()) continue;
    sawUnread = true;

    var elapsed = (new Date().getTime() - startTime) / 1000;
    if (elapsed > MAX_RUN_SECONDS) {
      Logger.log("Approaching execution limit during thread. Remaining messages deferred.");
      allUnreadQuarantined = false;
      allUnreadOtpOrDone = false;
      break;
    }

    var message = messages[m];
    var messageId = message.getId();
    var existing = systemState[messageId];
    var subject = (message.getSubject() || "(No Subject)").substring(0, 200);

    // Never re-process our own [Mail AI] briefings, summaries, or instant alerts
    if (isSelfBriefingEmail(subject)) {
      threadIsSelfBriefing = true;
      allUnreadQuarantined = false;
      runMetrics.skipped++;
      continue;
    }

    // Already processed successfully -> mark read and skip
    if (existing && existing.status === "OK") {
      message.markRead();
      runMetrics.skipped++;
      allUnreadQuarantined = false;
      continue;
    }

    // Already skipped as OTP -> leave unread for user, never add to Sheet9
    if (existing && existing.status === "SKIPPED_OTP") {
      runMetrics.skippedOtp++;
      threadHasSkippedOtp = true;
      allUnreadQuarantined = false;
      continue;
    }

    // Already exhausted retries -> skip so it never blocks newer emails
    if (existing && existing.status === "FAILED") {
      runMetrics.skipped++;
      allUnreadOtpOrDone = false;
      continue;
    }

    var bodyInfo = extractBodyAndMeta(message);

    if (isOtpEmail(subject, bodyInfo.text)) {
      Logger.log("Skipping OTP email (not added to Sheet9): " + subject);
      recordSystemSkipOtp(systemSheet, systemState, messageId, "otp-filter");
      runMetrics.skippedOtp++;
      threadHasSkippedOtp = true;
      allUnreadQuarantined = false;
      continue;
    }

    if (apiCallsInThread >= MAX_MESSAGES_PER_THREAD) {
      Logger.log("Per-thread limit (" + MAX_MESSAGES_PER_THREAD + ") reached. Remaining deferred.");
      allUnreadQuarantined = false;
      allUnreadOtpOrDone = false;
      break;
    }

    apiCallsInThread++;
    runMetrics.attempted++;

    var remainingBudgetMs = Math.max(5000, (MAX_RUN_SECONDS * 1000) - (new Date().getTime() - startTime));

    try {
      var emailDate = message.getDate();
      var rawFrom = message.getFrom() || "";
      var sender = extractSender(rawFrom);

      Logger.log("Processing [" + runMetrics.attempted + "/" + MAX_MESSAGES_PER_RUN + "]: " + subject);

      var geminiResult = callGemini(buildEmailPrompt(sender, subject, bodyInfo.text), remainingBudgetMs);

      if (geminiResult.metrics) {
        var gm = geminiResult.metrics;
        runMetrics.totalInputTokens += gm.inputTokens || 0;
        runMetrics.totalOutputTokens += gm.outputTokens || 0;
        runMetrics.totalTokens += gm.totalTokens || 0;
        runMetrics.totalLatencyMs += gm.latencyMs || 0;
        runMetrics.rateLimitEvents += gm.rateLimitHits || 0;
        if (gm.usedFallback) runMetrics.fallbackCalls++;
      }

      if (!geminiResult.success || !geminiResult.validJson) {
        // CRITICAL: Never quarantine valid emails due to transient Gemini HTTP 429 rate limits!
        if (geminiResult.rateLimited) {
          Logger.log("Gemini rate-limited (HTTP 429) on: " + subject + " — pausing run without quarantining.");
          runMetrics.failed++;
          runMetrics.rateLimitStopped = true;
          allUnreadQuarantined = false;
          allUnreadOtpOrDone = false;
          break;
        }

        var failRec1 = recordSystemFailure(systemSheet, systemState, messageId, geminiResult.model);
        Logger.log("Gemini failed for: " + subject + " (attempt " + failRec1.attempts + "/" + MAX_MESSAGE_FAILURES + ").");
        runMetrics.failed++;
        allUnreadOtpOrDone = false;
        if (failRec1.status === "FAILED") {
          runMetrics.quarantined++;
        } else {
          allUnreadQuarantined = false;
        }
        continue;
      }

      var aiData = normalizeAndValidateAiData(safeParseGemini(geminiResult.response));
      if (!aiData) {
        var failRec2 = recordSystemFailure(systemSheet, systemState, messageId, geminiResult.model);
        Logger.log("Validation failed for: " + subject + " (attempt " + failRec2.attempts + "/" + MAX_MESSAGE_FAILURES + ").");
        runMetrics.failed++;
        allUnreadOtpOrDone = false;
        if (failRec2.status === "FAILED") {
          runMetrics.quarantined++;
        } else {
          allUnreadQuarantined = false;
        }
        continue;
      }

      if (aiData.isOtp === "Yes" && !isSecurityAlertEmail(subject, bodyInfo.text)) {
        Logger.log("Skipping OTP email (AI-detected, not added to Sheet9): " + subject);
        recordSystemSkipOtp(systemSheet, systemState, messageId, geminiResult.model);
        runMetrics.skippedOtp++;
        threadHasSkippedOtp = true;
        allUnreadQuarantined = false;
        continue;
      }

      // Failure-safe commit: Sheet9 -> _System -> flush -> markRead
      var writeRes = writeRow(
        sheet, systemSheet, systemState,
        message, emailDate, sender, subject, bodyInfo,
        aiData, geminiResult.model
      );

      // Post-write automations: Calendar sync/reschedule + Auto-Draft reply + Instant Urgent/Security Alert
      try {
        runPostWriteAutomations(
          ss, thread, message, emailDate, rawFrom, sender, subject,
          bodyInfo, aiData, writeRes.priority, writeRes.replyNeeded
        );
      } catch (eAuto) {
        Logger.log("Post-write automation warning (non-fatal): " + eAuto);
      }

      if (geminiResult.model === GEMINI_MODELS[0]) {
        runMetrics.primarySuccesses++;
      } else {
        runMetrics.fallbackSuccesses++;
      }

      threadHasNewSuccess = true;
      allUnreadQuarantined = false;
      runMetrics.success++;

    } catch (eMsg) {
      Logger.log("Error processing message: " + eMsg);
      var failRec3 = recordSystemFailure(systemSheet, systemState, messageId, "exception");
      runMetrics.failed++;
      allUnreadOtpOrDone = false;
      if (failRec3.status === "FAILED") {
        runMetrics.quarantined++;
      } else {
        allUnreadQuarantined = false;
      }
    }

    if (m < messages.length - 1) {
      Utilities.sleep(400);
    }
  }

  if (threadIsSelfBriefing && briefingLabel) {
    try { thread.addLabel(briefingLabel); } catch (eBLabel) {}
  }

  if (threadHasNewSuccess && processedLabel) {
    try { thread.addLabel(processedLabel); } catch (eLabel) { Logger.log("Warning: Label add failed: " + eLabel); }
  }

  if (sawUnread && threadHasSkippedOtp && allUnreadOtpOrDone && otpLabel) {
    try { thread.addLabel(otpLabel); } catch (eOtpLabel) { Logger.log("Warning: OTP label add failed: " + eOtpLabel); }
  }

  if (sawUnread && allUnreadQuarantined && failedLabel) {
    try {
      thread.addLabel(failedLabel);
      Logger.log("Quarantined thread " + thread.getId() + " with label '" + AI_FAILED_LABEL + "'.");
    } catch (eFailLabel) {
      Logger.log("Warning: Failed label add error: " + eFailLabel);
    }
  }
}

// ── Formula-injection sanitizer & Failure-safe Sheet9 write ───────────────────

function sanitizeForSheet(val) {
  if (val === null || val === undefined) return "";
  var str = val.toString();
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

function inferReplyNeeded(subject, action, aiReplyNeeded) {
  if (aiReplyNeeded) {
    var norm = aiReplyNeeded.toString().trim().toLowerCase();
    if (norm === "yes") return "Yes";
    if (norm === "no") {
      var combinedCheck = ((subject || "") + " " + (action || "")).toLowerCase();
      if (/\b(reply to|please reply|confirm (your )?(attendance|availability))\b/.test(combinedCheck)) {
        return "Yes";
      }
      return "No";
    }
  }
  var combined = ((subject || "") + " " + (action || "")).toLowerCase();
  if (/\b(reply|respond|confirm (your )?(attendance|availability)|please reply|recruiter contact)\b/.test(combined)) {
    return "Yes";
  }
  return "No";
}

function writeRow(sheet, systemSheet, systemState, message, emailDate, sender, subject, bodyInfo, aiData, model) {
  var priority = enforcePriorityFloor(aiData.priority, subject, bodyInfo, aiData.deadline);
  var replyNeeded = inferReplyNeeded(subject, aiData.action, aiData.replyNeeded);
  var timeZone = Session.getScriptTimeZone();
  var formattedDate = Utilities.formatDate(emailDate, timeZone, "yyyy-MM-dd HH:mm");
  var messageId = message.getId();

  // Step 1: Persist sanitized data row to Sheet9 (no setNumberFormat so typed columns never throw on flush)
  sheet.appendRow([
    formattedDate,
    sanitizeForSheet(sender),
    sanitizeForSheet(subject),
    priority,
    sanitizeForSheet(aiData.reason || "Routine email notification."),
    sanitizeForSheet(aiData.action || "No action required."),
    sanitizeForSheet(aiData.summary || subject),
    sanitizeForSheet(aiData.deadline || "None"),
    replyNeeded
  ]);

  // Step 2: Apply background/alignment styling on Priority (Col 4) and Reply Needed (Col 9)
  var lastRow = sheet.getLastRow();
  var color = PRIORITY_COLORS[priority] || "#FFFFFF";
  sheet.getRange(lastRow, 4).setBackground(color);

  var replyCell = sheet.getRange(lastRow, 9);
  replyCell.setHorizontalAlignment("center");
  if (replyNeeded === "Yes") {
    replyCell.setBackground("#CFE2F3").setFontWeight("bold");
  }

  // Step 3: Record or update idempotency in _System sheet
  var processedAt = Utilities.formatDate(new Date(), timeZone, "yyyy-MM-dd HH:mm:ss");
  var existing = systemState[messageId];
  var attempts = existing ? (existing.attempts + 1) : 1;
  var sysRow = [messageId, processedAt, "OK", model || "unknown", attempts];

  if (existing && existing.row) {
    systemSheet.getRange(existing.row, 1, 1, 5).setValues([sysRow]);
    existing.status = "OK";
    existing.attempts = attempts;
  } else {
    systemSheet.appendRow(sysRow);
    systemState[messageId] = {
      row: systemSheet.getLastRow(),
      status: "OK",
      attempts: attempts
    };
  }

  // Step 4: Commit all Sheet changes before marking read
  SpreadsheetApp.flush();

  // Step 5: Mark only this specific message as read
  message.markRead();

  return { priority: priority, replyNeeded: replyNeeded };
}

// ── AI data normalization & validation ────────────────────────────────────────

function normalizeAndValidateAiData(rawObj) {
  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) return null;

  var lowerMap = {};
  var rawKeys = Object.keys(rawObj);
  for (var i = 0; i < rawKeys.length; i++) {
    lowerMap[rawKeys[i].toLowerCase().trim()] = rawObj[rawKeys[i]];
  }

  var allowedKeys = ["priority", "reason", "action", "summary", "deadline", "replyneeded", "isotp"];
  for (var k = 0; k < rawKeys.length; k++) {
    if (allowedKeys.indexOf(rawKeys[k].toLowerCase().trim()) === -1) return null;
  }

  var requiredKeys = ["priority", "reason", "action", "summary", "deadline"];
  for (var r = 0; r < requiredKeys.length; r++) {
    if (typeof lowerMap[requiredKeys[r]] !== "string") return null;
  }

  var priority = normalizePriority(lowerMap.priority);
  var validPriorities = ["Urgent", "High", "Medium", "Low"];
  if (validPriorities.indexOf(priority) === -1 ||
      validPriorities.map(function(p) { return p.toLowerCase(); }).indexOf(lowerMap.priority.trim().toLowerCase()) === -1) {
    return null;
  }

  var reason = lowerMap.reason.trim();
  var action = lowerMap.action.trim();
  var summary = lowerMap.summary.trim();
  if (!reason || !action || !summary) return null;

  if (summary.length > 200) {
    summary = summary.substring(0, 197).trim() + "...";
  }

  var dlStr = lowerMap.deadline.trim();
  if (dlStr.toLowerCase() === "none" || dlStr === "" || dlStr === "N/A") {
    dlStr = "None";
  } else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dlStr)) return null;
    var parts = dlStr.split("-");
    var year  = parseInt(parts[0], 10);
    var month = parseInt(parts[1], 10);
    var day   = parseInt(parts[2], 10);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    var testDate = new Date(year, month - 1, day);
    if (testDate.getFullYear() !== year ||
        testDate.getMonth() !== month - 1 ||
        testDate.getDate() !== day) {
      return null;
    }
  }

  var replyNeeded = "No";
  if (typeof lowerMap.replyneeded === "string") {
    var rn = lowerMap.replyneeded.trim().toLowerCase();
    if (rn === "yes") replyNeeded = "Yes";
    else if (rn === "no") replyNeeded = "No";
  }

  var isOtp = "No";
  if (typeof lowerMap.isotp === "string") {
    var otpVal = lowerMap.isotp.trim().toLowerCase();
    if (otpVal === "yes") isOtp = "Yes";
  }

  return {
    priority: priority,
    reason: reason,
    action: action,
    summary: summary,
    deadline: dlStr,
    replyNeeded: replyNeeded,
    isOtp: isOtp
  };
}

// ── Priority logic (with security alert guarantee, ATS protection & deadline check) ─

function normalizePriority(value) {
  if (!value) return "Low";
  switch (value.toString().trim().toLowerCase()) {
    case "urgent": return "Urgent";
    case "high":   return "High";
    case "medium": return "Medium";
    case "low":    return "Low";
    default:       return "Low";
  }
}

function priorityRank(p) {
  var r = { "Urgent": 4, "High": 3, "Medium": 2, "Low": 1 };
  return r[p] || 0;
}

function maxPriority(a, b) {
  return priorityRank(a) >= priorityRank(b) ? a : b;
}

function enforcePriorityFloor(priority, subject, bodyInfo, deadline) {
  var normPriority = normalizePriority(priority);
  var bodyText = (bodyInfo && bodyInfo.text) ? bodyInfo.text : (bodyInfo || "");
  var text = ((subject || "") + " " + bodyText).toLowerCase();

  if (isSecurityAlertEmail(subject, bodyText)) {
    return maxPriority(normPriority, "High");
  }

  var marketingSignals = [
    "view in browser", "manage subscriptions", "limited time offer",
    "% off", "discount code", "shop now", "deal ends"
  ];
  var isMarketingCopy = false;
  for (var p = 0; p < marketingSignals.length; p++) {
    if (text.indexOf(marketingSignals[p]) !== -1) {
      isMarketingCopy = true;
      break;
    }
  }
  var isBulkNewsletter = Boolean(bodyInfo && bodyInfo.isBulkPromo) || isMarketingCopy;

  if (!isMarketingCopy) {
    var interviewKeywords = [
      "interview invitation", "interview scheduled", "interview confirmation",
      "screening call", "technical round", "hr round"
    ];
    for (var i = 0; i < interviewKeywords.length; i++) {
      if (text.indexOf(interviewKeywords[i]) !== -1) {
        return maxPriority(normPriority, "Urgent");
      }
    }
  }

  if (!isBulkNewsletter || /\b(assignment|exam|semester|hall ticket)\b/.test((subject || "").toLowerCase())) {
    var examKeywords = [
      "exam schedule", "exam deadline",
      "assignment deadline", "assignment submission"
    ];
    for (var j = 0; j < examKeywords.length; j++) {
      if (text.indexOf(examKeywords[j]) !== -1) {
        var deadlineFloor = getDeadlineBasedPriority(deadline);
        return maxPriority(normPriority, deadlineFloor);
      }
    }
  }

  return normPriority;
}

function getDeadlineBasedPriority(deadline) {
  if (!deadline || deadline === "None") return "Medium";

  var dlStr = deadline.toString().trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dlStr)) return "Medium";

  var parts = dlStr.split("-");
  var dlDate = new Date(
    parseInt(parts[0], 10),
    parseInt(parts[1], 10) - 1,
    parseInt(parts[2], 10)
  );
  if (isNaN(dlDate.getTime())) return "Medium";

  var timeZone = Session.getScriptTimeZone();
  var todayStr = Utilities.formatDate(new Date(), timeZone, "yyyy-MM-dd");
  var todayParts = todayStr.split("-");
  var today = new Date(
    parseInt(todayParts[0], 10),
    parseInt(todayParts[1], 10) - 1,
    parseInt(todayParts[2], 10)
  );

  var diffMs = dlDate.getTime() - today.getTime();
  var diffDays = Math.round(diffMs / (24 * 60 * 60 * 1000));

  if (diffDays < 0) return "Medium";
  if (diffDays <= 1) return "Urgent";
  if (diffDays <= 7) return "High";
  return "Medium";
}

// ── Date & Row Helpers for Sheet8 Dashboard ───────────────────────────────────

function pad2(n) {
  return n < 10 ? "0" + n : "" + n;
}

function parseSheetDateToYmd(val, timeZone) {
  if (!val) return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, timeZone, "yyyy-MM-dd");
  }
  var s = val.toString().trim();
  var iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[1] + "-" + iso[2] + "-" + iso[3];

  var dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) {
    var d = parseInt(dmy[1], 10);
    var m = parseInt(dmy[2], 10);
    var y = parseInt(dmy[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return y + "-" + pad2(m) + "-" + pad2(d);
    }
  }
  return "";
}

function ymdToLocalDate(ymd) {
  var p = ymd.split("-");
  return new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
}

function addDaysYmd(ymd, deltaDays) {
  var d = ymdToLocalDate(ymd);
  d.setDate(d.getDate() + deltaDays);
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}

function formatPrettyDate(ymd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return "—";
  var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var p = ymd.split("-");
  return months[parseInt(p[1], 10) - 1] + " " + parseInt(p[2], 10) + ", " + p[0];
}

function createBucket() {
  return {
    total: 0,
    important: 0,
    urgent: 0,
    high: 0,
    medium: 0,
    low: 0,
    replyNeeded: 0,
    otherAction: 0,
    routine: 0,
    deadlines: 0
  };
}

function accumulateBucket(bucket, pri, needsReply, hasOtherAction, hasDeadline) {
  bucket.total++;
  if (pri === "Urgent") {
    bucket.urgent++;
    bucket.important++;
  } else if (pri === "High") {
    bucket.high++;
    bucket.important++;
  } else if (pri === "Medium") {
    bucket.medium++;
    bucket.routine++;
  } else {
    bucket.low++;
    bucket.routine++;
  }
  if (needsReply) bucket.replyNeeded++;
  if (hasOtherAction) bucket.otherAction++;
  if (hasDeadline) bucket.deadlines++;
}

// ── Easy-to-See Sheet8 Dashboard ──────────────────────────────────────────────

function updateDashboard(ss, runMetrics, runDurationSec) {
  var dash = ss.getSheetByName(DASHBOARD_NAME) || ss.insertSheet(DASHBOARD_NAME);
  dash.getDataRange().breakApart();
  dash.clear();
  dash.setHiddenGridlines(true);

  var timeZone = Session.getScriptTimeZone();
  var now = new Date();
  var todayYmd = Utilities.formatDate(now, timeZone, "yyyy-MM-dd");
  var currentYear = todayYmd.substring(0, 4);
  var currentMonthPrefix = todayYmd.substring(0, 7);
  var monthNameFull = Utilities.formatDate(now, timeZone, "MMMM yyyy");
  var scanTime = Utilities.formatDate(now, timeZone, "MMM d, yyyy h:mm a");

  var weekStartYmd = addDaysYmd(todayYmd, -6);
  var next7EndYmd  = addDaysYmd(todayYmd, 7);

  var weekStats  = createBucket();
  var monthStats = createBucket();
  var yearStats  = createBucket();

  var earliestYearYmd = "";
  var dueTodayCount = 0;
  var dueNext7DaysCount = 0;
  var dueThisMonthCount = 0;
  var upcomingYearDeadlines = 0;
  var pastYearDeadlines = 0;

  var logSheet = ss.getSheetByName(SHEET_NAME);
  if (logSheet && logSheet.getLastRow() > 1) {
    var colCount = Math.min(EXPECTED_HEADERS.length, logSheet.getLastColumn());
    var rows = logSheet.getRange(2, 1, logSheet.getLastRow() - 1, colCount).getValues();

    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var mailYmd = parseSheetDateToYmd(row[0], timeZone);
      if (!mailYmd) continue;

      var subject = (row[2] || "").toString();
      var pri = normalizePriority((row[3] || "").toString());
      var action = (row[5] || "").toString().trim();
      var dlYmd = parseSheetDateToYmd(row[7], timeZone);
      var replyCol = colCount >= 9 ? (row[8] || "").toString().trim() : "";

      var needsReply = inferReplyNeeded(subject, action, replyCol) === "Yes";
      var actionLower = action.toLowerCase();
      var hasAnyAction = action.length > 0 &&
        actionLower !== "no action required." &&
        actionLower !== "no action required" &&
        actionLower !== "none";
      var hasOtherAction = !needsReply && hasAnyAction;
      var hasDeadline = Boolean(dlYmd);

      if (hasDeadline && dlYmd.substring(0, 4) === currentYear) {
        if (dlYmd === todayYmd) dueTodayCount++;
        if (dlYmd >= todayYmd && dlYmd <= next7EndYmd) dueNext7DaysCount++;
        if (dlYmd.substring(0, 7) === currentMonthPrefix) dueThisMonthCount++;
        if (dlYmd >= todayYmd) upcomingYearDeadlines++;
        else pastYearDeadlines++;
      }

      if (mailYmd >= weekStartYmd && mailYmd <= todayYmd) {
        accumulateBucket(weekStats, pri, needsReply, hasOtherAction, hasDeadline);
      }

      if (mailYmd.substring(0, 7) === currentMonthPrefix) {
        accumulateBucket(monthStats, pri, needsReply, hasOtherAction, hasDeadline);
      }

      if (mailYmd.substring(0, 4) === currentYear) {
        accumulateBucket(yearStats, pri, needsReply, hasOtherAction, hasDeadline);
        if (!earliestYearYmd || mailYmd < earliestYearYmd) {
          earliestYearYmd = mailYmd;
        }
      }
    }
  }

  var sysProcessedWeek = 0;
  var sysProcessedToday = 0;
  var systemSheet = ss.getSheetByName(SYSTEM_SHEET_NAME);
  if (systemSheet && systemSheet.getLastRow() > 1) {
    var sysRows = systemSheet.getRange(2, 1, systemSheet.getLastRow() - 1, 3).getValues();
    for (var s = 0; s < sysRows.length; s++) {
      if ((sysRows[s][2] || "").toString().trim() !== "OK") continue;
      var pYmd = parseSheetDateToYmd(sysRows[s][1], timeZone);
      if (!pYmd) continue;
      if (pYmd === todayYmd) sysProcessedToday++;
      if (pYmd >= weekStartYmd && pYmd <= todayYmd) sysProcessedWeek++;
    }
  }

  var unreadEstimate = "—";
  try {
    var unreadThreads = GmailApp.search(SEARCH_Q, 0, 500);
    unreadEstimate = unreadThreads.length >= 500 ? "500+" : unreadThreads.length + " unread";
  } catch (e) {
    unreadEstimate = "N/A";
  }

  var startDisplay = earliestYearYmd ? formatPrettyDate(earliestYearYmd) : "Start of " + currentYear;
  var weekRangeDisplay = formatPrettyDate(weekStartYmd) + " – " + formatPrettyDate(todayYmd);
  var impYearPct = yearStats.total > 0 ? Math.round((yearStats.important / yearStats.total) * 100) : 0;
  var routineYearPct = yearStats.total > 0 ? Math.round((yearStats.routine / yearStats.total) * 100) : 0;

  var otpSkippedCount = (runMetrics && runMetrics.skippedOtp) ? runMetrics.skippedOtp : 0;
  var lastRunSummary = (runMetrics && (runMetrics.attempted > 0 || otpSkippedCount > 0))
    ? ("+" + runMetrics.success + " new (" + runDurationSec.toFixed(1) + "s)")
    : "Dashboard Synced";
  var lastRunDetail = (runMetrics && (runMetrics.attempted > 0 || otpSkippedCount > 0))
    ? ("Attempted: " + runMetrics.attempted + "  •  OTPs Skipped: " + otpSkippedCount + "  •  Failed: " + runMetrics.failed + (runMetrics.rateLimitStopped ? " (429 paused)" : "") + "  •  Auto: every " + TRIGGER_MINUTES + "m")
    : ("Processed today: " + sysProcessedToday + "  •  Last 7d: " + sysProcessedWeek + "  •  Calendar + Drafts + 8AM/6PM active");

  var rowsOut = [
    ["GMAIL PERSONAL MAIL DASHBOARD", "", ""],
    ["Updated: " + scanTime + "   •   Unread in Gmail: " + unreadEstimate + "   •   Active Sheet: " + SHEET_NAME, "", ""],
    ["", "", ""],

    ["1. THIS WEEK'S MAIL  (" + weekRangeDisplay + ")", "", ""],
    ["What Happened This Week", "Count", "Quick Breakdown"],
    ["Mails Read This Week", weekStats.total, "Emails received & marked read in the last 7 days"],
    ["Important Mails", weekStats.important, weekStats.urgent + " Urgent   •   " + weekStats.high + " High priority"],
    ["Need to Give a Reply", weekStats.replyNeeded, "Interviews, recruiters, or people waiting on your reply"],
    ["Other Action Needed", weekStats.otherAction, "Assignments, bills, exams, or security checks (no reply)"],
    ["Upcoming Deadlines (Next 7 Days)", dueNext7DaysCount, dueTodayCount + " due today   •   " + weekStats.deadlines + " from this week's mails"],
    ["Routine & Newsletters", weekStats.routine, weekStats.medium + " Medium   •   " + weekStats.low + " Low priority"],
    ["", "", ""],

    ["2. THIS FULL MONTH  (" + monthNameFull + ")", "", ""],
    ["Full Month Summary", "Count", "Quick Breakdown"],
    ["Total Mails Got This Month", monthStats.total, "All processed mails received in " + monthNameFull],
    ["Important Mails", monthStats.important, monthStats.urgent + " Urgent   •   " + monthStats.high + " High priority"],
    ["Need to Give a Reply", monthStats.replyNeeded, "Monthly mails requiring a direct email response"],
    ["Other Action Needed", monthStats.otherAction, "Monthly tasks, submissions, payments, or account alerts"],
    ["Deadlines in " + monthNameFull, dueThisMonthCount, "Actionable deadlines falling inside this calendar month"],
    ["Routine & Newsletters", monthStats.routine, monthStats.medium + " Medium   •   " + monthStats.low + " Low priority"],
    ["", "", ""],

    ["3. OVERALL THIS YEAR  (" + currentYear + " — Since Automation Started: " + startDisplay + ")", "", ""],
    ["Full Year Summary (" + currentYear + ")", "Count", "Quick Breakdown"],
    ["Total Mails Overall This Year", yearStats.total, "All mails covered since " + startDisplay],
    ["Important Mails Overall", yearStats.important, yearStats.urgent + " Urgent   •   " + yearStats.high + " High (" + impYearPct + "% of year)"],
    ["Need to Give a Reply Overall", yearStats.replyNeeded, "All mails needing a reply since automation started"],
    ["Other Action Needed Overall", yearStats.otherAction, "All tasks, assignments, bills & security checks this year"],
    ["All Deadlines Tracked (" + currentYear + ")", yearStats.deadlines, upcomingYearDeadlines + " upcoming   •   " + pastYearDeadlines + " past deadlines"],
    ["Routine & Newsletters Overall", yearStats.routine, yearStats.medium + " Medium   •   " + yearStats.low + " Low (" + routineYearPct + "% of year)"],
    ["", "", ""],

    ["AUTOMATION STATUS", "", ""],
    ["Unread Waiting in Inbox", unreadEstimate, "Remaining unread threads in Gmail (OTPs excluded)"],
    ["Latest Scan Status", lastRunSummary, lastRunDetail]
  ];

  dash.getRange(1, 1, rowsOut.length, 3).setValues(rowsOut);

  dash.setColumnWidth(1, 270);
  dash.setColumnWidth(2, 130);
  dash.setColumnWidth(3, 380);

  dash.setRowHeight(1, 44);
  dash.setRowHeight(2, 28);
  dash.setRowHeight(3, 14);
  dash.setRowHeight(12, 16);
  dash.setRowHeight(21, 16);
  dash.setRowHeight(30, 16);

  for (var r = 4; r <= 33; r++) {
    if (r === 12 || r === 21 || r === 30) continue;
    if (r === 4 || r === 13 || r === 22 || r === 31) {
      dash.setRowHeight(r, 34);
    } else if (r === 5 || r === 14 || r === 23) {
      dash.setRowHeight(r, 26);
    } else {
      dash.setRowHeight(r, 28);
    }
  }

  dash.getRange(1, 1, rowsOut.length, 3).setVerticalAlignment("middle").setFontFamily("Arial");

  dash.getRange(1, 1, 1, 3).merge()
    .setFontSize(14).setFontWeight("bold")
    .setFontColor("#FFFFFF").setBackground("#1A73E8")
    .setHorizontalAlignment("center");

  dash.getRange(2, 1, 1, 3).merge()
    .setFontSize(10).setFontWeight("bold")
    .setFontColor("#174EA6").setBackground("#E8F0FE")
    .setHorizontalAlignment("center");

  var sectionStyles = [
    { row: 4,  bg: "#174EA6", fg: "#FFFFFF" },
    { row: 13, bg: "#0D652D", fg: "#FFFFFF" },
    { row: 22, bg: "#4A148C", fg: "#FFFFFF" },
    { row: 31, bg: "#5F6368", fg: "#FFFFFF" }
  ];
  for (var ssIdx = 0; ssIdx < sectionStyles.length; ssIdx++) {
    var st = sectionStyles[ssIdx];
    dash.getRange(st.row, 1, 1, 3).merge()
      .setFontSize(11).setFontWeight("bold")
      .setBackground(st.bg).setFontColor(st.fg);
  }

  var subHeaderRows = [5, 14, 23];
  for (var sh = 0; sh < subHeaderRows.length; sh++) {
    var shRow = subHeaderRows[sh];
    dash.getRange(shRow, 1, 1, 3)
      .setFontSize(9).setFontWeight("bold")
      .setBackground("#F1F3F4").setFontColor("#5F6368");
    dash.getRange(shRow, 2).setHorizontalAlignment("right");
  }

  var blockStarts = [6, 15, 24];
  for (var b = 0; b < blockStarts.length; b++) {
    var sRow = blockStarts[b];

    dash.getRange(sRow, 1, 6, 1).setFontWeight("bold").setFontSize(10).setFontColor("#202124");
    dash.getRange(sRow, 2, 6, 1).setFontWeight("bold").setFontSize(12).setHorizontalAlignment("right").setNumberFormat("#,##0");
    dash.getRange(sRow, 3, 6, 1).setFontSize(9).setFontColor("#5F6368");

    dash.getRange(sRow, 1, 1, 3).setBackground("#F8FAFD");

    dash.getRange(sRow + 1, 1, 1, 3).setBackground("#FCE8E6");
    dash.getRange(sRow + 1, 2).setFontColor("#C5221F");

    dash.getRange(sRow + 2, 1, 1, 3).setBackground("#E8F0FE");
    dash.getRange(sRow + 2, 2).setFontColor("#1967D2");

    dash.getRange(sRow + 3, 1, 1, 3).setBackground("#FEF7E0");
    dash.getRange(sRow + 3, 2).setFontColor("#B06000");

    dash.getRange(sRow + 4, 1, 1, 3).setBackground("#FFFFFF");

    dash.getRange(sRow + 5, 1, 1, 3).setBackground("#E6F4EA");
    dash.getRange(sRow + 5, 2).setFontColor("#137333");

    dash.getRange(sRow - 2, 1, 8, 3).setBorder(
      true, true, true, true, true, true,
      "#DADCE0", SpreadsheetApp.BorderStyle.SOLID
    );
  }

  if (dueTodayCount > 0) {
    dash.getRange(10, 1, 1, 3).setBackground("#FCE8E6");
    dash.getRange(10, 2).setFontColor("#C5221F");
  }

  dash.getRange(32, 1, 2, 1).setFontWeight("bold").setFontSize(10).setFontColor("#202124");
  dash.getRange(32, 2, 2, 1).setFontWeight("bold").setFontSize(10).setHorizontalAlignment("right").setFontColor("#202124");
  dash.getRange(32, 3, 2, 1).setFontSize(9).setFontColor("#5F6368");
  dash.getRange(32, 1, 2, 3).setBackground("#F8F9FA");
  dash.getRange(31, 1, 3, 3).setBorder(
    true, true, true, true, true, true,
    "#DADCE0", SpreadsheetApp.BorderStyle.SOLID
  );

  Logger.log("Sheet8 dashboard updated.");
}

// ── Email extraction (URL noise cleanup + header promo check) ─────────────────

function extractBodyAndMeta(message) {
  var listUnsub = "";
  try {
    listUnsub = message.getHeader("List-Unsubscribe") || "";
  } catch (e) {}

  var rawPlain = message.getPlainBody() || "";
  var rawHtml  = rawPlain.trim() ? "" : (message.getBody() || "");
  var rawLower = (rawPlain || rawHtml).toLowerCase();

  var isBulkPromo = Boolean(listUnsub && listUnsub.trim()) ||
    rawLower.indexOf("unsubscribe") !== -1 ||
    rawLower.indexOf("manage subscriptions") !== -1 ||
    rawLower.indexOf("view in browser") !== -1;

  var sourceText = rawPlain.trim() ? rawPlain : rawHtml
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

  var cleaned = sourceText
    .replace(/https?:\/\/([^\s\/?#>)"]+)\S{35,}/gi, "[link:$1]")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .substring(0, 3000);

  return {
    text: cleaned,
    isBulkPromo: isBulkPromo
  };
}

function extractSender(rawFrom) {
  if (!rawFrom) return "Unknown";
  var named = rawFrom.match(/^(.+?)\s*<[^>]+>/);
  var candidate = "";
  if (named && named[1].trim()) {
    candidate = named[1].trim();
  } else {
    var bare = rawFrom.match(/<([^>]+)>/);
    candidate = bare ? bare[1].trim() : rawFrom.trim();
  }
  candidate = candidate.replace(/^["']+|["']+$/g, "").trim();
  return candidate.substring(0, 100) || "Unknown";
}

// ── Sheet9 setup & migration from Sheet7 ──────────────────────────────────────

function setupSheet9() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet9 = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);

  if (sheet9.getLastRow() === 0) {
    var sheet7 = ss.getSheetByName(PREVIOUS_SHEET_NAME);
    if (sheet7 && sheet7.getLastRow() > 1) {
      var numRows = sheet7.getLastRow();
      var srcRange = sheet7.getRange(1, 1, numRows, 8);
      srcRange.copyTo(sheet9.getRange(1, 1, numRows, 8));

      var srcVals = sheet9.getRange(2, 1, numRows - 1, 8).getValues();
      var replyCol = [];
      for (var i = 0; i < srcVals.length; i++) {
        var yn = inferReplyNeeded(srcVals[i][2], srcVals[i][5], "");
        replyCol.push([yn]);
      }
      sheet9.getRange(2, 9, replyCol.length, 1).setValues(replyCol).setHorizontalAlignment("center");
      for (var r = 0; r < replyCol.length; r++) {
        if (replyCol[r][0] === "Yes") {
          sheet9.getRange(r + 2, 9).setBackground("#CFE2F3").setFontWeight("bold");
        }
      }
    }
  }

  var headerRange = sheet9.getRange(1, 1, 1, EXPECTED_HEADERS.length);
  headerRange.setValues([EXPECTED_HEADERS]);
  headerRange.setFontWeight("bold");
  headerRange.setBackground("#CFE2F3");
  headerRange.setFontColor("#000000");
  sheet9.setFrozenRows(1);

  var widths = [140, 165, 260, 80, 260, 220, 320, 100, 105];
  for (var c = 0; c < widths.length; c++) {
    sheet9.setColumnWidth(c + 1, widths[c]);
  }

  Logger.log(SHEET_NAME + " ready with " + EXPECTED_HEADERS.length + " columns: " + EXPECTED_HEADERS.join(", "));
  return sheet9;
}

// ── JSON parsing ──────────────────────────────────────────────────────────────

function safeParseGemini(rawText) {
  if (!rawText) return null;

  var cleaned = rawText
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/gi, "")
    .trim();

  try {
    var direct = JSON.parse(cleaned);
    if (direct && typeof direct === "object" && !Array.isArray(direct)) {
      return direct;
    }
  } catch (e1) {}

  var start = cleaned.indexOf("{");
  var end   = cleaned.lastIndexOf("}");

  if (start === -1 || end === -1 || end <= start) {
    return null;
  }

  try {
    var sub = JSON.parse(cleaned.substring(start, end + 1));
    if (sub && typeof sub === "object" && !Array.isArray(sub)) {
      return sub;
    }
    return null;
  } catch (e2) {
    return null;
  }
}