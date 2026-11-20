const { mongoose } = require('../mongoose');

const NotificationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: [true, 'Notification title is required'],
      trim: true,
      maxlength: [200, 'Notification title cannot exceed 200 characters'],
    },
    message: {
      type: String,
      required: [true, 'Notification message is required'],
      trim: true,
      maxlength: [1000, 'Notification message cannot exceed 1000 characters'],
    },
    notificationType: {
      type: String,
      enum: ['document_expiry', 'bill_due', 'warranty_expiry', 'service_due', 'security', 'system'],
      default: 'system',
      index: true,
    },
    relatedRecord: {
      recordType: {
        type: String,
        enum: ['Document', 'Bill', 'Warranty', 'ServiceRecord', null],
        default: null,
      },
      recordId: {
        type: mongoose.Schema.Types.ObjectId,
        default: null,
      },
    },
    reminderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Reminder',
      default: null,
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
    // Honest per-channel delivery tracking
    deliveryStatus: {
      inApp: {
        status: {
          type: String,
          enum: ['delivered', 'skipped'],
          default: 'delivered',
        },
        deliveredAt: { type: Date, default: Date.now },
      },
      email: {
        status: {
          type: String,
          enum: ['sent', 'failed', 'not_configured', 'disabled', 'not_applicable'],
          default: 'not_applicable',
        },
        sentAt: { type: Date, default: null },
        error: { type: String, default: null },
      },
      sms: {
        status: {
          type: String,
          enum: ['sent', 'failed', 'not_configured', 'disabled', 'not_applicable'],
          default: 'not_applicable',
        },
        sentAt: { type: Date, default: null },
        error: { type: String, default: null },
      },
    },
  },
  {
    timestamps: true,
  }
);

NotificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });

module.exports = mongoose.models.Notification || mongoose.model('Notification', NotificationSchema);
