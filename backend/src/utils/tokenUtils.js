const jwt = require('jsonwebtoken');

const AUTH_COOKIE_NAME = 'doccare_token';

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim().length < 16) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET must be configured with at least 16 characters in production.');
    }
    return 'doccare-dev-only-fallback-secret-change-me-in-env';
  }
  return secret.trim();
}

function getJwtExpiresIn() {
  return process.env.JWT_EXPIRES_IN || '7d';
}

function signAuthToken(userId, extraPayload = {}) {
  return jwt.sign({ id: String(userId), ...extraPayload }, getJwtSecret(), {
    expiresIn: getJwtExpiresIn(),
  });
}

function verifyAuthToken(token) {
  return jwt.verify(token, getJwtSecret());
}

function parseDurationToMs(expiresIn) {
  const str = String(expiresIn || '7d').trim();
  const match = str.match(/^(\d+)([smhd])$/i);
  if (!match) return 7 * 24 * 60 * 60 * 1000;
  const val = parseInt(match[1], 10);
  const unit = match[2].toLowerCase();
  const multipliers = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return val * (multipliers[unit] || multipliers.d);
}

function getCookieOptions() {
  const isProd = process.env.NODE_ENV === 'production';
  // SameSite=None requires Secure=true (HTTPS). Useful when frontend & backend are on different HTTPS domains.
  const crossSite = Boolean(process.env.CROSS_SITE_COOKIES === 'true');
  return {
    httpOnly: true,
    secure: isProd || crossSite,
    sameSite: crossSite ? 'none' : 'lax',
    maxAge: parseDurationToMs(getJwtExpiresIn()),
    path: '/',
  };
}

function setAuthCookie(res, token) {
  res.cookie(AUTH_COOKIE_NAME, token, getCookieOptions());
}

function clearAuthCookie(res) {
  const opts = getCookieOptions();
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: opts.httpOnly,
    secure: opts.secure,
    sameSite: opts.sameSite,
    path: '/',
  });
}

/**
 * Extracts JWT from either:
 * 1. HttpOnly Cookie (preferred for web browsers)
 * 2. Authorization: Bearer <token> header (for Flutter Android app & API clients)
 */
function extractTokenFromRequest(req) {
  if (req.cookies && req.cookies[AUTH_COOKIE_NAME]) {
    return req.cookies[AUTH_COOKIE_NAME];
  }
  const authHeader = req.headers.authorization || req.headers.Authorization;
  if (authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

module.exports = {
  AUTH_COOKIE_NAME,
  signAuthToken,
  verifyAuthToken,
  setAuthCookie,
  clearAuthCookie,
  extractTokenFromRequest,
};
