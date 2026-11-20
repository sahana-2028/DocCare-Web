const { mongoose } = require('../mongoose');

const WARRANTY_CATEGORIES = [
  'Electronics',
  'Home Appliances',
  'Automotive',
  'Gadgets',
  'Furniture',
  'Others',
];
const WARRANTY_STATUSES = ['Active', 'Expired', 'Claimed'];

const WarrantySchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    productName: {
      type: String,
      required: [true, 'Product name is required'],
      trim: true,
      maxlength: [150, 'Product name cannot exceed 150 characters'],
    },
    brand: {
      type: String,
      trim: true,
      maxlength: [100, 'Brand cannot exceed 100 characters'],
      default: '',
    },
    category: {
      type: String,
      enum: WARRANTY_CATEGORIES,
      default: 'Electronics',
      index: true,
    },
    purchaseDate: {
      type: Date,
      default: null,
    },
    warrantyStartDate: {
      type: Date,
      required: [true, 'Warranty start date is required'],
    },
    warrantyEndDate: {
      type: Date,
      required: [true, 'Warranty end date is required'],
      index: true,
    },
    status: {
      type: String,
      enum: WARRANTY_STATUSES,
      default: 'Active',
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

WarrantySchema.index({ userId: 1, status: 1, warrantyEndDate: 1 });

WarrantySchema.statics.CATEGORIES = WARRANTY_CATEGORIES;
WarrantySchema.statics.STATUSES = WARRANTY_STATUSES;

module.exports = mongoose.models.Warranty || mongoose.model('Warranty', WarrantySchema);
