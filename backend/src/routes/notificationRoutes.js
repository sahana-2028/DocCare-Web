const express = require('express');
const router = express.Router();
const notificationController = require('../controllers/notificationController');
const { protect } = require('../middleware/authMiddleware');
const { validateObjectId } = require('../middleware/validateMiddleware');

router.use(protect);

router.get('/', notificationController.getNotifications);
router.put('/read-all', notificationController.markAllNotificationsRead);
router.put('/:id/read', validateObjectId('id'), notificationController.markNotificationRead);
router.delete('/:id', validateObjectId('id'), notificationController.deleteNotification);

module.exports = router;
