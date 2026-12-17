import test from "node:test";
import assert from "node:assert/strict";
import { isEmailReceivedToday, enrichDashboardMetrics } from "./metrics.js";

test("isEmailReceivedToday strictly includes only current calendar day in configured timezone", () => {
  const tz = "Asia/Kolkata";
  // 2026-12-18 10:30:00 IST = 2026-12-18T05:00:00.000Z
  const now = new Date("2026-12-18T05:00:00.000Z");

  // 1. Yesterday 23:59:59 IST -> MUST BE EXCLUDED
  const yesterdayLate = { dateIso: "2026-12-17T18:29:59.000Z" };
  assert.equal(isEmailReceivedToday(yesterdayLate, tz, now), false);

  // 2. Today 00:00:00 IST -> MUST BE INCLUDED
  const todayMidnight = { dateIso: "2026-12-17T18:30:00.000Z" };
  assert.equal(isEmailReceivedToday(todayMidnight, tz, now), true);

  // 3. Today 10:24:00 IST -> MUST BE INCLUDED
  const todayMorning = { dateIso: "2026-12-18T04:54:00.000Z" };
  assert.equal(isEmailReceivedToday(todayMorning, tz, now), true);

  // 4. Future timestamp later today (10:35:00 IST) -> MUST BE EXCLUDED
  const laterTodayFuture = { dateIso: "2026-12-18T05:05:00.000Z" };
  assert.equal(isEmailReceivedToday(laterTodayFuture, tz, now), false);

  // 5. Tomorrow 00:01:00 IST -> MUST BE EXCLUDED
  const tomorrow = { dateIso: "2026-12-18T18:31:00.000Z" };
  assert.equal(isEmailReceivedToday(tomorrow, tz, now), false);
});

test("enrichDashboardMetrics computes accurate today, weekly, monthly, and priority counts", () => {
  const tz = "Asia/Kolkata";
  const now = new Date("2026-12-18T05:00:00.000Z"); // Fri Dec 18 10:30 IST

  const bridgeData = {
    emails: [
      { row: 2, date: "2026-12-18 10:24", dateIso: "2026-12-18T04:54:00.000Z", dateYmd: "2026-12-18", priority: "Urgent", replyStatus: "Pending", deadline: "2026-12-19" },
      { row: 3, date: "2026-12-17 23:55", dateIso: "2026-12-17T18:25:00.000Z", dateYmd: "2026-12-17", priority: "High", replyStatus: "Replied", repliedAtYmd: "2026-12-17", deadline: "None" },
      { row: 4, date: "2026-12-19 09:00", dateIso: "2026-12-19T03:30:00.000Z", dateYmd: "2026-12-19", priority: "Medium", replyStatus: "None", deadline: "None" }
    ]
  };

  const enriched = enrichDashboardMetrics(bridgeData, tz, now);
  assert.equal(enriched.kpis.receivedToday, 1);
  assert.equal(enriched.kpis.important, 2);
  assert.equal(enriched.kpis.needsReply, 1);
  assert.equal(enriched.weekly.thisWeek.totalReceived, 2); // excludes future Dec 19
  assert.equal(enriched.weekly.thisWeek.totalReplied, 1);
});
