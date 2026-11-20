const { mongoose } = require('../mongoose');

const BILL_CATEGORIES = [
  'Electricity',
  'Water',
  'Internet & Phone',
  'Rent / Mortgage',
  'Credit Card',
  'Insurance',
  'Subscription',
  'Healthcare',
  'Gas',
  'Others',
];

const RECURRENCE_FREQUENCIES = ['None', 'Weekly', 'Monthly', 'Quarterly', 'Yearly'];
const PAYMENT_STATUSES = ['Pending', 'Paid', 'Overdue'];

const BillSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    billName: {
      type: String,
      required: [true, 'Bill name is required'],
      trim: true,
      maxlength: [150, 'Bill name cannot exceed 150 characters'],
    },
    category: {
      type: String,
      required: [true, 'Category is required'],
      enum: BILL_CATEGORIES,
      default: 'Others',
      index: true,
    },
    amount: {
      type: Number,
      required: [true, 'Amount is required'],
      min: [0, 'Amount cannot be negative'],
    },
    currency: {
      type: String,
      default: 'INR',
      trim: true,
    },
    dueDate: {
      type: Date,
      required: [true, 'Due date is required'],
      index: true,
    },
    paymentDate: {
      type: Date,
      default: null,
    },
    recurrence: {
      isRecurring: {
        type: Boolean,
        default: false,
      },
      frequency: {
        type: String,
        enum: RECURRENCE_FREQUENCIES,
        default: 'None',
      },
      nextDueDate: {
        type: Date,
        default: null,
      },
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: 'Pending',
      index: true,
    },
    attachedFile: {
      fileUrl: { type: String, default: null },
      publicId: { type: String, default: null },
      fileName: { type: String, default: null },
      fileSize: { type: Number, default: 0 },
      mimeType: { type: String, default: null },
    },
    description: {
      type: String,
      trim: true,
      maxlength: [1000, 'Description cannot exceed 1000 characters'],
      default: '',
    },
    parentBillId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Bill',
      default: null,
    },
    reminderConfig: {
      enabled: {
        type: Boolean,
        default: true,
      },
      intervals: {
        type: [Number],
        default: [10, 7, 5, 3, 2, 1, 0],
      },
    },
  },
  {
    timestamps: true,
  }
);

BillSchema.index({ userId: 1, paymentStatus: 1, dueDate: 1 });
BillSchema.index({ userId: 1, category: 1 });

BillSchema.statics.CATEGORIES = BILL_CATEGORIES;
BillSchema.statics.FREQUENCIES = RECURRENCE_FREQUENCIES;
BillSchema.statics.STATUSES = PAYMENT_STATUSES;

module.exports = mongoose.models.Bill || mongoose.model('Bill', BillSchema);
