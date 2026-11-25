const express = require('express');
const router = express.Router();
const emergencyController = require('../controllers/emergencyController');
const { protect } = require('../middleware/authMiddleware');
const { authRateLimiter, otpRateLimiter } = require('../middleware/rateLimitMiddleware');

// Public Family / Emergency Viewer Routes (NO login required — protected by secret token + Family PIN)
router.get('/shared/:token/qr.png', emergencyController.getSharedEmergencyQrPng);
router.get('/shared/:token/status', authRateLimiter, emergencyController.getSharedEmergencyStatus);
router.post('/shared/:token/unlock', otpRateLimiter, emergencyController.unlockSharedEmergencyVault);
router.get('/shared/:token/documents/:docId/file', emergencyController.getSharedEmergencyDocumentFile);

// Protected Owner Emergency Vault Management Routes
router.get('/', protect, emergencyController.getEmergencyVault);
router.put('/medical-info', protect, emergencyController.updateMedicalInfo);
router.patch('/documents/:id/toggle', protect, emergencyController.toggleDocumentEmergency);
router.post('/setup-access', protect, otpRateLimiter, emergencyController.setupOrResetEmergencyAccess);
router.post('/reset-pin', protect, otpRateLimiter, emergencyController.setupOrResetEmergencyAccess);
router.delete('/revoke', protect, emergencyController.revokeEmergencyAccess);

module.exports = router;
