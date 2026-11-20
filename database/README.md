# DocCare Database Layer (`database/`)

This folder holds all **seven Mongoose schemas and models** that define the structure of collections in **MongoDB Atlas**.

## Models Overview

| Model File | MongoDB Collection | Purpose |
| --- | --- | --- |
| `models/User.js` | `users` | User accounts, bcrypt password hashes, hashed OTPs, timezone, notification & 2FA preferences |
| `models/Document.js` | `documents` | Personal PDFs (Cloudinary URLs & public IDs), categories, expiry dates, `Under Updation` backup, version history, OCR metadata |
| `models/Bill.js` | `bills` | Utility & recurring bills, amounts, due dates, payment dates, Pending/Paid/Overdue status, optional PDF receipt |
| `models/Warranty.js` | `warranties` | Product warranty periods, purchase dates, Active/Expired/Claimed status, invoice/warranty PDF |
| `models/ServiceRecord.js` | `servicerecords` | Maintenance history linked optionally to a warranty, service centre, amount paid, next service date |
| `models/Reminder.js` | `reminders` | Persistent scheduled reminders (`10, 7, 5, 3, 2, 1, 0` days before due/expiry) with unique `idempotencyKey` |
| `models/Notification.js` | `notifications` | User-visible Notification Centre records with per-channel (`inApp`, `email`, `sms`) delivery status tracking |

## User Data Isolation

Every record model (`Document`, `Bill`, `Warranty`, `ServiceRecord`, `Reminder`, `Notification`) contains a required, indexed `userId` referencing `User._id`. Every backend query filters by `{ _id: recordId, userId: req.user._id }` so one user can never read, modify, or delete another user's data.

## How Models Connect to the Backend

1. `backend/src/config/db.js` opens the MongoDB Atlas connection using `MONGODB_URI` from `backend/.env`.
2. `database/mongoose.js` resolves the exact same `mongoose` singleton from `backend/node_modules/mongoose`.
3. Backend controllers and services import models directly from `../../../database/models/<ModelName>`.

See `docs/DATABASE_SCHEMA.md` for full field-by-field documentation and entity relationships.
