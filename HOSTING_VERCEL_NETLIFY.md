# Hosting MailFlow on Vercel or Netlify

Your project in `D:\mail automation\mailflow-dashboard` is pre-configured for **both** **Vercel** (`vercel.json` + `api/index.js`) and **Netlify** (`netlify.toml` + `netlify/functions/api.mjs`) with zero code changes needed.

---

## Before You Deploy (Important Security Checklist)

1. **Never commit `.env` to Git.** `.gitignore` already excludes `.env`. Always enter your secrets inside Vercel's or Netlify's **Environment Variables** dashboard instead.
2. **Use a private GitHub repository** (or add password protection / Vercel Authentication / Netlify Password Protection) because anyone who visits your public URL can view your dashboard data once connected!
3. **Environment Variables to add on whichever host you pick:**

| Variable | Value |
| :--- | :--- |
| `APPS_SCRIPT_URL` | Your deployed Google Apps Script Web App URL (ends with `/exec` — copy from your local `.env`) |
| `BRIDGE_TOKEN` | Your shared bridge secret (copy from your local `.env`) |
| `GEMINI_API_KEY` | Your Gemini API key (copy from your local `.env`) |
| `TIMEZONE` | `Asia/Kolkata` (or your preferred IANA timezone) |
| `GEMINI_MODEL` | `gemini-2.5-flash` *(optional)* |

---

## Option A: Host on Vercel (Recommended — 60s Function Timeout)

> **Why Vercel fits well here:** `vercel.json` sets `maxDuration: 60` on `api/index.js`, giving your Apps Script live Gmail scan (~15–30s on cold fetches) plenty of headroom without timing out!

### Via Vercel Dashboard (GitHub)
1. Push `D:\mail automation\mailflow-dashboard` to a private GitHub repository:
   ```powershell
   cd "D:\mail automation\mailflow-dashboard"
   git init
   git add .
   git commit -m "Initial MailFlow dashboard"
   git branch -M main
   git remote add origin https://github.com/<YOUR_USER>/mailflow-dashboard.git
   git push -u origin main
   ```
2. Go to [vercel.com/new](https://vercel.com/new) and import `mailflow-dashboard`.
3. Vercel automatically detects `vercel.json`:
   - **Build Command:** `npm run build`
   - **Output Directory:** `client/dist`
4. Expand **Environment Variables** and add `APPS_SCRIPT_URL`, `BRIDGE_TOKEN`, `GEMINI_API_KEY`, and `TIMEZONE`.
5. Click **Deploy**.
6. *(Recommended for personal privacy)* Enable **Deployment Protection** in Vercel Project Settings so only you can open the hosted dashboard URL.

### Or Via Vercel CLI (No GitHub Needed)
```powershell
cd "D:\mail automation\mailflow-dashboard"
npx vercel
```

---

## Option B: Host on Netlify

> **Timeout note:** Netlify's free tier has a default ~10–26s synchronous function timeout. Because `DashboardBridge.gs` scans up to 350 Gmail threads on `GET /api/dashboard` (~18–28s), if you ever see a `504 Gateway Timeout` on Netlify Free, either reduce `350` to `120` inside `bridgeComputeLiveGmailStats_()` in `DashboardBridge.gs` (and deploy a new Apps Script version), or use Vercel's 60s function limit!

### Via Netlify Dashboard (GitHub)
1. Push `D:\mail automation\mailflow-dashboard` to a private GitHub repository (same commands as above).
2. Go to [app.netlify.com](https://app.netlify.com) → **Add new site** → **Import an existing project**.
3. Netlify automatically reads `netlify.toml`:
   - **Build command:** `npm run build`
   - **Publish directory:** `client/dist`
   - **Functions directory:** `netlify/functions`
4. Open **Site configuration → Environment variables** and add `APPS_SCRIPT_URL`, `BRIDGE_TOKEN`, `GEMINI_API_KEY`, and `TIMEZONE`.
5. Click **Deploy site**.

### Or Via Netlify CLI
```powershell
cd "D:\mail automation\mailflow-dashboard"
npx netlify-cli deploy --prod
```

---

## Post-Deploy Verification Checklist

Once deployed to `https://your-site.vercel.app` or `https://your-site.netlify.app`:
1. Open `https://your-site/api/status` — confirm `"ready": true` and zero secrets exposed.
2. Open the main dashboard URL — confirm **Gmail Connected** (green dot), `Total mails`, `Received today`, `Weekly activity`, `Monthly overview`, and `Needs your reply` load cleanly.
3. Click any email → verify full body + 3 suggested replies appear → click a suggestion and verify Gmail opens with a prefilled reply draft (nothing sent automatically).
