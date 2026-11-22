const {
  isEmailConfigured,
  isWebhookEmailConfigured,
  getEmailWebhookConfig,
  getTransporter,
  getFromName,
  getFromAddress,
} = require('../config/email');

function buildEmailHtml({ title, bodyHtml, highlightCode = null, footerNote = '' }) {
  const codeBlock = highlightCode
    ? `<div style="margin:24px 0;padding:18px;background:#EFF6FF;border:1px dashed #007AFF;border-radius:12px;text-align:center;">
         <div style="font-size:12px;color:#64748B;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Verification Code</div>
         <div style="font-size:32px;font-weight:700;letter-spacing:6px;color:#0F172A;">${highlightCode}</div>
       </div>`
    : '';

  return `
  <div style="font-family:Inter,Segoe UI,Arial,sans-serif;background:#F4F8FC;padding:28px 16px;color:#0F172A;">
    <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E2E8F0;">
      <div style="background:#007AFF;padding:22px 28px;color:#FFFFFF;">
        <div style="font-size:20px;font-weight:700;letter-spacing:0.3px;">DocCare</div>
        <div style="font-size:12px;opacity:0.9;margin-top:4px;">Personal Documents, Bills &amp; Warranty Reminder System</div>
      </div>
      <div style="padding:28px;">
        <h2 style="margin:0 0 12px;font-size:18px;color:#0F172A;">${title}</h2>
        <div style="font-size:14px;line-height:1.65;color:#334155;">${bodyHtml}</div>
        ${codeBlock}
        ${footerNote ? `<p style="font-size:12px;color:#64748B;margin-top:20px;">${footerNote}</p>` : ''}
      </div>
      <div style="background:#F8FAFC;padding:14px 28px;font-size:12px;color:#64748B;border-top:1px solid #E2E8F0;">
        This is an automated message from DocCare. Please do not share OTP codes with anyone.
      </div>
    </div>
  </div>`;
}

/**
 * Sends an email over HTTPS (Port 443) via Google Apps Script webhook.
 * Works seamlessly on Render Free Tier where outbound SMTP ports (25/465/587) are blocked.
 */
async function sendEmailViaWebhook({ to, subject, text, html }) {
  const webhook = getEmailWebhookConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(webhook.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      signal: controller.signal,
      body: JSON.stringify({
        secret: webhook.secret,
        to,
        subject,
        text,
        html,
        fromName: getFromName(),
      }),
    });

    const rawText = await response.text();
    let data = {};
    try {
      data = JSON.parse(rawText);
    } catch {
      data = {};
    }

    if (!response.ok || data.ok !== true) {
      return {
        delivered: false,
        status: 'failed',
        provider: 'https_webhook',
        reason: 'EMAIL_WEBHOOK_ERROR',
        error: data.error || `Email webhook responded with status ${response.status}`,
      };
    }

    return {
      delivered: true,
      status: 'sent',
      provider: 'https_webhook',
      messageId: `webhook-${Date.now()}`,
      sentAt: new Date(),
    };
  } catch (err) {
    return {
      delivered: false,
      status: 'failed',
      provider: 'https_webhook',
      reason: 'EMAIL_WEBHOOK_NETWORK_ERROR',
      error: err.name === 'AbortError' ? 'Email webhook timed out after 15 seconds.' : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sends an email via HTTPS Webhook (preferred) or Nodemailer SMTP fallback.
 * Honestly reports `not_configured` if neither is configured.
 */
async function sendEmail({ to, subject, text, html }) {
  if (!to) {
    return {
      delivered: false,
      status: 'failed',
      reason: 'MISSING_RECIPIENT',
      error: 'Recipient email address is required.',
    };
  }

  if (!isEmailConfigured()) {
    return {
      delivered: false,
      status: 'not_configured',
      reason: 'EMAIL_NOT_CONFIGURED',
      error:
        'Email delivery is not configured. Set EMAIL_WEBHOOK_URL (or SMTP credentials) in backend/.env.',
    };
  }

  // Prefer HTTPS Webhook (Port 443) so cloud platforms like Render never block it
  if (isWebhookEmailConfigured()) {
    return sendEmailViaWebhook({ to, subject, text, html });
  }

  try {
    const transporter = getTransporter();
    const info = await transporter.sendMail({
      from: getFromAddress(),
      to,
      subject,
      text,
      html,
    });

    return {
      delivered: true,
      status: 'sent',
      provider: 'smtp',
      messageId: info.messageId,
      sentAt: new Date(),
    };
  } catch (err) {
    return {
      delivered: false,
      status: 'failed',
      provider: 'smtp',
      reason: 'SMTP_SEND_ERROR',
      error: err.message,
    };
  }
}

async function sendOtpEmail({ to, username, otp, purposeLabel, ttlMinutes = 10 }) {
  const subject = `DocCare: Your ${purposeLabel} OTP Code`;
  const text = `Hi ${username || 'User'},\n\nYour DocCare ${purposeLabel} verification code is: ${otp}\nThis code expires in ${ttlMinutes} minutes.\nIf you did not request this, please ignore this email.`;
  const html = buildEmailHtml({
    title: `${purposeLabel} Verification`,
    bodyHtml: `<p>Hi <strong>${username || 'User'}</strong>,</p>
      <p>Use the 6-digit One-Time Password (OTP) below to complete your <strong>${purposeLabel}</strong> on DocCare:</p>`,
    highlightCode: otp,
    footerNote: `This code is valid for ${ttlMinutes} minutes and can only be used once.`,
  });

  return sendEmail({ to, subject, text, html });
}

async function sendReminderEmail({ to, username, title, message }) {
  const subject = `DocCare Reminder: ${title}`;
  const text = `Hi ${username || 'User'},\n\n${title}\n${message}\n\nLog in to DocCare to view or manage this item.`;
  const html = buildEmailHtml({
    title,
    bodyHtml: `<p>Hi <strong>${username || 'User'}</strong>,</p><p>${message}</p>`,
    footerNote: 'You can manage your reminder notification preferences anytime in DocCare Settings.',
  });

  return sendEmail({ to, subject, text, html });
}

module.exports = {
  sendEmail,
  sendOtpEmail,
  sendReminderEmail,
  buildEmailHtml,
};