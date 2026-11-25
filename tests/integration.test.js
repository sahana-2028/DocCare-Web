/**
 * DocCare Full API & Database Integration Tests (tests/integration.test.js)
 *
 * Covers:
 *  - Registration, Duplicate Email & Phone, Email OTP Verification
 *  - Login (2FA), Incorrect Password, OTP Expiry, Forgot & Reset Password
 *  - Document CRUD, PDF Upload Validation, Under Updation, Document Replacement (no duplicate!)
 *  - Bill CRUD, Mark Paid, Recurring Bill Cycle, Paid Bills Excluded from Reminders
 *  - Warranty CRUD & Service Record CRUD
 *  - Reminder Scheduling, Duplicate Prevention (idempotencyKey), Due Processing
 *  - Notification Centre status (read / mark-all / honest per-channel delivery)
 *  - Authentication (HttpOnly cookie + Bearer JWT) & Strict Cross-User Data Isolation
 *
 * Requires either:
 *  - `TEST_MONGODB_URI` / `MONGODB_URI` in environment, OR
 *  - `mongodb-memory-server` installed in devDependencies.
 */

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'integration-test-secret-key-at-least-32-chars';
process.env.CRON_SECRET = 'integration-test-cron-secret-key-32-chars';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

const { mongoose } = require('../database/mongoose');
const app = require('../backend/src/app');
const User = require('../database/models/User');
const Document = require('../database/models/Document');
const Reminder = require('../database/models/Reminder');

let mongoServer = null;
let httpServer = null;
let baseUrl = '';
let dbAvailable = false;

async function apiFetch(route, { method = 'GET', body = null, token = null, cookie = null, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  if (!isFormData && body !== null && !reqHeaders['Content-Type']) {
    reqHeaders['Content-Type'] = 'application/json';
  }
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  if (cookie) reqHeaders.Cookie = cookie;

  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: reqHeaders,
    body: body === null ? undefined : isFormData ? body : JSON.stringify(body),
  });

  const json = await res.json().catch(() => ({}));
  const setCookie = res.headers.get('set-cookie') || '';
  return { status: res.status, json, setCookie };
}

function futureDate(daysAhead) {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

describe('DocCare End-to-End API Integration Suite', () => {
  before(async () => {
    let uri = process.env.TEST_MONGODB_URI || '';

    if (!uri) {
      try {
        const { MongoMemoryServer } = require('../backend/node_modules/mongodb-memory-server');
        mongoServer = await MongoMemoryServer.create();
        uri = mongoServer.getUri();
      } catch (err) {
        console.warn('Integration tests skipped: neither TEST_MONGODB_URI nor mongodb-memory-server is available.', err.message);
        return;
      }
    }

    await mongoose.connect(uri);
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));

    httpServer = http.createServer(app);
    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const { port } = httpServer.address();
    baseUrl = `http://127.0.0.1:${port}/api`;
    dbAvailable = true;
  });

  after(async () => {
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    if (mongoServer) {
      await mongoServer.stop();
    }
  });

  let userAToken = '';
  let userACookie = '';
  let userBToken = '';
  let docAId = '';
  let billAId = '';
  let warrantyAId = '';
  let serviceAId = '';
  let reminderAId = '';

  it('1. Health endpoint responds cleanly', async (t) => {
    if (!dbAvailable) return t.skip('No MongoDB test instance available');
    const res = await apiFetch('/health');
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.data.services.database, 'connected');
  });

  it('2. Registration (Direct Login without OTP), Duplicate Email/Phone rejection, HttpOnly Cookie & Bearer JWT', async (t) => {
    if (!dbAvailable) return t.skip('No MongoDB test instance available');

    const regA = await apiFetch('/register', {
      method: 'POST',
      body: {
        username: 'alice_doccare',
        email: 'alice@example.com',
        countryCode: '+91',
        phoneNumber: '9876543210',
        password: 'StrongPassword@123',
        confirmPassword: 'StrongPassword@123',
      },
    });
    assert.equal(regA.status, 201);
    assert.equal(regA.json.data.requiresVerification, false);
    assert.ok(regA.json.data.token);
    assert.match(regA.setCookie, /doccare_token=/);
    assert.match(regA.setCookie, /HttpOnly/i);

    userAToken = regA.json.data.token;
    userACookie = regA.setCookie.split(';')[0];

    // Duplicate email rejected (409)
    const dupEmail = await apiFetch('/register', {
      method: 'POST',
      body: {
        username: 'alice_other',
        email: 'alice@example.com',
        countryCode: '+91',
        phoneNumber: '9876500000',
        password: 'StrongPassword@123',
        confirmPassword: 'StrongPassword@123',
      },
    });
    assert.equal(dupEmail.status, 409);

    // Duplicate phone rejected (409)
    const dupPhone = await apiFetch('/register', {
      method: 'POST',
      body: {
        username: 'alice_phone_dup',
        email: 'alice2@example.com',
        countryCode: '+91',
        phoneNumber: '9876543210',
        password: 'StrongPassword@123',
        confirmPassword: 'StrongPassword@123',
      },
    });
    assert.equal(dupPhone.status, 409);

    // Verify HttpOnly cookie works on protected /profile immediately after signup
    const profileViaCookie = await apiFetch('/profile', { cookie: userACookie });
    assert.equal(profileViaCookie.status, 200);
    assert.equal(profileViaCookie.json.data.user.email, 'alice@example.com');

    // Verify unauthenticated request rejected (401)
    const unauth = await apiFetch('/profile');
    assert.equal(unauth.status, 401);

    // Register User B directly for ownership isolation tests
    const regB = await apiFetch('/register', {
      method: 'POST',
      body: {
        username: 'bob_doccare',
        email: 'bob@example.com',
        countryCode: '+91',
        phoneNumber: '9123456789',
        password: 'StrongPassword@456',
        confirmPassword: 'StrongPassword@456',
      },
    });
    assert.equal(regB.status, 201);
    userBToken = regB.json.data.token;
    assert.ok(userBToken);
  });

  it('3. Direct Login (No OTP), Forgot/Reset Password with Email OTP (including Expired OTP), and Profile OTP Updates', async (t) => {
    if (!dbAvailable) return t.skip('No MongoDB test instance available');

    // Incorrect password rejected
    const badLogin = await apiFetch('/login', {
      method: 'POST',
      body: { identifier: 'alice@example.com', password: 'WrongPassword@1' },
    });
    assert.equal(badLogin.status, 401);

    // Correct password logs straight into Dashboard with NO OTP generated or required
    const goodLogin = await apiFetch('/login', {
      method: 'POST',
      body: { identifier: '+919876543210', password: 'StrongPassword@123' },
    });
    assert.equal(goodLogin.status, 200);
    assert.equal(goodLogin.json.data.requiresTwoStep, undefined);
    assert.equal(goodLogin.json.data._testOtp, undefined);
    assert.ok(goodLogin.json.data.token);
    assert.match(goodLogin.setCookie, /doccare_token=/);
    userAToken = goodLogin.json.data.token;

    // Profile Update 1: Change Password requires OTP sent to current registered email
    const reqPassChange = await apiFetch('/profile/change-password', {
      method: 'POST',
      token: userAToken,
      body: {
        currentPassword: 'StrongPassword@123',
        newPassword: 'UpdatedPassword@789',
        confirmPassword: 'UpdatedPassword@789',
      },
    });
    assert.equal(reqPassChange.status, 200);
    assert.equal(reqPassChange.json.data.sentToEmail, 'alice@example.com');
    assert.ok(reqPassChange.json.data._testOtp);

    const verifyPassChange = await apiFetch('/profile/verify-password-change', {
      method: 'POST',
      token: userAToken,
      body: {
        otp: reqPassChange.json.data._testOtp,
        currentPassword: 'StrongPassword@123',
        newPassword: 'UpdatedPassword@789',
        confirmPassword: 'UpdatedPassword@789',
      },
    });
    assert.equal(verifyPassChange.status, 200);
    userAToken = verifyPassChange.json.data.token;

    // Profile Update 2: Change Phone sends OTP to current registered email
    const reqPhoneChange = await apiFetch('/profile/change-phone', {
      method: 'POST',
      token: userAToken,
      body: { countryCode: '+91', phoneNumber: '9876501122' },
    });
    assert.equal(reqPhoneChange.status, 200);
    assert.equal(reqPhoneChange.json.data.sentToEmail, 'alice@example.com');

    const verifyPhoneChange = await apiFetch('/profile/verify-phone-change', {
      method: 'POST',
      token: userAToken,
      body: { otp: reqPhoneChange.json.data._testOtp },
    });
    assert.equal(verifyPhoneChange.status, 200);
    assert.equal(verifyPhoneChange.json.data.user.phoneNumber, '+919876501122');

    // Profile Update 3: Change Email sends OTP to CURRENT (old) registered email
    const reqEmailChange = await apiFetch('/profile/change-email', {
      method: 'POST',
      token: userAToken,
      body: { newEmail: 'alice.new@example.com' },
    });
    assert.equal(reqEmailChange.status, 200);
    assert.equal(reqEmailChange.json.data.sentToEmail, 'alice@example.com');

    const verifyEmailChange = await apiFetch('/profile/verify-email-change', {
      method: 'POST',
      token: userAToken,
      body: { otp: reqEmailChange.json.data._testOtp },
    });
    assert.equal(verifyEmailChange.status, 200);
    assert.equal(verifyEmailChange.json.data.user.email, 'alice.new@example.com');

    // Forgot Password -> Expired OTP rejected -> Fresh OTP -> Verify Reset OTP -> Reset Password -> Direct Login
    const forgotExpired = await apiFetch('/auth/forgot-password', {
      method: 'POST',
      body: { identifier: 'alice.new@example.com' },
    });
    assert.equal(forgotExpired.status, 200);
    await User.updateOne({ email: 'alice.new@example.com' }, { $set: { 'otp.expiresAt': new Date(Date.now() - 10000) } });
    const expiredReset = await apiFetch('/auth/verify-reset-otp', {
      method: 'POST',
      body: { identifier: 'alice.new@example.com', otp: forgotExpired.json.data._testOtp },
    });
    assert.equal(expiredReset.status, 400);
    assert.equal(expiredReset.json.code, 'OTP_EXPIRED');

    const forgot = await apiFetch('/auth/forgot-password', {
      method: 'POST',
      body: { identifier: 'alice.new@example.com' },
    });
    assert.equal(forgot.status, 200);
    const verifyReset = await apiFetch('/auth/verify-reset-otp', {
      method: 'POST',
      body: { identifier: 'alice.new@example.com', otp: forgot.json.data._testOtp },
    });
    assert.equal(verifyReset.status, 200);
    assert.ok(verifyReset.json.data.resetToken);

    const reset = await apiFetch('/auth/reset-password', {
      method: 'POST',
      body: {
        identifier: 'alice.new@example.com',
        resetToken: verifyReset.json.data.resetToken,
        newPassword: 'BrandNewPassword@999',
        confirmPassword: 'BrandNewPassword@999',
      },
    });
    assert.equal(reset.status, 200);

    // Old password fails; new password logs straight in without OTP
    const oldPassLogin = await apiFetch('/login', {
      method: 'POST',
      body: { identifier: 'alice.new@example.com', password: 'UpdatedPassword@789' },
    });
    assert.equal(oldPassLogin.status, 401);

    const newPassLogin = await apiFetch('/login', {
      method: 'POST',
      body: { identifier: 'alice.new@example.com', password: 'BrandNewPassword@999' },
    });
    assert.equal(newPassLogin.status, 200);
    assert.ok(newPassLogin.json.data.token);
  });

  it('4. Document CRUD, PDF Validation, Under Updation, and In-Place Replacement (No Duplicate)', async (t) => {
    if (!dbAvailable) return t.skip('No MongoDB test instance available');

    // Non-PDF file rejected by Multer filter
    const fakeForm = new FormData();
    fakeForm.append('documentName', 'Bad File');
    fakeForm.append('category', 'Personal');
    fakeForm.append('file', new Blob(['hello text'], { type: 'text/plain' }), 'notes.txt');
    const badFileRes = await apiFetch('/documents', { method: 'POST', token: userAToken, body: fakeForm });
    assert.equal(badFileRes.status, 400);

    // Create Document with valid PDF metadata
    const createDoc = await apiFetch('/documents', {
      method: 'POST',
      token: userAToken,
      body: {
        documentName: 'Indian Passport',
        category: 'Government',
        description: 'Original passport',
        issueDate: '2020-01-01',
        expiryDate: futureDate(15),
        fileUrl: 'https://res.cloudinary.com/demo/raw/upload/passport_v1.pdf',
        publicId: 'doccare/passport_v1.pdf',
        fileName: 'passport_v1.pdf',
        fileSize: 102400,
        mimeType: 'application/pdf',
      },
    });
    assert.equal(createDoc.status, 201);
    docAId = createDoc.json.data.document._id;
    assert.equal(createDoc.json.data.remindersScheduled, 7, 'Should schedule 10,7,5,3,2,1,0 day reminders');

    // Mark Under Updation -> pauses reminders & preserves original file
    const updationRes = await apiFetch(`/documents/${docAId}/under-updation`, {
      method: 'PUT',
      token: userAToken,
      body: { enable: true, notes: 'Submitted for renewal' },
    });
    assert.equal(updationRes.status, 200);
    assert.equal(updationRes.json.data.document.status, 'Under Updation');
    assert.equal(updationRes.json.data.document.originalFileUrl, 'https://res.cloudinary.com/demo/raw/upload/passport_v1.pdf');
    assert.equal(updationRes.json.data.pausedReminders, 7);

    // Replace Document -> updates SAME logical record, sets Active, archives v1, resets reminders
    const replaceRes = await apiFetch(`/documents/${docAId}/replace`, {
      method: 'PUT',
      token: userAToken,
      body: {
        documentName: 'Indian Passport (Renewed)',
        expiryDate: futureDate(30),
        fileUrl: 'https://res.cloudinary.com/demo/raw/upload/passport_v2.pdf',
        publicId: 'doccare/passport_v2.pdf',
        fileName: 'passport_v2.pdf',
        fileSize: 150000,
        mimeType: 'application/pdf',
        notes: 'Renewed valid 10 years',
      },
    });
    assert.equal(replaceRes.status, 200);
    assert.equal(replaceRes.json.data.document._id, docAId, 'Must update the exact same logical record');
    assert.equal(replaceRes.json.data.document.status, 'Active');
    assert.equal(replaceRes.json.data.document.versionHistory.length, 1);
    assert.equal(replaceRes.json.data.remindersScheduled, 7);

    const totalDocsForAlice = await Document.countDocuments({ userId: replaceRes.json.data.document.userId });
    assert.equal(totalDocsForAlice, 1, 'Replacement must not create a duplicate document');

    // Download endpoint works for owner
    const dl = await apiFetch(`/documents/${docAId}/download`, { token: userAToken });
    assert.equal(dl.status, 200);
    assert.equal(dl.json.data.viewUrl, 'https://res.cloudinary.com/demo/raw/upload/passport_v2.pdf');

    // User B cannot access, edit, download, stream PDF, or delete User A's document!
    const crossGet = await apiFetch(`/documents/${docAId}`, { token: userBToken });
    assert.equal(crossGet.status, 404);
    const crossDl = await apiFetch(`/documents/${docAId}/download`, { token: userBToken });
    assert.equal(crossDl.status, 404);
    const crossStream = await apiFetch(`/files/documents/${docAId}`, { token: userBToken });
    assert.equal(crossStream.status, 404);
    const unauthStream = await apiFetch(`/files/documents/${docAId}`);
    assert.equal(unauthStream.status, 401);
    const crossDel = await apiFetch(`/documents/${docAId}`, { method: 'DELETE', token: userBToken });
    assert.equal(crossDel.status, 404);
  });

  it('5. Bill CRUD, Mark Paid removes previous pending bill & cancels reminders, plus optional Next Cycle & Bill/Warranty/Service OCR routes', async (t) => {
    if (!dbAvailable) return t.skip('No MongoDB test instance available');

    // Create an earlier pending bill + current recurring bill for the same biller
    const oldPendingBill = await apiFetch('/bills', {
      method: 'POST',
      token: userAToken,
      body: {
        billName: 'Electricity Bill',
        category: 'Electricity',
        amount: 1300,
        dueDate: futureDate(5),
        isRecurring: true,
        frequency: 'Monthly',
      },
    });
    assert.equal(oldPendingBill.status, 201);

    const createBill = await apiFetch('/bills', {
      method: 'POST',
      token: userAToken,
      body: {
        billName: 'Electricity Bill',
        category: 'Electricity',
        amount: 1450,
        dueDate: futureDate(12),
        isRecurring: true,
        frequency: 'Monthly',
      },
    });
    assert.equal(createBill.status, 201);
    billAId = createBill.json.data.bill._id;
    assert.equal(createBill.json.data.remindersScheduled, 7);

    // Default Mark Paid -> marks bill Paid, cancels reminders, removes previous pending copy, leaves 0 pending bills!
    const payRes = await apiFetch(`/bills/${billAId}/pay`, {
      method: 'PUT',
      token: userAToken,
      body: {},
    });
    assert.equal(payRes.status, 200);
    assert.equal(payRes.json.data.bill.paymentStatus, 'Paid');
    assert.equal(payRes.json.data.cancelledReminders, 7);
    assert.equal(payRes.json.data.removedPreviousPendingCount, 1, 'Previous pending bill must be removed');
    assert.equal(payRes.json.data.nextBill, null, 'Should not auto-create a surprise pending bill on Mark Paid');

    // Verify summary now has 0 Pending, 0 Overdue, 1 Paid
    const listAfterPay = await apiFetch('/bills', { token: userAToken });
    assert.equal(listAfterPay.status, 200);
    assert.equal(listAfterPay.json.data.summary.pendingCount, 0);
    assert.equal(listAfterPay.json.data.summary.overdueCount, 0);
    assert.equal(listAfterPay.json.data.summary.paidCount, 1);

    // Explicit Next Cycle endpoint works on demand
    const nextRes = await apiFetch(`/bills/${billAId}/next-cycle`, {
      method: 'POST',
      token: userAToken,
      body: {},
    });
    assert.equal(nextRes.status, 201);
    assert.equal(nextRes.json.data.bill.paymentStatus, 'Pending');

    // Confirm zero pending reminders remain for the paid bill
    const remainingPending = await Reminder.countDocuments({
      relatedRecordType: 'Bill',
      relatedRecordId: billAId,
      deliveryStatus: 'pending',
    });
    assert.equal(remainingPending, 0);

    // Verify new OCR extract endpoints exist & reject non-PDF uploads cleanly
    for (const ocrPath of ['/bills/extract-ocr', '/warranties/extract-ocr', '/service-records/extract-ocr']) {
      const badForm = new FormData();
      badForm.append('file', new Blob(['not a pdf'], { type: 'text/plain' }), 'sample.txt');
      const ocrBad = await apiFetch(ocrPath, { method: 'POST', token: userAToken, body: badForm });
      assert.equal(ocrBad.status, 400, `${ocrPath} must reject non-PDF files`);
    }

    // Cross-user isolation on bills
    const crossBill = await apiFetch(`/bills/${billAId}`, { token: userBToken });
    assert.equal(crossBill.status, 404);
  });

  it('6. Warranty CRUD & Service Record CRUD', async (t) => {
    if (!dbAvailable) return t.skip('No MongoDB test instance available');

    const createWarranty = await apiFetch('/warranties', {
      method: 'POST',
      token: userAToken,
      body: {
        productName: 'ThinkPad X1',
        brand: 'Lenovo',
        category: 'Electronics',
        purchaseDate: '2026-01-01',
        warrantyStartDate: '2026-01-01',
        warrantyEndDate: futureDate(20),
      },
    });
    assert.equal(createWarranty.status, 201);
    warrantyAId = createWarranty.json.data.warranty._id;

    const createService = await apiFetch('/service-records', {
      method: 'POST',
      token: userAToken,
      body: {
        relatedWarrantyId: warrantyAId,
        productName: 'ThinkPad X1',
        serviceDate: '2026-06-15',
        serviceCentre: 'Lenovo Authorized Care',
        description: 'Thermal paste & fan cleaning',
        amountPaid: 850,
        nextServiceDate: futureDate(25),
      },
    });
    assert.equal(createService.status, 201);
    serviceAId = createService.json.data.serviceRecord._id;

    // Cross-user isolation: User B cannot link to User A's warranty
    const stealWarranty = await apiFetch('/service-records', {
      method: 'POST',
      token: userBToken,
      body: {
        relatedWarrantyId: warrantyAId,
        productName: 'Stolen Ref',
        serviceDate: '2026-06-15',
        serviceCentre: 'Hub',
        description: 'Attempted cross-user ref',
      },
    });
    assert.equal(stealWarranty.status, 404);

    // Verify warranty detail includes linked service history
    const viewW = await apiFetch(`/warranties/${warrantyAId}`, { token: userAToken });
    assert.equal(viewW.status, 200);
    assert.equal(viewW.json.data.serviceHistory.length, 1);
  });

  it('7. Reminders Duplicate Prevention, Due Reminder Processing, Notifications & Dashboard Integration', async (t) => {
    if (!dbAvailable) return t.skip('No MongoDB test instance available');

    const pastIso = new Date(Date.now() - 60 * 1000).toISOString();
    const customKey = 'custom-dup-test-key-001';

    const rem1 = await apiFetch('/reminders', {
      method: 'POST',
      token: userAToken,
      body: {
        title: 'Due Custom Alert',
        message: 'Check insurance renewal paperwork',
        scheduledDate: pastIso,
        idempotencyKey: customKey,
      },
    });
    assert.equal(rem1.status, 201);
    reminderAId = rem1.json.data.reminder._id;

    // Duplicate idempotencyKey rejected (409)
    const remDup = await apiFetch('/reminders', {
      method: 'POST',
      token: userAToken,
      body: {
        title: 'Due Custom Alert',
        message: 'Duplicate attempt',
        scheduledDate: pastIso,
        idempotencyKey: customKey,
      },
    });
    assert.equal(remDup.status, 409);

    // Trigger due reminder processing via Cloud Scheduler header (works even when logged out!)
    const cronRes = await apiFetch('/reminders/process-due', {
      method: 'POST',
      headers: { 'X-Cron-Secret': process.env.CRON_SECRET },
    });
    assert.equal(cronRes.status, 200);
    assert.ok(cronRes.json.data.reminderSummary.sent >= 1);

    // Verify Notification Centre received it with honest delivery status
    const notifs = await apiFetch('/notifications', { token: userAToken });
    assert.equal(notifs.status, 200);
    const matching = notifs.json.data.notifications.find((n) => n.title === 'Due Custom Alert');
    assert.ok(matching, 'Notification must be created for sent reminder');
    assert.equal(matching.isRead, false);
    assert.equal(matching.deliveryStatus.inApp.status, 'delivered');
    assert.equal(matching.deliveryStatus.email.status, 'not_configured');
    assert.equal(matching.deliveryStatus.sms, undefined);

    // Mark notification as read & mark all as read
    const readOne = await apiFetch(`/notifications/${matching._id}/read`, { method: 'PUT', token: userAToken });
    assert.equal(readOne.status, 200);
    assert.equal(readOne.json.data.notification.isRead, true);

    const readAll = await apiFetch('/notifications/read-all', { method: 'PUT', token: userAToken });
    assert.equal(readAll.status, 200);

    // Dashboard, Global Search & Categories
    const dash = await apiFetch('/dashboard', { token: userAToken });
    assert.equal(dash.status, 200);
    assert.equal(dash.json.data.stats.totalDocuments, 1);
    assert.equal(dash.json.data.stats.totalWarranties, 1);
    assert.equal(dash.json.data.stats.totalServiceRecords, 1);

    const search = await apiFetch('/search?q=Passport', { token: userAToken });
    assert.equal(search.status, 200);
    assert.equal(search.json.data.documents.length, 1);

    const cats = await apiFetch('/categories', { token: userAToken });
    assert.equal(cats.status, 200);
    assert.ok(cats.json.data.documents.length === 6);
    assert.ok(cats.json.data.documents.some((c) => c.name === 'Medical'));

    // Clean up deletion tests
    const delService = await apiFetch(`/service-records/${serviceAId}`, { method: 'DELETE', token: userAToken });
    assert.equal(delService.status, 200);
    const delRem = await apiFetch(`/reminders/${reminderAId}`, { method: 'DELETE', token: userAToken });
    assert.equal(delRem.status, 200);
  });

  it('8. Dark Theme Setting, Medical Category, Emergency Vault (Family PIN, Always Up-to-Date, Leaked PIN Reset & Revoke)', async (t) => {
    if (!dbAvailable) return t.skip('No MongoDB test instance available');

    // 1. Dark theme toggle persists in MongoDB
    const themeRes = await apiFetch('/settings', {
      method: 'PUT',
      token: userAToken,
      body: { theme: 'dark' },
    });
    assert.equal(themeRes.status, 200);
    assert.equal(themeRes.json.data.user.theme, 'dark');

    // 2. Upload a Medical document marked Add to Emergency (appears in BOTH Documents & Emergency Vault)
    const medDoc = await apiFetch('/documents', {
      method: 'POST',
      token: userAToken,
      body: {
        documentName: 'Health Insurance Policy',
        category: 'Medical',
        description: 'Family floater policy',
        issueDate: '2026-01-01',
        expiryDate: futureDate(60),
        fileUrl: 'https://res.cloudinary.com/demo/raw/upload/health_policy.pdf',
        fileName: 'health_policy.pdf',
        fileSize: 20480,
        isEmergency: true,
      },
    });
    assert.equal(medDoc.status, 201);
    assert.equal(medDoc.json.data.document.category, 'Medical');
    assert.equal(medDoc.json.data.document.isEmergency, true);
    const medDocId = medDoc.json.data.document._id;

    // Upload a private non-emergency document to confirm strict isolation
    const privateDoc = await apiFetch('/documents', {
      method: 'POST',
      token: userAToken,
      body: {
        documentName: 'Private Tax Return',
        category: 'Financial',
        fileUrl: 'https://res.cloudinary.com/demo/raw/upload/tax.pdf',
        fileName: 'tax.pdf',
        fileSize: 10240,
        isEmergency: false,
      },
    });
    assert.equal(privateDoc.status, 201);
    const privateDocId = privateDoc.json.data.document._id;

    // 3. Save Medical ID Card
    const medInfo = await apiFetch('/emergency/medical-info', {
      method: 'PUT',
      token: userAToken,
      body: {
        bloodGroup: 'O+',
        allergies: 'Penicillin',
        medicalNotes: 'Policy #998877',
        trustedContactName: 'Brother',
        trustedContactRelation: 'Brother',
        trustedContactPhone: '+919876500001',
      },
    });
    assert.equal(medInfo.status, 200);
    assert.equal(medInfo.json.data.emergencyVault.bloodGroup, 'O+');

    // 4. Set Secret PIN & Trusted Member Email (Active Until Revoked)
    const setupRes = await apiFetch('/emergency/setup-access', {
      method: 'POST',
      token: userAToken,
      body: {
        pin: '2026',
        trustedName: 'Brother',
        trustedEmail: 'brother@example.com',
        expiryOption: 'never',
      },
    });
    assert.equal(setupRes.status, 200);
    assert.ok(setupRes.json.data.shareUrl.includes('emergency-view.html?token='));
    assert.ok(setupRes.json.data.qrImageUrl, 'Must return a QR image URL included in the emergency email');
    const token1 = new URL(setupRes.json.data.shareUrl).searchParams.get('token');
    assert.ok(token1);

    // 4b. Verify scannable PNG QR endpoint returns a genuine PNG image for active token
    const qrRes = await fetch(`${baseUrl}/emergency/shared/${encodeURIComponent(token1)}/qr.png`);
    assert.equal(qrRes.status, 200);
    assert.equal(qrRes.headers.get('content-type'), 'image/png');
    const qrBuf = Buffer.from(await qrRes.arrayBuffer());
    assert.equal(qrBuf.subarray(0, 4).toString('hex'), '89504e47', 'QR endpoint must return valid PNG bytes');

    // 5. Public status check works without login and leaks zero docs
    const status1 = await apiFetch(`/emergency/shared/${token1}/status`);
    assert.equal(status1.status, 200);
    assert.equal(status1.json.data.requiresPin, true);
    assert.equal(status1.json.data.documents, undefined);

    // Wrong PIN rejected (401)
    const badPin = await apiFetch(`/emergency/shared/${token1}/unlock`, {
      method: 'POST',
      body: { pin: '9999' },
    });
    assert.equal(badPin.status, 401);

    // Correct PIN unlocks ONLY Emergency docs (strictly excludes Private Tax Return!)
    const unlock1 = await apiFetch(`/emergency/shared/${token1}/unlock`, {
      method: 'POST',
      body: { pin: '2026' },
    });
    assert.equal(unlock1.status, 200);
    assert.equal(unlock1.json.data.medicalInfo.bloodGroup, 'O+');
    assert.equal(unlock1.json.data.documents.length, 1);
    assert.equal(unlock1.json.data.documents[0].documentName, 'Health Insurance Policy');

    // Direct attempt to fetch non-emergency private doc using emergency viewToken is strictly blocked (404)
    const stealPrivate = await apiFetch(
      `/emergency/shared/${token1}/documents/${privateDocId}/file?viewToken=${encodeURIComponent(unlock1.json.data.viewToken)}`
    );
    assert.equal(stealPrivate.status, 404);

    // 6. Always Up-to-Date Automatically: pinning a 2nd doc later immediately shows on the SAME saved link!
    const pinSecond = await apiFetch(`/emergency/documents/${privateDocId}/toggle`, {
      method: 'PATCH',
      token: userAToken,
      body: { isEmergency: true },
    });
    assert.equal(pinSecond.status, 200);

    const unlockUpdated = await apiFetch(`/emergency/shared/${token1}/unlock`, {
      method: 'POST',
      body: { pin: '2026' },
    });
    assert.equal(unlockUpdated.status, 200);
    assert.equal(unlockUpdated.json.data.documents.length, 2);

    // 7. Leaked PIN Reset: new PIN generates new link & immediately invalidates old link
    const resetRes = await apiFetch('/emergency/reset-pin', {
      method: 'POST',
      token: userAToken,
      body: {
        pin: '4829',
        trustedEmail: 'brother@example.com',
        expiryOption: 'never',
      },
    });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.json.data.isReset, true);
    const token2 = new URL(resetRes.json.data.shareUrl).searchParams.get('token');
    assert.notEqual(token2, token1);

    // Old leaked link is now rejected (404)
    const oldLinkCheck = await apiFetch(`/emergency/shared/${token1}/status`);
    assert.equal(oldLinkCheck.status, 404);

    // New link rejects old PIN, accepts new PIN
    const oldPinOnNewLink = await apiFetch(`/emergency/shared/${token2}/unlock`, {
      method: 'POST',
      body: { pin: '2026' },
    });
    assert.equal(oldPinOnNewLink.status, 401);

    const newPinOnNewLink = await apiFetch(`/emergency/shared/${token2}/unlock`, {
      method: 'POST',
      body: { pin: '4829' },
    });
    assert.equal(newPinOnNewLink.status, 200);
    assert.equal(newPinOnNewLink.json.data.documents.length, 2);

    // 8. Revoke access immediately kills the active link
    const revokeRes = await apiFetch('/emergency/revoke', { method: 'DELETE', token: userAToken });
    assert.equal(revokeRes.status, 200);

    const afterRevoke = await apiFetch(`/emergency/shared/${token2}/status`);
    assert.equal(afterRevoke.status, 404);

    // Cleanup test docs
    await apiFetch(`/documents/${medDocId}`, { method: 'DELETE', token: userAToken });
    await apiFetch(`/documents/${privateDocId}`, { method: 'DELETE', token: userAToken });
  });
});
