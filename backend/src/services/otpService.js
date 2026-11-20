const crypto = require('crypto');
const { sendOtpEmail } = require('./emailService');
const { sendOtpSms } = require('./smsService');

const PURPOSE_LABELS = {
  email_verification: 'Email Verification',
  phone_verification: 'Phone Verification',
  login_2fa: 'Two-Step Login',
  password_reset: 'Password Reset',
  email_change: 'Email Change Verification',
  phone_change: 'Phone Change Verification',
};

/**
 * Generates a cryptographically strong 6-digit numeric OTP.
 */
function generateNumericOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

/**
 * Issues a hashed OTP on the user document and dispatches it via email and/or SMS.
 * Never falsely claims an OTP was delivered if SMTP or SMS is not configured.
 */
async function issueAndSendOtp(user, { type, channel = 'email', targetEmail = null, targetPhone = null, pendingValue = null, pendingCountryCode = null, ttlMinutes = 10 }) {
  const plainOtp = generateNumericOtp();
  const purposeLabel = PURPOSE_LABELS[type] || 'Account Verification';

  user.setOtp(plainOtp, type, {
    ttlMinutes,
    maxAttempts: 5,
    pendingValue,
    pendingCountryCode,
  });
  await user.save();

  const delivery = {
    email: null,
    sms: null,
    anyDelivered: false,
    setupRequired: false,
    setupHint: null,
  };

  if (channel === 'email' || channel === 'both') {
    const emailResult = await sendOtpEmail({
      to: targetEmail || user.email,
      username: user.username,
      otp: plainOtp,
      purposeLabel,
      ttlMinutes,
    });
    delivery.email = emailResult;
    if (emailResult.delivered) delivery.anyDelivered = true;
  }

  if (channel === 'sms' || channel === 'both') {
    const smsResult = await sendOtpSms({
      to: targetPhone || user.phoneNumber,
      otp: plainOtp,
      purposeLabel,
      ttlMinutes,
    });
    delivery.sms = smsResult;
    if (smsResult.delivered) delivery.anyDelivered = true;
  }

  if (!delivery.anyDelivered) {
    delivery.setupRequired = true;
    const hints = [];
    if (delivery.email && delivery.email.status === 'not_configured') {
      hints.push('Configure SMTP_HOST, SMTP_PORT, SMTP_USER, and SMTP_PASS in backend/.env for email OTP delivery.');
    }
    if (delivery.sms && delivery.sms.status === 'not_configured') {
      hints.push('Configure SMS_PROVIDER and SMS_PROVIDER_CREDENTIALS in backend/.env for SMS OTP delivery.');
    }
    delivery.setupHint =
      hints.join(' ') || 'External OTP delivery failed. Check SMTP/SMS credentials in backend/.env.';

    // In local development only, log the OTP to the server console so the developer can test locally
    // while clearly noting that the OTP was NOT externally emailed/texted.
    if (process.env.NODE_ENV === 'development') {
      console.warn(
        `[DEV-ONLY OTP LOG - NOT EXTERNALLY DELIVERED] User=${user.email} | Purpose=${type} | OTP=${plainOtp} | Expires in ${ttlMinutes}m`
      );
    }
  }

  return {
    expiresAt: user.otp.expiresAt,
    ttlMinutes,
    delivery,
    // Expose plain OTP ONLY in automated unit/integration test runs (never in production or normal HTTP responses)
    ...(process.env.NODE_ENV === 'test' ? { _testOtp: plainOtp } : {}),
  };
}

module.exports = {
  generateNumericOtp,
  issueAndSendOtp,
  PURPOSE_LABELS,
};
