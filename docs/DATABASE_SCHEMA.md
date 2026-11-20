# DocCare Database Schema Documentation (MongoDB Atlas + Mongoose)

All seven schemas live inside `DocCare/database/models/` and share a single Mongoose connection via `DocCare/database/mongoose.js`.

---

## Entity Relationship Diagram

```mermaid
erDiagram
    USER ||--o{ DOCUMENT : owns
    USER ||--o{ BILL : owns
    USER ||--o{ WARRANTY : owns
    USER ||--o{ SERVICE_RECORD : owns
    USER ||--o{ REMINDER : schedules
    USER ||--o{ NOTIFICATION : receives
    WARRANTY ||--o{ SERVICE_RECORD : linked_to
    REMINDER ||--o| NOTIFICATION : triggers
```

---

## Data Isolation Guarantee

Every non-user collection includes:
```javascript
userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true }
```
All backend queries filter strictly by `{ _id: id, userId: req.user._id }`, guaranteeing no user can ever view, modify, download, or delete another user's records.

---

## 1. `User` (`users`)
- **Fields**: `username` (unique, 3–30 chars), `email` (unique, lowercase), `countryCode` (default `+91`), `localPhoneNumber`, `phoneNumber` (unique E.164), `password` (`select: false`, bcrypt 12 rounds), `isEmailVerified`, `isPhoneVerified`, `status` (`active | pending_verification | suspended`), `notificationPreferences` (`{ email, sms, inApp }`), `timezone` (default `Asia/Kolkata`), `security` (`{ twoFactorEnabled, lastLoginAt, passwordChangedAt }`), `otp` (`{ codeHash, type, expiresAt, attempts, maxAttempts, used, pendingValue, pendingCountryCode }` — all sensitive fields `select: false`), `resetTokenHash`, `resetTokenExpiresAt`, `timestamps`.
- **Security**: Plaintext passwords and plaintext OTPs are NEVER persisted.

## 2. `Document` (`documents`)
- **Fields**: `userId`, `documentName`, `category` (`Government | Educational | Financial | Personal | Others`), `description`, `issueDate`, `expiryDate`, `uploadDate`, `fileUrl`, `publicId` (Cloudinary), `fileName`, `fileSize` (max 200 MB), `mimeType` (`application/pdf`), `status` (`Active | Under Updation | Expired | Archived`), `reminderConfig` (`{ enabled, intervals: [10,7,5,3,2,1,0] }`), Under Updation backup fields (`originalFileUrl`, `originalPublicId`, `originalFileName`, `originalFileSize`, `underUpdationDate`, `underUpdationNotes`), `versionHistory[]`, `ocrData` (`{ status, method, rawText, detectedDocumentName, detectedIssueDate, detectedExpiryDate, message }`), `timestamps`.
- **Indexes**: `{ userId: 1, status: 1, expiryDate: 1 }`, `{ userId: 1, category: 1, createdAt: -1 }`, text index on `documentName` + `description`.

## 3. `Bill` (`bills`)
- **Fields**: `userId`, `billName`, `category`, `amount` (>= 0), `currency` (`INR`), `dueDate`, `paymentDate`, `recurrence` (`{ isRecurring, frequency: None|Weekly|Monthly|Quarterly|Yearly, nextDueDate }`), `paymentStatus` (`Pending | Paid | Overdue`), `attachedFile` (`{ fileUrl, publicId, fileName, fileSize, mimeType }`), `description`, `parentBillId`, `reminderConfig`, `timestamps`.
- **Indexes**: `{ userId: 1, paymentStatus: 1, dueDate: 1 }`, `{ userId: 1, category: 1 }`.

## 4. `Warranty` (`warranties`)
- **Fields**: `userId`, `productName`, `brand`, `category`, `purchaseDate`, `warrantyStartDate`, `warrantyEndDate`, `status` (`Active | Expired | Claimed`), `attachedFile`, `description`, `reminderConfig`, `timestamps`.
- **Indexes**: `{ userId: 1, status: 1, warrantyEndDate: 1 }`.

## 5. `ServiceRecord` (`servicerecords`)
- **Fields**: `userId`, `relatedWarrantyId` (optional ref `Warranty`), `productName`, `serviceDate`, `serviceCentre`, `description`, `amountPaid`, `nextServiceDate`, `attachedFile`, `timestamps`.
- **Indexes**: `{ userId: 1, serviceDate: -1 }`, `{ userId: 1, nextServiceDate: 1 }`.

## 6. `Reminder` (`reminders`)
- **Fields**: `userId`, `relatedRecordType` (`Document | Bill | Warranty | ServiceRecord | Custom`), `relatedRecordId`, `title`, `message`, `targetDate`, `scheduledDate`, `reminderType` (`10_days_before | 7_days_before | 5_days_before | 3_days_before | 2_days_before | 1_day_before | on_due_date | custom`), **`idempotencyKey` (unique string)**, `timezone`, `notificationChannel` (`email | sms | inApp | all`), `deliveryStatus` (`pending | sent | failed | paused | cancelled`), `retryCount`, `maxRetries` (3), `lastAttemptAt`, `sentDate`, `failureReason`, `channelsDelivered`, `channelDetails`, `timestamps`.
- **Indexes**: `idempotencyKey` (unique), `{ deliveryStatus: 1, scheduledDate: 1 }`, `{ userId: 1, relatedRecordType: 1, relatedRecordId: 1 }`.

## 7. `Notification` (`notifications`)
- **Fields**: `userId`, `title`, `message`, `notificationType` (`document_expiry | bill_due | warranty_expiry | service_due | security | system`), `relatedRecord` (`{ recordType, recordId }`), `reminderId`, `isRead`, `readAt`, `deliveryStatus` (`{ inApp, email, sms }` tracking exact delivery result per channel), `timestamps`.
- **Indexes**: `{ userId: 1, isRead: 1, createdAt: -1 }`.
