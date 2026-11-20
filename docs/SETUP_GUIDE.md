# DocCare – Frontend, Backend & Database Connection and Setup Guide

This step-by-step guide is written for beginners. It explains **how all three parts of DocCare connect together**, **which files you edit**, and **what values you enter** to run DocCare locally and prepare for deployment.

---

## 1. How the Three Components Connect

DocCare has three cleanly separated layers:

| Layer | Folder | Responsibility |
| --- | --- | --- |
| **Frontend Website** | `frontend/` | Displays the Lavender & White UI in your browser and sends HTTP requests via Fetch API |
| **Backend REST API** | `backend/` | Validates inputs, enforces authentication & user isolation, uploads PDFs to Cloudinary, runs reminders |
| **Database Models** | `database/` | Defines the 7 Mongoose schemas mapped to collections in your **MongoDB Atlas** cluster |

### Request Lifecycle (Example: Creating a Bill)

1. You fill out the form in `frontend/pages/bills.html`.
2. `frontend/js/bills.js` collects the form inputs into a `FormData` object and calls `DocCareAPI.uploadWithProgress('/bills', formData)`.
3. `frontend/js/api.js` prepends `DOCCARE_CONFIG.API_BASE_URL` (defined in `frontend/js/config.js`) and sends `POST /api/bills` with `credentials: 'include'` (carrying your HttpOnly cookie).
4. `backend/src/app.js` routes `/api/bills` to `backend/src/routes/billRoutes.js`.
5. `backend/src/middleware/authMiddleware.js` verifies your JWT cookie/token and sets `req.user`.
6. `backend/src/controllers/billController.js` validates inputs using `backend/src/validators/billValidator.js`, uploads any attached PDF to Cloudinary via `backend/src/services/storageService.js`, saves the bill using `database/models/Bill.js` into MongoDB Atlas, and creates 7 persistent reminder records in `database/models/Reminder.js`.
7. The backend sends back JSON (`HTTP 201 Created`), and `frontend/js/bills.js` refreshes the table and shows a success toast!

---

## 2. Where the API Base URL is Configured

Open **`frontend/js/config.js`**:

```javascript
const CUSTOM_API_BASE_URL = '';
```

- **When running via Express (`http://localhost:5000`) or deployed on Cloud Run (same domain):** Leave `CUSTOM_API_BASE_URL = ''`. DocCare automatically detects the current origin and sends requests to `/api`.
- **When opening `frontend/` with VS Code Live Server (`http://localhost:5500`):** DocCare automatically detects port `5500` and points requests to `http://localhost:5000/api`.
- **When hosting the frontend on a separate public domain** (for example Netlify or Firebase Hosting): set `CUSTOM_API_BASE_URL` to your deployed backend URL ending in `/api`, e.g.:
  ```javascript
  const CUSTOM_API_BASE_URL = 'https://YOUR-ACTUAL-CLOUD-RUN-URL/api';
  ```

---

## 3. How Fetch API Requests & Authentication Tokens/Cookies Work

Look at `frontend/js/api.js`:

```javascript
const response = await fetch(`${API_BASE()}/documents`, {
  method: 'GET',
  credentials: 'include', // Automatically sends the secure HttpOnly JWT cookie
  headers: {
    'Content-Type': 'application/json',
  },
});
```

- **Browser Authentication (HttpOnly Cookie):** When you verify OTP or log in, `backend/src/utils/tokenUtils.js` sets an `HttpOnly` cookie named `doccare_token`. JavaScript cannot steal this cookie (protecting against XSS), and the browser automatically attaches it whenever `credentials: 'include'` is enabled.
- **Flutter Android / Mobile Compatibility (Bearer JWT):** The login & verify-OTP endpoints ALSO return `data.token` in JSON. A Flutter app can store that token in `flutter_secure_storage` and send:
  ```http
  Authorization: Bearer <your_jwt_token>
  ```
  `backend/src/middleware/authMiddleware.js` accepts **either** the HttpOnly cookie OR the `Authorization: Bearer` header.

### Example Login Request & Response

**Request (`POST /api/login`):**
```json
{
  "identifier": "sahana@example.com",
  "password": "MyStrongPassword@123"
}
```

**Response (When Two-Step Verification is enabled — default):**
```json
{
  "success": true,
  "message": "Password verified. A 6-digit two-step login OTP has been sent to your email.",
  "data": {
    "requiresTwoStep": true,
    "otpType": "login_2fa",
    "identifier": "sahana@example.com",
    "delivery": {
      "anyDelivered": true,
      "setupRequired": false
    }
  }
}
```

---

## 4. How the Backend Connects to MongoDB Atlas & Mongoose Models

1. `backend/server.js` loads your secrets from **`backend/.env`**.
2. `backend/src/config/db.js` calls `mongoose.connect(process.env.MONGODB_URI)`.
3. `database/mongoose.js` ensures all 7 models inside `database/models/` share that exact same Mongoose connection singleton.
4. Mongoose maps each model to a MongoDB collection automatically:
   - `User.js` -> `users`
   - `Document.js` -> `documents`
   - `Bill.js` -> `bills`
   - `Warranty.js` -> `warranties`
   - `ServiceRecord.js` -> `servicerecords`
   - `Reminder.js` -> `reminders`
   - `Notification.js` -> `notifications`

---

## 5. How PDF Uploads Reach Cloudinary

1. User picks a `.pdf` file in `frontend/pages/documents.html` (validated client-side: `.pdf` only, max 200 MB).
2. `frontend/js/api.js` streams it via `XMLHttpRequest` (`uploadWithProgress`) so the progress bar updates from `0%` to `100%`.
3. `backend/src/middleware/uploadMiddleware.js` (Multer) writes the file temporarily to `backend/uploads/` and verifies the file extension, MIME type (`application/pdf`), and 200 MB limit.
4. `backend/src/services/storageService.js` verifies the binary PDF magic signature (`%PDF-`), uploads it to Cloudinary (`resource_type: 'raw'`), and deletes the temporary file from `backend/uploads/` inside a `finally` block.
5. Only the resulting **Cloudinary `fileUrl`, `publicId`, `fileName`, and `fileSize`** are saved inside MongoDB — raw PDF binaries are **never** stored in MongoDB!

---

## 6. Frontend Form to MongoDB Field Mapping

| Page | Frontend Input ID | API Field Name | MongoDB Model & Field |
| --- | --- | --- | --- |
| `register.html` | `#reg-username` | `username` | `User.username` |
| `register.html` | `#reg-email` | `email` | `User.email` |
| `register.html` | `#reg-country-code` + `#reg-phone` | `countryCode`, `phoneNumber` | `User.countryCode`, `User.phoneNumber` |
| `register.html` | `#reg-password` | `password` | `User.password` (bcrypt hash) |
| `documents.html` | `#doc-name` | `documentName` | `Document.documentName` |
| `documents.html` | `#doc-category` | `category` | `Document.category` |
| `documents.html` | `#doc-issue-date` | `issueDate` | `Document.issueDate` |
| `documents.html` | `#doc-expiry-date` | `expiryDate` | `Document.expiryDate` |
| `documents.html` | `#doc-file-input` | `file` (multipart) | `Document.fileUrl`, `Document.publicId`, `Document.fileSize` |
| `bills.html` | `#bill-name`, `#bill-amount`, `#bill-due-date` | `billName`, `amount`, `dueDate` | `Bill.billName`, `Bill.amount`, `Bill.dueDate` |
| `bills.html` | `#bill-recurring`, `#bill-frequency` | `isRecurring`, `frequency` | `Bill.recurrence.isRecurring`, `Bill.recurrence.frequency` |
| `warranties.html` | `#warranty-product`, `#warranty-brand`, `#warranty-end-date` | `productName`, `brand`, `warrantyEndDate` | `Warranty.productName`, `Warranty.brand`, `Warranty.warrantyEndDate` |
| `services.html` | `#service-product`, `#service-centre`, `#service-date` | `productName`, `serviceCentre`, `serviceDate` | `ServiceRecord.productName`, `ServiceRecord.serviceCentre`, `ServiceRecord.serviceDate` |

---

## 7. Step-by-Step Local Setup (Windows PowerShell)

### Step A: Install Backend Dependencies

Open Windows PowerShell inside your `DocCare` folder:

```powershell
cd "C:\Users\Sahana R Kulkarni\OneDrive\Desktop\DocCare (Website)\DocCare\backend"
npm install
```

### Step B: Create Your `backend/.env` File

Copy `.env.example` to `.env`:

```powershell
Copy-Item .env.example .env
```

Now open `DocCare/backend/.env` in your editor and fill in your credentials one service at a time:

### Step C: Configure MongoDB Atlas (Required)

1. Go to [https://www.mongodb.com/cloud/atlas](https://www.mongodb.com/cloud/atlas) and sign in (free M0 cluster available).
2. Create a Cluster -> create a Database User (username + password).
3. Under **Network Access**, click **Add IP Address** (for local development click *Add Current IP Address*; for Cloud Run later see `DEPLOYMENT_GUIDE.md`).
4. Click **Connect -> Drivers (Node.js)** and copy the connection string.
5. Paste it into `backend/.env` and add `/doccare` before the `?`:
   ```env
   MONGODB_URI=mongodb+srv://<your-db-user>:<your-db-password>@<your-cluster>.mongodb.net/doccare?retryWrites=true&w=majority
   ```
   *(If your password has special characters like `@` or `#`, URL-encode them: `@` -> `%40`, `#` -> `%23`.)*

### Step D: Generate Strong `JWT_SECRET` and `CRON_SECRET` (Required)

Run this in PowerShell twice to generate two random secrets:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Paste the first output into `JWT_SECRET=` and the second into `CRON_SECRET=` inside `backend/.env`.

### Step E: Configure Cloudinary (Required for PDF Uploads)

1. Sign up free at [https://cloudinary.com](https://cloudinary.com).
2. From the **Dashboard**, copy:
   - **Cloud Name** -> `CLOUDINARY_CLOUD_NAME=`
   - **API Key** -> `CLOUDINARY_API_KEY=`
   - **API Secret** -> `CLOUDINARY_API_SECRET=`

### Step F: Configure Email SMTP (Recommended for Real Email OTPs & Reminders)

Example using a **Gmail** account:
1. Enable **2-Step Verification** on your Google Account.
2. Visit Google Account -> Security -> **App Passwords**, create one named `DocCare`, and copy the 16-character password.
3. Enter in `backend/.env`:
   ```env
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_USER=your-actual-gmail@gmail.com
   SMTP_PASS=your16charapppassword
   SMTP_FROM_NAME=DocCare
   SMTP_FROM_EMAIL=your-actual-gmail@gmail.com
   ```

*(If SMTP is not configured yet, DocCare will honestly inform you on-screen that email was not sent, and in `NODE_ENV=development` it prints the dev OTP in the backend PowerShell terminal so you can still test.)*

### Step G: Configure SMS Gateway (Optional)

If you have a Twilio account, set:
```env
SMS_PROVIDER=twilio
SMS_PROVIDER_CREDENTIALS={"accountSid":"AC...","authToken":"...","fromNumber":"+1..."}
```
Otherwise leave `SMS_PROVIDER=none`.

### Step H: Start DocCare Locally!

```powershell
cd "C:\Users\Sahana R Kulkarni\OneDrive\Desktop\DocCare (Website)\DocCare\backend"
npm start
```

Open your browser to:
- **Website:** `http://localhost:5000` (automatically opens the Registration page for new visitors!)
- **Health Check:** `http://localhost:5000/api/health`

---

## 8. OCR Note for Scanned PDFs

DocCare uses `pdf-parse` (`backend/src/services/ocrService.js`) to extract embedded text and detect issue/expiry dates automatically from digitally generated PDFs (e.g. e-Aadhaar, utility bills, digital invoices).

If a user uploads a **scanned image-only PDF** (a photo saved as PDF with no selectable text), `pdf-parse` cannot read pixels inside images. DocCare honestly reports `status: "no_text_detected"` and lets the user enter dates manually. To add full image-OCR support in the future, integrate **Tesseract.js**, **Google Cloud Vision API**, or **AWS Textract** inside `backend/src/services/ocrService.js`.

---

## 9. Troubleshooting Common Connection Errors

| Symptom / Error | Cause | How to Fix |
| --- | --- | --- |
| `Unable to reach the DocCare backend` | Backend server is not running or wrong URL in `frontend/js/config.js` | Run `npm start` inside `DocCare/backend` and verify `http://localhost:5000/api/health` |
| `MongoDB Atlas Connection Failed` / `IP not whitelisted` | Wrong `MONGODB_URI` password or IP not allowed in Atlas | Check `backend/.env`, URL-encode special characters in password, and whitelist your IP in MongoDB Atlas Network Access |
| `CORS policy blocked request` | Frontend origin not listed in `FRONTEND_URL` | Add your frontend origin (e.g. `http://localhost:5500`) to `FRONTEND_URL` in `backend/.env` and restart the backend |
| `503 STORAGE_NOT_CONFIGURED` on PDF upload | Cloudinary credentials missing in `backend/.env` | Fill `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` and restart |
| `401 Authentication required` right after login | Opening HTML via `file://` (cookies don't work cleanly on `file://`) | Always open via `http://localhost:5000` (served by Express) or Live Server `http://localhost:5500` |
| OTP email did not arrive | SMTP credentials missing or Gmail App Password not used | Verify `SMTP_*` values in `backend/.env` and inspect `/api/health` |
