// ── Calendar Sync, Auto-Drafts, Urgent Alerts, Morning Briefing & 6 PM Summary ─

const CALENDAR_SHEET_NAME = "_CalendarEvents";
const CALENDAR_HEADERS = [
  "EventKey", "CalendarEventId", "ThreadId", "MessageId",
  "Sender", "Category", "Title", "EventDate", "UpdatedAt"
];
const SELF_SUBJECT_PREFIX = "[Mail AI]";
const CAL_MORNING_PREFIX = "Morning Brief:";
const CAL_EVENING_PREFIX = "6 PM Summary:";

function getNotificationEmail() {
  var email = "";
  try { email = Session.getActiveUser().getEmail(); } catch (e) {}
  if (!email) {
    try { email = Session.getEffectiveUser().getEmail(); } catch (e2) {}
  }
  return email;
}

function isSelfBriefingEmail(subject) {
  return /^\[Mail AI\]/i.test((subject || "").toString().trim());
}

function isSelfCalendarNotification(title) {
  var t = (title || "").toString().trim();
  return t.indexOf(CAL_MORNING_PREFIX) === 0 || t.indexOf(CAL_EVENING_PREFIX) === 0;
}

function escapeHtml(str) {
  return (str || "").toString()
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ── Create/Update Timed Google Calendar Notification Event (with Popup Alert) ─

function upsertCalendarNotificationEvent(prefix, fullTitle, description) {
  try {
    var cal = CalendarApp.getDefaultCalendar();
    var now = new Date();
    var start = new Date(now.getTime() + 5 * 60 * 1000); // 5-minute lead time so Calendar mobile/desktop push fires reliably
    var end = new Date(start.getTime() + 15 * 60 * 1000);

    var existingToday = cal.getEventsForDay(now);
    for (var i = 0; i < existingToday.length; i++) {
      var ev = existingToday[i];
      if ((ev.getTitle() || "").indexOf(prefix) === 0) {
        ev.setTitle(fullTitle);
        ev.setTime(start, end);
        ev.setDescription(description);
        ev.removeAllReminders();
        ev.addPopupReminder(0);
        Logger.log("Updated Google Calendar notification: " + fullTitle);
        return ev.getId();
      }
    }

    var created = cal.createEvent(fullTitle, start, end, {
      description: description
    });
    created.removeAllReminders();
    created.addPopupReminder(0);
    Logger.log("Created Google Calendar notification: " + fullTitle);
    return created.getId();
  } catch (eCalNotif) {
    Logger.log("Calendar notification event warning: " + eCalNotif);
    return null;
  }
}

// ── Hidden _CalendarEvents Tracking Sheet (enables smart rescheduling) ────────

function getOrCreateCalendarSheet(ss) {
  var sheet = ss.getSheetByName(CALENDAR_SHEET_NAME);
  if (sheet) return sheet;

  sheet = ss.insertSheet(CALENDAR_SHEET_NAME);
  var headerRange = sheet.getRange(1, 1, 1, CALENDAR_HEADERS.length);
  headerRange.setValues([CALENDAR_HEADERS]);
  headerRange.setFontWeight("bold");
  headerRange.setBackground("#E8EAED");
  sheet.hideSheet();
  Logger.log("_CalendarEvents sheet created.");
  return sheet;
}

function detectEventCategory(subject, summary, action) {
  var text = ((subject || "") + " " + (summary || "") + " " + (action || "")).toLowerCase();
  if (/\b(interview|screening call|technical round|hr round|recruiter call|panel round)\b/.test(text)) {
    return "interview";
  }
  if (/\b(exam|examination|midterm|final test|quiz|viva|assessment|coding test|coding challenge|hall ticket)\b/.test(text)) {
    return "exam";
  }
  if (/\b(assignment|submission|homework|lab report|project deadline|coursework)\b/.test(text)) {
    return "assignment";
  }
  if (/\b(bill|invoice|payment due|emi|credit card|electricity|recharge|renewal|fee due|tuition)\b/.test(text)) {
    return "bill";
  }
  return "event";
}

function getCategoryLabel(category) {
  switch (category) {
    case "interview":  return "Interview";
    case "exam":       return "Exam";
    case "assignment": return "Assignment";
    case "bill":       return "Bill/Payment";
    default:           return "Deadline";
  }
}

function getMorningCallout(category) {
  switch (category) {
    case "interview":  return "You have an interview today";
    case "exam":       return "You have an exam / assessment today";
    case "assignment": return "You have an assignment deadline today";
    case "bill":       return "You have a bill / payment due today";
    default:           return "You have an event / deadline today";
  }
}

function normalizeSenderKey(sender) {
  return (sender || "").toString().toLowerCase().replace(/[^a-z0-9]/g, "").substring(0, 40);
}

// ── Live Google Calendar Reader (pulls ALL real events, skipping self-briefs) ─

function fetchLiveCalendarEvents(startYmd, endYmd, timeZone) {
  var results = [];
  try {
    var cal = CalendarApp.getDefaultCalendar();
    var startDate = ymdToLocalDate(startYmd);
    var endDate = ymdToLocalDate(addDaysYmd(endYmd, 1));
    var events = cal.getEvents(startDate, endDate);

    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      var title = ev.getTitle() || "(Untitled Event)";
      if (isSelfCalendarNotification(title)) continue;

      var evStart = ev.getStartTime();
      var evEnd = ev.getEndTime();
      var evYmd = Utilities.formatDate(evStart, timeZone, "yyyy-MM-dd");
      if (evYmd < startYmd || evYmd > endYmd) continue;

      var desc = ev.getDescription() || "";
      var isAllDay = ev.isAllDayEvent();
      var timeLabel = isAllDay
        ? "All day"
        : (Utilities.formatDate(evStart, timeZone, "h:mm a") + " – " + Utilities.formatDate(evEnd, timeZone, "h:mm a"));
      var location = ev.getLocation() || "";
      var cat = detectEventCategory(title, desc, "");

      results.push({
        id: ev.getId(),
        date: evYmd,
        timeLabel: timeLabel,
        isAllDay: isAllDay,
        title: title,
        description: desc,
        location: location,
        category: cat,
        sender: "Google Calendar"
      });
    }
  } catch (eCalRead) {
    Logger.log("Live Calendar read warning: " + eCalRead);
  }
  return results;
}

// ── Auto-Add & Smart Reschedule/Update in Google Calendar ─────────────────────

function syncDeadlineToCalendar(ss, threadId, messageId, sender, subject, priority, summary, action, deadline, bodyText) {
  if (!deadline || !/^\d{4}-\d{2}-\d{2}$/.test(deadline.toString().trim())) {
    return null;
  }

  var timeZone = Session.getScriptTimeZone();
  var todayYmd = Utilities.formatDate(new Date(), timeZone, "yyyy-MM-dd");
  var dlYmd = deadline.toString().trim();

  if (dlYmd < todayYmd) {
    return null;
  }

  var cal = CalendarApp.getDefaultCalendar();
  var calSheet = getOrCreateCalendarSheet(ss);
  var category = detectEventCategory(subject, summary, action);
  var catLabel = getCategoryLabel(category);
  var senderKey = normalizeSenderKey(sender);
  var eventKey = senderKey + "|" + category;
  var eventTitle = "[" + catLabel + "] " + (subject || "Scheduled Event").substring(0, 120);
  var newDateObj = ymdToLocalDate(dlYmd);
  var nowStr = Utilities.formatDate(new Date(), timeZone, "yyyy-MM-dd HH:mm:ss");

  var rescheduleText = ((subject || "") + " " + (bodyText || "")).toLowerCase();
  var hasRescheduleSignal = /\b(reschedul|moved to|postponed|updated date|new date|changed to|shifted to|instead of|revised schedule|revised date)\b/.test(rescheduleText);

  var matchedRow = -1;
  var matchedData = null;

  var lastRow = calSheet.getLastRow();
  if (lastRow > 1) {
    var rows = calSheet.getRange(2, 1, lastRow - 1, CALENDAR_HEADERS.length).getValues();
    for (var i = rows.length - 1; i >= 0; i--) {
      var rKey = (rows[i][0] || "").toString().trim();
      var rThread = (rows[i][2] || "").toString().trim();
      var rCat = (rows[i][5] || "").toString().trim();
      var rDate = parseSheetDateToYmd(rows[i][7], timeZone);

      if (threadId && rThread === threadId) {
        matchedRow = i + 2;
        matchedData = {
          calEventId: (rows[i][1] || "").toString().trim(),
          oldDate: rDate,
          oldTitle: (rows[i][6] || "").toString().trim()
        };
        break;
      }

      if (rDate && rDate >= todayYmd && rKey === eventKey &&
          (category === "interview" || category === "exam" || category === "assignment")) {
        matchedRow = i + 2;
        matchedData = {
          calEventId: (rows[i][1] || "").toString().trim(),
          oldDate: rDate,
          oldTitle: (rows[i][6] || "").toString().trim()
        };
        break;
      }

      if (hasRescheduleSignal && rDate && rDate >= todayYmd && rCat === category &&
          (category === "interview" || category === "exam" || category === "assignment")) {
        matchedRow = i + 2;
        matchedData = {
          calEventId: (rows[i][1] || "").toString().trim(),
          oldDate: rDate,
          oldTitle: (rows[i][6] || "").toString().trim()
        };
        break;
      }
    }
  }

  var descLines = [
    "Priority: " + priority,
    "From: " + sender,
    "Summary: " + (summary || ""),
    "Action: " + (action || "No action required."),
    "Synced automatically by Mail AI"
  ];

  if (matchedRow !== -1 && matchedData && matchedData.calEventId) {
    try {
      var existingEv = cal.getEventById(matchedData.calEventId);
      if (existingEv) {
        if (matchedData.oldDate !== dlYmd) {
          existingEv.setAllDayDate(newDateObj);
          existingEv.setTitle(eventTitle);
          descLines.unshift("UPDATED: Rescheduled from " + formatPrettyDate(matchedData.oldDate) + " to " + formatPrettyDate(dlYmd));
          existingEv.setDescription(descLines.join("\n"));
          calSheet.getRange(matchedRow, 1, 1, CALENDAR_HEADERS.length).setValues([[
            eventKey, matchedData.calEventId, threadId || "", messageId || "",
            sender || "", category, eventTitle, dlYmd, nowStr
          ]]);
          SpreadsheetApp.flush();
          Logger.log("Calendar event UPDATED (" + matchedData.oldDate + " -> " + dlYmd + "): " + eventTitle);
          return {
            action: "updated",
            oldDate: matchedData.oldDate,
            newDate: dlYmd,
            category: category,
            title: eventTitle
          };
        } else {
          Logger.log("Calendar event already exists on " + dlYmd + ": " + eventTitle);
          return {
            action: "exists",
            newDate: dlYmd,
            category: category,
            title: eventTitle
          };
        }
      }
    } catch (eUpd) {
      Logger.log("Calendar update fallback (recreating event): " + eUpd);
    }
  }

  var newEv = cal.createAllDayEvent(eventTitle, newDateObj, {
    description: descLines.join("\n")
  });
  try {
    newEv.removeAllReminders();
    newEv.addPopupReminder(360); // 6 PM the evening before
  } catch (eRem) {}

  calSheet.appendRow([
    eventKey, newEv.getId(), threadId || "", messageId || "",
    sender || "", category, eventTitle, dlYmd, nowStr
  ]);
  SpreadsheetApp.flush();
  Logger.log("Calendar event CREATED on " + dlYmd + ": " + eventTitle);

  return {
    action: "created",
    newDate: dlYmd,
    category: category,
    title: eventTitle
  };
}

function backfillUpcomingDeadlinesToCalendar() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet || sheet.getLastRow() <= 1) return;

  var timeZone = Session.getScriptTimeZone();
  var todayYmd = Utilities.formatDate(new Date(), timeZone, "yyyy-MM-dd");
  var colCount = Math.min(EXPECTED_HEADERS.length, sheet.getLastColumn());
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, colCount).getValues();
  var synced = 0;

  for (var i = 0; i < rows.length; i++) {
    var dlYmd = parseSheetDateToYmd(rows[i][7], timeZone);
    if (!dlYmd || dlYmd < todayYmd) continue;

    var sender = (rows[i][1] || "").toString();
    var subject = (rows[i][2] || "").toString();
    var priority = normalizePriority((rows[i][3] || "").toString());
    var action = (rows[i][5] || "").toString();
    var summary = (rows[i][6] || "").toString();

    var res = syncDeadlineToCalendar(ss, "", "", sender, subject, priority, summary, action, dlYmd, "");
    if (res && res.action === "created") synced++;
  }
  Logger.log("Backfill complete. New Calendar events created: " + synced);
}

// ── Auto-Draft Replies with Gemini (for Reply Needed = Yes) ───────────────────

function isNoReplyAddress(rawFrom) {
  var f = (rawFrom || "").toString().toLowerCase();
  return /\b(no[-_.]?reply|donotreply|do[-_.]?not[-_.]?reply|mailer-daemon|notifications@|automated@|bounce)\b/.test(f);
}

function createAutoReplyDraftIfNeeded(thread, message, sender, rawFrom, subject, bodyInfo, aiData, replyNeeded) {
  if (replyNeeded !== "Yes") return false;
  if (bodyInfo && bodyInfo.isBulkPromo) return false;
  if (isNoReplyAddress(rawFrom)) {
    Logger.log("Skipping auto-draft (no-reply sender): " + subject);
    return false;
  }

  // Duplicate-draft guard: never create a second draft in the same thread
  try {
    var msgs = (thread || message.getThread()).getMessages();
    for (var d = 0; d < msgs.length; d++) {
      if (msgs[d].isDraft()) {
        Logger.log("Skipping auto-draft (draft already exists in thread): " + subject);
        return false;
      }
    }
  } catch (eChk) {}

  var draftBody = generateReplyDraft(
    sender, subject,
    bodyInfo ? bodyInfo.text : "",
    aiData.summary, aiData.action, aiData.deadline
  );

  if (!draftBody) {
    Logger.log("Auto-draft generation returned empty for: " + subject);
    return false;
  }

  try {
    message.createDraftReply(draftBody);
  } catch (eMsgDraft) {
    message.getThread().createDraftReply(draftBody);
  }
  Logger.log("Auto-draft reply created in Gmail for: " + subject);
  return true;
}

// ── Post-Write Hook called from processThread() ───────────────────────────────

function runPostWriteAutomations(ss, thread, message, emailDate, rawFrom, sender, subject, bodyInfo, aiData, finalPriority, replyNeeded) {
  var calResult = null;
  var draftCreated = false;
  var isSecurity = isSecurityAlertEmail(subject, bodyInfo ? bodyInfo.text : "");

  // 1. Auto-add or reschedule deadline in Google Calendar
  if (aiData.deadline && aiData.deadline !== "None") {
    try {
      calResult = syncDeadlineToCalendar(
        ss,
        thread ? thread.getId() : "",
        message ? message.getId() : "",
        sender, subject, finalPriority,
        aiData.summary, aiData.action, aiData.deadline,
        bodyInfo ? bodyInfo.text : ""
      );
    } catch (eCal) {
      Logger.log("Calendar sync warning (non-fatal): " + eCal);
    }
  }

  // 2. Auto-draft polite Gmail reply when Reply Needed = Yes
  if (replyNeeded === "Yes") {
    try {
      draftCreated = createAutoReplyDraftIfNeeded(
        thread, message, sender, rawFrom, subject, bodyInfo, aiData, replyNeeded
      );
    } catch (eDraft) {
      Logger.log("Auto-draft warning (non-fatal): " + eDraft);
    }
  }

  // 3. Instant Alert for recent (<48h) Urgent / Security emails, or any Calendar reschedule
  var ageHours = emailDate ? ((new Date().getTime() - emailDate.getTime()) / (3600 * 1000)) : 0;
  var isRecent = ageHours <= 48;
  var wasRescheduled = Boolean(calResult && calResult.action === "updated");

  if (wasRescheduled || (isRecent && (finalPriority === "Urgent" || isSecurity))) {
    try {
      sendInstantUrgentAlert(sender, subject, finalPriority, isSecurity, aiData, calResult, draftCreated, replyNeeded);
    } catch (eAlert) {
      Logger.log("Instant alert warning (non-fatal): " + eAlert);
    }
  }
}

// ── Instant Urgent / Security / Calendar-Update Alert ─────────────────────────

function sendInstantUrgentAlert(sender, subject, priority, isSecurity, aiData, calResult, draftCreated, replyNeeded) {
  var to = getNotificationEmail();
  if (!to) return;

  var tag = isSecurity ? "Security Alert"
    : (calResult && calResult.action === "updated") ? "Calendar Updated"
    : "Urgent Mail";

  var mailSubject = SELF_SUBJECT_PREFIX + " " + tag + ": " + (subject || "(No Subject)").substring(0, 90);

  var calLine = "";
  if (calResult && calResult.action === "updated") {
    calLine = "Calendar UPDATED: Moved from " + formatPrettyDate(calResult.oldDate) +
              " to " + formatPrettyDate(calResult.newDate) + ".";
  } else if (calResult && calResult.action === "created") {
    calLine = "Calendar Event Added: " + formatPrettyDate(calResult.newDate) + ".";
  }

  var draftLine = draftCreated
    ? "A polite Gmail Draft reply has been created in the thread—open Gmail to review and send."
    : (replyNeeded === "Yes" ? "Reply needed (no auto-draft created)." : "No reply needed.");

  var plain = [
    tag.toUpperCase(),
    "Priority: " + priority,
    "From: " + sender,
    "Subject: " + subject,
    "Summary: " + (aiData.summary || ""),
    "Action: " + (aiData.action || ""),
    aiData.deadline && aiData.deadline !== "None" ? ("Deadline: " + formatPrettyDate(aiData.deadline)) : "",
    calLine,
    draftLine
  ].filter(Boolean).join("\n");

  var badgeBg = isSecurity ? "#B06000" : (priority === "Urgent" ? "#C5221F" : "#1A73E8");
  var html =
    '<div style="font-family:Arial,sans-serif;max-width:600px;border:1px solid #dadce0;border-radius:8px;overflow:hidden;">' +
      '<div style="background:' + badgeBg + ';color:#fff;padding:14px 18px;font-size:16px;font-weight:bold;">' +
        escapeHtml(tag) + ' — ' + escapeHtml(priority) + ' Priority' +
      '</div>' +
      '<div style="padding:16px 18px;color:#202124;line-height:1.5;font-size:14px;">' +
        '<p style="margin:0 0 8px;"><strong>From:</strong> ' + escapeHtml(sender) + '</p>' +
        '<p style="margin:0 0 8px;"><strong>Subject:</strong> ' + escapeHtml(subject) + '</p>' +
        '<p style="margin:0 0 8px;"><strong>Summary:</strong> ' + escapeHtml(aiData.summary || "") + '</p>' +
        '<p style="margin:0 0 8px;"><strong>Action:</strong> ' + escapeHtml(aiData.action || "") + '</p>' +
        (aiData.deadline && aiData.deadline !== "None"
          ? '<p style="margin:0 0 8px;"><strong>Deadline:</strong> ' + escapeHtml(formatPrettyDate(aiData.deadline)) + '</p>' : '') +
        (calLine
          ? '<div style="margin:12px 0;padding:10px 12px;background:#e8f0fe;border-left:4px solid #1a73e8;color:#174ea6;"><strong>' + escapeHtml(calLine) + '</strong></div>' : '') +
        (draftCreated
          ? '<div style="margin:12px 0;padding:10px 12px;background:#e6f4ea;border-left:4px solid #137333;color:#137333;"><strong>Gmail Draft Ready:</strong> Open the email thread to review and click Send.</div>' : '') +
      '</div>' +
    '</div>';

  GmailApp.sendEmail(to, mailSubject, plain, { htmlBody: html });
  sendOptionalWebhook(mailSubject + "\n" + plain);
  Logger.log("Instant alert sent: " + mailSubject);
}

// ── Daily 8 AM Morning Briefing (Google Calendar Popup Notification + Gmail) ──

function sendMorningBriefing() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var to = getNotificationEmail();

  var timeZone = Session.getScriptTimeZone();
  var now = new Date();
  var todayYmd = Utilities.formatDate(now, timeZone, "yyyy-MM-dd");
  var next3Ymd = addDaysYmd(todayYmd, 3);
  var yesterdayYmd = addDaysYmd(todayYmd, -1);
  var prettyToday = formatPrettyDate(todayYmd);

  var todayEvents = [];
  var upcomingEvents = [];
  var seenEventKeys = {};

  var liveCalEvents = fetchLiveCalendarEvents(todayYmd, next3Ymd, timeZone);
  for (var lc = 0; lc < liveCalEvents.length; lc++) {
    var lev = liveCalEvents[lc];
    var lKey = lev.date + "|" + lev.title.toLowerCase().trim();
    seenEventKeys[lKey] = true;
    if (lev.date === todayYmd) todayEvents.push(lev);
    else upcomingEvents.push(lev);
  }

  var urgentOrReply = [];
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (sheet && sheet.getLastRow() > 1) {
    var colCount = Math.min(EXPECTED_HEADERS.length, sheet.getLastColumn());
    var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, colCount).getValues();

    for (var i = 0; i < rows.length; i++) {
      var mailYmd = parseSheetDateToYmd(rows[i][0], timeZone);
      var sender = (rows[i][1] || "").toString();
      var subject = (rows[i][2] || "").toString();
      var pri = normalizePriority((rows[i][3] || "").toString());
      var action = (rows[i][5] || "").toString();
      var summary = (rows[i][6] || "").toString();
      var dlYmd = parseSheetDateToYmd(rows[i][7], timeZone);
      var replyCol = colCount >= 9 ? (rows[i][8] || "").toString().trim() : "";
      var needsReply = inferReplyNeeded(subject, action, replyCol) === "Yes";

      if (dlYmd && dlYmd >= todayYmd && dlYmd <= next3Ymd) {
        var cat = detectEventCategory(subject, summary, action);
        var title = "[" + getCategoryLabel(cat) + "] " + subject;
        var dKey = dlYmd + "|" + title.toLowerCase().trim();
        if (!seenEventKeys[dKey]) {
          seenEventKeys[dKey] = true;
          var itemObj = { category: cat, title: title, sender: sender, date: dlYmd, timeLabel: "All day", location: "" };
          if (dlYmd === todayYmd) todayEvents.push(itemObj);
          else upcomingEvents.push(itemObj);
        }
      }

      if (mailYmd && mailYmd >= yesterdayYmd && (pri === "Urgent" || needsReply || (pri === "High" && isSecurityAlertEmail(subject, summary)))) {
        urgentOrReply.push({
          sender: sender, subject: subject, priority: pri,
          summary: summary, action: action, needsReply: needsReply, deadline: dlYmd
        });
      }
    }
  }

  var headline = todayEvents.length > 0
    ? (getMorningCallout(todayEvents[0].category) + (todayEvents.length > 1 ? " (+" + (todayEvents.length - 1) + " more)" : ""))
    : (urgentOrReply.length > 0
        ? (urgentOrReply.length + " priority mail(s) need attention")
        : "All clear today (" + prettyToday + ")");

  var calTitle = CAL_MORNING_PREFIX + " " + headline;
  var mailSubject = SELF_SUBJECT_PREFIX + " " + calTitle;

  var htmlParts = [];
  var plainParts = ["MORNING BRIEFING — " + prettyToday, ""];

  htmlParts.push(
    '<div style="font-family:Arial,sans-serif;max-width:640px;border:1px solid #dadce0;border-radius:8px;overflow:hidden;">' +
      '<div style="background:#1a73e8;color:#fff;padding:16px 20px;">' +
        '<div style="font-size:18px;font-weight:bold;">Good Morning — ' + escapeHtml(prettyToday) + '</div>' +
        '<div style="font-size:12px;opacity:0.9;margin-top:4px;">Your Google Calendar events, interviews, exams &amp; priority mail</div>' +
      '</div>' +
      '<div style="padding:18px 20px;color:#202124;font-size:14px;line-height:1.5;">'
  );

  if (todayEvents.length > 0) {
    htmlParts.push('<h3 style="margin:0 0 10px;color:#c5221f;">Your Google Calendar Today (' + todayEvents.length + ')</h3>');
    plainParts.push("HAPPENING TODAY (" + todayEvents.length + "):");
    for (var t = 0; t < todayEvents.length; t++) {
      var ev = todayEvents[t];
      var callout = getMorningCallout(ev.category);
      htmlParts.push(
        '<div style="margin:0 0 10px;padding:12px 14px;background:#fce8e6;border-left:4px solid #c5221f;border-radius:4px;">' +
          '<div style="font-weight:bold;color:#c5221f;font-size:15px;">' + escapeHtml(callout) + '!</div>' +
          '<div style="margin-top:4px;"><strong>' + escapeHtml(ev.title) + '</strong></div>' +
          '<div style="color:#5f6368;font-size:12px;">Time: ' + escapeHtml(ev.timeLabel || "All day") +
            (ev.location ? ' • Location: ' + escapeHtml(ev.location) : '') + '</div>' +
        '</div>'
      );
      plainParts.push("- " + callout + ": " + ev.title + " (" + (ev.timeLabel || "All day") + ")");
    }
  } else {
    htmlParts.push('<p style="margin:0 0 14px;padding:10px 12px;background:#e6f4ea;color:#137333;border-radius:4px;">No events, interviews, or exams on your Google Calendar today.</p>');
    plainParts.push("No events, interviews, or exams on your Google Calendar today.");
  }

  if (upcomingEvents.length > 0) {
    upcomingEvents.sort(function(a, b) { return a.date.localeCompare(b.date); });
    htmlParts.push('<h3 style="margin:18px 0 8px;color:#174ea6;">Coming Up on Your Calendar (Next 3 Days)</h3><ul style="margin:0;padding-left:18px;">');
    plainParts.push("", "COMING UP (NEXT 3 DAYS):");
    for (var u = 0; u < upcomingEvents.length; u++) {
      var ue = upcomingEvents[u];
      htmlParts.push('<li style="margin-bottom:6px;"><strong>' + escapeHtml(formatPrettyDate(ue.date)) + ' (' + escapeHtml(ue.timeLabel || "All day") + '):</strong> ' + escapeHtml(ue.title) + '</li>');
      plainParts.push("- " + formatPrettyDate(ue.date) + " (" + (ue.timeLabel || "All day") + "): " + ue.title);
    }
    htmlParts.push('</ul>');
  }

  if (urgentOrReply.length > 0) {
    htmlParts.push('<h3 style="margin:18px 0 8px;color:#b06000;">Priority Mails Needing Attention (' + urgentOrReply.length + ')</h3>');
    plainParts.push("", "PRIORITY MAILS NEEDING ATTENTION (" + urgentOrReply.length + "):");
    for (var r = 0; r < Math.min(urgentOrReply.length, 10); r++) {
      var item = urgentOrReply[r];
      htmlParts.push(
        '<div style="margin-bottom:8px;padding:10px 12px;background:#fef7e0;border-left:4px solid #f9ab00;border-radius:4px;">' +
          '<div><strong>[' + escapeHtml(item.priority) + ']</strong> ' + escapeHtml(item.subject) +
          (item.needsReply ? ' <span style="background:#cfe2f3;color:#174ea6;padding:2px 6px;border-radius:3px;font-size:11px;font-weight:bold;">Reply Needed</span>' : '') + '</div>' +
          '<div style="font-size:12px;color:#5f6368;margin-top:2px;">From: ' + escapeHtml(item.sender) + '</div>' +
          '<div style="font-size:13px;margin-top:4px;">' + escapeHtml(item.action || item.summary) + '</div>' +
        '</div>'
      );
      plainParts.push("- [" + item.priority + "] " + item.subject + " (" + item.sender + ")" + (item.needsReply ? " [Reply Needed]" : ""));
    }
  }

  htmlParts.push('</div></div>');

  var plainBody = plainParts.join("\n");

  upsertCalendarNotificationEvent(CAL_MORNING_PREFIX, calTitle, plainBody);

  try {
    if (to) GmailApp.sendEmail(to, mailSubject, plainBody, { htmlBody: htmlParts.join("") });
  } catch (eMail) {
    Logger.log("Morning briefing email warning: " + eMail);
  }
  sendOptionalWebhook(mailSubject + "\n" + plainBody);
  Logger.log("Morning briefing posted to Google Calendar & Gmail: " + calTitle);
}

// ── Daily 6 PM Evening Summary (Google Calendar Popup Notification + Gmail) ───

function sendEveningSummary() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var to = getNotificationEmail();

  var timeZone = Session.getScriptTimeZone();
  var now = new Date();
  var todayYmd = Utilities.formatDate(now, timeZone, "yyyy-MM-dd");
  var yesterdayYmd = addDaysYmd(todayYmd, -1);
  var tomorrowYmd = addDaysYmd(todayYmd, 1);
  var prettyYesterday = formatPrettyDate(yesterdayYmd);
  var prettyToday = formatPrettyDate(todayYmd);
  var prettyTomorrow = formatPrettyDate(tomorrowYmd);

  var calTodayAndTomorrow = fetchLiveCalendarEvents(todayYmd, tomorrowYmd, timeZone);
  var calToday = [];
  var calTomorrow = [];
  for (var ce = 0; ce < calTodayAndTomorrow.length; ce++) {
    if (calTodayAndTomorrow[ce].date === todayYmd) calToday.push(calTodayAndTomorrow[ce]);
    else if (calTodayAndTomorrow[ce].date === tomorrowYmd) calTomorrow.push(calTodayAndTomorrow[ce]);
  }

  var yestAll = [];
  var yestImportant = [];
  var yestReply = [];
  var yestSkipView = [];

  var todayTotal = 0;
  var todayImportantCount = 0;
  var todayReplyCount = 0;

  var sheet = ss.getSheetByName(SHEET_NAME);
  if (sheet && sheet.getLastRow() > 1) {
    var colCount = Math.min(EXPECTED_HEADERS.length, sheet.getLastColumn());
    var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, colCount).getValues();

    for (var i = 0; i < rows.length; i++) {
      var mailYmd = parseSheetDateToYmd(rows[i][0], timeZone);
      if (!mailYmd) continue;

      var sender = (rows[i][1] || "").toString();
      var subject = (rows[i][2] || "").toString();
      var pri = normalizePriority((rows[i][3] || "").toString());
      var action = (rows[i][5] || "").toString();
      var summary = (rows[i][6] || "").toString();
      var dlYmd = parseSheetDateToYmd(rows[i][7], timeZone);
      var replyCol = colCount >= 9 ? (rows[i][8] || "").toString().trim() : "";
      var needsReply = inferReplyNeeded(subject, action, replyCol) === "Yes";

      if (mailYmd === yesterdayYmd) {
        var rec = {
          sender: sender, subject: subject, priority: pri,
          summary: summary, action: action, deadline: dlYmd, needsReply: needsReply
        };
        yestAll.push(rec);
        if (pri === "Urgent" || pri === "High") yestImportant.push(rec);
        if (needsReply) yestReply.push(rec);
        if (pri === "Low" && !needsReply) yestSkipView.push(rec);
      } else if (mailYmd === todayYmd) {
        todayTotal++;
        if (pri === "Urgent" || pri === "High") todayImportantCount++;
        if (needsReply) todayReplyCount++;
      }
    }
  }

  var yestOtpSkipped = 0;
  var todayOtpSkipped = 0;
  var systemSheet = ss.getSheetByName(SYSTEM_SHEET_NAME);
  if (systemSheet && systemSheet.getLastRow() > 1) {
    var sysRows = systemSheet.getRange(2, 1, systemSheet.getLastRow() - 1, 3).getValues();
    for (var s = 0; s < sysRows.length; s++) {
      if ((sysRows[s][2] || "").toString().trim() !== "SKIPPED_OTP") continue;
      var pYmd = parseSheetDateToYmd(sysRows[s][1], timeZone);
      if (pYmd === yesterdayYmd) yestOtpSkipped++;
      else if (pYmd === todayYmd) todayOtpSkipped++;
    }
  }

  var calTitle = CAL_EVENING_PREFIX + " " + yestAll.length + " mails yesterday (" +
    yestImportant.length + " important, " + yestReply.length + " replies)";
  var mailSubject = SELF_SUBJECT_PREFIX + " " + calTitle;

  var plain = [
    "6 PM EVENING SUMMARY — CALENDAR + YESTERDAY'S MAIL RECAP (" + prettyYesterday + ")",
    "Total Mails Got Yesterday: " + yestAll.length + (yestOtpSkipped > 0 ? " (+" + yestOtpSkipped + " OTPs filtered out)" : ""),
    "Important Mails: " + yestImportant.length,
    "Need to Reply: " + yestReply.length,
    "Don't Need to See (Low/Promo): " + yestSkipView.length,
    ""
  ];

  var html = [];
  html.push(
    '<div style="font-family:Arial,sans-serif;max-width:650px;border:1px solid #dadce0;border-radius:8px;overflow:hidden;">' +
      '<div style="background:#174ea6;color:#fff;padding:16px 20px;">' +
        '<div style="font-size:18px;font-weight:bold;">6 PM Evening Summary</div>' +
        '<div style="font-size:12px;opacity:0.9;margin-top:4px;">Your Google Calendar (Today &amp; Tomorrow) + Full Mail Recap for ' + escapeHtml(prettyYesterday) + '</div>' +
      '</div>' +
      '<div style="padding:18px 20px;color:#202124;font-size:14px;line-height:1.5;">' +
        '<table style="width:100%;border-collapse:collapse;margin-bottom:16px;text-align:center;">' +
          '<tr>' +
            '<td style="padding:10px;background:#f8fafd;border:1px solid #dadce0;"><div style="font-size:20px;font-weight:bold;">' + yestAll.length + '</div><div style="font-size:11px;color:#5f6368;">Total Yesterday</div></td>' +
            '<td style="padding:10px;background:#fce8e6;border:1px solid #dadce0;"><div style="font-size:20px;font-weight:bold;color:#c5221f;">' + yestImportant.length + '</div><div style="font-size:11px;color:#5f6368;">Important</div></td>' +
            '<td style="padding:10px;background:#e8f0fe;border:1px solid #dadce0;"><div style="font-size:20px;font-weight:bold;color:#1967d2;">' + yestReply.length + '</div><div style="font-size:11px;color:#5f6368;">Need Reply</div></td>' +
            '<td style="padding:10px;background:#e6f4ea;border:1px solid #dadce0;"><div style="font-size:20px;font-weight:bold;color:#137333;">' + (yestSkipView.length + yestOtpSkipped) + '</div><div style="font-size:11px;color:#5f6368;">Safe to Ignore</div></td>' +
          '</tr>' +
        '</table>'
  );

  html.push('<h3 style="margin:12px 0 8px;color:#4a148c;">Google Calendar: Tomorrow (' + escapeHtml(prettyTomorrow) + ') &amp; Today</h3>');
  plain.push("GOOGLE CALENDAR (TOMORROW & TODAY):");
  if (calTomorrow.length === 0 && calToday.length === 0) {
    html.push('<p style="color:#5f6368;margin:0 0 12px;">No Google Calendar events scheduled for today or tomorrow.</p>');
    plain.push("- No events scheduled for today or tomorrow.");
  } else {
    if (calTomorrow.length > 0) {
      html.push('<div style="margin-bottom:8px;padding:10px 12px;background:#f3e8fd;border-left:4px solid #7627bb;border-radius:4px;"><strong>Tomorrow (' + escapeHtml(prettyTomorrow) + '):</strong><ul style="margin:6px 0 0;padding-left:18px;">');
      for (var ct = 0; ct < calTomorrow.length; ct++) {
        html.push('<li><strong>' + escapeHtml(calTomorrow[ct].title) + '</strong> (' + escapeHtml(calTomorrow[ct].timeLabel) + ')</li>');
        plain.push("- Tomorrow: " + calTomorrow[ct].title + " (" + calTomorrow[ct].timeLabel + ")");
      }
      html.push('</ul></div>');
    }
    if (calToday.length > 0) {
      html.push('<div style="margin-bottom:8px;padding:10px 12px;background:#f8f9fa;border-left:4px solid #5f6368;border-radius:4px;"><strong>Today (' + escapeHtml(prettyToday) + '):</strong><ul style="margin:6px 0 0;padding-left:18px;">');
      for (var cd = 0; cd < calToday.length; cd++) {
        html.push('<li>' + escapeHtml(calToday[cd].title) + ' (' + escapeHtml(calToday[cd].timeLabel) + ')</li>');
        plain.push("- Today: " + calToday[cd].title + " (" + calToday[cd].timeLabel + ")");
      }
      html.push('</ul></div>');
    }
  }

  html.push('<h3 style="margin:16px 0 8px;color:#c5221f;">1. Important Mails Yesterday (' + yestImportant.length + ')</h3>');
  plain.push("", "1. IMPORTANT MAILS YESTERDAY (" + yestImportant.length + "):");
  if (yestImportant.length === 0) {
    html.push('<p style="color:#5f6368;margin:0 0 12px;">No urgent or high-priority emails yesterday.</p>');
    plain.push("- None");
  } else {
    for (var im = 0; im < yestImportant.length; im++) {
      var m1 = yestImportant[im];
      html.push(
        '<div style="margin-bottom:8px;padding:10px 12px;background:#fce8e6;border-left:4px solid #c5221f;border-radius:4px;">' +
          '<div><strong>[' + escapeHtml(m1.priority) + ']</strong> ' + escapeHtml(m1.subject) + '</div>' +
          '<div style="font-size:12px;color:#5f6368;">From: ' + escapeHtml(m1.sender) + (m1.deadline ? ' • Deadline: ' + escapeHtml(formatPrettyDate(m1.deadline)) : '') + '</div>' +
          '<div style="font-size:13px;margin-top:3px;">' + escapeHtml(m1.summary) + '</div>' +
        '</div>'
      );
      plain.push("- [" + m1.priority + "] " + m1.subject + " (" + m1.sender + "): " + m1.summary);
    }
  }

  html.push('<h3 style="margin:16px 0 8px;color:#1967d2;">2. Mails You Need to Reply To (' + yestReply.length + ')</h3>');
  plain.push("", "2. MAILS YOU NEED TO REPLY TO (" + yestReply.length + "):");
  if (yestReply.length === 0) {
    html.push('<p style="color:#5f6368;margin:0 0 12px;">No emails from yesterday need a reply.</p>');
    plain.push("- None");
  } else {
    for (var rp = 0; rp < yestReply.length; rp++) {
      var m2 = yestReply[rp];
      html.push(
        '<div style="margin-bottom:8px;padding:10px 12px;background:#e8f0fe;border-left:4px solid #1967d2;border-radius:4px;">' +
          '<div><strong>' + escapeHtml(m2.subject) + '</strong></div>' +
          '<div style="font-size:12px;color:#5f6368;">From: ' + escapeHtml(m2.sender) + '</div>' +
          '<div style="font-size:13px;margin-top:3px;">Action: ' + escapeHtml(m2.action) + ' <em>(Check Gmail Drafts for an auto-drafted reply)</em></div>' +
        '</div>'
      );
      plain.push("- " + m2.subject + " (" + m2.sender + ") — " + m2.action);
    }
  }

  html.push('<h3 style="margin:16px 0 8px;color:#137333;">3. Mails You Don\'t Need to See (' + yestSkipView.length + ' routine/promo' + (yestOtpSkipped > 0 ? ' + ' + yestOtpSkipped + ' OTPs filtered' : '') + ')</h3>');
  plain.push("", "3. MAILS YOU DON'T NEED TO SEE (" + yestSkipView.length + " routine/promo, " + yestOtpSkipped + " OTPs filtered):");
  if (yestSkipView.length === 0) {
    html.push('<p style="color:#5f6368;margin:0 0 12px;">No low-priority / promotional emails logged yesterday.</p>');
    plain.push("- None");
  } else {
    html.push('<ul style="margin:0 0 12px;padding-left:18px;color:#5f6368;font-size:13px;">');
    for (var sk = 0; sk < Math.min(yestSkipView.length, 15); sk++) {
      var m3 = yestSkipView[sk];
      html.push('<li><strong>' + escapeHtml(m3.sender) + ':</strong> ' + escapeHtml(m3.subject) + '</li>');
      plain.push("- " + m3.sender + ": " + m3.subject);
    }
    if (yestSkipView.length > 15) {
      html.push('<li><em>...and ' + (yestSkipView.length - 15) + ' more low-priority emails.</em></li>');
    }
    html.push('</ul>');
  }

  html.push(
    '<div style="margin-top:16px;padding:10px 12px;background:#f8f9fa;border:1px solid #dadce0;border-radius:4px;font-size:12px;color:#5f6368;">' +
      '<strong>Today so far (' + escapeHtml(prettyToday) + '):</strong> ' +
      todayTotal + ' mails processed • ' + todayImportantCount + ' important • ' +
      todayReplyCount + ' need reply' + (todayOtpSkipped > 0 ? ' • ' + todayOtpSkipped + ' OTPs skipped' : '') +
    '</div>'
  );
  html.push('</div></div>');

  plain.push("", "TODAY SO FAR (" + prettyToday + "): " + todayTotal + " mails processed, " +
    todayImportantCount + " important, " + todayReplyCount + " need reply" +
    (todayOtpSkipped > 0 ? ", " + todayOtpSkipped + " OTPs skipped" : ""));

  var plainBody = plain.join("\n");

  upsertCalendarNotificationEvent(CAL_EVENING_PREFIX, calTitle, plainBody);

  try {
    if (to) GmailApp.sendEmail(to, mailSubject, plainBody, { htmlBody: html.join("") });
  } catch (eMail) {
    Logger.log("Evening summary email warning: " + eMail);
  }
  sendOptionalWebhook(mailSubject + "\n" + plainBody);
  Logger.log("6 PM evening summary posted to Google Calendar & Gmail: " + calTitle);
}

// ── Optional Telegram / Discord / Slack Webhook Mirror ────────────────────────

function sendOptionalWebhook(messageText) {
  try {
    var props = PropertiesService.getScriptProperties();
    var tgToken = props.getProperty("TELEGRAM_BOT_TOKEN");
    var tgChatId = props.getProperty("TELEGRAM_CHAT_ID");
    if (tgToken && tgChatId) {
      UrlFetchApp.fetch("https://api.telegram.org/bot" + tgToken + "/sendMessage", {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({
          chat_id: tgChatId,
          text: messageText.substring(0, 3900)
        }),
        muteHttpExceptions: true
      });
    }

    var webhookUrl = props.getProperty("ALERT_WEBHOOK_URL");
    if (webhookUrl) {
      var body = webhookUrl.indexOf("discord.com") !== -1
        ? { content: messageText.substring(0, 1900) }
        : { text: messageText.substring(0, 3000) };
      UrlFetchApp.fetch(webhookUrl, {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify(body),
        muteHttpExceptions: true
      });
    }
  } catch (e) {
    Logger.log("Optional webhook error (non-fatal): " + e);
  }
}