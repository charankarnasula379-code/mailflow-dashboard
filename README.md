# MAILFLOW — Personal Gmail Automation Dashboard

Light-theme SaaS dashboard connected live to your **Gmail**, **Google Calendar**, and **`Email Analysis`** Google Sheet (`Sheet8`, `Sheet9`, `_System`, `_CalendarEvents`) via a token-protected Google Apps Script Web App Bridge (`apps-script/DashboardBridge.gs`).

- **Run Locally:** `npm start` → `http://localhost:7000` (or `npm run dev` for hot reload on port `7000`)
- **Run Timezone Tests:** `node --test server/metrics.test.js`
- **Host on Vercel or Netlify:** Ready out of the box—see [`HOSTING_VERCEL_NETLIFY.md`](./HOSTING_VERCEL_NETLIFY.md)
- **Full System Reference:** See [`..\MAILFLOW_COMPLETE_GUIDE.md`](../MAILFLOW_COMPLETE_GUIDE.md) and [`apps-script/README_APPS_SCRIPT.md`](./apps-script/README_APPS_SCRIPT.md)
