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

  it('3. Login (2FA Email OTP, Expired OTP), Forgot/Reset Password, and Profile OTP Updates (Email/Phone/Password)', async (t) => {
    if (!dbAvailable) return t.skip('No MongoDB test instance available');

    // Incorrect password rejected
    const badLogin = await apiFetch('/login', {
      method: 'POST',
      body: { identifier: 'alice@example.com', password: 'WrongPassword@1' },
    });
    assert.equal(badLogin.status, 401);

    // Correct password triggers 2FA Email OTP
    const goodLogin = await apiFetch('/login', {
      method: 'POST',
      body: { identifier: '+919876543210', password: 'StrongPassword@123' },
    });
    assert.equal(goodLogin.status, 200);
    assert.equal(goodLogin.json.data.requiresTwoStep, true);
    assert.equal(goodLogin.json.data.identifier, 'alice@example.com');
    assert.ok(goodLogin.json.data._testOtp);

    // Simulate expired OTP
    await User.updateOne({ email: 'alice@example.com' }, { $set: { 'otp.expiresAt': new Date(Date.now() - 10000) } });
    const expiredRes = await apiFetch('/auth/verify-otp', {
      method: 'POST',
      body: { identifier: 'alice@example.com', otp: goodLogin.json.data._testOtp, type: 'login_2fa' },
    });
    assert.equal(expiredRes.status, 400);
    assert.equal(expiredRes.json.code, 'OTP_EXPIRED');

    // Fresh login OTP verification succeeds
    const freshLogin = await apiFetch('/login', {
      method: 'POST',
      body: { identifier: 'alice@example.com', password: 'StrongPassword@123' },
    });
    const verifyLoginOtp = await apiFetch('/auth/verify-otp', {
      method: 'POST',
      body: { identifier: 'alice@example.com', otp: freshLogin.json.data._testOtp, type: 'login_2fa' },
    });
    assert.equal(verifyLoginOtp.status, 200);
    assert.ok(verifyLoginOtp.json.data.token);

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

    // Profile Update 2: Change Phone sends OTP to current registered email (NOT SMS)
    const reqPhoneChange = await apiFetch('/profile/change-phone', {
      method: 'POST',
      token: userAToken,
      body: { countryCode: '+91', phoneNumber: '9876501122' },
    });
    assert.equal(reqPhoneChange.status, 200);
    assert.equal(reqPhoneChange.json.data.sentToEmail, 'alice@example.com');
    assert.equal(reqPhoneChange.json.data.delivery.sms, null, 'SMS must not be used for OTPs');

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

    // Forgot Password -> Verify Reset OTP -> Reset Password -> Login with New Password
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

    // Old password fails; new password succeeds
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

    // User B cannot access, edit, download, or delete User A's document!
    const crossGet = await apiFetch(`/documents/${docAId}`, { token: userBToken });
    assert.equal(crossGet.status, 404);
    const crossDl = await apiFetch(`/documents/${docAId}/download`, { token: userBToken });
    assert.equal(crossDl.status, 404);
    const crossDel = await apiFetch(`/documents/${docAId}`, { method: 'DELETE', token: userBToken });
    assert.equal(crossDel.status, 404);
  });

  it('5. Bill CRUD, Payment Update, Recurring Next Bill Cycle, and Paid Bill Excluded from Reminders', async (t) => {
    if (!dbAvailable) return t.skip('No MongoDB test instance available');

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

    // Mark Paid -> cancels current bill reminders AND spawns next monthly cycle
    const payRes = await apiFetch(`/bills/${billAId}/pay`, {
      method: 'PUT',
      token: userAToken,
      body: {},
    });
    assert.equal(payRes.status, 200);
    assert.equal(payRes.json.data.bill.paymentStatus, 'Paid');
    assert.equal(payRes.json.data.cancelledReminders, 7);
    assert.ok(payRes.json.data.nextBill, 'Recurring bill should create next cycle bill');
    assert.equal(payRes.json.data.nextBill.paymentStatus, 'Pending');

    // Confirm zero pending reminders remain for the paid bill
    const remainingPending = await Reminder.countDocuments({
      relatedRecordType: 'Bill',
      relatedRecordId: billAId,
      deliveryStatus: 'pending',
    });
    assert.equal(remainingPending, 0);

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
    assert.equal(matching.deliveryStatus.sms.status, 'not_configured');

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
    assert.ok(cats.json.data.documents.length === 5);

    // Clean up deletion tests
    const delService = await apiFetch(`/service-records/${serviceAId}`, { method: 'DELETE', token: userAToken });
    assert.equal(delService.status, 200);
    const delRem = await apiFetch(`/reminders/${reminderAId}`, { method: 'DELETE', token: userAToken });
    assert.equal(delRem.status, 200);
  });
});
