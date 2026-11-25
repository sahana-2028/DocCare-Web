const crypto = require('crypto');
const { mongoose, bcrypt } = require('../mongoose');

function hashOtpCode(plainOtp) {
  const secret = process.env.JWT_SECRET || 'doccare-otp-fallback-pepper';
  return crypto.createHmac('sha256', secret).update(String(plainOtp)).digest('hex');
}

const UserSchema = new mongoose.Schema(
  {
    username: {
      type: String,
      required: [true, 'Username is required'],
      unique: true,
      trim: true,
      minlength: [3, 'Username must be at least 3 characters long'],
      maxlength: [30, 'Username cannot exceed 30 characters'],
      match: [/^[a-zA-Z0-9_.-]+$/, 'Username can only contain letters, numbers, underscores, dots, and hyphens'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please provide a valid email address'],
    },
    countryCode: {
      type: String,
      required: [true, 'Country code is required'],
      default: '+91',
      trim: true,
      match: [/^\+\d{1,4}$/, 'Country code must be in format like +91'],
    },
    localPhoneNumber: {
      type: String,
      trim: true,
      default: '',
    },
    phoneNumber: {
      type: String,
      required: [true, 'Phone number is required'],
      unique: true,
      trim: true,
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [8, 'Password must be at least 8 characters long'],
      select: false,
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    isPhoneVerified: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: ['active', 'pending_verification', 'suspended'],
      default: 'pending_verification',
    },
    notificationPreferences: {
      email: { type: Boolean, default: true },
      inApp: { type: Boolean, default: true },
    },
    timezone: {
      type: String,
      default: 'Asia/Kolkata',
      trim: true,
    },
    theme: {
      type: String,
      enum: ['light', 'dark'],
      default: 'light',
    },
    emergencyVault: {
      bloodGroup: { type: String, trim: true, maxlength: 10, default: '' },
      allergies: { type: String, trim: true, maxlength: 500, default: '' },
      medicalNotes: { type: String, trim: true, maxlength: 1000, default: '' },
      trustedContactName: { type: String, trim: true, maxlength: 100, default: '' },
      trustedContactRelation: { type: String, trim: true, maxlength: 60, default: '' },
      trustedContactPhone: { type: String, trim: true, maxlength: 30, default: '' },
      trustedContactEmail: { type: String, trim: true, lowercase: true, default: '' },
      pinHash: { type: String, default: null, select: false },
      shareTokenHash: { type: String, default: null, select: false, index: true },
      shareTokenActive: { type: Boolean, default: false },
      shareExpiresAt: { type: Date, default: null },
      shareCreatedAt: { type: Date, default: null },
      pinUpdatedAt: { type: Date, default: null },
      qrPublicId: { type: String, default: null, select: false },
    },
    security: {
      twoFactorEnabled: { type: Boolean, default: false },
      lastLoginAt: { type: Date, default: null },
      passwordChangedAt: { type: Date, default: null },
    },
    otp: {
      codeHash: { type: String, default: null, select: false },
      type: {
        type: String,
        enum: [
          'email_verification',
          'phone_verification',
          'login_2fa',
          'password_reset',
          'password_change',
          'email_change',
          'phone_change',
          null,
        ],
        default: null,
      },
      expiresAt: { type: Date, default: null, select: false },
      attempts: { type: Number, default: 0, select: false },
      maxAttempts: { type: Number, default: 5, select: false },
      used: { type: Boolean, default: false, select: false },
      pendingValue: { type: String, default: null, select: false },
      pendingCountryCode: { type: String, default: null, select: false },
    },
    resetTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    resetTokenExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

// Hash password before saving
UserSchema.pre('save', async function hashPasswordMiddleware(next) {
  if (!this.isModified('password')) return next();
  try {
    const salt = await bcrypt.genSalt(12);
    this.password = await bcrypt.hash(this.password, salt);
    if (!this.isNew) {
      this.security = this.security || {};
      this.security.passwordChangedAt = new Date();
    }
    next();
  } catch (err) {
    next(err);
  }
});

// Compare plaintext candidate password with stored bcrypt hash
UserSchema.methods.comparePassword = async function comparePassword(candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

// Store a newly generated OTP in hashed form with expiry and attempt limit
UserSchema.methods.setOtp = function setOtp(plainOtp, type, options = {}) {
  const ttlMinutes = options.ttlMinutes || 10;
  const maxAttempts = options.maxAttempts || 5;

  this.otp = {
    codeHash: hashOtpCode(plainOtp),
    type,
    expiresAt: new Date(Date.now() + ttlMinutes * 60 * 1000),
    attempts: 0,
    maxAttempts,
    used: false,
    pendingValue: options.pendingValue || null,
    pendingCountryCode: options.pendingCountryCode || null,
  };
};

// Verify candidate OTP against stored hash, checking type, reuse, expiry and attempt limits
UserSchema.methods.verifyOtp = function verifyOtp(candidateOtp, expectedType) {
  if (!this.otp || !this.otp.codeHash || !this.otp.expiresAt) {
    return { valid: false, reason: 'NO_ACTIVE_OTP', message: 'No active OTP found. Please request a new OTP.' };
  }
  if (this.otp.used) {
    return { valid: false, reason: 'OTP_ALREADY_USED', message: 'This OTP has already been used. Please request a new one.' };
  }
  if (expectedType && this.otp.type !== expectedType) {
    return { valid: false, reason: 'OTP_TYPE_MISMATCH', message: 'OTP does not match this verification action.' };
  }
  if (new Date() > new Date(this.otp.expiresAt)) {
    return { valid: false, reason: 'OTP_EXPIRED', message: 'OTP has expired. Please request a new OTP.' };
  }
  const maxAttempts = this.otp.maxAttempts || 5;
  if ((this.otp.attempts || 0) >= maxAttempts) {
    return {
      valid: false,
      reason: 'OTP_MAX_ATTEMPTS',
      message: 'Maximum OTP verification attempts exceeded. Please request a new OTP.',
    };
  }

  const candidateHash = hashOtpCode(String(candidateOtp).trim());
  const storedBuf = Buffer.from(this.otp.codeHash, 'hex');
  const candidateBuf = Buffer.from(candidateHash, 'hex');

  const isMatch =
    storedBuf.length === candidateBuf.length && crypto.timingSafeEqual(storedBuf, candidateBuf);

  if (!isMatch) {
    this.otp.attempts = (this.otp.attempts || 0) + 1;
    const remaining = Math.max(0, maxAttempts - this.otp.attempts);
    return {
      valid: false,
      reason: 'OTP_INVALID',
      message:
        remaining > 0
          ? `Invalid OTP. ${remaining} attempt(s) remaining.`
          : 'Invalid OTP. Maximum attempts reached. Please request a new OTP.',
      remainingAttempts: remaining,
    };
  }

  // Mark as used immediately to prevent replay/reuse
  this.otp.used = true;
  return {
    valid: true,
    pendingValue: this.otp.pendingValue,
    pendingCountryCode: this.otp.pendingCountryCode,
    otpType: this.otp.type,
  };
};

// Clear OTP completely after verification
UserSchema.methods.clearOtp = function clearOtp() {
  this.otp = {
    codeHash: null,
    type: null,
    expiresAt: null,
    attempts: 0,
    maxAttempts: 5,
    used: false,
    pendingValue: null,
    pendingCountryCode: null,
  };
};

// Safe JSON representation without sensitive fields
UserSchema.methods.toSafeObject = function toSafeObject() {
  return {
    id: this._id,
    _id: this._id,
    username: this.username,
    email: this.email,
    countryCode: this.countryCode,
    localPhoneNumber: this.localPhoneNumber,
    phoneNumber: this.phoneNumber,
    isEmailVerified: this.isEmailVerified,
    isPhoneVerified: this.isPhoneVerified,
    status: this.status,
    notificationPreferences: this.notificationPreferences,
    timezone: this.timezone,
    theme: this.theme || 'light',
    emergencyVault: {
      bloodGroup: this.emergencyVault?.bloodGroup || '',
      allergies: this.emergencyVault?.allergies || '',
      medicalNotes: this.emergencyVault?.medicalNotes || '',
      trustedContactName: this.emergencyVault?.trustedContactName || '',
      trustedContactRelation: this.emergencyVault?.trustedContactRelation || '',
      trustedContactPhone: this.emergencyVault?.trustedContactPhone || '',
      trustedContactEmail: this.emergencyVault?.trustedContactEmail || '',
      shareTokenActive: Boolean(this.emergencyVault?.shareTokenActive),
      shareExpiresAt: this.emergencyVault?.shareExpiresAt || null,
      shareCreatedAt: this.emergencyVault?.shareCreatedAt || null,
      pinUpdatedAt: this.emergencyVault?.pinUpdatedAt || null,
    },
    security: {
      twoFactorEnabled: this.security?.twoFactorEnabled ?? false,
      lastLoginAt: this.security?.lastLoginAt || null,
      passwordChangedAt: this.security?.passwordChangedAt || null,
    },
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

UserSchema.statics.hashOtpCode = hashOtpCode;

module.exports = mongoose.models.User || mongoose.model('User', UserSchema);
