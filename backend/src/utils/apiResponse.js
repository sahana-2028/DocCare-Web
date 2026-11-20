/**
 * Consistent JSON API Response Helpers
 */

function sendSuccess(res, { statusCode = 200, message = 'Success', data = null, meta = null } = {}) {
  const payload = {
    success: true,
    message,
  };
  if (data !== null) payload.data = data;
  if (meta !== null) payload.meta = meta;
  return res.status(statusCode).json(payload);
}

function sendCreated(res, { message = 'Created successfully', data = null, meta = null } = {}) {
  return sendSuccess(res, { statusCode: 201, message, data, meta });
}

function sendError(res, { statusCode = 500, message = 'Something went wrong', code = 'INTERNAL_ERROR', details = null } = {}) {
  const payload = {
    success: false,
    message,
    code,
  };
  if (details !== null) payload.details = details;
  return res.status(statusCode).json(payload);
}

module.exports = {
  sendSuccess,
  sendCreated,
  sendError,
};
