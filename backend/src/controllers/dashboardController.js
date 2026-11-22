const Document = require('../../../database/models/Document');
const Bill = require('../../../database/models/Bill');
const Warranty = require('../../../database/models/Warranty');
const ServiceRecord = require('../../../database/models/ServiceRecord');
const Reminder = require('../../../database/models/Reminder');
const Notification = require('../../../database/models/Notification');
const { sendSuccess } = require('../utils/apiResponse');
const { syncTimeBasedStatuses } = require('../services/schedulerService');
const { startOfTodayUtc, daysUntil } = require('../utils/dateUtils');

/**
 * GET /api/dashboard
 * Returns real user-scoped stats, upcoming expirations, pending payments,
 * recently added documents, upcoming reminders, and recent notifications.
 */
async function getDashboard(req, res, next) {
  try {
    const userId = req.user._id;

    // Keep bill overdue and expiry statuses up to date
    await syncTimeBasedStatuses(userId);

    const todayStart = startOfTodayUtc();
    const in30Days = new Date(todayStart.getTime() + 30 * 24 * 60 * 60 * 1000);

    const [
      totalDocuments,
      underUpdationCount,
      emergencyDocumentsCount,
      totalBills,
      totalWarranties,
      totalServiceRecords,
      expiringDocuments,
      expiringWarranties,
      pendingBills,
      recentDocuments,
      upcomingReminders,
      recentNotifications,
      unreadNotificationsCount,
    ] = await Promise.all([
      Document.countDocuments({ userId }),
      Document.countDocuments({ userId, status: 'Under Updation' }),
      Document.countDocuments({ userId, isEmergency: true }),
      Bill.countDocuments({ userId }),
      Warranty.countDocuments({ userId }),
      ServiceRecord.countDocuments({ userId }),
      Document.find({
        userId,
        status: 'Active',
        expiryDate: { $gte: todayStart, $lte: in30Days },
      })
        .sort({ expiryDate: 1 })
        .limit(10),
      Warranty.find({
        userId,
        status: 'Active',
        warrantyEndDate: { $gte: todayStart, $lte: in30Days },
      })
        .sort({ warrantyEndDate: 1 })
        .limit(10),
      Bill.find({
        userId,
        paymentStatus: { $in: ['Pending', 'Overdue'] },
      })
        .sort({ dueDate: 1 })
        .limit(10),
      Document.find({ userId }).sort({ createdAt: -1 }).limit(5),
      Reminder.find({
        userId,
        deliveryStatus: 'pending',
      })
        .sort({ scheduledDate: 1 })
        .limit(8),
      Notification.find({ userId }).sort({ createdAt: -1 }).limit(6),
      Notification.countDocuments({ userId, isRead: false }),
    ]);

    const upcomingExpirations = [
      ...expiringDocuments.map((d) => ({
        id: d._id,
        recordType: 'Document',
        title: d.documentName,
        subtitle: d.category,
        expiryDate: d.expiryDate,
        daysLeft: daysUntil(d.expiryDate),
        status: d.status,
      })),
      ...expiringWarranties.map((w) => ({
        id: w._id,
        recordType: 'Warranty',
        title: w.productName,
        subtitle: w.brand || w.category,
        expiryDate: w.warrantyEndDate,
        daysLeft: daysUntil(w.warrantyEndDate),
        status: w.status,
      })),
    ].sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate));

    const pendingPaymentsTotal = pendingBills.reduce((sum, b) => sum + (b.amount || 0), 0);
    const overdueBillsCount = pendingBills.filter((b) => b.paymentStatus === 'Overdue').length;

    return sendSuccess(res, {
      message: 'Dashboard data fetched successfully.',
      data: {
        stats: {
          totalDocuments,
          underUpdationCount,
          emergencyDocumentsCount,
          emergencyShareActive: Boolean(req.user.emergencyVault?.shareTokenActive),
          emergencyTrustedEmail: req.user.emergencyVault?.trustedContactEmail || '',
          totalBills,
          totalWarranties,
          totalServiceRecords,
          upcomingExpirationsCount: upcomingExpirations.length,
          pendingPaymentsCount: pendingBills.length,
          pendingPaymentsTotal,
          overdueBillsCount,
          unreadNotificationsCount,
        },
        upcomingExpirations,
        pendingPayments: pendingBills,
        recentDocuments,
        upcomingReminders,
        recentNotifications,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/search?q=...
 * Global search across user's Documents, Bills, Warranties, and ServiceRecords.
 */
async function globalSearch(req, res, next) {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) {
      return sendSuccess(res, {
        message: 'Provide a search query parameter `q`.',
        data: { documents: [], bills: [], warranties: [], serviceRecords: [], totalResults: 0 },
      });
    }

    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const userId = req.user._id;

    const [documents, bills, warranties, serviceRecords] = await Promise.all([
      Document.find({ userId, $or: [{ documentName: regex }, { category: regex }, { description: regex }] })
        .sort({ createdAt: -1 })
        .limit(15),
      Bill.find({ userId, $or: [{ billName: regex }, { category: regex }, { description: regex }] })
        .sort({ dueDate: 1 })
        .limit(15),
      Warranty.find({ userId, $or: [{ productName: regex }, { brand: regex }, { description: regex }] })
        .sort({ warrantyEndDate: 1 })
        .limit(15),
      ServiceRecord.find({ userId, $or: [{ productName: regex }, { serviceCentre: regex }, { description: regex }] })
        .sort({ serviceDate: -1 })
        .limit(15),
    ]);

    const totalResults = documents.length + bills.length + warranties.length + serviceRecords.length;

    return sendSuccess(res, {
      message: `Found ${totalResults} matching record(s).`,
      data: { documents, bills, warranties, serviceRecords, totalResults },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/categories
 * Returns supported categories and the current user's item count per category.
 */
async function getCategories(req, res, next) {
  try {
    const userId = req.user._id;

    const [docCounts, billCounts, warrantyCounts] = await Promise.all([
      Document.aggregate([
        { $match: { userId } },
        { $group: { _id: '$category', count: { $sum: 1 } } },
      ]),
      Bill.aggregate([
        { $match: { userId } },
        { $group: { _id: '$category', count: { $sum: 1 } } },
      ]),
      Warranty.aggregate([
        { $match: { userId } },
        { $group: { _id: '$category', count: { $sum: 1 } } },
      ]),
    ]);

    const mapCounts = (list, agg) => {
      const lookup = Object.fromEntries(agg.map((a) => [a._id, a.count]));
      return list.map((name) => ({ name, count: lookup[name] || 0 }));
    };

    return sendSuccess(res, {
      message: 'Categories fetched successfully.',
      data: {
        documents: mapCounts(Document.CATEGORIES, docCounts),
        bills: mapCounts(Bill.CATEGORIES, billCounts),
        warranties: mapCounts(Warranty.CATEGORIES, warrantyCounts),
      },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getDashboard,
  globalSearch,
  getCategories,
};
