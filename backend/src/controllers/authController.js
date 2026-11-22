const crypto = require('crypto');
const User = require('../../../database/models/User');
const AppError = require('../utils/AppError');
const { sendSuccess, sendCreated } = require('../utils/apiResponse');
const { signAuthToken, setAuthCookie, clearAuthCookie } = require('../utils/tokenUtils');
const { normalizePhone, normalizePhoneIdentifier } = require('../utils/passwordUtils');
const { issueAndSendOtp } = require('../services/otpService');
const { dispatchNotification } = require('../services/notificationService');
const { assertValid } = require('../middleware/validateMiddleware');
const {
  validateRegister,
  validateLogin,
  validateOtpVerification,
  validatePasswordReset,
  validateProfileUpdate,
  validatePasswordChange,
} = require('../validators/authValidator');
const { isCloudinaryConfigured } = require('../config/cloudinary');
const { isEmailConfigured } = require('../config/email');
const { isSmsConfigured } = require('../config/sms');
const validator = require('validator');

/**
 * Helper to look up a user by either email or phone number.
 */
async function findUserByIdentifier(identifier, includeSecrets = false) {
  const trimmed = String(identifier || '').trim();
  const isEmail = trimmed.includes('@');

  let query;
  if (isEmail) {
    query = User.findOne({ email: trimmed.toLowerCase() });
  } else {
    const normalizedPhone = normalizePhoneIdentifier(trimmed);
    const digitsOnly = trimmed.replace(/\D/g, '');
    query = User.findOne({
      $or: [
        { phoneNumber: normalizedPhone },
        { phoneNumber: trimmed },
        ...(digitsOnly ? [{ localPhoneNumber: digitsOnly }] : []),
      ],
    });
  }

  if (includeSecrets) {
    query = query.select(
      '+password +otp.codeHash +otp.expiresAt +otp.attempts +otp.maxAttempts +otp.used +otp.pendingValue +otp.pendingCountryCode +resetTokenHash +resetTokenExpiresAt'
    );
  }
  return query;
}

function hashToken(raw) {
  const secret = process.env.JWT_SECRET || 'doccare-reset-token-pepper';
  return crypto.createHmac('sha256', secret).update(String(raw)).digest('hex');
}

/**
 * POST /api/register
 */
async function register(req, res, next) {
  try {
    const data = assertValid(validateRegister(req.body));

    const existing = await User.findOne({
      $or: [
        { email: data.email },
        { phoneNumber: data.phoneNumber },
        { username: data.username },
      ],
    });

    if (existing) {
      if (existing.email === data.email) {
        throw new AppError('An account with this email address already exists.', 409, 'DUPLICATE_EMAIL');
      }
      if (existing.phoneNumber === data.phoneNumber) {
        throw new AppError('An account with this phone number already exists.', 409, 'DUPLICATE_PHONE');
      }
      throw new AppError('This username is already taken. Please choose another.', 409, 'DUPLICATE_USERNAME');
    }

    const user = await User.create({
      username: data.username,
      email: data.email,
      countryCode: data.countryCode,
      localPhoneNumber: data.localPhoneNumber,
      phoneNumber: data.phoneNumber,
      password: data.password,
      status: 'active',
      isEmailVerified: true,
      isPhoneVerified: false,
      security: {
        twoFactorEnabled: true,
        lastLoginAt: new Date(),
      },
    });

    // No OTP required on initial account creation — log user straight into Dashboard
    const token = signAuthToken(user._id);
    setAuthCookie(res, token);

    return sendCreated(res, {
      message: 'Account created successfully. Welcome to DocCare!',
      data: {
        user: user.toSafeObject(),
        token,
        requiresVerification: false,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/login
 */
async function login(req, res, next) {
  try {
    const { identifier, password } = assertValid(validateLogin(req.body));

    const user = await findUserByIdentifier(identifier, true);
    if (!user) {
      throw new AppError('Invalid email/phone or password.', 401, 'INVALID_CREDENTIALS');
    }

    if (user.status === 'suspended') {
      throw new AppError('Your account has been suspended.', 403, 'ACCOUNT_SUSPENDED');
    }

    const passwordMatches = await user.comparePassword(password);
    if (!passwordMatches) {
      throw new AppError('Invalid email/phone or password.', 401, 'INVALID_CREDENTIALS');
    }

    // Two-step login verification (enabled by default; configurable in Settings)
    // OTP is always sent to the user's registered email address.
    const twoFactorEnabled = user.security?.twoFactorEnabled !== false;
    if (twoFactorEnabled) {
      const otpResult = await issueAndSendOtp(user, {
        type: 'login_2fa',
        targetEmail: user.email,
        ttlMinutes: 10,
      });

      const msg = otpResult.delivery.anyDelivered
        ? 'Password verified. A 6-digit login OTP has been sent to your registered email.'
        : 'Password verified, but email delivery is not configured in backend/.env so the login OTP could not be emailed.';

      return sendSuccess(res, {
        statusCode: 200,
        message: msg,
        data: {
          requiresTwoStep: true,
          otpType: 'login_2fa',
          identifier: user.email,
          otpExpiresAt: otpResult.expiresAt,
          delivery: otpResult.delivery,
          ...(otpResult._testOtp ? { _testOtp: otpResult._testOtp } : {}),
        },
      });
    }

    // Direct login if two-step is turned off by user in Settings
    user.isEmailVerified = true;
    user.status = 'active';
    user.security = user.security || {};
    user.security.lastLoginAt = new Date();
    await user.save();

    const token = signAuthToken(user._id);
    setAuthCookie(res, token);

    return sendSuccess(res, {
      message: 'Login successful.',
      data: {
        user: user.toSafeObject(),
        token,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/verify-otp
 * Handles: email_verification, phone_verification, login_2fa
 */
async function verifyOtp(req, res, next) {
  try {
    const { identifier, otp, type } = assertValid(validateOtpVerification(req.body));

    const user = await findUserByIdentifier(identifier, true);
    if (!user) {
      throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');
    }

    const expectedType = type || user.otp?.type;
    const verification = user.verifyOtp(otp, expectedType);

    if (!verification.valid) {
      // Save incremented attempt count
      await user.save();
      const statusCode = verification.reason === 'OTP_MAX_ATTEMPTS' ? 429 : 400;
      throw new AppError(verification.message, statusCode, verification.reason);
    }

    if (verification.otpType === 'email_verification' || verification.otpType === 'login_2fa') {
      user.isEmailVerified = true;
      user.status = 'active';
    } else if (verification.otpType === 'phone_verification') {
      user.isPhoneVerified = true;
    }

    user.security = user.security || {};
    user.security.lastLoginAt = new Date();
    user.clearOtp();
    await user.save();

    const token = signAuthToken(user._id);
    setAuthCookie(res, token);

    return sendSuccess(res, {
      message: 'Verification successful. You are now signed in.',
      data: {
        user: user.toSafeObject(),
        token,
        verifiedType: verification.otpType,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/resend-otp
 */
async function resendOtp(req, res, next) {
  try {
    const identifier = String(req.body.identifier || req.body.email || req.body.phoneNumber || '').trim();
    const type = String(req.body.type || 'login_2fa').trim();

    if (!identifier) {
      throw new AppError('Email or phone number is required.', 400, 'VALIDATION_ERROR');
    }

    const allowedTypes = ['email_verification', 'phone_verification', 'login_2fa', 'password_reset'];
    if (!allowedTypes.includes(type)) {
      throw new AppError('Invalid OTP purpose.', 400, 'INVALID_OTP_TYPE');
    }

    const user = await findUserByIdentifier(identifier, true);
    if (!user) {
      throw new AppError('No account found with the provided email or phone number.', 404, 'USER_NOT_FOUND');
    }

    const otpResult = await issueAndSendOtp(user, {
      type,
      targetEmail: user.email,
      ttlMinutes: 10,
    });

    const msg = otpResult.delivery.anyDelivered
      ? `A new 6-digit OTP has been sent to your registered email (${user.email}).`
      : 'A new OTP was generated, but email delivery is not configured in backend/.env.';

    return sendSuccess(res, {
      message: msg,
      data: {
        otpType: type,
        otpExpiresAt: otpResult.expiresAt,
        delivery: otpResult.delivery,
        ...(otpResult._testOtp ? { _testOtp: otpResult._testOtp } : {}),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/logout
 */
async function logout(req, res) {
  clearAuthCookie(res);
  return sendSuccess(res, { message: 'Logged out successfully.' });
}

/**
 * POST /api/auth/forgot-password
 */
async function forgotPassword(req, res, next) {
  try {
    const identifier = String(req.body.identifier || req.body.email || req.body.phoneNumber || '').trim();
    if (!identifier) {
      throw new AppError('Please provide your registered email address or phone number.', 400, 'VALIDATION_ERROR');
    }

    const user = await findUserByIdentifier(identifier, true);
    if (!user) {
      throw new AppError('No DocCare account found with that email or phone number.', 404, 'USER_NOT_FOUND');
    }

    const otpResult = await issueAndSendOtp(user, {
      type: 'password_reset',
      channel: 'email',
      ttlMinutes: 10,
    });

    const msg = otpResult.delivery.anyDelivered
      ? 'Password reset OTP sent to your registered email address.'
      : 'Password reset OTP generated, but email SMTP is not configured in backend/.env so no email was sent.';

    return sendSuccess(res, {
      message: msg,
      data: {
        identifier: user.email,
        otpType: 'password_reset',
        otpExpiresAt: otpResult.expiresAt,
        delivery: otpResult.delivery,
        ...(otpResult._testOtp ? { _testOtp: otpResult._testOtp } : {}),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/verify-reset-otp
 * Verifies the password reset OTP and returns a short-lived reset token.
 */
async function verifyResetOtp(req, res, next) {
  try {
    const { identifier, otp } = assertValid(validateOtpVerification(req.body));

    const user = await findUserByIdentifier(identifier, true);
    if (!user) {
      throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');
    }

    const verification = user.verifyOtp(otp, 'password_reset');
    if (!verification.valid) {
      await user.save();
      const statusCode = verification.reason === 'OTP_MAX_ATTEMPTS' ? 429 : 400;
      throw new AppError(verification.message, statusCode, verification.reason);
    }

    const rawResetToken = crypto.randomBytes(32).toString('hex');
    user.resetTokenHash = hashToken(rawResetToken);
    user.resetTokenExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
    user.clearOtp();
    await user.save();

    return sendSuccess(res, {
      message: 'OTP verified. You may now set your new password.',
      data: {
        identifier: user.email,
        resetToken: rawResetToken,
        expiresAt: user.resetTokenExpiresAt,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/reset-password
 * Accepts either (identifier + resetToken + newPassword + confirmPassword)
 * OR (identifier + otp + newPassword + confirmPassword).
 */
async function resetPassword(req, res, next) {
  try {
    const { identifier, otp, resetToken, newPassword } = assertValid(validatePasswordReset(req.body));

    const user = await findUserByIdentifier(identifier, true);
    if (!user) {
      throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');
    }

    if (resetToken) {
      if (!user.resetTokenHash || !user.resetTokenExpiresAt) {
        throw new AppError('Invalid or expired password reset session. Please request a new OTP.', 400, 'INVALID_RESET_TOKEN');
      }
      if (new Date() > new Date(user.resetTokenExpiresAt)) {
        user.resetTokenHash = null;
        user.resetTokenExpiresAt = null;
        await user.save();
        throw new AppError('Password reset session expired. Please request a new OTP.', 400, 'RESET_TOKEN_EXPIRED');
      }
      const incomingHash = hashToken(resetToken);
      const a = Buffer.from(user.resetTokenHash, 'hex');
      const b = Buffer.from(incomingHash, 'hex');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw new AppError('Invalid password reset token.', 400, 'INVALID_RESET_TOKEN');
      }
    } else {
      const verification = user.verifyOtp(otp, 'password_reset');
      if (!verification.valid) {
        await user.save();
        const statusCode = verification.reason === 'OTP_MAX_ATTEMPTS' ? 429 : 400;
        throw new AppError(verification.message, statusCode, verification.reason);
      }
    }

    user.password = newPassword;
    user.clearOtp();
    user.resetTokenHash = null;
    user.resetTokenExpiresAt = null;
    await user.save();

    clearAuthCookie(res);

    await dispatchNotification({
      user,
      title: 'Password Reset Completed',
      message: 'Your DocCare account password was successfully reset.',
      notificationType: 'security',
      channel: 'inApp',
    });

    return sendSuccess(res, {
      message: 'Password reset successful. Please log in with your new password.',
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/profile
 */
async function getProfile(req, res) {
  return sendSuccess(res, {
    message: 'Profile retrieved successfully.',
    data: {
      user: req.user.toSafeObject(),
      serviceStatus: {
        cloudinaryConfigured: isCloudinaryConfigured(),
        emailConfigured: isEmailConfigured(),
        smsConfigured: isSmsConfigured(),
      },
    },
  });
}

/**
 * PUT /api/profile
 */
async function updateProfile(req, res, next) {
  try {
    const sanitized = assertValid(validateProfileUpdate(req.body));
    const user = await User.findById(req.user._id);

    if (sanitized.username && sanitized.username !== user.username) {
      const exists = await User.findOne({ username: sanitized.username, _id: { $ne: user._id } });
      if (exists) {
        throw new AppError('This username is already taken.', 409, 'DUPLICATE_USERNAME');
      }
      user.username = sanitized.username;
    }

    if (sanitized.timezone) {
      user.timezone = sanitized.timezone;
    }

    if (sanitized.notificationPreferences) {
      if (sanitized.notificationPreferences.email !== undefined) {
        user.notificationPreferences.email = sanitized.notificationPreferences.email;
      }
      if (sanitized.notificationPreferences.sms !== undefined) {
        user.notificationPreferences.sms = sanitized.notificationPreferences.sms;
      }
      if (sanitized.notificationPreferences.inApp !== undefined) {
        user.notificationPreferences.inApp = sanitized.notificationPreferences.inApp;
      }
    }

    if (sanitized.twoFactorEnabled !== undefined) {
      user.security = user.security || {};
      user.security.twoFactorEnabled = sanitized.twoFactorEnabled;
    }

    await user.save();

    return sendSuccess(res, {
      message: 'Profile and preferences updated successfully.',
      data: { user: user.toSafeObject() },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/profile/change-password
 * Validates current + new password, then sends a 6-digit OTP to the user's current registered email.
 */
async function requestPasswordChange(req, res, next) {
  try {
    const { currentPassword } = assertValid(validatePasswordChange(req.body));
    const user = await User.findById(req.user._id).select('+password +otp.codeHash');

    const matches = await user.comparePassword(currentPassword);
    if (!matches) {
      throw new AppError('Current password is incorrect.', 401, 'INCORRECT_PASSWORD');
    }

    const otpResult = await issueAndSendOtp(user, {
      type: 'password_change',
      targetEmail: user.email,
      ttlMinutes: 10,
    });

    const msg = otpResult.delivery.anyDelivered
      ? `Verification OTP sent to your registered email (${user.email}).`
      : `Verification OTP generated for ${user.email}, but email delivery is not configured in backend/.env so no email was sent.`;

    return sendSuccess(res, {
      message: msg,
      data: {
        sentToEmail: user.email,
        otpExpiresAt: otpResult.expiresAt,
        delivery: otpResult.delivery,
        ...(otpResult._testOtp ? { _testOtp: otpResult._testOtp } : {}),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/profile/verify-password-change  (also PUT /api/profile/password)
 * Verifies the 6-digit OTP sent to the user's current registered email and updates the password.
 */
async function verifyPasswordChange(req, res, next) {
  try {
    const otp = String(req.body.otp || '').trim();
    if (!/^\d{6}$/.test(otp)) {
      throw new AppError('Please enter the 6-digit verification OTP sent to your registered email.', 400, 'VALIDATION_ERROR');
    }

    const { currentPassword, newPassword } = assertValid(validatePasswordChange(req.body));
    const user = await User.findById(req.user._id).select(
      '+password +otp.codeHash +otp.expiresAt +otp.attempts +otp.maxAttempts +otp.used'
    );

    const matches = await user.comparePassword(currentPassword);
    if (!matches) {
      throw new AppError('Current password is incorrect.', 401, 'INCORRECT_PASSWORD');
    }

    const verification = user.verifyOtp(otp, 'password_change');
    if (!verification.valid) {
      await user.save();
      throw new AppError(verification.message, 400, verification.reason);
    }

    user.password = newPassword;
    user.clearOtp();
    await user.save();

    const token = signAuthToken(user._id);
    setAuthCookie(res, token);

    await dispatchNotification({
      user,
      title: 'Password Changed',
      message: 'Your DocCare account password was verified via OTP and updated.',
      notificationType: 'security',
      channel: 'inApp',
    });

    return sendSuccess(res, {
      message: 'Password verified and updated successfully.',
      data: { token, user: user.toSafeObject() },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/profile/change-email
 * Sends a 6-digit verification OTP to the user's CURRENT (old) registered email.
 */
async function requestEmailChange(req, res, next) {
  try {
    const newEmail = String(req.body.newEmail || '').trim().toLowerCase();
    if (!newEmail || !validator.isEmail(newEmail)) {
      throw new AppError('Please provide a valid new email address.', 400, 'VALIDATION_ERROR');
    }

    const user = await User.findById(req.user._id).select('+otp.codeHash +otp.pendingValue');
    if (user.email === newEmail) {
      throw new AppError('New email must be different from your current email.', 400, 'SAME_EMAIL');
    }

    const existing = await User.findOne({ email: newEmail, _id: { $ne: user._id } });
    if (existing) {
      throw new AppError('This email address is already registered to another account.', 409, 'DUPLICATE_EMAIL');
    }

    const otpResult = await issueAndSendOtp(user, {
      type: 'email_change',
      targetEmail: user.email,
      pendingValue: newEmail,
      ttlMinutes: 10,
    });

    const msg = otpResult.delivery.anyDelivered
      ? `Verification OTP sent to your current registered email (${user.email}).`
      : `Verification OTP generated for ${user.email}, but email delivery is not configured in backend/.env so no email was sent.`;

    return sendSuccess(res, {
      message: msg,
      data: {
        sentToEmail: user.email,
        pendingEmail: newEmail,
        otpExpiresAt: otpResult.expiresAt,
        delivery: otpResult.delivery,
        ...(otpResult._testOtp ? { _testOtp: otpResult._testOtp } : {}),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/profile/verify-email-change
 */
async function verifyEmailChange(req, res, next) {
  try {
    const otp = String(req.body.otp || '').trim();
    if (!/^\d{6}$/.test(otp)) {
      throw new AppError('Please enter a valid 6-digit OTP.', 400, 'VALIDATION_ERROR');
    }

    const user = await User.findById(req.user._id).select(
      '+otp.codeHash +otp.expiresAt +otp.attempts +otp.maxAttempts +otp.used +otp.pendingValue'
    );

    const verification = user.verifyOtp(otp, 'email_change');
    if (!verification.valid) {
      await user.save();
      throw new AppError(verification.message, 400, verification.reason);
    }

    if (!verification.pendingValue) {
      throw new AppError('No pending email address found.', 400, 'NO_PENDING_EMAIL');
    }

    user.email = verification.pendingValue;
    user.isEmailVerified = true;
    user.clearOtp();
    await user.save();

    await dispatchNotification({
      user,
      title: 'Email Address Updated',
      message: `Your DocCare registered email was updated to ${user.email}.`,
      notificationType: 'security',
      channel: 'inApp',
    });

    return sendSuccess(res, {
      message: 'Email address verified and updated successfully.',
      data: { user: user.toSafeObject() },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/profile/change-phone
 * Sends a 6-digit verification OTP to the user's CURRENT registered email (SMS is for reminders only).
 */
async function requestPhoneChange(req, res, next) {
  try {
    const countryCode = String(req.body.countryCode || '+91').trim();
    const rawPhone = String(req.body.phoneNumber || req.body.newPhoneNumber || '').trim();
    const normalized = normalizePhone(countryCode, rawPhone);

    if (!/^\+\d{1,4}$/.test(normalized.countryCode)) {
      throw new AppError('Invalid country code.', 400, 'VALIDATION_ERROR');
    }
    if (normalized.localPhoneNumber.length < 6 || normalized.localPhoneNumber.length > 15) {
      throw new AppError('Phone number must contain between 6 and 15 digits.', 400, 'VALIDATION_ERROR');
    }

    const user = await User.findById(req.user._id).select('+otp.codeHash +otp.pendingValue +otp.pendingCountryCode');
    if (user.phoneNumber === normalized.phoneNumber) {
      throw new AppError('New phone number must be different from your current phone number.', 400, 'SAME_PHONE');
    }

    const existing = await User.findOne({ phoneNumber: normalized.phoneNumber, _id: { $ne: user._id } });
    if (existing) {
      throw new AppError('This phone number is already registered to another account.', 409, 'DUPLICATE_PHONE');
    }

    const otpResult = await issueAndSendOtp(user, {
      type: 'phone_change',
      targetEmail: user.email,
      pendingValue: normalized.phoneNumber,
      pendingCountryCode: normalized.countryCode,
      ttlMinutes: 10,
    });

    const msg = otpResult.delivery.anyDelivered
      ? `Verification OTP sent to your registered email (${user.email}).`
      : `Verification OTP generated for ${user.email}, but email delivery is not configured in backend/.env so no email was sent.`;

    return sendSuccess(res, {
      message: msg,
      data: {
        sentToEmail: user.email,
        pendingPhone: normalized.phoneNumber,
        otpExpiresAt: otpResult.expiresAt,
        delivery: otpResult.delivery,
        ...(otpResult._testOtp ? { _testOtp: otpResult._testOtp } : {}),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/profile/verify-phone-change
 */
async function verifyPhoneChange(req, res, next) {
  try {
    const otp = String(req.body.otp || '').trim();
    if (!/^\d{6}$/.test(otp)) {
      throw new AppError('Please enter a valid 6-digit OTP.', 400, 'VALIDATION_ERROR');
    }

    const user = await User.findById(req.user._id).select(
      '+otp.codeHash +otp.expiresAt +otp.attempts +otp.maxAttempts +otp.used +otp.pendingValue +otp.pendingCountryCode'
    );

    const verification = user.verifyOtp(otp, 'phone_change');
    if (!verification.valid) {
      await user.save();
      throw new AppError(verification.message, 400, verification.reason);
    }

    if (!verification.pendingValue) {
      throw new AppError('No pending phone number found.', 400, 'NO_PENDING_PHONE');
    }

    const code = verification.pendingCountryCode || '+91';
    const local = verification.pendingValue.startsWith(code)
      ? verification.pendingValue.slice(code.length)
      : verification.pendingValue.replace(/\D/g, '');

    user.countryCode = code;
    user.localPhoneNumber = local;
    user.phoneNumber = verification.pendingValue;
    user.isPhoneVerified = true;
    user.clearOtp();
    await user.save();

    await dispatchNotification({
      user,
      title: 'Phone Number Updated',
      message: `Your DocCare phone number was updated to ${user.phoneNumber}.`,
      notificationType: 'security',
      channel: 'inApp',
    });

    return sendSuccess(res, {
      message: 'Phone number verified and updated successfully.',
      data: { user: user.toSafeObject() },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/profile/verify-phone/send
 * Sends a verification OTP to the user's registered email (SMS is strictly for reminders).
 */
async function sendPhoneVerificationOtp(req, res, next) {
  try {
    const user = await User.findById(req.user._id).select('+otp.codeHash');
    const otpResult = await issueAndSendOtp(user, {
      type: 'phone_verification',
      targetEmail: user.email,
      ttlMinutes: 10,
    });

    const msg = otpResult.delivery.anyDelivered
      ? `Verification OTP sent to your registered email (${user.email}).`
      : `Verification OTP generated, but email delivery is not configured in backend/.env so no email was sent.`;

    return sendSuccess(res, {
      message: msg,
      data: {
        sentToEmail: user.email,
        phoneNumber: user.phoneNumber,
        otpExpiresAt: otpResult.expiresAt,
        delivery: otpResult.delivery,
        ...(otpResult._testOtp ? { _testOtp: otpResult._testOtp } : {}),
      },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  register,
  login,
  verifyOtp,
  resendOtp,
  logout,
  forgotPassword,
  verifyResetOtp,
  resetPassword,
  getProfile,
  updateProfile,
  requestPasswordChange,
  verifyPasswordChange,
  changePassword: verifyPasswordChange,
  requestEmailChange,
  verifyEmailChange,
  requestPhoneChange,
  verifyPhoneChange,
  sendPhoneVerificationOtp,
};
