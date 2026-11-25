const path = require('path');
const { assertCloudinaryReady, isCloudinaryConfigured, getCloudinaryClient } = require('../config/cloudinary');
const { verifyPdfMagicBytes, removeTempFile } = require('../middleware/uploadMiddleware');
const AppError = require('../utils/AppError');

const LARGE_UPLOAD_THRESHOLD = 20 * 1024 * 1024; // 20 MB

/**
 * Extracts a Cloudinary raw publicId from a stored secure_url if publicId was not stored separately.
 */
function extractPublicIdFromCloudinaryUrl(fileUrl) {
  if (!fileUrl || typeof fileUrl !== 'string') return null;
  const match = fileUrl.match(/res\.cloudinary\.com\/[^/]+\/(?:raw|image)\/upload\/(?:v\d+\/)?(.+?)(?:\?.*)?$/i);
  if (!match || !match[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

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
 * Fetches exact PDF binary bytes from Cloudinary using the authenticated download API
 * (`private_download_url`), which works even when Cloudinary's CDN blocks public PDF delivery
 * with HTTP 401 `deny or ACL failure`.
 */
async function fetchPdfBufferFromCloudinary({ fileUrl, publicId }) {
  const resolvedPublicId = publicId || extractPublicIdFromCloudinaryUrl(fileUrl);
  const candidateUrls = [];

  if (resolvedPublicId && isCloudinaryConfigured()) {
    try {
      const cloudinary = getCloudinaryClient();
      const authenticatedApiUrl = cloudinary.utils.private_download_url(resolvedPublicId, '', {
        resource_type: 'raw',
        type: 'upload',
        attachment: false,
        expires_at: Math.floor(Date.now() / 1000) + 300,
      });
      candidateUrls.push(authenticatedApiUrl);
    } catch {
      // fall through to direct URL
    }
  }

  if (fileUrl && /^https?:\/\//i.test(fileUrl)) {
    candidateUrls.push(fileUrl);
  }

  let lastError = 'No PDF URL available for this record.';
  for (const url of candidateUrls) {
    try {
      const response = await fetch(url, { redirect: 'follow' });
      if (!response.ok) {
        lastError = `Upstream storage returned HTTP ${response.status}`;
        continue;
      }

      const contentType = String(response.headers.get('content-type') || '').toLowerCase();
      const buffer = Buffer.from(await response.arrayBuffer());
      const startsWithPdf = buffer.length >= 4 && buffer.subarray(0, 4).toString('utf8') === '%PDF';

      // Guard against Cloudinary/CDN returning an HTML/JSON error body with 200
      if (contentType.includes('application/json') && !startsWithPdf) {
        lastError = 'Storage returned a JSON error instead of a PDF file.';
        continue;
      }

      if (buffer.length > 0) {
        return { buffer, contentType: 'application/pdf' };
      }
    } catch (err) {
      lastError = err.message;
    }
  }

  throw new AppError(`Could not load PDF preview (${lastError}).`, 502, 'PDF_FETCH_FAILED');
}

/**
 * Uploads a PNG Buffer (such as a scannable Emergency Vault QR code) to Cloudinary as a public image
 * so Gmail and other email clients load it reliably 24/7 with zero cold start.
 */
async function uploadQrPngToCloudinary(pngBuffer, { userId, tokenSuffix = '' }) {
  if (!Buffer.isBuffer(pngBuffer) || !pngBuffer.length || !isCloudinaryConfigured()) {
    return null;
  }

  try {
    const cloudinary = getCloudinaryClient();
    const dataUri = `data:image/png;base64,${pngBuffer.toString('base64')}`;
    const safeSuffix = String(tokenSuffix || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16);
    const result = await cloudinary.uploader.upload(dataUri, {
      folder: `doccare/${String(userId)}/emergency-qr`,
      public_id: `qr_${safeSuffix}`,
      resource_type: 'image',
      format: 'png',
      overwrite: true,
    });
    return {
      url: result.secure_url,
      publicId: result.public_id,
    };
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('Cloudinary QR PNG upload warning:', err.message);
    }
    return null;
  }
}

/**
 * Deletes an uploaded image (e.g. old Emergency Vault QR PNG) from Cloudinary.
 */
async function deleteImageFromCloudinary(publicId) {
  if (!publicId || !isCloudinaryConfigured()) {
    return { deleted: false };
  }
  try {
    const cloudinary = getCloudinaryClient();
    const res = await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
    return { deleted: res.result === 'ok', result: res.result };
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn(`Cloudinary image cleanup warning for ${publicId}:`, err.message);
    }
    return { deleted: false, error: err.message };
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
 * Builds an authenticated downloadable URL for a stored PDF file.
 */
function buildDownloadUrl(fileUrl, publicId, fileName = 'document.pdf') {
  if (!fileUrl) return null;
  const resolvedPublicId = publicId || extractPublicIdFromCloudinaryUrl(fileUrl);
  if (resolvedPublicId && isCloudinaryConfigured()) {
    try {
      const cloudinary = getCloudinaryClient();
      return cloudinary.utils.private_download_url(resolvedPublicId, '', {
        resource_type: 'raw',
        type: 'upload',
        attachment: true,
        expires_at: Math.floor(Date.now() / 1000) + 600,
      });
    } catch {
      return fileUrl;
    }
  }
  return fileUrl;
}

module.exports = {
  uploadPdfToCloudinary,
  fetchPdfBufferFromCloudinary,
  extractPublicIdFromCloudinaryUrl,
  uploadQrPngToCloudinary,
  deleteImageFromCloudinary,
  deletePdfFromCloudinary,
  buildDownloadUrl,
  isCloudinaryConfigured,
};
