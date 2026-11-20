const cron = require('node-cron');
const Bill = require('../../../database/models/Bill');
const Document = require('../../../database/models/Document');
const Warranty = require('../../../database/models/Warranty');
const { startOfTodayUtc } = require('../utils/dateUtils');
const { processDueReminders } = require('./reminderService');

let scheduledTask = null;

/**
 * Syncs status transitions based on current date:
 *  - Pending bills past due date -> Overdue
 *  - Active documents past expiry date -> Expired (never touches "Under Updation"!)
 *  - Active warranties past warrantyEndDate -> Expired
 */
async function syncTimeBasedStatuses(userId = null) {
  const todayStart = startOfTodayUtc();
  const userFilter = userId ? { userId } : {};

  const [overdueBills, expiredDocs, expiredWarranties] = await Promise.all([
    Bill.updateMany(
      { ...userFilter, paymentStatus: 'Pending', dueDate: { $lt: todayStart } },
      { $set: { paymentStatus: 'Overdue' } }
    ),
    Document.updateMany(
      { ...userFilter, status: 'Active', expiryDate: { $ne: null, $lt: todayStart } },
      { $set: { status: 'Expired' } }
    ),
    Warranty.updateMany(
      { ...userFilter, status: 'Active', warrantyEndDate: { $lt: todayStart } },
      { $set: { status: 'Expired' } }
    ),
  ]);

  return {
    overdueBillsUpdated: overdueBills.modifiedCount || 0,
    expiredDocumentsUpdated: expiredDocs.modifiedCount || 0,
    expiredWarrantiesUpdated: expiredWarranties.modifiedCount || 0,
  };
}

/**
 * Runs both status synchronization and due reminder processing.
 * Used by both in-process node-cron AND external Cloud Scheduler HTTP trigger.
 */
async function runScheduledMaintenance({ userId = null } = {}) {
  const statusUpdates = await syncTimeBasedStatuses(userId);
  const reminderSummary = await processDueReminders({ userId });
  return {
    executedAt: new Date().toISOString(),
    statusUpdates,
    reminderSummary,
  };
}

/**
 * Starts the local/always-on in-process cron scheduler (every 5 minutes).
 * Note: For scale-to-zero platforms like Google Cloud Run, pair this with Cloud Scheduler
 * calling POST /api/reminders/process-due with the x-cron-secret header.
 */
function startScheduler() {
  if (process.env.NODE_ENV === 'test' || process.env.ENABLE_CRON_SCHEDULER === 'false') {
    return null;
  }

  if (scheduledTask) return scheduledTask;

  scheduledTask = cron.schedule('*/5 * * * *', async () => {
    try {
      const result = await runScheduledMaintenance();
      if (result.reminderSummary.sent > 0 || result.reminderSummary.failed > 0) {
        console.log('[DocCare Scheduler]', JSON.stringify(result.reminderSummary));
      }
    } catch (err) {
      console.error('[DocCare Scheduler Error]:', err.message);
    }
  });

  console.log('Reminder background scheduler active (runs every 5 minutes).');
  return scheduledTask;
}

function stopScheduler() {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
}

module.exports = {
  syncTimeBasedStatuses,
  runScheduledMaintenance,
  startScheduler,
  stopScheduler,
};
