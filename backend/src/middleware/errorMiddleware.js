const multer = require('multer');
const { sendError } = require('../utils/apiResponse');

/**
 * 404 Not Found Handler for unknown API routes.
 */
function notFoundHandler(req, res) {
  return sendError(res, {
    statusCode: 404,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    code: 'NOT_FOUND',
  });
}

/**
 * Centralized Express Error Handling Middleware.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal server error.';
  let code = err.code || 'INTERNAL_ERROR';
  let details = err.details || null;

  // Multer file upload errors
  if (err instanceof multer.MulterError) {
    statusCode = 400;
    if (err.code === 'LIMIT_FILE_SIZE') {
      statusCode = 413;
      message = 'Uploaded PDF exceeds the maximum allowed size of 200 MB.';
      code = 'FILE_TOO_LARGE';
    } else {
      message = `File upload error: ${err.message}`;
      code = 'UPLOAD_ERROR';
    }
  }

  // Mongoose invalid ObjectId
  if (err.name === 'CastError') {
    statusCode = 400;
    message = `Invalid identifier format for field "${err.path}".`;
    code = 'INVALID_ID';
  }

  // Mongoose schema validation error
  if (err.name === 'ValidationError') {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    details = Object.values(err.errors).map((e) => ({
      field: e.path,
      message: e.message,
    }));
    message = details.map((d) => d.message).join(' ');
  }

  // MongoDB duplicate key error
  if (err.code === 11000) {
    statusCode = 409;
    code = 'DUPLICATE_ENTRY';
    const dupField = Object.keys(err.keyPattern || err.keyValue || {})[0] || 'record';
    const friendlyNames = {
      email: 'An account with this email address already exists.',
      phoneNumber: 'An account with this phone number already exists.',
      username: 'This username is already taken. Please choose another.',
      idempotencyKey: 'A duplicate reminder for this event and interval already exists.',
    };
    message = friendlyNames[dupField] || `Duplicate value for "${dupField}".`;
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    statusCode = 401;
    code = 'INVALID_TOKEN';
    message = 'Invalid authentication token.';
  } else if (err.name === 'TokenExpiredError') {
    statusCode = 401;
    code = 'TOKEN_EXPIRED';
    message = 'Authentication token has expired. Please log in again.';
  }

  if (statusCode >= 500 && process.env.NODE_ENV !== 'test') {
    console.error(`[ERROR] ${req.method} ${req.originalUrl}:`, err);
  }

  return sendError(res, {
    statusCode,
    message:
      statusCode >= 500 && process.env.NODE_ENV === 'production' && !err.isOperational
        ? 'An unexpected server error occurred. Please try again later.'
        : message,
    code,
    details,
  });
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
