const { mongoose } = require('../mongoose');

const ServiceRecordSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    relatedWarrantyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Warranty',
      default: null,
    },
    productName: {
      type: String,
      required: [true, 'Product name is required'],
      trim: true,
      maxlength: [150, 'Product name cannot exceed 150 characters'],
    },
    serviceDate: {
      type: Date,
      required: [true, 'Service date is required'],
      index: true,
    },
    serviceCentre: {
      type: String,
      required: [true, 'Service centre is required'],
      trim: true,
      maxlength: [150, 'Service centre cannot exceed 150 characters'],
    },
    description: {
      type: String,
      required: [true, 'Service description is required'],
      trim: true,
      maxlength: [1000, 'Service description cannot exceed 1000 characters'],
    },
    amountPaid: {
      type: Number,
      default: 0,
      min: [0, 'Amount paid cannot be negative'],
    },
    nextServiceDate: {
      type: Date,
      default: null,
      index: true,
    },
    attachedFile: {
      fileUrl: { type: String, default: null },
      publicId: { type: String, default: null },
      fileName: { type: String, default: null },
      fileSize: { type: Number, default: 0 },
      mimeType: { type: String, default: null },
    },
  },
  {
    timestamps: true,
  }
);

ServiceRecordSchema.index({ userId: 1, serviceDate: -1 });
ServiceRecordSchema.index({ userId: 1, nextServiceDate: 1 });

module.exports = mongoose.models.ServiceRecord || mongoose.model('ServiceRecord', ServiceRecordSchema);
