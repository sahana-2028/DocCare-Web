const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const { authRateLimiter, otpRateLimiter } = require('../middleware/rateLimitMiddleware');

// Public Authentication Routes
router.post('/register', authRateLimiter, authController.register);
router.post('/login', authRateLimiter, authController.login);
router.post('/logout', authController.logout);

router.post('/auth/verify-otp', otpRateLimiter, authController.verifyOtp);
router.post('/auth/resend-otp', otpRateLimiter, authController.resendOtp);
router.post('/auth/forgot-password', otpRateLimiter, authController.forgotPassword);
router.post('/auth/verify-reset-otp', otpRateLimiter, authController.verifyResetOtp);
router.post('/auth/reset-password', authRateLimiter, authController.resetPassword);

// Protected Profile & Settings Routes
router.get('/profile', protect, authController.getProfile);
router.put('/profile', protect, authController.updateProfile);
router.put('/settings', protect, authController.updateProfile);
router.post('/profile/change-password', protect, otpRateLimiter, authController.requestPasswordChange);
router.post('/profile/verify-password-change', protect, otpRateLimiter, authController.verifyPasswordChange);
router.put('/profile/password', protect, otpRateLimiter, authController.verifyPasswordChange);

router.post('/profile/change-email', protect, otpRateLimiter, authController.requestEmailChange);
router.post('/profile/verify-email-change', protect, otpRateLimiter, authController.verifyEmailChange);

router.post('/profile/change-phone', protect, otpRateLimiter, authController.requestPhoneChange);
router.post('/profile/verify-phone-change', protect, otpRateLimiter, authController.verifyPhoneChange);
router.post('/profile/verify-phone/send', protect, otpRateLimiter, authController.sendPhoneVerificationOtp);

module.exports = router;
