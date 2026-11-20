const { mongoose } = require('../mongoose');

const REMINDER_TYPES = [
  '10_days_before',
  '7_days_before',
  '5_days_before',
  '3_days_before',
  '2_days_before',
  '1_day_before',
  'on_due_date',
  'custom',
];

const DELIVERY_STATUSES = ['pending', 'sent', 'failed', 'paused', 'cancelled'];

const ReminderSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    relatedRecordType: {
      type: String,
      enum: ['Document', 'Bill', 'Warranty', 'ServiceRecord', 'Custom'],
      required: true,
      index: true,
    },
    relatedRecordId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      index: true,
    },
    title: {
      type: String,
      required: [true, 'Reminder title is required'],
      trim: true,
      maxlength: [200, 'Reminder title cannot exceed 200 characters'],
    },
    message: {
      type: String,
      required: [true, 'Reminder message is required'],
      trim: true,
      maxlength: [1000, 'Reminder message cannot exceed 1000 characters'],
    },
    targetDate: {
      type: Date,
      default: null,
    },
    scheduledDate: {
      type: Date,
      required: [true, 'Scheduled date is required'],
      index: true,
    },
    reminderType: {
      type: String,
      enum: REMINDER_TYPES,
      default: 'on_due_date',
    },
    idempotencyKey: {
      type: String,
      required: [true, 'Idempotency key is required for duplicate prevention'],
      unique: true,
      index: true,
    },
    timezone: {
      type: String,
      default: 'Asia/Kolkata',
    },
    notificationChannel: {
      type: String,
      enum: ['email', 'sms', 'inApp', 'all'],
      default: 'all',
    },
    deliveryStatus: {
      type: String,
      enum: DELIVERY_STATUSES,
      default: 'pending',
      index: true,
    },
    retryCount: {
      type: Number,
      default: 0,
    },
    maxRetries: {
      type: Number,
      default: 3,
    },
    lastAttemptAt: {
      type: Date,
      default: null,
    },
    sentDate: {
      type: Date,
      default: null,
    },
    failureReason: {
      type: String,
      default: null,
    },
    channelsDelivered: {
      email: { type: Boolean, default: false },
      sms: { type: Boolean, default: false },
      inApp: { type: Boolean, default: false },
    },
    channelDetails: {
      email: { type: String, default: 'pending' },
      sms: { type: String, default: 'pending' },
      inApp: { type: String, default: 'pending' },
    },
  },
  {
    timestamps: true,
  }
);

// Fast scheduler query: pending reminders whose scheduledDate <= now
ReminderSchema.index({ deliveryStatus: 1, scheduledDate: 1 });
ReminderSchema.index({ userId: 1, relatedRecordType: 1, relatedRecordId: 1 });

ReminderSchema.statics.REMINDER_TYPES = REMINDER_TYPES;
ReminderSchema.statics.DELIVERY_STATUSES = DELIVERY_STATUSES;

module.exports = mongoose.models.Reminder || mongoose.model('Reminder', ReminderSchema);
