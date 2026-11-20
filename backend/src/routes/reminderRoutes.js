const express = require('express');
const router = express.Router();
const reminderController = require('../controllers/reminderController');
const { protect, verifyCronOrUser } = require('../middleware/authMiddleware');
const { validateObjectId } = require('../middleware/validateMiddleware');

// Production Cloud Scheduler / Manual Trigger endpoint (accepts x-cron-secret OR user JWT)
router.post('/process-due', verifyCronOrUser, reminderController.processDueRemindersEndpoint);

// Standard user-scoped Reminder CRUD
router.use(protect);
router.post('/', reminderController.createReminder);
router.get('/', reminderController.getReminders);
router.put('/:id', validateObjectId('id'), reminderController.updateReminder);
router.delete('/:id', validateObjectId('id'), reminderController.deleteReminder);

module.exports = router;
