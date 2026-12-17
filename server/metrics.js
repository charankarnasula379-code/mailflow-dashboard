/**
 * server/metrics.js
 * -----------------------------------------------------------------------------
 * Strict timezone-aware date filtering and dashboard analytics reconciliation.
 *
 * Guarantees:
 *  - "Received today" includes ONLY emails received during the current calendar
 *    day (00:00:00 .. now) in the configured timezone, strictly excluding
 *    yesterday AND any future-dated emails.
 *  - Computes Mon–Sun Weekly Activity (This Week & Last Week) and Monthly
 *    Overview with real month-over-month deltas and reply rates.
 */

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatYmdInTimeZone(date, tz) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  const map = {};
  for (const p of parts) map[p.type] = p.value;
  return `${map.year}-${map.month}-${map.day}`;
}

export function formatTodayLabel(date, tz) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    month: "short",
    day: "numeric"
  }).format(date);
}

function pad2(n) {
  return n < 10 ? `0${n}` : `${n}`;
}

export function addDaysYmd(ymd, deltaDays) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function getMondayYmd(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=Sun..6=Sat
  const offset = dow === 0 ? -6 : 1 - dow;
  return addDaysYmd(ymd, offset);
}

export function formatMonthLabel(monthKey) {
  const [y, m] = String(monthKey || "").split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return monthKey || "";
  return `${MONTH_SHORT[m - 1]} ${y}`;
}

export function prevMonthKey(monthKey) {
  const [y, m] = String(monthKey).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 2, 1));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}`;
}

/**
 * Returns true ONLY if the email was received during the current calendar day
 * in `tz`, strictly excluding yesterday AND future-dated emails.
 */
export function isEmailReceivedToday(email, tz, now = new Date()) {
  if (!email) return false;
  const nowMs = now.getTime();
  const todayYmd = formatYmdInTimeZone(now, tz);

  // If we have an exact ISO timestamp, enforce BOTH exact calendar day in `tz` AND <= nowMs (no future timestamps)
  if (email.dateIso) {
    const parsed = new Date(email.dateIso);
    if (!Number.isNaN(parsed.getTime())) {
      if (parsed.getTime() > nowMs) return false; // Exclude future-dated email
      const emailYmd = formatYmdInTimeZone(parsed, tz);
      return emailYmd === todayYmd;
    }
  }

  // Fallback when only local date string (`YYYY-MM-DD HH:mm`) is present
  const rawDate = String(email.date || "").trim();
  const ymd = email.dateYmd || rawDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  if (ymd !== todayYmd) return false; // Excludes yesterday & future dates

  // If HH:mm is present, also exclude future time later on today's calendar day
  const hmMatch = rawDate.match(/\b(\d{2}):(\d{2})/);
  if (hmMatch) {
    const nowParts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).formatToParts(now);
    const pm = {};
    for (const p of nowParts) pm[p.type] = p.value;
    const nowMins = Number(pm.hour) * 60 + Number(pm.minute);
    const emailMins = Number(hmMatch[1]) * 60 + Number(hmMatch[2]);
    if (emailMins > nowMins) return false;
  }

  return true;
}

function pctDelta(current, previous) {
  if (!previous || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

function buildWeekFromEmails(emails, mondayYmd, tz, now) {
  const nowMs = now.getTime();
  const todayYmd = formatYmdInTimeZone(now, tz);

  const days = [];
  const byYmd = new Map();
  for (let i = 0; i < 7; i++) {
    const ymd = addDaysYmd(mondayYmd, i);
    const item = { day: DAY_NAMES[i], ymd, received: 0, replied: 0 };
    days.push(item);
    byYmd.set(ymd, item);
  }

  for (const em of emails) {
    // Exclude future-dated emails
    if (em.dateIso) {
      const t = new Date(em.dateIso).getTime();
      if (!Number.isNaN(t) && t > nowMs) continue;
    }
    const ymd = em.dateIso
      ? formatYmdInTimeZone(new Date(em.dateIso), tz)
      : em.dateYmd;
    if (!ymd || ymd > todayYmd) continue;

    if (byYmd.has(ymd)) {
      byYmd.get(ymd).received++;
    }
    if (em.replyStatus === "Replied") {
      const repYmd = em.repliedAtYmd || ymd;
      if (repYmd && repYmd <= todayYmd && byYmd.has(repYmd)) {
        byYmd.get(repYmd).replied++;
      }
    }
  }

  const totalReceived = days.reduce((s, d) => s + d.received, 0);
  const totalReplied = days.reduce((s, d) => s + d.replied, 0);
  return { mondayYmd, days, totalReceived, totalReplied };
}

export function enrichDashboardMetrics(bridgeData, tz, now = new Date()) {
  const emails = Array.isArray(bridgeData?.emails) ? bridgeData.emails : [];
  const todayYmd = formatYmdInTimeZone(now, tz);
  const todayLabel = formatTodayLabel(now, tz);
  const currentMonthKey = todayYmd.slice(0, 7);
  const thisWeekMon = getMondayYmd(todayYmd);
  const lastWeekMon = addDaysYmd(thisWeekMon, -7);

  // Filter strictly current-day received emails from Sheet9
  const sheetReceivedToday = emails.filter((em) => isEmailReceivedToday(em, tz, now)).length;
  const gmailLive = bridgeData?.gmailLive || null;

  // Prefer live Gmail count when bridge computed it directly from GmailApp; otherwise strict Sheet9 count
  const receivedToday =
    gmailLive && typeof gmailLive.receivedToday === "number"
      ? gmailLive.receivedToday
      : sheetReceivedToday;

  // Priority breakdown & pending replies directly from Sheet9
  const priorityBreakdown = { Urgent: 0, High: 0, Medium: 0, Low: 0 };
  let pendingReplies = 0;
  let repliedTotal = 0;
  let upcomingDeadlines = 0;

  for (const em of emails) {
    if (priorityBreakdown[em.priority] !== undefined) priorityBreakdown[em.priority]++;
    if (em.replyStatus === "Pending") pendingReplies++;
    if (em.replyStatus === "Replied") repliedTotal++;
    if (em.deadline && em.deadline !== "None" && em.deadline >= todayYmd) upcomingDeadlines++;
  }

  // Weekly activity: use live Gmail Mon-Sun counts if available, else compute from Sheet9
  const thisWeekSheet = buildWeekFromEmails(emails, thisWeekMon, tz, now);
  const lastWeekSheet = buildWeekFromEmails(emails, lastWeekMon, tz, now);

  const weekly = {
    thisWeek:
      gmailLive?.weekly?.thisWeek?.days?.length === 7
        ? gmailLive.weekly.thisWeek
        : thisWeekSheet,
    lastWeek:
      gmailLive?.weekly?.lastWeek?.days?.length === 7
        ? gmailLive.weekly.lastWeek
        : lastWeekSheet
  };

  // Monthly statistics across all months present in Sheet9 + current month
  const monthBuckets = new Map();
  const ensureMonth = (mk) => {
    if (!monthBuckets.has(mk)) {
      monthBuckets.set(mk, {
        monthKey: mk,
        label: formatMonthLabel(mk),
        received: 0,
        replied: 0,
        pendingReply: 0,
        important: 0,
        deadlines: 0,
        priorityBreakdown: { Urgent: 0, High: 0, Medium: 0, Low: 0 }
      });
    }
    return monthBuckets.get(mk);
  };

  ensureMonth(currentMonthKey);

  for (const em of emails) {
    const mk = String(em.dateYmd || "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mk)) continue;
    // Exclude future months
    if (mk > currentMonthKey) continue;

    const bucket = ensureMonth(mk);
    bucket.received++;
    if (em.replyStatus === "Replied") bucket.replied++;
    if (em.replyStatus === "Pending") bucket.pendingReply++;
    if (em.priority === "Urgent" || em.priority === "High") bucket.important++;
    if (em.deadline && em.deadline !== "None") bucket.deadlines++;
    if (bucket.priorityBreakdown[em.priority] !== undefined) {
      bucket.priorityBreakdown[em.priority]++;
    }
  }

  // Overlay live Gmail MTD counts onto the current month when greater (captures real Gmail volume even before Sheet9 syncs everything)
  if (gmailLive?.monthlyLive && gmailLive.monthlyLive.monthKey === currentMonthKey) {
    const cur = ensureMonth(currentMonthKey);
    const liveRec = gmailLive.monthlyLive.receivedMtd || 0;
    const liveRep = gmailLive.monthlyLive.repliedMtd || 0;
    if (liveRec > cur.received) cur.received = liveRec;
    if (liveRep > cur.replied) cur.replied = liveRep;

    const prevKey = gmailLive.monthlyLive.prevMonthKey;
    if (prevKey && ((gmailLive.monthlyLive.prevReceived || 0) > 0 || (gmailLive.monthlyLive.prevReplied || 0) > 0)) {
      const prev = ensureMonth(prevKey);
      if ((gmailLive.monthlyLive.prevReceived || 0) > prev.received) {
        prev.received = gmailLive.monthlyLive.prevReceived;
      }
      if ((gmailLive.monthlyLive.prevReplied || 0) > prev.replied) {
        prev.replied = gmailLive.monthlyLive.prevReplied;
      }
    }
  }

  const sortedMonthKeys = Array.from(monthBuckets.keys()).sort((a, b) => (a < b ? 1 : -1));
  const months = sortedMonthKeys.map((mk) => {
    const b = monthBuckets.get(mk);
    const prev = monthBuckets.get(prevMonthKey(mk));
    const replyDenominator = b.replied + b.pendingReply;
    const replyRatePct =
      replyDenominator > 0
        ? Math.round((b.replied / replyDenominator) * 100)
        : b.received > 0
          ? Math.min(100, Math.round((b.replied / b.received) * 100))
          : 0;

    return {
      ...b,
      replyRatePct,
      deltas: {
        receivedPct: prev ? pctDelta(b.received, prev.received) : null,
        repliedPct: prev ? pctDelta(b.replied, prev.replied) : null,
        pendingPct: prev ? pctDelta(b.pendingReply, prev.pendingReply) : null
      }
    };
  });

  const totalMails = Math.max(
    emails.length,
    bridgeData?.sheet8?.year?.totalMails || 0
  );

  return {
    ...bridgeData,
    timeZone: tz,
    todayYmd,
    todayLabel,
    kpis: {
      totalMails,
      receivedToday,
      important: priorityBreakdown.Urgent + priorityBreakdown.High,
      needsReply: pendingReplies,
      repliedTotal,
      upcomingDeadlines
    },
    priorityBreakdown,
    weekly,
    monthly: {
      currentMonthKey,
      months
    }
  };
}
