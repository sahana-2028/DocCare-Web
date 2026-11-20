# DocCare – Personal Documents, Bills and Warranty Reminder System

DocCare is a complete full-stack web application designed to help individuals securely organize personal PDF documents, track one-time and recurring bills, monitor product warranties, maintain service records, and receive automated reminders before anything expires or falls due.

Built with a clean modular architecture ready for public HTTPS deployment and future Flutter Android integration.

---

## Architecture Overview

```text
Browser (HTML5 / CSS3 / Vanilla JS)   or   Future Flutter Android App
                |                                      |
      HttpOnly Cookie / Fetch API           Authorization: Bearer JWT
                \                                      /
                 v                                    v
        Node.js + Express REST API  (DocCare/backend)
           |               |                 |
           v               v                 v
     MongoDB Atlas     Cloudinary      Nodemailer SMTP &
   (7 Mongoose Models) (PDF Storage)    SMS Gateway
           ^
           |
  Persistent Reminder Engine (node-cron / Google Cloud Scheduler)
```

---

## Core Features

1. **Secure Authentication & Account Security**: Mandatory registration fields with country code selector (default `+91`), 3-level password strength indicator (`Very Weak`, `Medium`, `Strong`), bcrypt hashing, hashed 6-digit OTPs with expiry/attempt limits/reuse prevention, two-step login verification, forgot/reset password, HttpOnly cookie sessions + Bearer JWT support.
2. **Document Vault + Under Updation + OCR**: PDF-only uploads (up to 200 MB) to Cloudinary with live upload progress, PDF text/date extraction preview (`pdf-parse`) with honest manual fallback for scanned PDFs, **Under Updation** mode (pauses reminders while preserving the original PDF), and in-place PDF replacement with version history and reminder reset.
3. **Bill Management**: Track Pending, Overdue, and Paid bills with automatic recurring date calculations (`Weekly`, `Monthly`, `Quarterly`, `Yearly`), optional PDF receipts, and automatic reminder cancellation upon payment.
4. **Warranty & Service History**: Track product warranties (Active / Expiring in 30 days / Expired) with invoice PDFs and linked service maintenance logs.
5. **Persistent Reminder Engine**: MongoDB-backed reminders scheduled at **10, 7, 5, 3, 2, 1, and 0 days** before expiry/due dates, with unique idempotency keys, timezone support, retry handling, and Google Cloud Scheduler compatibility.
6. **Notification Centre & Preferences**: All/Unread views, per-channel honest delivery tracking (In-App, Email, SMS), profile verification flows, and saved user settings.

---

## Project Structure

```text
DocCare/
├── frontend/                 # HTML5, CSS3 (Lavender & White SaaS UI), Vanilla JS
│   ├── index.html
│   ├── css/style.css
│   ├── js/                   # Modular JS (config, api, auth, dashboard, documents, bills, ...)
│   └── pages/                # 14 application & authentication HTML pages
├── backend/                  # Node.js + Express REST API
│   ├── server.js
│   ├── package.json
│   ├── .env.example
│   └── src/                  # config, controllers, middleware, routes, services, utils, validators
├── database/                 # 7 Mongoose models + shared singleton loader
│   ├── mongoose.js
│   ├── models/               # User, Document, Bill, Warranty, ServiceRecord, Reminder, Notification
│   └── README.md
├── docs/                     # Complete guides & technical documentation
│   ├── SETUP_GUIDE.md        # Frontend-Backend-Database connection & external service setup
│   ├── API_DOCUMENTATION.md  # Full REST API contract & examples
│   ├── DATABASE_SCHEMA.md    # All 7 Mongoose collections, fields & indexes
│   ├── GITHUB_GUIDE.md       # Beginner step-by-step GitHub upload guide
│   └── DEPLOYMENT_GUIDE.md   # Public HTTPS deployment guide (Google Cloud Run)
├── tests/                    # Automated unit, validation & API integration tests
├── Dockerfile                # Production container for Google Cloud Run
├── .gitignore
└── DEVELOPMENT_STATUS.md     # Phased development tracker
```

---

## Quick Documentation Map

- **First time connecting everything?** Read [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md).
- **Want to explore all API endpoints (or connect Flutter)?** Read [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md).
- **Want to understand MongoDB collections?** Read [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md).
- **Ready to push to GitHub?** Read [docs/GITHUB_GUIDE.md](docs/GITHUB_GUIDE.md).
- **Ready to deploy publicly on HTTPS?** Read [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md).
