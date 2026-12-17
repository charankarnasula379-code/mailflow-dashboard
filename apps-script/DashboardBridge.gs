/**
 * DashboardBridge.gs — MailFlow / Gmail Command Center Web App Bridge
 * -----------------------------------------------------------------------------
 * Self-contained Google Apps Script Web App bridge connecting your existing
 * Gmail account + "Email Analysis" Google Sheet (Sheet8, Sheet9, _System,
 * _CalendarEvents) to your local MailFlow dashboard (http://localhost:7000).
 *
 * All constants and helper functions are prefixed with `BRIDGE_` / `bridge`
 * so this file can be pasted alongside Code.gs, gemini.js.gs, and
 * automations.gs with ZERO global identifier collisions.
 *
 * Safety & Privacy:
 *  - Deploy as Web App -> Execute as: "Me", Who has access: "Anyone"
 *  - Protected by `BRIDGE_TOKEN` stored in Project Settings -> Script Properties
 *  - NEVER sends emails automatically. `create_reply_draft` only creates a
 *    Gmail draft reply inside the target thread so you can review & send in Gmail.
 */

var BRIDGE_FALLBACK_SHEET_ID = "1tlr0jgl3jj3t4uaG21jxklxvviNg2jpz0cMxfpRt69I";
var BRIDGE_SHEET9_EXTRA_HEADERS = ["MessageId", "ThreadId", "ReplyStatus", "RepliedAt"];

// ── Web App Entry Points ──────────────────────────────────────────────────────

function doGet(e) {
  try {
    var params = (e && e.parameter) ? e.parameter : {};
    var authErr = bridgeCheckAuth_(params.token);
    if (authErr) return bridgeJson_({ ok: false, error: authErr, code: "UNAUTHORIZED" });

    var action = (params.action || "dashboard").toString().trim().toLowerCase();
    var requestedTz = bridgeResolveTimeZone_(params.tz);

    if (action === "dashboard") {
      var ss = bridgeGetSpreadsheet_();
      var payload = bridgeBuildDashboardPayload_(ss, requestedTz);
      return bridgeJson_({ ok: true, data: payload });
    }

    if (action === "email_body") {
      var rowNum = parseInt(params.row, 10);
      if (isNaN(rowNum) || rowNum < 2) {
        return bridgeJson_({ ok: false, error: "Valid `row` (>= 2) is required.", code: "BAD_REQUEST" });
      }
      var ssBody = bridgeGetSpreadsheet_();
      var bodyData = bridgeFetchEmailBody_(ssBody, rowNum, requestedTz);
      return bridgeJson_({ ok: true, data: bodyData });
    }

    if (action === "health") {
      return bridgeJson_({
        ok: true,
        status: "ready",
        account: bridgeGetConnectedEmail_(),
        timeZone: requestedTz,
        timestamp: new Date().toISOString()
      });
    }

    return bridgeJson_({ ok: false, error: "Unknown GET action: " + action, code: "BAD_REQUEST" });
  } catch (err) {
    return bridgeJson_({
      ok: false,
      error: err && err.message ? err.message : String(err),
      code: "INTERNAL_ERROR"
    });
  }
}

function doPost(e) {
  try {
    var params = (e && e.parameter) ? e.parameter : {};
    var body = {};
    if (e && e.postData && e.postData.contents) {
      try {
        body = JSON.parse(e.postData.contents);
      } catch (parseErr) {
        return bridgeJson_({ ok: false, error: "Invalid JSON body.", code: "BAD_REQUEST" });
      }
    }

    var token = body.token || params.token;
    var authErr = bridgeCheckAuth_(token);
    if (authErr) return bridgeJson_({ ok: false, error: authErr, code: "UNAUTHORIZED" });

    var action = (body.action || params.action || "").toString().trim().toLowerCase();
    var requestedTz = bridgeResolveTimeZone_(body.tz || params.tz);

    if (action === "create_reply_draft") {
      return bridgeJson_(bridgeHandleCreateReplyDraft_(body));
    }

    if (action === "mark_replied") {
      return bridgeJson_(bridgeHandleMarkReplied_(body, requestedTz));
    }

    if (action === "sync_now") {
      return bridgeJson_(bridgeHandleSyncNow_(body, requestedTz));
    }

    return bridgeJson_({ ok: false, error: "Unknown POST action: " + action, code: "BAD_REQUEST" });
  } catch (err) {
    return bridgeJson_({
      ok: false,
      error: err && err.message ? err.message : String(err),
      code: "INTERNAL_ERROR"
    });
  }
}

// ── Auth, Timezone & Helpers ──────────────────────────────────────────────────

function bridgeCheckAuth_(providedToken) {
  var expected = PropertiesService.getScriptProperties().getProperty("BRIDGE_TOKEN");
  if (!expected || !expected.trim()) {
    return "BRIDGE_TOKEN is not set in Apps Script -> Project Settings -> Script Properties.";
  }
  if (!providedToken || !bridgeSafeEqual_(String(providedToken), String(expected))) {
    return "Invalid or missing bridge token.";
  }
  return null;
}

function bridgeSafeEqual_(a, b) {
  var lenA = a.length;
  var lenB = b.length;
  var maxLen = Math.max(lenA, lenB);
  var diff = lenA ^ lenB;
  for (var i = 0; i < maxLen; i++) {
    var ca = i < lenA ? a.charCodeAt(i) : 0;
    var cb = i < lenB ? b.charCodeAt(i) : 0;
    diff |= (ca ^ cb);
  }
  return diff === 0;
}

function bridgeJson_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function bridgeResolveTimeZone_(tzParam) {
  var fallback = Session.getScriptTimeZone() || "Asia/Kolkata";
  if (!tzParam || !String(tzParam).trim()) return fallback;
  var candidate = String(tzParam).trim();
  try {
    Utilities.formatDate(new Date(), candidate, "yyyy-MM-dd");
    return candidate;
  } catch (e) {
    return fallback;
  }
}

function bridgeGetConnectedEmail_() {
  try {
    return Session.getEffectiveUser().getEmail() || Session.getActiveUser().getEmail() || "";
  } catch (e) {
    return "";
  }
}

// ── Spreadsheet Helpers ───────────────────────────────────────────────────────

function bridgeGetSpreadsheet_() {
  var id = "";
  if (typeof SHEET_ID !== "undefined" && SHEET_ID) {
    id = SHEET_ID;
  } else {
    id = PropertiesService.getScriptProperties().getProperty("SHEET_ID") || BRIDGE_FALLBACK_SHEET_ID;
  }
  return SpreadsheetApp.openById(id);
}

function bridgeGetLogSheetName_() {
  return (typeof SHEET_NAME !== "undefined" && SHEET_NAME) ? SHEET_NAME : "Sheet9";
}

function bridgeGetDashboardSheetName_() {
  return (typeof DASHBOARD_NAME !== "undefined" && DASHBOARD_NAME) ? DASHBOARD_NAME : "Sheet8";
}

function bridgeEnsureSheet9ExtendedHeaders_(sheet9) {
  if (!sheet9 || sheet9.getLastRow() === 0) return;
  var current = sheet9.getRange(1, 10, 1, 4).getValues()[0];
  var needsUpdate = false;
  for (var i = 0; i < BRIDGE_SHEET9_EXTRA_HEADERS.length; i++) {
    if (String(current[i] || "").trim() !== BRIDGE_SHEET9_EXTRA_HEADERS[i]) {
      needsUpdate = true;
      break;
    }
  }
  if (needsUpdate) {
    var range = sheet9.getRange(1, 10, 1, 4);
    range.setValues([BRIDGE_SHEET9_EXTRA_HEADERS]);
    range.setFontWeight("bold");
    range.setBackground("#CFE2F3");
    range.setFontColor("#000000");
    sheet9.setColumnWidth(10, 150);
    sheet9.setColumnWidth(11, 150);
    sheet9.setColumnWidth(12, 105);
    sheet9.setColumnWidth(13, 145);
  }
}

function bridgePad2_(n) {
  return n < 10 ? "0" + n : "" + n;
}

function bridgeFormatDateTime_(val, tz) {
  if (!val) return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, tz, "yyyy-MM-dd HH:mm");
  }
  return String(val).trim();
}

function bridgeToIsoOrEmpty_(val) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  return "";
}

function bridgeExtractYmd_(val, tz) {
  if (!val) return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, tz, "yyyy-MM-dd");
  }
  var s = String(val).trim();
  var iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[1] + "-" + iso[2] + "-" + iso[3];
  var dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) {
    var d = parseInt(dmy[1], 10);
    var m = parseInt(dmy[2], 10);
    var y = parseInt(dmy[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return y + "-" + bridgePad2_(m) + "-" + bridgePad2_(d);
    }
  }
  return "";
}

function bridgeNormalizeDeadline_(val, tz) {
  if (!val) return "None";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, tz, "yyyy-MM-dd");
  }
  var s = String(val).trim();
  if (!s || s.toLowerCase() === "none" || s.toLowerCase() === "n/a") return "None";
  var ymd = bridgeExtractYmd_(s, tz);
  return ymd || s;
}

function bridgeAddDaysYmd_(ymd, delta) {
  var p = ymd.split("-");
  var d = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
  d.setDate(d.getDate() + delta);
  return d.getFullYear() + "-" + bridgePad2_(d.getMonth() + 1) + "-" + bridgePad2_(d.getDate());
}

// Returns Monday (YYYY-MM-DD) of the week containing `ymd` (Mon=0..Sun=6)
function bridgeGetMondayYmd_(ymd) {
  var p = ymd.split("-");
  var d = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
  var day = d.getDay(); // Sun=0, Mon=1..Sat=6
  var offset = day === 0 ? -6 : (1 - day);
  d.setDate(d.getDate() + offset);
  return d.getFullYear() + "-" + bridgePad2_(d.getMonth() + 1) + "-" + bridgePad2_(d.getDate());
}

// ── Live Gmail Stats (Strictly Current Calendar Day in Configured Timezone) ───

function bridgeComputeLiveGmailStats_(tz, nowDate) {
  var nowMs = nowDate.getTime();
  var todayYmd = Utilities.formatDate(nowDate, tz, "yyyy-MM-dd");
  var thisWeekMonYmd = bridgeGetMondayYmd_(todayYmd);
  var lastWeekMonYmd = bridgeAddDaysYmd_(thisWeekMonYmd, -7);
  var currentMonthPrefix = todayYmd.substring(0, 7);

  var prevMonthDate = new Date(parseInt(todayYmd.substring(0, 4), 10), parseInt(todayYmd.substring(5, 7), 10) - 2, 1);
  var prevMonthPrefix = prevMonthDate.getFullYear() + "-" + bridgePad2_(prevMonthDate.getMonth() + 1);

  var myEmail = bridgeGetConnectedEmail_().toLowerCase();
  var dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  function makeWeekMap(monYmd) {
    var days = [];
    var indexByYmd = {};
    for (var i = 0; i < 7; i++) {
      var ymd = bridgeAddDaysYmd_(monYmd, i);
      var entry = { day: dayNames[i], ymd: ymd, received: 0, replied: 0 };
      days.push(entry);
      indexByYmd[ymd] = entry;
    }
    return { mondayYmd: monYmd, days: days, indexByYmd: indexByYmd };
  }

  var thisWeek = makeWeekMap(thisWeekMonYmd);
  var lastWeek = makeWeekMap(lastWeekMonYmd);

  var receivedToday = 0;
  var repliedToday = 0;
  var unreadCount = 0;
  var mtdReceived = 0;
  var mtdReplied = 0;
  var prevMonthReceived = 0;
  var prevMonthReplied = 0;
  var recentGmailTotal = 0;

  // Unread inbox count (matching automation search query excluding skipped OTPs)
  try {
    var unreadThreads = GmailApp.search("is:unread -label:AI-Skipped-OTP -label:AI-Failed", 0, 500);
    unreadCount = unreadThreads.length;
  } catch (eUnread) {}

  // Scan recent Gmail threads (last 65 days) for real Received Today, Weekly Received vs Replied, and MTD vs Prev Month
  try {
    var recentThreads = GmailApp.search("newer_than:65d -in:spam -in:trash -in:drafts", 0, 350);
    recentGmailTotal = recentThreads.length;

    for (var t = 0; t < recentThreads.length; t++) {
      var msgs = recentThreads[t].getMessages();
      for (var m = 0; m < msgs.length; m++) {
        var msg = msgs[m];
        var msgDate = msg.getDate();
        if (!msgDate || isNaN(msgDate.getTime())) continue;

        var msgMs = msgDate.getTime();
        // STRICT RULE: Exclude any future-dated emails (> current timestamp)
        if (msgMs > nowMs) continue;

        var msgYmd = Utilities.formatDate(msgDate, tz, "yyyy-MM-dd");
        // Also strictly exclude future calendar days relative to configured tz
        if (msgYmd > todayYmd) continue;

        var fromStr = (msg.getFrom() || "").toLowerCase();
        var isSentByMe = myEmail ? fromStr.indexOf(myEmail) !== -1 : false;

        if (!isSentByMe) {
          // Received email
          if (msgYmd === todayYmd) {
            receivedToday++;
          }
          if (thisWeek.indexByYmd[msgYmd]) {
            thisWeek.indexByYmd[msgYmd].received++;
          } else if (lastWeek.indexByYmd[msgYmd]) {
            lastWeek.indexByYmd[msgYmd].received++;
          }
          if (msgYmd.substring(0, 7) === currentMonthPrefix) {
            mtdReceived++;
          } else if (msgYmd.substring(0, 7) === prevMonthPrefix) {
            prevMonthReceived++;
          }
        } else {
          // Sent reply by user (count as replied if thread has > 1 message or subject starts with Re:)
          var subjLower = (msg.getSubject() || "").trim().toLowerCase();
          var isReply = msgs.length > 1 || subjLower.indexOf("re:") === 0;
          if (isReply) {
            if (msgYmd === todayYmd) repliedToday++;
            if (thisWeek.indexByYmd[msgYmd]) {
              thisWeek.indexByYmd[msgYmd].replied++;
            } else if (lastWeek.indexByYmd[msgYmd]) {
              lastWeek.indexByYmd[msgYmd].replied++;
            }
            if (msgYmd.substring(0, 7) === currentMonthPrefix) {
              mtdReplied++;
            } else if (msgYmd.substring(0, 7) === prevMonthPrefix) {
              prevMonthReplied++;
            }
          }
        }
      }
    }
  } catch (eGmail) {
    Logger.log("Bridge live Gmail scan warning: " + eGmail);
  }

  function sumWeek(wk) {
    var rec = 0, rep = 0;
    for (var i = 0; i < wk.days.length; i++) {
      rec += wk.days[i].received;
      rep += wk.days[i].replied;
    }
    return { mondayYmd: wk.mondayYmd, days: wk.days, totalReceived: rec, totalReplied: rep };
  }

  return {
    todayYmd: todayYmd,
    todayLabel: Utilities.formatDate(nowDate, tz, "EEE, MMM d"),
    unreadCount: unreadCount,
    unreadLabel: unreadCount >= 500 ? "500+" : String(unreadCount),
    receivedToday: receivedToday,
    repliedToday: repliedToday,
    recentGmailThreads: recentGmailTotal,
    weekly: {
      thisWeek: sumWeek(thisWeek),
      lastWeek: sumWeek(lastWeek)
    },
    monthlyLive: {
      monthKey: currentMonthPrefix,
      monthLabel: Utilities.formatDate(nowDate, tz, "MMM yyyy"),
      prevMonthKey: prevMonthPrefix,
      receivedMtd: mtdReceived,
      repliedMtd: mtdReplied,
      prevReceived: prevMonthReceived,
      prevReplied: prevMonthReplied
    }
  };
}

// ── Dashboard Payload Builder ─────────────────────────────────────────────────

function bridgeBuildDashboardPayload_(ss, tz) {
  var nowDate = new Date();
  var dashSheet = ss.getSheetByName(bridgeGetDashboardSheetName_());
  var logSheet = ss.getSheetByName(bridgeGetLogSheetName_());
  var calSheet = ss.getSheetByName("_CalendarEvents");
  var sysSheet = ss.getSheetByName("_System");

  if (logSheet) {
    bridgeEnsureSheet9ExtendedHeaders_(logSheet);
  }

  var sheet8Parsed = bridgeParseSheet8_(dashSheet);
  var emails = bridgeReadSheet9_(logSheet, tz);
  var gmailLive = bridgeComputeLiveGmailStats_(tz, nowDate);

  var priorityBreakdown = { Urgent: 0, High: 0, Medium: 0, Low: 0 };
  var pendingReplies = 0;
  var repliedCount = 0;
  var upcomingDeadlines = 0;
  var todayYmd = gmailLive.todayYmd;

  for (var i = 0; i < emails.length; i++) {
    var em = emails[i];
    if (priorityBreakdown[em.priority] !== undefined) priorityBreakdown[em.priority]++;
    if (em.replyStatus === "Pending") pendingReplies++;
    if (em.replyStatus === "Replied") repliedCount++;
    if (em.deadline && em.deadline !== "None" && em.deadline >= todayYmd) upcomingDeadlines++;
  }

  var automations = {
    connectedEmail: bridgeGetConnectedEmail_(),
    spreadsheetName: ss.getName(),
    activeSheet: bridgeGetLogSheetName_(),
    calendarEventsSynced: calSheet && calSheet.getLastRow() > 1 ? (calSheet.getLastRow() - 1) : 0,
    systemTrackedMessages: sysSheet && sysSheet.getLastRow() > 1 ? (sysSheet.getLastRow() - 1) : 0,
    lastUpdated: sheet8Parsed.meta.updated || Utilities.formatDate(nowDate, tz, "MMM d, yyyy h:mm a"),
    latestScanStatus: sheet8Parsed.automationStatus.latestScanStatus,
    latestScanDetail: sheet8Parsed.automationStatus.latestScanDetail,
    unreadWaiting: gmailLive.unreadLabel
  };

  return {
    generatedAt: nowDate.toISOString(),
    timeZone: tz,
    connectedEmail: bridgeGetConnectedEmail_(),
    todayYmd: todayYmd,
    todayLabel: gmailLive.todayLabel,
    spreadsheetTitle: ss.getName(),
    sheet8: sheet8Parsed,
    gmailLive: gmailLive,
    emails: emails,
    priorityBreakdown: priorityBreakdown,
    automations: automations,
    liveCounts: {
      totalTracked: emails.length,
      receivedToday: gmailLive.receivedToday,
      important: priorityBreakdown.Urgent + priorityBreakdown.High,
      urgent: priorityBreakdown.Urgent,
      high: priorityBreakdown.High,
      medium: priorityBreakdown.Medium,
      low: priorityBreakdown.Low,
      pendingReplies: pendingReplies,
      replied: repliedCount,
      upcomingDeadlines: upcomingDeadlines
    }
  };
}

function bridgeParseSheet8_(sheet8) {
  var emptySection = function(title) {
    return {
      title: title, totalMails: 0, important: 0, urgent: 0, high: 0,
      needToReply: 0, otherActionNeeded: 0, deadlines: 0, routine: 0, medium: 0, low: 0,
      breakdowns: {}, items: []
    };
  };

  var result = {
    meta: { title: "GMAIL PERSONAL MAIL DASHBOARD", updated: "", unreadInGmail: "—", activeSheet: bridgeGetLogSheetName_() },
    week: emptySection("This Week"),
    month: emptySection("This Month"),
    year: emptySection("This Year"),
    automationStatus: { unreadWaiting: "—", unreadDetail: "", latestScanStatus: "—", latestScanDetail: "", items: [] }
  };

  if (!sheet8 || sheet8.getLastRow() === 0) return result;

  var rows = sheet8.getRange(1, 1, sheet8.getLastRow(), Math.min(Math.max(sheet8.getLastColumn(), 3), 5)).getDisplayValues();
  var activeSection = null;

  for (var r = 0; r < rows.length; r++) {
    var colA = String(rows[r][0] || "").trim();
    var colB = String(rows[r][1] || "").trim();
    var colC = String(rows[r][2] || "").trim();
    if (!colA && !colB && !colC) continue;

    if (r === 0 && colA) { result.meta.title = colA; continue; }
    if (colA.indexOf("Updated:") !== -1) {
      var u = colA.match(/Updated:\s*([^•|]+)/i);
      if (u) result.meta.updated = u[1].trim();
      var unr = colA.match(/Unread in Gmail:\s*([^•|]+)/i);
      if (unr) result.meta.unreadInGmail = unr[1].trim();
      continue;
    }

    var upperA = colA.toUpperCase();
    if (upperA.indexOf("THIS WEEK") !== -1) { activeSection = "week"; result.week.title = colA; continue; }
    if (upperA.indexOf("THIS FULL MONTH") !== -1 || upperA.indexOf("THIS MONTH") !== -1) { activeSection = "month"; result.month.title = colA; continue; }
    if (upperA.indexOf("OVERALL THIS YEAR") !== -1 || upperA.indexOf("THIS YEAR") !== -1) { activeSection = "year"; result.year.title = colA; continue; }
    if (upperA.indexOf("AUTOMATION STATUS") !== -1) { activeSection = "automationStatus"; continue; }
    if (colB.toLowerCase() === "count") continue;
    if (!activeSection) continue;

    if (activeSection === "automationStatus") {
      result.automationStatus.items.push({ metric: colA, value: colB, detail: colC });
      var la = colA.toLowerCase();
      if (la.indexOf("unread") !== -1) { result.automationStatus.unreadWaiting = colB; result.automationStatus.unreadDetail = colC; }
      else if (la.indexOf("latest scan") !== -1 || la.indexOf("last scan") !== -1) { result.automationStatus.latestScanStatus = colB; result.automationStatus.latestScanDetail = colC; }
      continue;
    }

    var sec = result[activeSection];
    var numVal = parseInt(colB.replace(/,/g, ""), 10);
    if (isNaN(numVal)) numVal = 0;
    sec.items.push({ metric: colA, count: numVal, breakdown: colC });

    var lm = colA.toLowerCase();
    if (lm.indexOf("mails read") !== -1 || lm.indexOf("total mails") !== -1) sec.totalMails = numVal;
    else if (lm.indexOf("important") !== -1) {
      sec.important = numVal;
      var um = colC.match(/(\d+)\s*Urgent/i);
      var hm = colC.match(/(\d+)\s*High/i);
      if (um) sec.urgent = parseInt(um[1], 10);
      if (hm) sec.high = parseInt(hm[1], 10);
    } else if (lm.indexOf("reply") !== -1) sec.needToReply = numVal;
    else if (lm.indexOf("other action") !== -1) sec.otherActionNeeded = numVal;
    else if (lm.indexOf("deadline") !== -1) sec.deadlines = numVal;
    else if (lm.indexOf("routine") !== -1 || lm.indexOf("newsletter") !== -1) sec.routine = numVal;
  }

  return result;
}

function bridgeReadSheet9_(sheet9, tz) {
  if (!sheet9 || sheet9.getLastRow() <= 1) return [];

  var numRows = sheet9.getLastRow() - 1;
  var values = sheet9.getRange(2, 1, numRows, 13).getValues();
  var emails = [];

  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    var subject = String(r[2] || "").trim();
    var sender = String(r[1] || "").trim();
    if (!subject && !sender) continue;

    var rawReplyNeeded = String(r[8] || "").trim();
    var rawReplyStatus = String(r[11] || "").trim();
    var replyStatus = bridgeDeriveReplyStatus_(rawReplyNeeded, rawReplyStatus);
    var priority = bridgeNormalizePriority_(r[3]);

    emails.push({
      row: i + 2,
      date: bridgeFormatDateTime_(r[0], tz),
      dateIso: bridgeToIsoOrEmpty_(r[0]),
      dateYmd: bridgeExtractYmd_(r[0], tz),
      sender: sender || "Unknown",
      subject: subject || "(No Subject)",
      priority: priority,
      reason: String(r[4] || "").trim(),
      action: String(r[5] || "").trim(),
      summary: String(r[6] || "").trim(),
      deadline: bridgeNormalizeDeadline_(r[7], tz),
      replyNeeded: rawReplyNeeded || (replyStatus === "Pending" ? "Yes" : (replyStatus === "Replied" ? "Replied" : "No")),
      messageId: String(r[9] || "").trim(),
      threadId: String(r[10] || "").trim(),
      replyStatus: replyStatus,
      repliedAt: bridgeFormatDateTime_(r[12], tz),
      repliedAtYmd: bridgeExtractYmd_(r[12], tz)
    });
  }

  emails.sort(function(a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return b.row - a.row;
  });

  return emails;
}

function bridgeDeriveReplyStatus_(replyNeededCol, replyStatusCol) {
  var sl = replyStatusCol.toLowerCase();
  var nl = replyNeededCol.toLowerCase();
  if (sl === "replied" || nl === "replied") return "Replied";
  if (sl === "pending") return "Pending";
  if (sl === "none") return "None";
  if (nl === "yes") return "Pending";
  return "None";
}

function bridgeNormalizePriority_(p) {
  switch (String(p || "").trim().toLowerCase()) {
    case "urgent": return "Urgent";
    case "high":   return "High";
    case "medium": return "Medium";
    default:       return "Low";
  }
}

// ── Gmail Thread Lookup, Attachments & Draft Reply Composer ───────────────────

function bridgeResolveGmailTarget_(sheet9, rowNum, explicitMessageId, explicitThreadId) {
  bridgeEnsureSheet9ExtendedHeaders_(sheet9);

  var rowVals = sheet9.getRange(rowNum, 1, 1, 13).getValues()[0];
  var tz = Session.getScriptTimeZone();
  var rowDate = rowVals[0];
  var sender = String(rowVals[1] || "").trim();
  var subject = String(rowVals[2] || "").trim();
  var msgId = String(explicitMessageId || rowVals[9] || "").trim();
  var thdId = String(explicitThreadId || rowVals[10] || "").trim();

  var message = null;
  var thread = null;
  var backfilled = false;

  if (msgId) {
    try {
      message = GmailApp.getMessageById(msgId);
      if (message) thread = message.getThread();
    } catch (e1) {}
  }

  if (!thread && thdId) {
    try {
      thread = GmailApp.getThreadById(thdId);
      if (thread) {
        var msgs = thread.getMessages();
        if (msgs && msgs.length > 0) message = msgs[msgs.length - 1];
      }
    } catch (e2) {}
  }

  // Backward-compatibility fallback for older rows without J/K IDs
  if (!thread && (subject || sender)) {
    var cleanSubject = subject.replace(/"/g, "").trim();
    var cleanSender = sender.replace(/^["']+|["']+$/g, "").replace(/"/g, "").trim();
    var queries = [];
    if (cleanSender && cleanSubject) queries.push('from:"' + cleanSender + '" subject:"' + cleanSubject + '"');
    if (cleanSubject) queries.push('subject:"' + cleanSubject + '"');
    if (cleanSender && cleanSubject.length > 15) queries.push('from:' + cleanSender.split(/\s+/)[0] + ' "' + cleanSubject.substring(0, 40) + '"');

    var candidates = [];
    for (var q = 0; q < queries.length; q++) {
      try {
        var found = GmailApp.search(queries[q], 0, 5);
        if (found && found.length > 0) { candidates = found; break; }
      } catch (eSearch) {}
    }

    if (candidates.length > 0) {
      var targetMs = (rowDate instanceof Date && !isNaN(rowDate.getTime())) ? rowDate.getTime() : null;
      var bestMsg = null;
      var bestThread = null;
      var bestDiff = Infinity;

      for (var c = 0; c < candidates.length; c++) {
        var cMsgs = candidates[c].getMessages();
        for (var m = 0; m < cMsgs.length; m++) {
          var cm = cMsgs[m];
          if (targetMs !== null) {
            var diff = Math.abs(cm.getDate().getTime() - targetMs);
            if (diff < bestDiff) { bestDiff = diff; bestMsg = cm; bestThread = candidates[c]; }
          } else if (!bestMsg) {
            bestMsg = cm; bestThread = candidates[c];
          }
        }
      }

      if (bestThread && bestMsg) {
        thread = bestThread;
        message = bestMsg;
        msgId = message.getId();
        thdId = thread.getId();
        sheet9.getRange(rowNum, 10, 1, 2).setValues([[msgId, thdId]]);
        SpreadsheetApp.flush();
        backfilled = true;
      }
    }
  }

  return {
    row: rowNum,
    sender: sender,
    subject: subject,
    date: bridgeFormatDateTime_(rowDate, tz),
    message: message,
    thread: thread,
    messageId: message ? message.getId() : msgId,
    threadId: thread ? thread.getId() : thdId,
    backfilled: backfilled
  };
}

function bridgeExtractCleanPlainText_(message) {
  if (!message) return "";
  var plain = message.getPlainBody() || "";
  if (plain.trim()) {
    return plain.replace(/\r\n/g, "\n").replace(/\n{4,}/g, "\n\n\n").trim();
  }
  var html = message.getBody() || "";
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function bridgeExtractAttachments_(message) {
  if (!message) return [];
  var list = [];
  try {
    var atts = message.getAttachments({ includeInlineImages: false, includeAttachments: true }) || [];
    for (var i = 0; i < atts.length; i++) {
      var a = atts[i];
      list.push({
        name: a.getName() || "Attachment",
        contentType: a.getContentType() || "application/octet-stream",
        size: a.getSize ? a.getSize() : 0
      });
    }
  } catch (eAtt) {}
  return list;
}

function bridgeFetchEmailBody_(ss, rowNum, tz) {
  var sheet9 = ss.getSheetByName(bridgeGetLogSheetName_());
  if (!sheet9 || rowNum > sheet9.getLastRow()) {
    throw new Error("Row " + rowNum + " does not exist in " + bridgeGetLogSheetName_() + ".");
  }

  var resolved = bridgeResolveGmailTarget_(sheet9, rowNum, "", "");

  if (!resolved.thread || !resolved.message) {
    return {
      found: false,
      row: rowNum,
      messageId: resolved.messageId || "",
      threadId: resolved.threadId || "",
      backfilled: false,
      from: resolved.sender,
      replyTo: "",
      to: bridgeGetConnectedEmail_(),
      subject: resolved.subject,
      date: resolved.date,
      plainBody: "",
      attachments: [],
      threadMessages: [],
      gmailThreadUrl: "",
      note: "Matching Gmail thread could not be found (it may have been deleted or archived from Gmail)."
    };
  }

  var myEmail = bridgeGetConnectedEmail_().toLowerCase();
  var allMsgs = resolved.thread.getMessages();
  var threadHistory = [];
  for (var i = 0; i < allMsgs.length; i++) {
    var m = allMsgs[i];
    var mFrom = m.getFrom() || "";
    var isFromMe = myEmail ? mFrom.toLowerCase().indexOf(myEmail) !== -1 : false;
    threadHistory.push({
      messageId: m.getId(),
      from: mFrom,
      to: m.getTo() || "",
      date: Utilities.formatDate(m.getDate(), tz, "yyyy-MM-dd HH:mm"),
      isFromMe: isFromMe,
      body: bridgeExtractCleanPlainText_(m).substring(0, 12000),
      attachments: bridgeExtractAttachments_(m)
    });
  }

  var primary = resolved.message;
  var threadId = resolved.thread.getId();
  return {
    found: true,
    row: rowNum,
    messageId: primary.getId(),
    threadId: threadId,
    backfilled: resolved.backfilled,
    from: primary.getFrom() || resolved.sender,
    replyTo: primary.getReplyTo() || primary.getFrom() || resolved.sender,
    to: primary.getTo() || bridgeGetConnectedEmail_(),
    subject: primary.getSubject() || resolved.subject,
    date: Utilities.formatDate(primary.getDate(), tz, "yyyy-MM-dd HH:mm"),
    dateIso: primary.getDate().toISOString(),
    plainBody: bridgeExtractCleanPlainText_(primary).substring(0, 15000),
    attachments: bridgeExtractAttachments_(primary),
    threadMessages: threadHistory,
    gmailThreadUrl: "https://mail.google.com/mail/u/0/#all/" + encodeURIComponent(threadId)
  };
}

// ── POST Action: create_reply_draft (NEVER sends automatically!) ──────────────

function bridgeHandleCreateReplyDraft_(body) {
  var rowNum = parseInt(body.row, 10);
  var replyText = String(body.replyText || "").trim();

  if (isNaN(rowNum) || rowNum < 2) {
    return { ok: false, error: "Valid `row` (>= 2) is required.", code: "BAD_REQUEST" };
  }

  var ss = bridgeGetSpreadsheet_();
  var sheet9 = ss.getSheetByName(bridgeGetLogSheetName_());
  if (!sheet9 || rowNum > sheet9.getLastRow()) {
    return { ok: false, error: "Row " + rowNum + " not found.", code: "NOT_FOUND" };
  }

  var resolved = bridgeResolveGmailTarget_(sheet9, rowNum, body.messageId, body.threadId);
  var targetEmail = "";
  var subject = resolved.subject || "";

  if (resolved.message) {
    targetEmail = resolved.message.getReplyTo() || resolved.message.getFrom() || resolved.sender;
    subject = resolved.message.getSubject() || subject;
  } else {
    targetEmail = resolved.sender;
  }

  // Extract bare email address for Gmail compose URL fallback
  var emailMatch = targetEmail.match(/<([^>]+)>/);
  var bareTo = emailMatch ? emailMatch[1].trim() : targetEmail.trim();
  var reSubject = /^re:/i.test(subject) ? subject : ("Re: " + subject);

  var composeUrl = "https://mail.google.com/mail/?view=cm&fs=1" +
    "&to=" + encodeURIComponent(bareTo) +
    "&su=" + encodeURIComponent(reSubject) +
    "&body=" + encodeURIComponent(replyText);

  var draftId = "";
  var draftMessageId = "";
  var threadUrl = "";

  if (resolved.thread && resolved.message) {
    // Update existing draft in this thread if one exists, otherwise create a fresh threaded draft reply
    var threadId = resolved.thread.getId();
    threadUrl = "https://mail.google.com/mail/u/0/#all/" + encodeURIComponent(threadId);
    try {
      var existingDrafts = GmailApp.getDrafts();
      var updatedExisting = false;
      for (var d = 0; d < existingDrafts.length; d++) {
        var dm = existingDrafts[d].getMessage();
        if (dm && dm.getThread().getId() === threadId) {
          existingDrafts[d].update(bareTo, reSubject, replyText);
          draftId = existingDrafts[d].getId();
          draftMessageId = dm.getId();
          updatedExisting = true;
          break;
        }
      }
      if (!updatedExisting) {
        var created = resolved.message.createDraftReply(replyText);
        draftId = created.getId();
        draftMessageId = created.getMessage().getId();
      }
    } catch (eDraft) {
      Logger.log("Draft reply creation warning: " + eDraft);
    }
  }

  var gmailDraftUrl = draftMessageId
    ? ("https://mail.google.com/mail/u/0/#drafts?compose=" + encodeURIComponent(draftMessageId))
    : (threadUrl || composeUrl);

  return {
    ok: true,
    data: {
      row: rowNum,
      recipient: targetEmail,
      bareRecipient: bareTo,
      subject: reSubject,
      threadId: resolved.threadId || "",
      messageId: resolved.messageId || "",
      draftId: draftId,
      gmailUrl: threadUrl || gmailDraftUrl,
      gmailDraftUrl: gmailDraftUrl,
      composeUrl: composeUrl
    }
  };
}

// ── POST Action: mark_replied (Manual status update after sending in Gmail) ───

function bridgeHandleMarkReplied_(body, tz) {
  var rowNum = parseInt(body.row, 10);
  if (isNaN(rowNum) || rowNum < 2) {
    return { ok: false, error: "Valid `row` (>= 2) is required.", code: "BAD_REQUEST" };
  }

  var ss = bridgeGetSpreadsheet_();
  var sheet9 = ss.getSheetByName(bridgeGetLogSheetName_());
  if (!sheet9 || rowNum > sheet9.getLastRow()) {
    return { ok: false, error: "Row " + rowNum + " not found.", code: "NOT_FOUND" };
  }

  var repliedAt = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd HH:mm:ss");
  var currentRow = sheet9.getRange(rowNum, 9, 1, 5).getValues()[0];
  sheet9.getRange(rowNum, 9, 1, 5).setValues([[
    "Replied",
    body.messageId || currentRow[1] || "",
    body.threadId || currentRow[2] || "",
    "Replied",
    repliedAt
  ]]);
  sheet9.getRange(rowNum, 9).setBackground("#D9EAD3").setFontWeight("bold").setHorizontalAlignment("center");
  sheet9.getRange(rowNum, 12).setBackground("#D9EAD3").setFontWeight("bold").setHorizontalAlignment("center");
  SpreadsheetApp.flush();

  bridgeSafeRefreshSheet8_(ss);

  return {
    ok: true,
    data: {
      row: rowNum,
      replyStatus: "Replied",
      repliedAt: repliedAt,
      dashboard: bridgeBuildDashboardPayload_(ss, tz)
    }
  };
}

// ── POST Action: sync_now ─────────────────────────────────────────────────────

function bridgeHandleSyncNow_(body, tz) {
  var ss = bridgeGetSpreadsheet_();
  var scannedGmail = false;

  if (body && body.scanGmail === true && typeof processEmails === "function") {
    try {
      processEmails();
      scannedGmail = true;
    } catch (eScan) {
      Logger.log("Bridge sync_now processEmails warning: " + eScan);
    }
  } else {
    bridgeSafeRefreshSheet8_(ss);
  }

  return {
    ok: true,
    data: {
      scannedGmail: scannedGmail,
      syncedAt: new Date().toISOString(),
      dashboard: bridgeBuildDashboardPayload_(ss, tz)
    }
  };
}

function bridgeSafeRefreshSheet8_(ss) {
  try {
    if (typeof refreshDashboardOnly === "function") {
      refreshDashboardOnly();
      return;
    }
    if (typeof updateDashboard === "function") {
      updateDashboard(ss, {
        attempted: 0, success: 0, skipped: 0, failed: 0, quarantined: 0,
        fallbackCalls: 0, rateLimitEvents: 0,
        totalInputTokens: 0, totalOutputTokens: 0, totalTokens: 0,
        totalLatencyMs: 0, primarySuccesses: 0, fallbackSuccesses: 0
      }, 0);
    }
  } catch (eRefresh) {
    Logger.log("Bridge Sheet8 refresh fallback warning: " + eRefresh);
  }
}
