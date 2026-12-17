# Google Apps Script Bridge Setup (`DashboardBridge.gs`)

This guide connects your existing **Google Apps Script** Gmail automation + **`Email Analysis`** spreadsheet (`Sheet8`, `Sheet9`, `_System`, `_CalendarEvents`) directly to **MailFlow** (`http://localhost:7000`)—with **zero Google Cloud OAuth setup**.

---

## Step 1: Add `DashboardBridge.gs` to Your Apps Script Project

1. Open your existing Google Apps Script project (`phase 2 of mail`).
2. In the left **Files** sidebar, click **`+`** → **Script**.
3. Name it **`DashboardBridge`** (`DashboardBridge.gs`).
4. Paste the full contents of [`apps-script/DashboardBridge.gs`](./DashboardBridge.gs) into that file and press **`Ctrl + S`**.

---

## Step 2: Set `BRIDGE_TOKEN` in Script Properties

1. Open **Project Settings** (gear icon on the left sidebar).
2. Under **Script Properties**, click **Add script property**:
   - **Property:** `BRIDGE_TOKEN`
   - **Value:** Any strong random secret (e.g. generated in PowerShell):
     ```powershell
     -join ((48..57)+(65..90)+(97..122) | Get-Random -Count 36 | ForEach-Object {[char]$_})
     ```
3. Click **Save script properties**.

---

## Step 3: Save `MessageId` & `ThreadId` Automatically for Future Emails (3-Line Snippet)

In `Code.gs`, inside `writeRow(...)` right after `var lastRow = sheet.getLastRow();`, add these 3 lines so every new email saved to `Sheet9` automatically populates columns `J`–`L` (`MessageId`, `ThreadId`, `ReplyStatus`):

```javascript
var threadId = message.getThread().getId();
var replyStatus = replyNeeded === "Yes" ? "Pending" : "None";
sheet.getRange(lastRow, 10, 1, 3).setValues([[messageId, threadId, replyStatus]]);
```

*(Older rows in `Sheet9` with blank `J`–`K` are automatically matched in Gmail and backfilled on first click.)*

---

## Step 4: Deploy as a Web App

1. Click **Deploy** (top right) → **New deployment**.
2. Click the gear icon next to **Select type** → choose **Web app**.
3. Set:
   - **Description:** `MailFlow Dashboard Bridge`
   - **Execute as:** **`Me`**
   - **Who has access:** **`Anyone`** *(protected by your `BRIDGE_TOKEN`)*
4. Click **Deploy** and copy the Web App URL (`https://script.google.com/macros/s/.../exec`).

---

## Step 5: Configure `.env` and Start MailFlow

```powershell
Copy-Item .env.example .env
```

Fill in `.env`:
```env
PORT=7000
TIMEZONE=Asia/Kolkata
APPS_SCRIPT_URL=https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec
BRIDGE_TOKEN=your_exact_script_property_token
GEMINI_API_KEY=your_gemini_api_key
```

Then run:
```powershell
npm start
```
Open **`http://localhost:7000`**.

> **Safe Reply Behavior:** Clicking any suggested reply creates a **threaded Gmail Draft reply** in Gmail (never auto-sent) and opens Gmail's reply composer with that response prefilled for your review.
