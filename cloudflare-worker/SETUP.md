# PureMail 24/7 Cloud Offline Scheduled Send — Free Cloudflare Worker Setup

This Worker allows **PureMail** (hosted on GitHub Pages) to send your scheduled emails automatically at the exact scheduled minute **even when PureMail is closed and your PC is turned off**. It runs 100% within **Cloudflare's Free Plan** (no credit card required).

---

## Quick 3-Minute Setup (Via Cloudflare Web Dashboard — No CLI Needed)

1. **Create a Free KV Storage Namespace:**
   - Log in to [dash.cloudflare.com](https://dash.cloudflare.com) -> **Storage & Databases** -> **KV** -> **Create a namespace**.
   - Name it `PUREMAIL_SCHED_KV` and click **Add**.

2. **Create the Worker:**
   - Go to **Workers & Pages** -> **Create** -> **Create Worker**.
   - Name it `puremail-scheduler` and click **Deploy**.
   - Click **Edit code**, replace all code with `cloudflare-worker/worker.js` (or click **Copy Worker Code** inside PureMail's bottom-left Config modal), and click **Deploy**.

3. **Bind KV, Secrets & 1-Minute Cron Trigger:**
   - Open your Worker's **Settings** tab in Cloudflare:
     - **Bindings** -> **Add** -> **KV Namespace** -> Variable name: `SCHED_KV` -> Select `PUREMAIL_SCHED_KV` -> **Deploy**.
     - **Variables and Secrets** -> Add these 3 variables/secrets:
       - `GOOGLE_CLIENT_ID` : Your Google OAuth 2.0 Web Client ID (`xxxx.apps.googleusercontent.com`)
       - `GOOGLE_CLIENT_SECRET` : Your Google OAuth 2.0 Web Client Secret (`GOCSPX-xxxx`)
       - `WORKER_SECRET` : Copy the generated **Worker Secret Key** from PureMail's Config modal.
     - **Triggers** -> **Cron Triggers** -> **Add Cron Trigger** -> Enter `* * * * *` (Every 1 minute) -> **Add Trigger**.

4. **Add Redirect URI in Google Cloud Console:**
   - Open [Google Cloud Console -> Credentials](https://console.cloud.google.com/apis/credentials) -> click your **OAuth 2.0 Web Client ID**.
   - Under **Authorized redirect URIs**, add:
     `https://<your-worker-name>.<your-subdomain>.workers.dev/oauth/callback`
   - Click **Save**.

5. **Connect in PureMail:**
   - Click the **Firebase / Cloud Config** icon at the bottom-left corner of PureMail.
   - Paste your **Worker URL** (`https://<your-worker-name>.<your-subdomain>.workers.dev`) and **Worker Secret Key**, then click **Test Connection**.
   - Click **Authorize 24/7 Offline** beside each Gmail account once. Every scheduled email from that account will now dispatch 24/7 from the cloud even while your PC is shut down!
