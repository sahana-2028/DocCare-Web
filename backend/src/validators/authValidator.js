const validator = require('validator');
const { evaluatePasswordStrength, normalizePhone } = require('../utils/passwordUtils');
const { isValidTimezone } = require('../utils/dateUtils');

function validateRegister(body = {}) {
  const errors = [];
  const username = String(body.username || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const countryCode = String(body.countryCode || '+91').trim();
  const rawPhone = String(body.phoneNumber || '').trim();
  const password = String(body.password || '');
  const confirmPassword = String(body.confirmPassword || '');

  if (!username) {
    errors.push({ field: 'username', message: 'Username is required.' });
  } else if (username.length < 3 || username.length > 30) {
    errors.push({ field: 'username', message: 'Username must be between 3 and 30 characters.' });
  } else if (!/^[a-zA-Z0-9_.-]+$/.test(username)) {
    errors.push({
      field: 'username',
      message: 'Username can only contain letters, numbers, underscores, dots, and hyphens.',
    });
  }

  if (!email) {
    errors.push({ field: 'email', message: 'Email is required.' });
  } else if (!validator.isEmail(email)) {
    errors.push({ field: 'email', message: 'Please enter a valid email address.' });
  }

  if (!/^\+\d{1,4}$/.test(countryCode)) {
    errors.push({ field: 'countryCode', message: 'Country code must be in format like +91.' });
  }

  const normalizedPhone = normalizePhone(countryCode, rawPhone);
  if (!rawPhone) {
    errors.push({ field: 'phoneNumber', message: 'Phone number is required.' });
  } else if (normalizedPhone.localPhoneNumber.length < 6 || normalizedPhone.localPhoneNumber.length > 15) {
    errors.push({ field: 'phoneNumber', message: 'Phone number must contain between 6 and 15 digits.' });
  }

  const strength = evaluatePasswordStrength(password);
  if (!password) {
    errors.push({ field: 'password', message: 'Password is required.' });
  } else if (password.length < 8) {
    errors.push({ field: 'password', message: 'Password must be at least 8 characters long.' });
  } else if (strength.level === 'Very Weak') {
    errors.push({
      field: 'password',
      message: 'Password is too weak. Include uppercase, lowercase, numbers, or special characters.',
    });
  }

  if (!confirmPassword) {
    errors.push({ field: 'confirmPassword', message: 'Confirm password is required.' });
  } else if (password !== confirmPassword) {
    errors.push({ field: 'confirmPassword', message: 'Passwords do not match.' });
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized: {
      username,
      email,
      countryCode: normalizedPhone.countryCode,
      localPhoneNumber: normalizedPhone.localPhoneNumber,
      phoneNumber: normalizedPhone.phoneNumber,
      password,
      passwordStrength: strength.level,
    },
  };
}

function validateLogin(body = {}) {
  const errors = [];
  const identifier = String(body.identifier || body.email || body.phoneNumber || '').trim();
  const password = String(body.password || '');

  if (!identifier) {
    errors.push({ field: 'identifier', message: 'Email or phone number is required.' });
  }
  if (!password) {
    errors.push({ field: 'password', message: 'Password is required.' });
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized: { identifier, password },
  };
}

function validateOtpVerification(body = {}) {
  const errors = [];
  const identifier = String(body.identifier || body.email || body.phoneNumber || '').trim();
  const otp = String(body.otp || '').trim();
  const type = String(body.type || '').trim();

  if (!identifier) {
    errors.push({ field: 'identifier', message: 'Account email or phone number is required.' });
  }
  if (!/^\d{6}$/.test(otp)) {
    errors.push({ field: 'otp', message: 'OTP must be a valid 6-digit number.' });
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized: { identifier, otp, type },
  };
}

function validatePasswordReset(body = {}) {
  const errors = [];
  const identifier = String(body.identifier || body.email || '').trim();
  const otp = String(body.otp || '').trim();
  const resetToken = String(body.resetToken || '').trim();
  const newPassword = String(body.newPassword || body.password || '');
  const confirmPassword = String(body.confirmPassword || '');

  if (!identifier) {
    errors.push({ field: 'identifier', message: 'Email or phone number is required.' });
  }
  if (!otp && !resetToken) {
    errors.push({ field: 'otp', message: 'OTP or verified reset token is required.' });
  }
  const strength = evaluatePasswordStrength(newPassword);
  if (!newPassword || newPassword.length < 8) {
    errors.push({ field: 'newPassword', message: 'New password must be at least 8 characters long.' });
  } else if (strength.level === 'Very Weak') {
    errors.push({ field: 'newPassword', message: 'New password is too weak. Use a mix of characters.' });
  }
  if (confirmPassword !== newPassword) {
    errors.push({ field: 'confirmPassword', message: 'Passwords do not match.' });
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized: { identifier, otp, resetToken, newPassword },
  };
}

function validateProfileUpdate(body = {}) {
  const errors = [];
  const sanitized = {};

  if (body.username !== undefined) {
    const username = String(body.username).trim();
    if (username.length < 3 || username.length > 30) {
      errors.push({ field: 'username', message: 'Username must be between 3 and 30 characters.' });
    } else if (!/^[a-zA-Z0-9_.-]+$/.test(username)) {
      errors.push({
        field: 'username',
        message: 'Username can only contain letters, numbers, underscores, dots, and hyphens.',
      });
    } else {
      sanitized.username = username;
    }
  }

  if (body.timezone !== undefined) {
    const tz = String(body.timezone).trim();
    if (!isValidTimezone(tz)) {
      errors.push({ field: 'timezone', message: 'Invalid IANA timezone (e.g. Asia/Kolkata, UTC).' });
    } else {
      sanitized.timezone = tz;
    }
  }

  if (body.notificationPreferences && typeof body.notificationPreferences === 'object') {
    sanitized.notificationPreferences = {
      email:
        body.notificationPreferences.email !== undefined
          ? Boolean(body.notificationPreferences.email)
          : undefined,
      inApp:
        body.notificationPreferences.inApp !== undefined
          ? Boolean(body.notificationPreferences.inApp)
          : undefined,
    };
  }

  if (body.twoFactorEnabled !== undefined) {
    sanitized.twoFactorEnabled = Boolean(body.twoFactorEnabled);
  }

  if (body.theme !== undefined) {
    const t = String(body.theme).trim().toLowerCase();
    if (t !== 'light' && t !== 'dark') {
      errors.push({ field: 'theme', message: 'Theme must be either light or dark.' });
    } else {
      sanitized.theme = t;
    }
  }

  return { valid: errors.length === 0, errors, sanitized };
}

function validatePasswordChange(body = {}) {
  const errors = [];
  const currentPassword = String(body.currentPassword || '');
  const newPassword = String(body.newPassword || '');
  const confirmPassword = String(body.confirmPassword || '');

  if (!currentPassword) {
    errors.push({ field: 'currentPassword', message: 'Current password is required.' });
  }
  const strength = evaluatePasswordStrength(newPassword);
  if (!newPassword || newPassword.length < 8) {
    errors.push({ field: 'newPassword', message: 'New password must be at least 8 characters long.' });
  } else if (strength.level === 'Very Weak') {
    errors.push({ field: 'newPassword', message: 'New password is too weak.' });
  }
  if (newPassword !== confirmPassword) {
    errors.push({ field: 'confirmPassword', message: 'Confirm password does not match new password.' });
  }
  if (currentPassword && newPassword && currentPassword === newPassword) {
    errors.push({ field: 'newPassword', message: 'New password must be different from your current password.' });
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized: { currentPassword, newPassword },
  };
}

module.exports = {
  validateRegister,
  validateLogin,
  validateOtpVerification,
  validatePasswordReset,
  validateProfileUpdate,
  validatePasswordChange,
};
