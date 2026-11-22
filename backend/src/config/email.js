const nodemailer = require('nodemailer');

/**
 * Email Configuration.
 * Supports:
 *   1. HTTPS Email Webhook (Port 443 - e.g. Google Apps Script, works on Render Free Tier)
 *      via EMAIL_WEBHOOK_URL + EMAIL_WEBHOOK_SECRET
 *   2. Nodemailer SMTP fallback (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS)
 */

function isPlaceholder(value) {
  if (!value || typeof value !== 'string') return true;
  const trimmed = value.trim();
  return trimmed === '' || trimmed.startsWith('your_') || trimmed.includes('<');
}

function isWebhookEmailConfigured() {
  return (
    !isPlaceholder(process.env.EMAIL_WEBHOOK_URL) &&
    process.env.EMAIL_WEBHOOK_URL.trim().startsWith('https://')
  );
}

function getEmailWebhookConfig() {
  if (!isWebhookEmailConfigured()) return null;
  return {
    url: process.env.EMAIL_WEBHOOK_URL.trim(),
    secret: (process.env.EMAIL_WEBHOOK_SECRET || '').trim(),
  };
}

function isSmtpConfigured() {
  return (
    !isPlaceholder(process.env.SMTP_HOST) &&
    !isPlaceholder(process.env.SMTP_USER) &&
    !isPlaceholder(process.env.SMTP_PASS)
  );
}

function isEmailConfigured() {
  return isWebhookEmailConfigured() || isSmtpConfigured();
}

let cachedTransporter = null;
let cachedSignature = null;

function getTransporter() {
  if (!isSmtpConfigured()) {
    return null;
  }

  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const sig = `${process.env.SMTP_HOST}:${port}:${process.env.SMTP_USER}`;

  if (!cachedTransporter || cachedSignature !== sig) {
    cachedTransporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST.trim(),
      port,
      secure: port === 465,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      auth: {
        user: process.env.SMTP_USER.trim(),
        pass: process.env.SMTP_PASS.trim(),
      },
    });
    cachedSignature = sig;
  }

  return cachedTransporter;
}

function getFromName() {
  return (process.env.SMTP_FROM_NAME || 'DocCare').trim();
}

function getFromAddress() {
  const name = getFromName();
  const email = process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER || 'no-reply@doccare.app';
  return `"${name}" <${email}>`;
}

module.exports = {
  isEmailConfigured,
  isWebhookEmailConfigured,
  getEmailWebhookConfig,
  isSmtpConfigured,
  getTransporter,
  getFromName,
  getFromAddress,
};