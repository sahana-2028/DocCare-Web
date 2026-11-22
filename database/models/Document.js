const { mongoose } = require('../mongoose');

const DOCUMENT_CATEGORIES = ['Government', 'Educational', 'Financial', 'Medical', 'Personal', 'Others'];
const DOCUMENT_STATUSES = ['Active', 'Under Updation', 'Expired', 'Archived'];
const MAX_PDF_BYTES = 200 * 1024 * 1024; // 200 MB

const DocumentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    documentName: {
      type: String,
      required: [true, 'Document name is required'],
      trim: true,
      maxlength: [150, 'Document name cannot exceed 150 characters'],
    },
    category: {
      type: String,
      required: [true, 'Category is required'],
      enum: {
        values: DOCUMENT_CATEGORIES,
        message: 'Category must be Government, Educational, Financial, Medical, Personal, or Others',
      },
      default: 'Others',
      index: true,
    },
    description: {
      type: String,
      trim: true,
      maxlength: [1000, 'Description cannot exceed 1000 characters'],
      default: '',
    },
    issueDate: {
      type: Date,
      default: null,
    },
    expiryDate: {
      type: Date,
      default: null,
      index: true,
    },
    uploadDate: {
      type: Date,
      default: Date.now,
    },
    fileUrl: {
      type: String,
      required: [true, 'PDF file URL is required'],
      trim: true,
    },
    publicId: {
      type: String,
      default: '',
      trim: true,
    },
    fileName: {
      type: String,
      default: 'document.pdf',
      trim: true,
    },
    fileSize: {
      type: Number,
      default: 0,
      min: [0, 'File size cannot be negative'],
      max: [MAX_PDF_BYTES, 'PDF file size cannot exceed 200 MB'],
    },
    mimeType: {
      type: String,
      default: 'application/pdf',
      validate: {
        validator: (v) => v === 'application/pdf',
        message: 'Only PDF files (application/pdf) are allowed',
      },
    },
    status: {
      type: String,
      enum: DOCUMENT_STATUSES,
      default: 'Active',
      index: true,
    },
    isEmergency: {
      type: Boolean,
      default: false,
      index: true,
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
    // Preserved original file reference during "Under Updation"
    originalFileUrl: {
      type: String,
      default: null,
    },
    originalPublicId: {
      type: String,
      default: null,
    },
    originalFileName: {
      type: String,
      default: null,
    },
    originalFileSize: {
      type: Number,
      default: 0,
    },
    underUpdationDate: {
      type: Date,
      default: null,
    },
    underUpdationNotes: {
      type: String,
      trim: true,
      default: '',
    },
    // Version history retained when a document is replaced
    versionHistory: [
      {
        fileUrl: { type: String, required: true },
        publicId: { type: String, default: '' },
        fileName: { type: String, default: '' },
        fileSize: { type: Number, default: 0 },
        replacedAt: { type: Date, default: Date.now },
        notes: { type: String, default: '' },
      },
    ],
    // Honest OCR / PDF text extraction metadata
    ocrData: {
      status: {
        type: String,
        enum: ['not_attempted', 'extracted', 'no_text_detected', 'failed'],
        default: 'not_attempted',
      },
      method: { type: String, default: 'pdf-parse' },
      rawText: { type: String, select: false, default: '' },
      detectedDocumentName: { type: String, default: null },
      detectedIssueDate: { type: Date, default: null },
      detectedExpiryDate: { type: Date, default: null },
      message: { type: String, default: '' },
    },
  },
  {
    timestamps: true,
  }
);

DocumentSchema.index({ userId: 1, status: 1, expiryDate: 1 });
DocumentSchema.index({ userId: 1, category: 1, createdAt: -1 });
DocumentSchema.index({ userId: 1, documentName: 'text', description: 'text' });

DocumentSchema.statics.CATEGORIES = DOCUMENT_CATEGORIES;
DocumentSchema.statics.STATUSES = DOCUMENT_STATUSES;
DocumentSchema.statics.MAX_PDF_BYTES = MAX_PDF_BYTES;

module.exports = mongoose.models.Document || mongoose.model('Document', DocumentSchema);
