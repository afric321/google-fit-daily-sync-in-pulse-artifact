# Pulse Weekly · Google Health sync: setup

Google won't let one script hold Google Health and Google Drive permissions together, so the sync is two small scripts:

- **Script A, Google Health reader**: every 2 hours reads your Fitbit Air data and keeps a 7-day summary.
  It hands the summary out at its own private web address, only with your secret key.
- **Script B, Drive writer**: every hour collects that summary and saves it as
  **Pulse Weekly health sync.json** in your Drive. Pulse Weekly reads that file when you open it.

Both scripts use the same Google Cloud project ("Pulse Sync") you already set up.

## Script A: Google Health reader
1. Open script.google.com and press **New project**. Name it `Pulse Health reader`.
2. ⚙ **Project Settings**: tick **Show "appsscript.json"**. Under **Google Cloud Platform (GCP) Project**,
   press **Change project**, paste your project number and press **Set project**.
3. **Editor**: replace `Code.gs` with **A-health-reader/Code.gs** and `appsscript.json` with
   **A-health-reader/appsscript.json**. Put your date of birth into `DOB` at the top of Code.gs. Save.
4. Google Health only accepts a sign-in with nothing but Health permissions, so Script A signs in with its own OAuth client:
   - In Script A, choose **authorize** and press **Run** (approve the script's own two permissions if asked).
     The log shows a **Redirect URI** (`https://script.google.com/macros/d/…/usercallback`). Copy it.
   - Google Cloud console → **APIs & Services → Credentials → + Create credentials → OAuth client ID**.
     Application type **Web application**, name `Pulse Health reader`. Under **Authorized redirect URIs** press
     **+ Add URI** and paste the Redirect URI. Press **Create** and copy the **Client ID** and **Client secret**.
   - Paste them into `CLIENT_ID` and `CLIENT_SECRET` at the top of Code.gs. Save.
   - Run **authorize** again and open the link at the end of the log. Approve: **Advanced → Go to Pulse Sync →
     Select all → Continue**. The tab says **Connected to Google Health**. Close it.
   - Run **testConnection**. The log should list resting-heart-rate readings.
5. Choose **setup** and press **Run**. The log ends with **Your secret key: …**. Copy that 64-character key.
6. **Deploy → New deployment →** ⚙ **Select type → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Press **Deploy** and copy the **Web app URL** (ends in `/exec`).

## Script B: Drive writer
7. Open script.google.com and press **New project**. Name it `Pulse Drive writer`.
8. ⚙ **Project Settings**: tick **Show "appsscript.json"**. **Change project** to the same project number.
9. **Editor**: replace `Code.gs` with **B-drive-writer/Code.gs** and `appsscript.json` with
   **B-drive-writer/appsscript.json**. At the top of Code.gs, paste the **Web app URL** into `READER_URL` and the
   **secret key** into `KEY`, keeping the quote marks around each. Save.
10. Choose **setup** and press **Run**, then approve. The log should say **Saved N days … to Drive file …**.

## Step history (once)
Run **backfillSteps** in Script A, then **pullNow** in Script B. It replaces doubled step counts from older Takeout imports
(phone + tracker counted together) with Google Health's own daily totals for the past year.

## Pulse Weekly
11. Open the dashboard: **Data → Daily sync · Google Health → Sync now**. Allow Google Drive when Claude asks.

## While the app is in Testing (until Google approves it)
About every 7 days the approvals expire: Google emails you that a script failed, and Pulse Weekly says the data is old.
Then run **authorize** in Script A and open the link, run **setup** in Script A, then **setup** in Script B (about a minute).
The key and Web app URL stay the same.

## After Google approves the app (published)
Remove Pulse Sync at myaccount.google.com/permissions, then run **authorize** (open the link) and **setup** in Script A,
and **setup** in Script B, approving each.
From then on nothing expires.

## Good to know
- Your health summary is reachable only at Script A's address and only with the 64-character key. Keep both private.
  If you think the key leaked, run **newKey** in Script A and paste the new key into Script B.
- **Executions** (left sidebar of each script) shows every run and any error.
- `stop` turns a script's schedule off. `syncNow` (A) and `pullNow` (B) run one round by hand.
- Keep the date of birth at the top of Script A correct: it sets your heart-rate zones.
