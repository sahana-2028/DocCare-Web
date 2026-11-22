/**
 * DocCare Unit Tests (tests/unit.test.js)
 * Tests core business logic, validators, OTP security, recurring bill math,
 * OCR parsing, PDF magic-byte verification, JWT/cookie extraction, and service honesty.
 */

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-unit-secret-key-at-least-32-chars-long';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { evaluatePasswordStrength, normalizePhone, normalizePhoneIdentifier } = require('../backend/src/utils/passwordUtils');
const {
  calculateNextRecurringDate,
  computeScheduledDateForInterval,
  isValidTimezone,
  toIsoDateKey,
} = require('../backend/src/utils/dateUtils');
const { signAuthToken, verifyAuthToken, extractTokenFromRequest, AUTH_COOKIE_NAME } = require('../backend/src/utils/tokenUtils');
const { validateRegister, validateLogin, validatePasswordReset } = require('../backend/src/validators/authValidator');
const { validateDocumentInput } = require('../backend/src/validators/documentValidator');
const { validateBillInput } = require('../backend/src/validators/billValidator');
const { validateWarrantyInput } = require('../backend/src/validators/warrantyValidator');
const { validateServiceRecordInput } = require('../backend/src/validators/serviceRecordValidator');
const { analyzeExtractedText } = require('../backend/src/services/ocrService');
const { verifyPdfMagicBytes } = require('../backend/src/middleware/uploadMiddleware');
const { buildIdempotencyKey } = require('../backend/src/services/reminderService');
const { sendEmail } = require('../backend/src/services/emailService');
const { sendSms } = require('../backend/src/services/smsService');
const { assertCloudinaryReady } = require('../backend/src/config/cloudinary');
const User = require('../database/models/User');

test('Password strength evaluates Very Weak, Medium, and Strong accurately', () => {
  assert.equal(evaluatePasswordStrength('12345').level, 'Very Weak');
  assert.equal(evaluatePasswordStrength('password').level, 'Very Weak');
  assert.equal(evaluatePasswordStrength('Password1').level, 'Medium');
  assert.equal(evaluatePasswordStrength('StrongPass@2026').level, 'Strong');
});

test('Phone normalization defaults to +91 and normalizes formatting', () => {
  const res1 = normalizePhone('+91', '98765-43210');
  assert.equal(res1.countryCode, '+91');
  assert.equal(res1.localPhoneNumber, '9876543210');
  assert.equal(res1.phoneNumber, '+919876543210');

  const res2 = normalizePhone('+91', '09876543210');
  assert.equal(res2.phoneNumber, '+919876543210');

  assert.equal(normalizePhoneIdentifier('9876543210'), '+919876543210');
  assert.equal(normalizePhoneIdentifier('+1 415 555 2671'), '+14155552671');
});

test('Recurring bill date calculation handles Weekly, Monthly clamping, Quarterly, and Leap Years', () => {
  assert.equal(toIsoDateKey(calculateNextRecurringDate('2026-01-10T00:00:00Z', 'Weekly')), '2026-01-17');
  // Jan 31 + 1 month -> Feb 28 (non-leap year 2026)
  assert.equal(toIsoDateKey(calculateNextRecurringDate('2026-01-31T00:00:00Z', 'Monthly')), '2026-02-28');
  // Jan 31 + 1 month -> Feb 29 (leap year 2028)
  assert.equal(toIsoDateKey(calculateNextRecurringDate('2028-01-31T00:00:00Z', 'Monthly')), '2028-02-29');
  // Nov 30 + 3 months (Quarterly) -> Feb 28
  assert.equal(toIsoDateKey(calculateNextRecurringDate('2025-11-30T00:00:00Z', 'Quarterly')), '2026-02-28');
  // Feb 29 2024 + 1 year -> Feb 28 2025
  assert.equal(toIsoDateKey(calculateNextRecurringDate('2024-02-29T00:00:00Z', 'Yearly')), '2025-02-28');
  assert.equal(calculateNextRecurringDate('2026-01-10T00:00:00Z', 'None'), null);
});

test('Reminder scheduling respects intervals and timezones', () => {
  assert.equal(isValidTimezone('Asia/Kolkata'), true);
  assert.equal(isValidTimezone('Invalid/Timezone'), false);

  const scheduled = computeScheduledDateForInterval('2026-12-20T00:00:00Z', 10, 'Asia/Kolkata');
  assert.ok(scheduled instanceof Date);
  // 2026-12-10 09:00 IST is 2026-12-10 03:30 UTC
  assert.equal(scheduled.toISOString(), '2026-12-10T03:30:00.000Z');
});

test('Idempotency key is deterministic per record, date, and interval', () => {
  const k1 = buildIdempotencyKey({
    userId: 'u1',
    relatedRecordType: 'Document',
    relatedRecordId: 'd1',
    targetDate: '2027-05-01T00:00:00Z',
    reminderType: '7_days_before',
  });
  const k2 = buildIdempotencyKey({
    userId: 'u1',
    relatedRecordType: 'Document',
    relatedRecordId: 'd1',
    targetDate: '2027-05-01T00:00:00Z',
    reminderType: '7_days_before',
  });
  const k3 = buildIdempotencyKey({
    userId: 'u1',
    relatedRecordType: 'Document',
    relatedRecordId: 'd1',
    targetDate: '2028-05-01T00:00:00Z',
    reminderType: '7_days_before',
  });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
});

test('JWT signing, verification, and cookie vs Bearer token extraction', () => {
  const token = signAuthToken('507f1f77bcf86cd799439011');
  const decoded = verifyAuthToken(token);
  assert.equal(decoded.id, '507f1f77bcf86cd799439011');

  assert.equal(extractTokenFromRequest({ cookies: { [AUTH_COOKIE_NAME]: token }, headers: {} }), token);
  assert.equal(extractTokenFromRequest({ cookies: {}, headers: { authorization: `Bearer ${token}` } }), token);
  assert.equal(extractTokenFromRequest({ cookies: {}, headers: {} }), null);
});

test('User model OTP is hashed (never plaintext), enforces expiry, attempt limits, and prevents reuse', () => {
  const u = new User({
    username: 'otp_tester',
    email: 'otp@example.com',
    countryCode: '+91',
    localPhoneNumber: '9876543210',
    phoneNumber: '+919876543210',
    password: 'StrongPassword@1',
  });

  u.setOtp('654321', 'email_verification', { ttlMinutes: 10, maxAttempts: 2 });
  assert.notEqual(u.otp.codeHash, '654321', 'OTP must be hashed, never stored in plaintext');

  // Wrong OTP increments attempts
  const bad1 = u.verifyOtp('111111', 'email_verification');
  assert.equal(bad1.valid, false);
  assert.equal(bad1.reason, 'OTP_INVALID');
  assert.equal(u.otp.attempts, 1);

  // Correct OTP succeeds once
  const ok = u.verifyOtp('654321', 'email_verification');
  assert.equal(ok.valid, true);

  // Reuse immediately rejected
  const replay = u.verifyOtp('654321', 'email_verification');
  assert.equal(replay.valid, false);
  assert.equal(replay.reason, 'OTP_ALREADY_USED');

  // Expired OTP rejected
  u.setOtp('999888', 'password_reset', { ttlMinutes: 10, maxAttempts: 3 });
  u.otp.expiresAt = new Date(Date.now() - 5000);
  const expired = u.verifyOtp('999888', 'password_reset');
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, 'OTP_EXPIRED');

  // Max attempts enforced
  u.setOtp('222333', 'login_2fa', { ttlMinutes: 10, maxAttempts: 2 });
  u.verifyOtp('000000', 'login_2fa');
  u.verifyOtp('000001', 'login_2fa');
  const blocked = u.verifyOtp('222333', 'login_2fa');
  assert.equal(blocked.valid, false);
  assert.equal(blocked.reason, 'OTP_MAX_ATTEMPTS');
});

test('Validators enforce required fields and business constraints', () => {
  const badReg = validateRegister({
    username: 'ab',
    email: 'not-an-email',
    phoneNumber: '123',
    password: 'weak',
    confirmPassword: 'different',
  });
  assert.equal(badReg.valid, false);
  assert.ok(badReg.errors.length >= 4);

  const badDoc = validateDocumentInput({
    documentName: 'Passport',
    category: 'InvalidCategory',
    issueDate: '2027-01-01',
    expiryDate: '2026-01-01',
  });
  assert.equal(badDoc.valid, false);

  const badBill = validateBillInput({
    billName: 'Power',
    category: 'Electricity',
    amount: -50,
    dueDate: '2026-12-01',
    isRecurring: true,
    frequency: 'None',
  });
  assert.equal(badBill.valid, false);

  const badWarranty = validateWarrantyInput({
    productName: 'Laptop',
    warrantyStartDate: '2027-01-01',
    warrantyEndDate: '2026-01-01',
  });
  assert.equal(badWarranty.valid, false);

  const goodService = validateServiceRecordInput({
    productName: 'AC',
    serviceDate: '2026-10-01',
    serviceCentre: 'Official Hub',
    description: 'Gas refill & coil wash',
    amountPaid: 1200,
  });
  assert.equal(goodService.valid, true);

  const badLogin = validateLogin({});
  assert.equal(badLogin.valid, false);

  const badReset = validatePasswordReset({ identifier: 'a@b.com', otp: '123456', newPassword: 'Strong@Password1', confirmPassword: 'mismatch' });
  assert.equal(badReset.valid, false);
});

test('OCR analyzer extracts issue/expiry dates from text PDFs and honestly flags scanned PDFs', () => {
  const extracted = analyzeExtractedText(
    'INDIAN PASSPORT\nDate of Issue: 15/06/2020\nDate of Expiry: 14/06/2030\nHolder: Sahana'
  );
  assert.equal(extracted.status, 'extracted');
  assert.equal(extracted.detectedDocumentName, 'INDIAN PASSPORT');
  assert.equal(extracted.detectedIssueDate, '2020-06-15');
  assert.equal(extracted.detectedExpiryDate, '2030-06-14');

  const receipt = analyzeExtractedText('3RD YEAR FEE RECEIPT\nDate: 17/08/2026\nAmount Paid: INR 45000');
  assert.equal(receipt.status, 'extracted');
  assert.equal(receipt.detectedIssueDate, '2026-08-17');
  assert.equal(receipt.detectedExpiryDate, null);

  const scanned = analyzeExtractedText('   ');
  assert.equal(scanned.status, 'no_text_detected');
  assert.match(scanned.message, /scanned/i);
});

test('PDF magic-bytes verification accepts real %PDF- files and rejects disguised files', async () => {
  const tmpDir = os.tmpdir();
  const validPath = path.join(tmpDir, `doccare-valid-${Date.now()}.pdf`);
  const fakePath = path.join(tmpDir, `doccare-fake-${Date.now()}.pdf`);

  await fs.promises.writeFile(validPath, '%PDF-1.4\n%fake body');
  await fs.promises.writeFile(fakePath, 'NOT A PDF FILE');

  try {
    await assert.doesNotReject(() => verifyPdfMagicBytes(validPath));
    await assert.rejects(() => verifyPdfMagicBytes(fakePath), { code: 'INVALID_PDF_SIGNATURE' });
  } finally {
    await fs.promises.unlink(validPath).catch(() => {});
    await fs.promises.unlink(fakePath).catch(() => {});
  }
});

test('External services honestly report unconfigured status when credentials are missing', async () => {
  delete process.env.EMAIL_WEBHOOK_URL;
  delete process.env.EMAIL_WEBHOOK_SECRET;
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  delete process.env.SMS_PROVIDER;
  delete process.env.SMS_PROVIDER_CREDENTIALS;
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_PHONE_NUMBER;
  delete process.env.CLOUDINARY_CLOUD_NAME;

  const emailRes = await sendEmail({ to: 'test@example.com', subject: 'Hi', text: 'Hi' });
  assert.equal(emailRes.delivered, false);
  assert.equal(emailRes.status, 'not_configured');

  const smsRes = await sendSms({ to: '+919876543210', message: 'Hi' });
  assert.equal(smsRes.delivered, false);
  assert.equal(smsRes.status, 'not_configured');

  assert.throws(() => assertCloudinaryReady(), { code: 'STORAGE_NOT_CONFIGURED' });
});
