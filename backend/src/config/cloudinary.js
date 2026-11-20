const cloudinary = require('cloudinary').v2;

/**
 * Cloudinary Configuration for Persistent PDF Storage.
 * Reads CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET
 * from environment variables.
 */

function isPlaceholder(value) {
  if (!value || typeof value !== 'string') return true;
  const trimmed = value.trim();
  return trimmed === '' || trimmed.startsWith('your_') || trimmed.includes('<');
}

function isCloudinaryConfigured() {
  return (
    !isPlaceholder(process.env.CLOUDINARY_CLOUD_NAME) &&
    !isPlaceholder(process.env.CLOUDINARY_API_KEY) &&
    !isPlaceholder(process.env.CLOUDINARY_API_SECRET)
  );
}

let configuredSignature = null;

function getCloudinaryClient() {
  if (!isCloudinaryConfigured()) {
    return null;
  }

  const sig = `${process.env.CLOUDINARY_CLOUD_NAME}:${process.env.CLOUDINARY_API_KEY}`;
  if (configuredSignature !== sig) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME.trim(),
      api_key: process.env.CLOUDINARY_API_KEY.trim(),
      api_secret: process.env.CLOUDINARY_API_SECRET.trim(),
      secure: true,
    });
    configuredSignature = sig;
  }

  return cloudinary;
}

function assertCloudinaryReady() {
  const client = getCloudinaryClient();
  if (!client) {
    const error = new Error(
      'Cloudinary cloud storage is not configured. Please set CLOUDINARY_CLOUD_NAME, ' +
        'CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in backend/.env to enable PDF uploads.'
    );
    error.statusCode = 503;
    error.code = 'STORAGE_NOT_CONFIGURED';
    throw error;
  }
  return client;
}

module.exports = {
  cloudinary,
  isCloudinaryConfigured,
  getCloudinaryClient,
  assertCloudinaryReady,
};
