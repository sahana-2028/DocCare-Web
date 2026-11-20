const Notification = require('../../../database/models/Notification');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/apiResponse');

/**
 * GET /api/notifications
 */
async function getNotifications(req, res, next) {
  try {
    const { unreadOnly = 'false', notificationType = '', page = 1, limit = 50 } = req.query;

    const filter = { userId: req.user._id };
    if (unreadOnly === 'true') filter.isRead = false;
    if (notificationType) filter.notificationType = notificationType;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const skip = (pageNum - 1) * limitNum;

    const [notifications, total, unreadCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limitNum),
      Notification.countDocuments(filter),
      Notification.countDocuments({ userId: req.user._id, isRead: false }),
    ]);

    return sendSuccess(res, {
      message: 'Notifications fetched successfully.',
      data: { notifications, unreadCount },
      meta: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/notifications/:id/read
 */
async function markNotificationRead(req, res, next) {
  try {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { $set: { isRead: true, readAt: new Date() } },
      { new: true }
    );

    if (!notification) {
      throw new AppError('Notification not found.', 404, 'NOTIFICATION_NOT_FOUND');
    }

    return sendSuccess(res, {
      message: 'Notification marked as read.',
      data: { notification },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/notifications/read-all
 */
async function markAllNotificationsRead(req, res, next) {
  try {
    const result = await Notification.updateMany(
      { userId: req.user._id, isRead: false },
      { $set: { isRead: true, readAt: new Date() } }
    );

    return sendSuccess(res, {
      message: 'All notifications marked as read.',
      data: { modifiedCount: result.modifiedCount || 0 },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/notifications/:id
 */
async function deleteNotification(req, res, next) {
  try {
    const deleted = await Notification.findOneAndDelete({ _id: req.params.id, userId: req.user._id });
    if (!deleted) {
      throw new AppError('Notification not found.', 404, 'NOTIFICATION_NOT_FOUND');
    }

    return sendSuccess(res, {
      message: 'Notification deleted successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
};
