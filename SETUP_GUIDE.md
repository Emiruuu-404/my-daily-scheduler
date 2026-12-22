# Personal Daily Scheduler — Free Cloud Setup Guide (PH Time · UTC+8)

Customized on top of **dayGLANCE** with:
- **Pre-loaded Default Fixed Schedules (PH Time):**
  - `7:30 AM` (Daily): Wake Up · Black Coffee & Toothbrush *(Morning Digest + exact-time ping)*
  - `9:00 AM` (Daily): Creatine + 2 pcs Fish Oil Capsule *(Exact-time ping)*
  - `5:00 PM` (Mon, Tue, Wed, Fri, Sat): Gym Session *(30-min advance ping at 4:30 PM · Rest: Thu & Sun)*
  - `5:00 PM` (Sunday): Sunday Mass · Church Day *(1-hour advance ping at 4:00 PM)*
- **Auto-Calculated Monthsary & Anniversary Reminders:**
  - Anchor: `Nov 11, 2026` → `Jan 11, 2027 = 2nd Monthsary`, `Feb 11, 2027 = 3rd Monthsary`, ..., `Nov 11, 2027 = 1st Anniversary`
  - **Monthsary Everyday Reminders:** **2 days before** (9th & 10th of the month at 9:00 AM PH) + Morning Banner on the 11th (7:30 AM PH)
  - **Anniversary Everyday Reminders:** **Whole week before** (Nov 4 to Nov 10 at 9:00 AM PH) + Morning Banner on Nov 11 (7:30 AM PH)
- **Two-Way Telegram Bot** (`/today`, `/add 2:30pm Task name`, `/sync`, `/next`)
- **Google Calendar Auto-Sync** (idempotent — zero duplicates)

---

## Step 1: Create Your Telegram Bot (2 mins)
1. Open Telegram and message **`@BotFather`**.
2. Send `/newbot`, choose a name & username, and copy your **`TELEGRAM_BOT_TOKEN`**.
3. Message **`@userinfobot`** on Telegram to get your numeric **`TELEGRAM_CHAT_ID`**.
4. Open your new bot in Telegram and click **Start** (so it's allowed to message you).

## Step 2: Get Google Calendar API Credentials (5 mins)
1. Go to [Google Cloud Console](https://console.cloud.google.com/) → create a project → enable **Google Calendar API**.
2. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID** (Web application).
   - Add Authorized Redirect URI: `https://developers.google.com/oauthplayground`
   - Copy **`GOOGLE_CLIENT_ID`** and **`GOOGLE_CLIENT_SECRET`**.
3. Open [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground/):
   - Click the gear icon (top-right) → check **Use your own OAuth credentials** → paste your Client ID & Secret.
   - Select scope: `https://www.googleapis.com/auth/calendar` → click **Authorize APIs** → sign in with your Google account.
   - Click **Exchange authorization code for tokens** → copy your **`GOOGLE_REFRESH_TOKEN`**.

## Step 3: Deploy Free on Vercel
1. Push this repository to your own GitHub repo.
2. Import the repo in [Vercel](https://vercel.com) (Hobby Free tier).
3. In Vercel → **Settings → Environment Variables**, add:
   - `TELEGRAM_BOT_TOKEN`
   - `TELEGRAM_CHAT_ID`
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_REFRESH_TOKEN`
   - `GOOGLE_CALENDAR_ID` = `primary`
   - `CRON_SECRET` = *(any random secret string)*
4. Deploy! Copy your live URL (e.g. `https://my-daily-scheduler.vercel.app`).

## Step 4: Turn On Always-On 15-Minute Reminders (Free GitHub Actions)
1. In your GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**:
   - `SCHEDULER_APP_URL` = `https://your-vercel-app.vercel.app` *(no trailing slash)*
   - `CRON_SECRET` = *(same secret you put in Vercel)*
2. The workflow in `.github/workflows/telegram-reminders.yml` will automatically run every 15 minutes 24/7!

## Step 5: Connect Telegram Bot Webhook (1 URL in Browser)
Open this URL once in your browser (replace `<BOT_TOKEN>` and `<YOUR_VERCEL_URL>`):
```
https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=https://<YOUR_VERCEL_URL>/api/telegram-bot
```
Then click the **Telegram & GCal** button (bottom-right of your dashboard) → click **Sync Fixed & Monthsaries → GCal** and **Test Telegram Ping**!
