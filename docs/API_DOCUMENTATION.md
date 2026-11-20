# DocCare REST API Documentation

Base URL (Local): `http://localhost:5000/api`  
Base URL (Production): `https://<YOUR-DEPLOYED-DOMAIN>/api`

---

## Authentication & Response Conventions

### Authentication Methods
DocCare supports **both** authentication mechanisms seamlessly:
1. **Browser (Preferred):** Secure `HttpOnly` cookie named `doccare_token` (set automatically on OTP verification / login; send `credentials: 'include'` in Fetch requests).
2. **Flutter Android / Mobile / API Clients:** `Authorization: Bearer <jwt_token>` header using the `token` returned by `/api/login` or `/api/auth/verify-otp`.

### Standard JSON Response Envelope

**Success:**
```json
{
  "success": true,
  "message": "Human-readable message",
  "data": {},
  "meta": { "total": 10, "page": 1, "limit": 50, "totalPages": 1 }
}
```

**Error:**
```json
{
  "success": false,
  "message": "Clear error description",
  "code": "ERROR_CODE",
  "details": [{ "field": "email", "message": "Please enter a valid email address." }]
}
```

---

## 1. Health Check

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns live status of Database, Cloudinary, Email SMTP, and SMS Gateway |

---

## 2. Authentication, OTP & Profile Endpoints

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/register` | Public | Register a new user (username, email, countryCode, phoneNumber, password, confirmPassword) and generate Email Verification OTP |
| `POST` | `/api/login` | Public | Sign in with email OR phone + password. Triggers 2-step OTP when `twoFactorEnabled` is true |
| `POST` | `/api/logout` | Public | Clears the HttpOnly session cookie |
| `POST` | `/api/auth/verify-otp` | Public | Verify 6-digit OTP (`email_verification`, `phone_verification`, or `login_2fa`). Sets HttpOnly cookie & returns JWT |
| `POST` | `/api/auth/resend-otp` | Public | Resend 6-digit OTP (rate limited) |
| `POST` | `/api/auth/forgot-password` | Public | Generate a 10-minute `password_reset` OTP |
| `POST` | `/api/auth/verify-reset-otp` | Public | Verify password reset OTP and return a short-lived `resetToken` |
| `POST` | `/api/auth/reset-password` | Public | Reset password using `resetToken` (or `otp`) + `newPassword` + `confirmPassword` |
| `GET` | `/api/profile` | Private | Get current user profile + external service readiness status |
| `PUT` | `/api/profile` | Private | Update `username`, `timezone`, `notificationPreferences`, `twoFactorEnabled` |
| `PUT` | `/api/settings` | Private | Alias of `PUT /api/profile` specifically for saving Settings preferences |
| `PUT` | `/api/profile/password` | Private | Change password (`currentPassword`, `newPassword`, `confirmPassword`) |
| `POST` | `/api/profile/change-email` | Private | Request OTP sent to `newEmail` |
| `POST` | `/api/profile/verify-email-change` | Private | Confirm OTP and apply pending email |
| `POST` | `/api/profile/change-phone` | Private | Request SMS OTP for `countryCode` + `phoneNumber` |
| `POST` | `/api/profile/verify-phone-change` | Private | Confirm OTP and apply pending phone number |
| `POST` | `/api/profile/verify-phone/send` | Private | Send phone verification OTP to current phone number |

---

## 3. Document Management Endpoints (Protected)

| Method | Endpoint | Content-Type | Description |
| --- | --- | --- | --- |
| `POST` | `/api/documents` | `multipart/form-data` or JSON | Upload PDF (max 200 MB) to Cloudinary & create Document + schedule reminders |
| `GET` | `/api/documents` | — | List user's documents. Query: `search`, `category`, `status`, `sortBy`, `sortOrder`, `page`, `limit` |
| `GET` | `/api/documents/:id` | — | Get single document details + associated reminders |
| `PUT` | `/api/documents/:id` | JSON | Update metadata, dates, status, or reminder settings |
| `DELETE` | `/api/documents/:id` | — | Cancel reminders, delete Cloudinary PDF(s), remove document |
| `GET` | `/api/documents/:id/download` | — | Generate secure Cloudinary view/download URL (`?redirect=true` redirects directly; `?version=original` accesses preserved original) |
| `PUT` | `/api/documents/:id/under-updation` | JSON | Toggle **Under Updation** (`{ "enable": true }`): pauses reminders & preserves original file |
| `PUT` | `/api/documents/:id/replace` | `multipart/form-data` or JSON | Replace PDF on same logical record, archive old version, set `Active`, reset reminders |
| `POST` | `/api/documents/extract-ocr` | `multipart/form-data` | Extract embedded text & candidate dates from PDF before saving |

---

## 4. Bill Management Endpoints (Protected)

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/api/bills` | Create bill (`multipart/form-data` with optional `file` PDF, or JSON) & schedule reminders |
| `GET` | `/api/bills` | List bills + pending/overdue/paid summaries. Query: `search`, `category`, `paymentStatus`, `isRecurring`, `sortBy`, `sortOrder` |
| `GET` | `/api/bills/:id` | Get single bill & its reminders |
| `PUT` | `/api/bills/:id` | Update bill details, optional PDF attachment, or due date |
| `PUT` | `/api/bills/:id/pay` | Mark bill `Paid`, cancel reminders, and (if recurring) automatically schedule next recurring bill |
| `DELETE` | `/api/bills/:id` | Delete bill, cancel reminders, clean up PDF |

---

## 5. Warranty Management Endpoints (Protected)

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/api/warranties` | Create warranty (optional invoice/warranty PDF) & schedule expiry reminders |
| `GET` | `/api/warranties` | List warranties + Active/Upcoming/Expired counts. Query: `search`, `category`, `status`, `view=upcoming` |
| `GET` | `/api/warranties/:id` | Get warranty + reminders + linked service history |
| `PUT` | `/api/warranties/:id` | Update warranty & re-sync reminders |
| `DELETE` | `/api/warranties/:id` | Delete warranty & cancel reminders |

---

## 6. Service Record Endpoints (Protected)

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/api/service-records` | Add maintenance record (optional `relatedWarrantyId`, optional PDF, optional `nextServiceDate` reminder) |
| `GET` | `/api/service-records` | List service history + total maintenance spend. Query: `search`, `relatedWarrantyId`, `hasNextService` |
| `GET` | `/api/service-records/:id` | Get single service record |
| `PUT` | `/api/service-records/:id` | Update service record |
| `DELETE` | `/api/service-records/:id` | Delete service record & cancel any next-service reminders |

---

## 7. Reminder Engine Endpoints

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/reminders` | Private | Create a custom persistent reminder |
| `GET` | `/api/reminders` | Private | List reminders + status summary (`pending`, `sent`, `paused`, `failed`, `cancelled`) |
| `PUT` | `/api/reminders/:id` | Private | Update, pause, or resume a reminder |
| `DELETE` | `/api/reminders/:id` | Private | Delete a reminder |
| `POST` | `/api/reminders/process-due` | `X-Cron-Secret` OR User JWT | Process all due reminders (Cloud Scheduler calls with `X-Cron-Secret`; user calls for own account) |

---

## 8. Dashboard, Search, Categories, Notifications & Upload (Protected)

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/dashboard` | Real-time dashboard KPIs, upcoming expirations, pending payments, recent documents, reminders & notifications |
| `GET` | `/api/search?q=term` | Global search across user's documents, bills, warranties & service records |
| `GET` | `/api/categories` | Supported Document, Bill & Warranty categories with user's record counts |
| `GET` | `/api/notifications` | List notifications + `unreadCount`. Query: `unreadOnly=true`, `notificationType` |
| `PUT` | `/api/notifications/:id/read` | Mark one notification as read |
| `PUT` | `/api/notifications/read-all` | Mark all unread notifications as read |
| `DELETE` | `/api/notifications/:id` | Delete a notification |
| `POST` | `/api/files/upload` | Standalone PDF upload to Cloudinary (field `file`, optional `?ocr=true`) |
