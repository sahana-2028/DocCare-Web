const path = require('path');
const { assertCloudinaryReady, isCloudinaryConfigured, getCloudinaryClient } = require('../config/cloudinary');
const { verifyPdfMagicBytes, removeTempFile } = require('../middleware/uploadMiddleware');
const AppError = require('../utils/AppError');

const LARGE_UPLOAD_THRESHOLD = 20 * 1024 * 1024; // 20 MB

/**
 * Uploads a validated local temporary PDF file to Cloudinary and deletes the temp file afterward.
 * Stores persistent PDF files as resource_type: 'raw' so PDFs retain exact binary fidelity.
 */
async function uploadPdfToCloudinary(file, { userId, folder = 'documents' }) {
  if (!file || !file.path) {
    throw new AppError('PDF file is required.', 400, 'FILE_REQUIRED');
  }

  try {
    // 1. Validate genuine PDF binary header (%PDF-)
    await verifyPdfMagicBytes(file.path);

    // 2. Ensure Cloudinary credentials exist (throws 503 STORAGE_NOT_CONFIGURED if absent)
    const cloudinary = assertCloudinaryReady();

    const cloudFolder = `doccare/${String(userId)}/${folder}`;
    const safeName = path
      .basename(file.originalname || 'document.pdf', '.pdf')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 60);
    const uniquePublicId = `${Date.now()}_${safeName}.pdf`;

    const uploadOptions = {
      folder: cloudFolder,
      public_id: uniquePublicId,
      resource_type: 'raw',
      overwrite: false,
      use_filename: false,
    };

    let result;
    if (file.size && file.size > LARGE_UPLOAD_THRESHOLD) {
      result = await new Promise((resolve, reject) => {
        cloudinary.uploader.upload_large(
          file.path,
          { ...uploadOptions, chunk_size: 6 * 1024 * 1024 },
          (err, uploadRes) => {
            if (err) return reject(err);
            return resolve(uploadRes);
          }
        );
      });
    } else {
      result = await cloudinary.uploader.upload(file.path, uploadOptions);
    }

    return {
      fileUrl: result.secure_url,
      publicId: result.public_id,
      fileName: file.originalname || 'document.pdf',
      fileSize: result.bytes || file.size || 0,
      mimeType: 'application/pdf',
    };
  } catch (err) {
    if (err.isOperational || err.statusCode) {
      throw err;
    }
    throw new AppError(
      `Failed to upload PDF to Cloudinary: ${err.message}`,
      502,
      'CLOUDINARY_UPLOAD_FAILED'
    );
  } finally {
    // Always remove temp file from local disk
    await removeTempFile(file.path);
  }
}

/**
 * Deletes a PDF from Cloudinary by publicId. Fails gracefully if already removed or unconfigured.
 */
async function deletePdfFromCloudinary(publicId) {
  if (!publicId || !isCloudinaryConfigured()) {
    return { deleted: false, reason: !publicId ? 'NO_PUBLIC_ID' : 'STORAGE_NOT_CONFIGURED' };
  }

  try {
    const cloudinary = getCloudinaryClient();
    const res = await cloudinary.uploader.destroy(publicId, { resource_type: 'raw' });
    return { deleted: res.result === 'ok', result: res.result };
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn(`Cloudinary cleanup warning for ${publicId}:`, err.message);
    }
    return { deleted: false, error: err.message };
  }
}

/**
 * Builds a clean downloadable URL for a stored PDF file.
 */
function buildDownloadUrl(fileUrl, publicId, fileName = 'document.pdf') {
  if (!fileUrl) return null;
  if (publicId && isCloudinaryConfigured()) {
    try {
      const cloudinary = getCloudinaryClient();
      return cloudinary.url(publicId, {
        resource_type: 'raw',
        secure: true,
        flags: 'attachment',
        sign_url: false,
      });
    } catch {
      return fileUrl;
    }
  }
  return fileUrl;
}

module.exports = {
  uploadPdfToCloudinary,
  deletePdfFromCloudinary,
  buildDownloadUrl,
  isCloudinaryConfigured,
};
