/**
 * Password Strength & Phone Normalization Utilities
 */

/**
 * Evaluates password strength into one of three required levels:
 * 1. "Very Weak"
 * 2. "Medium"
 * 3. "Strong"
 */
function evaluatePasswordStrength(password) {
  if (typeof password !== 'string' || password.length === 0) {
    return { level: 'Very Weak', score: 0, checks: {} };
  }

  const checks = {
    minLength: password.length >= 8,
    strongLength: password.length >= 10,
    hasLower: /[a-z]/.test(password),
    hasUpper: /[A-Z]/.test(password),
    hasNumber: /\d/.test(password),
    hasSpecial: /[^A-Za-z0-9]/.test(password),
  };

  let points = 0;
  if (checks.minLength) points += 1;
  if (checks.strongLength) points += 1;
  if (checks.hasLower) points += 1;
  if (checks.hasUpper) points += 1;
  if (checks.hasNumber) points += 1;
  if (checks.hasSpecial) points += 1;

  let level = 'Very Weak';
  if (checks.minLength && checks.hasLower && checks.hasUpper && checks.hasNumber && checks.hasSpecial && points >= 5) {
    level = 'Strong';
  } else if (checks.minLength && points >= 3) {
    level = 'Medium';
  }

  return { level, score: points, checks };
}

/**
 * Normalizes a country code (default +91) and local phone number into a clean E.164 format.
 * Example: normalizePhone('+91', '98765 43210') -> { countryCode: '+91', localPhoneNumber: '9876543210', phoneNumber: '+919876543210' }
 */
function normalizePhone(countryCode = '+91', rawPhone = '') {
  const cleanCode = String(countryCode || '+91').trim();
  const formattedCode = cleanCode.startsWith('+') ? cleanCode : `+${cleanCode.replace(/\D/g, '')}`;

  let raw = String(rawPhone || '').trim();
  // If user already typed full E.164 with country code, strip leading matching country code
  const strippedAll = raw.replace(/[\s\-()]/g, '');
  let localDigits = '';

  if (strippedAll.startsWith('+')) {
    if (strippedAll.startsWith(formattedCode)) {
      localDigits = strippedAll.slice(formattedCode.length).replace(/\D/g, '');
    } else {
      // Extract digits after +
      const digitsOnly = strippedAll.replace(/\D/g, '');
      const codeDigits = formattedCode.replace(/\D/g, '');
      localDigits = digitsOnly.startsWith(codeDigits) ? digitsOnly.slice(codeDigits.length) : digitsOnly;
    }
  } else {
    localDigits = strippedAll.replace(/\D/g, '');
    // Strip single leading 0 for local Indian/international format like 09876543210
    if (localDigits.length === 11 && localDigits.startsWith('0')) {
      localDigits = localDigits.slice(1);
    }
  }

  return {
    countryCode: formattedCode,
    localPhoneNumber: localDigits,
    phoneNumber: `${formattedCode}${localDigits}`,
  };
}

/**
 * Normalizes login identifier when user logs in by email OR phone.
 */
function normalizePhoneIdentifier(input, defaultCountryCode = '+91') {
  const trimmed = String(input || '').trim();
  const stripped = trimmed.replace(/[\s\-()]/g, '');
  if (stripped.startsWith('+')) {
    return `+${stripped.slice(1).replace(/\D/g, '')}`;
  }
  const digits = stripped.replace(/\D/g, '');
  if (!digits) return trimmed;
  if (digits.length === 10) {
    return `${defaultCountryCode}${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return `${defaultCountryCode}${digits.slice(1)}`;
  }
  return `+${digits}`;
}

module.exports = {
  evaluatePasswordStrength,
  normalizePhone,
  normalizePhoneIdentifier,
};
