const User = require('../../../database/models/User');
const AppError = require('../utils/AppError');
const { extractTokenFromRequest, verifyAuthToken } = require('../utils/tokenUtils');

/**
 * Protects private routes.
 * Supports:
 *  - HttpOnly cookie (`doccare_token`) for browser sessions
 *  - `Authorization: Bearer <token>` header for Flutter Android app & REST clients
 */
async function protect(req, res, next) {
  try {
    const token = extractTokenFromRequest(req);
    if (!token) {
      return next(new AppError('Authentication required. Please log in.', 401, 'AUTH_REQUIRED'));
    }

    let decoded;
    try {
      decoded = verifyAuthToken(token);
    } catch (err) {
      const msg = err.name === 'TokenExpiredError'
        ? 'Your session has expired. Please log in again.'
        : 'Invalid authentication token. Please log in again.';
      return next(new AppError(msg, 401, 'INVALID_TOKEN'));
    }

    const user = await User.findById(decoded.id);
    if (!user) {
      return next(new AppError('Account no longer exists.', 401, 'USER_NOT_FOUND'));
    }

    if (user.status === 'suspended') {
      return next(new AppError('This account has been suspended.', 403, 'ACCOUNT_SUSPENDED'));
    }

    req.user = user;
    req.authToken = token;
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Allows either:
 *  - A production scheduler calling with `x-cron-secret: <CRON_SECRET>` (processes all due reminders)
 *  - An authenticated user triggering due reminders for their own account
 */
async function verifyCronOrUser(req, res, next) {
  const cronSecret = process.env.CRON_SECRET;
  const incomingSecret = req.headers['x-cron-secret'];

  if (cronSecret && incomingSecret && incomingSecret === cronSecret) {
    req.isCronTrigger = true;
    return next();
  }

  return protect(req, res, next);
}

module.exports = {
  protect,
  verifyCronOrUser,
};
