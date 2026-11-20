const Notification = require('../../../database/models/Notification');
const { sendReminderEmail } = require('./emailService');
const { sendSms } = require('./smsService');

/**
 * Creates a persistent in-app Notification and optionally dispatches Email / SMS,
 * recording exact honest delivery status for every channel.
 */
async function dispatchNotification({
  user,
  title,
  message,
  notificationType = 'system',
  relatedRecordType = null,
  relatedRecordId = null,
  reminderId = null,
  channel = 'all', // 'inApp' | 'email' | 'sms' | 'all'
}) {
  const prefs = user.notificationPreferences || { email: true, sms: true, inApp: true };

  const wantsInApp = (channel === 'all' || channel === 'inApp') && prefs.inApp !== false;
  const wantsEmail = (channel === 'all' || channel === 'email') && prefs.email !== false;
  const wantsSms = (channel === 'all' || channel === 'sms') && prefs.sms !== false;

  const deliveryStatus = {
    inApp: {
      status: wantsInApp ? 'delivered' : 'skipped',
      deliveredAt: wantsInApp ? new Date() : null,
    },
    email: {
      status: channel === 'email' || channel === 'all' ? (wantsEmail ? 'not_applicable' : 'disabled') : 'not_applicable',
      sentAt: null,
      error: null,
    },
    sms: {
      status: channel === 'sms' || channel === 'all' ? (wantsSms ? 'not_applicable' : 'disabled') : 'not_applicable',
      sentAt: null,
      error: null,
    },
  };

  // Attempt Email delivery if enabled
  if (wantsEmail) {
    const emailRes = await sendReminderEmail({
      to: user.email,
      username: user.username,
      title,
      message,
    });
    deliveryStatus.email = {
      status: emailRes.status, // 'sent' | 'not_configured' | 'failed'
      sentAt: emailRes.delivered ? emailRes.sentAt || new Date() : null,
      error: emailRes.delivered ? null : emailRes.error,
    };
  }

  // Attempt SMS delivery if enabled
  if (wantsSms) {
    const smsRes = await sendSms({
      to: user.phoneNumber,
      message: `DocCare: ${title} - ${message}`,
    });
    deliveryStatus.sms = {
      status: smsRes.status, // 'sent' | 'not_configured' | 'failed'
      sentAt: smsRes.delivered ? smsRes.sentAt || new Date() : null,
      error: smsRes.delivered ? null : smsRes.error,
    };
  }

  // Persist in-app notification record (always store if inApp is enabled, or if a system security alert)
  let notification = null;
  if (wantsInApp || notificationType === 'security') {
    notification = await Notification.create({
      userId: user._id,
      title,
      message,
      notificationType,
      relatedRecord: {
        recordType: relatedRecordType && relatedRecordType !== 'Custom' ? relatedRecordType : null,
        recordId: relatedRecordId || null,
      },
      reminderId: reminderId || null,
      isRead: false,
      deliveryStatus,
    });
  }

  const anyDelivered =
    deliveryStatus.inApp.status === 'delivered' ||
    deliveryStatus.email.status === 'sent' ||
    deliveryStatus.sms.status === 'sent';

  return {
    notification,
    deliveryStatus,
    anyDelivered,
    channelsDelivered: {
      inApp: deliveryStatus.inApp.status === 'delivered',
      email: deliveryStatus.email.status === 'sent',
      sms: deliveryStatus.sms.status === 'sent',
    },
  };
}

module.exports = {
  dispatchNotification,
};
