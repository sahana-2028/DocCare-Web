# DocCare – Public HTTPS Deployment Guide (Google Cloud Run)

This guide explains how to deploy **DocCare** publicly so anyone in the world can open your HTTPS URL, register, upload PDFs, and receive automated reminders — **even when your personal computer is turned off**.

---

## 1. What Hosting Means (Beginner Explanation)

When you run `npm start` on your laptop (`http://localhost:5000`), only your computer can see it, and it stops as soon as you shut down your laptop.

**Cloud hosting** runs your Node.js + Express backend inside a cloud data center 24/7 with an automatic **HTTPS** web address (for example `https://doccare-xxxxxxxx-el.a.run.app`).

---

## 2. Chosen Production Architecture (Unified Cloud Run Service)

DocCare is pre-configured with a production `DocCare/Dockerfile` where **Express serves BOTH**:
1. The **Frontend website** (`frontend/`) at `https://<your-cloud-run-url>/`
2. The **Backend REST API** (`backend/`) at `https://<your-cloud-run-url>/api/*`

### Why Unified Hosting on Google Cloud Run is Recommended for Beginners
- **Single public HTTPS URL** — no separate frontend host to maintain.
- **Same-origin HttpOnly cookies** work reliably across Chrome, Safari, Firefox, and mobile browsers (zero cross-domain third-party cookie blocking!).
- **Automatic HTTPS SSL certificate** included by Cloud Run.
- **Flutter Android ready** — your future Flutter app simply calls `https://<your-cloud-run-url>/api/...` with `Authorization: Bearer <token>`.

### Alternative: Separate Frontend Hosting (e.g. Firebase Hosting / Netlify)
If you ever prefer hosting `frontend/` separately on Netlify or Firebase Hosting:
1. Edit `frontend/js/config.js` and set `CUSTOM_API_BASE_URL = 'https://<your-cloud-run-url>/api'`.
2. Set `FRONTEND_URL=https://<your-frontend-domain>` and `CROSS_SITE_COOKIES=true` in Cloud Run environment variables so CORS and `SameSite=None; Secure` cookies work across domains.

---

## 3. Cost & Billing Notice (READ BEFORE CREATING CLOUD RESOURCES)

> **IMPORTANT:** A Google AI Pro subscription does **NOT** include free Google Cloud Platform (GCP) hosting.
>
> Google Cloud Run requires enabling a **Google Cloud Billing Account** on your GCP project.
> - Google Cloud offers an Always-Free monthly tier for Cloud Run (e.g., 2 million requests, 180,000 vCPU-seconds, 360,000 GiB-seconds per month) and Cloud Scheduler (3 free jobs per billing account), plus new GCP accounts may receive a limited-time trial credit.
> - However, if traffic, container build storage (Artifact Registry), or egress exceeds free-tier limits, **billing charges can apply**.
> - Always set a **Billing Budget Alert** (e.g., $1 / ₹100) inside Google Cloud Console -> Billing -> Budgets & alerts.
> - **Do not enable billing or run deployment commands until you are ready and have reviewed the pricing at [https://cloud.google.com/run/pricing](https://cloud.google.com/run/pricing).**

---

## 4. Production External Services Checklist

Before deploying, confirm you have your live credentials ready (never hardcoded in GitHub!):

1. **MongoDB Atlas (Production Database):**
   - In MongoDB Atlas -> **Network Access** -> Add IP Address -> Allow Access from Anywhere (`0.0.0.0/0`) — required because Cloud Run uses dynamic outbound IPs — and ensure your database user has a strong password and least-privilege `readWrite` permission on the `doccare` database only.
2. **Cloudinary (Persistent PDF Storage):**
   - Cloud Run containers have temporary filesystems that wipe on restart. DocCare uploads all PDFs directly to **Cloudinary**, so your files remain permanently stored across restarts and deployments.
3. **Nodemailer SMTP (Email OTP & Reminders):**
   - Gmail App Password or transactional SMTP provider (Brevo / SendGrid / Amazon SES).
4. **SMS Gateway (Optional):**
   - Twilio credentials JSON in `SMS_PROVIDER_CREDENTIALS`, or `SMS_PROVIDER=none`.
5. **Strong Production Secrets:**
   - Fresh random `JWT_SECRET` (64+ hex characters) and `CRON_SECRET` (64+ hex characters).

---

## 5. Step-by-Step Deployment to Google Cloud Run (Windows PowerShell)

### Step 1: Install Google Cloud CLI (`gcloud`)
Download and install from [https://cloud.google.com/sdk/docs/install](https://cloud.google.com/sdk/docs/install), then restart PowerShell.

### Step 2: Sign In & Select Your Project
```powershell
gcloud auth login
gcloud projects list
gcloud config set project YOUR_GCP_PROJECT_ID
```

### Step 3: Enable Required APIs
```powershell
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com cloudscheduler.googleapis.com
```

### Step 4: Deploy DocCare from Source (`DocCare/Dockerfile`)
Navigate to your `DocCare` folder:

```powershell
cd "C:\Users\Sahana R Kulkarni\OneDrive\Desktop\DocCare (Website)\DocCare"
```

Deploy using `gcloud run deploy` (choose region `asia-south1` for Mumbai, India or a region near you):

```powershell
gcloud run deploy doccare `
  --source . `
  --region asia-south1 `
  --allow-unauthenticated `
  --memory 512Mi `
  --timeout 300 `
  --set-env-vars "NODE_ENV=production,ENABLE_CRON_SCHEDULER=false,JWT_EXPIRES_IN=7d,SMS_PROVIDER=none"
```

*(Cloud Build reads `DocCare/Dockerfile`, builds the container image, and deploys it to Cloud Run. It will print your public HTTPS **Service URL**, e.g. `https://doccare-xxxx-el.a.run.app`.)*

### Step 5: Configure Sensitive Environment Variables Securely

Set your real secrets on the deployed Cloud Run service (replace placeholders with your real credentials — preferably using Google Secret Manager in production, or Cloud Run env vars via Console -> Cloud Run -> `doccare` -> **Edit & Deploy New Revision** -> **Variables & Secrets**):

- `FRONTEND_URL` = `https://<your-actual-cloud-run-url>`
- `MONGODB_URI` = `<your MongoDB Atlas connection string>`
- `JWT_SECRET` = `<your 64+ char random secret>`
- `CRON_SECRET` = `<your 64+ char random cron secret>`
- `CLOUDINARY_CLOUD_NAME` = `<your cloud name>`
- `CLOUDINARY_API_KEY` = `<your API key>`
- `CLOUDINARY_API_SECRET` = `<your API secret>`
- `SMTP_HOST` = `smtp.gmail.com`
- `SMTP_PORT` = `587`
- `SMTP_USER` = `<your email>`
- `SMTP_PASS` = `<your app password>`
- `SMTP_FROM_NAME` = `DocCare`
- `SMTP_FROM_EMAIL` = `<your email>`
- `SMS_PROVIDER` = `none` (or `twilio`)
- `SMS_PROVIDER_CREDENTIALS` = `` (or Twilio JSON)

---

## 6. Persistent Reminder Scheduling on Cloud Run (CRITICAL!)

Cloud Run automatically **scales down to zero** when no users are visiting the website. An in-memory `node-cron` timer inside Node.js does **NOT** run while a Cloud Run container is sleeping!

DocCare solves this properly:
1. All reminders are stored persistently in MongoDB (`reminders` collection) with unique `idempotencyKey` values.
2. `POST /api/reminders/process-due` processes all due reminders when called with header `X-Cron-Secret: <CRON_SECRET>`.
3. Create a **Google Cloud Scheduler** job to trigger that endpoint every 15 minutes — even when your website is closed and all users are logged out:

```powershell
gcloud scheduler jobs create http doccare-reminder-processor `
  --location asia-south1 `
  --schedule "*/15 * * * *" `
  --uri "https://YOUR_ACTUAL_CLOUD_RUN_URL/api/reminders/process-due" `
  --http-method POST `
  --headers "X-Cron-Secret=YOUR_ACTUAL_CRON_SECRET"
```

Verify the job manually once:
```powershell
gcloud scheduler jobs run doccare-reminder-processor --location asia-south1
```

---

## 7. Post-Deployment Verification Checklist

1. **Health Check:** Open `https://<your-cloud-run-url>/api/health` in your browser. Confirm `database: "connected"`, `cloudinary: "configured"`, and `emailSmtp: "configured"`.
2. **Registration & OTP:** Open `https://<your-cloud-run-url>/`. It redirects to Registration. Register a real test account, verify the 6-digit email OTP, and confirm landing on the Dashboard.
3. **Login & Two-Step Verification:** Log out, log back in, and verify two-step OTP works over HTTPS.
4. **PDF Upload & Download:** Upload a test PDF on the Documents page, verify progress reaches 100%, click **View** and **Download**, and confirm it loads from `res.cloudinary.com`.
5. **Under Updation & Replacement:** Mark the test document **Under Updation**, confirm reminders are paused, upload a replacement PDF, and confirm status returns to **Active**.
6. **Reminder Processing:** Create a custom reminder scheduled 1 minute in the past, wait for Cloud Scheduler (or run `gcloud scheduler jobs run`), and confirm a Notification appears in the Notification Centre and email is delivered!

---

## 8. How to Redeploy After Future Code Changes

Whenever you update code later:
1. Commit and push your changes to GitHub (`docs/GITHUB_GUIDE.md`).
2. Re-run from inside `DocCare/`:
   ```powershell
   gcloud run deploy doccare --source . --region asia-south1
   ```
   Cloud Run automatically keeps your existing environment variables/secrets and rolls out the new version with zero downtime!
