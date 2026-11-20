const nodemailer = require('nodemailer');

/**
 * Nodemailer SMTP Configuration.
 * Uses SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS from environment variables.
 */

function isPlaceholder(value) {
  if (!value || typeof value !== 'string') return true;
  const trimmed = value.trim();
  return trimmed === '' || trimmed.startsWith('your_') || trimmed.includes('<');
}

function isEmailConfigured() {
  return (
    !isPlaceholder(process.env.SMTP_HOST) &&
    !isPlaceholder(process.env.SMTP_USER) &&
    !isPlaceholder(process.env.SMTP_PASS)
  );
}

let cachedTransporter = null;
let cachedSignature = null;

function getTransporter() {
  if (!isEmailConfigured()) {
    return null;
  }

  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const sig = `${process.env.SMTP_HOST}:${port}:${process.env.SMTP_USER}`;

  if (!cachedTransporter || cachedSignature !== sig) {
    cachedTransporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST.trim(),
      port,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USER.trim(),
        pass: process.env.SMTP_PASS.trim(),
      },
    });
    cachedSignature = sig;
  }

  return cachedTransporter;
}

function getFromAddress() {
  const name = process.env.SMTP_FROM_NAME || 'DocCare';
  const email = process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER || 'no-reply@doccare.app';
  return `"${name}" <${email}>`;
}

module.exports = {
  isEmailConfigured,
  getTransporter,
  getFromAddress,
};
