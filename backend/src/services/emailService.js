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
    ? `<div style="margin:20px 0;padding:16px 20px;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:10px;text-align:center;">
         <div style="font-size:11px;color:#64748B;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Verification Code</div>
         <div style="font-size:28px;font-weight:700;letter-spacing:6px;color:#0F172A;">${highlightCode}</div>
       </div>`
    : '';

  return `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;max-width:540px;margin:0 auto;padding:24px 16px;color:#1E293B;line-height:1.6;">
    <div style="padding-bottom:14px;margin-bottom:20px;border-bottom:1px solid #E2E8F0;">
      <span style="font-size:18px;font-weight:700;color:#007AFF;letter-spacing:-0.2px;">DocCare</span>
    </div>
    <h2 style="margin:0 0 12px;font-size:17px;font-weight:600;color:#0F172A;">${title}</h2>
    <div style="font-size:14px;color:#334155;">${bodyHtml}</div>
    ${codeBlock}
    ${footerNote ? `<p style="font-size:13px;color:#64748B;margin-top:18px;">${footerNote}</p>` : ''}
    <div style="margin-top:26px;padding-top:14px;border-top:1px solid #E2E8F0;font-size:12px;color:#94A3B8;">
      DocCare &middot; Personal Documents, Bills &amp; Warranty Vault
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
  const subject = `DocCare - ${purposeLabel} Code`;
  const text = `Hi ${username || 'there'},\n\nYour DocCare ${purposeLabel} verification code is: ${otp}\n\nThis code is valid for ${ttlMinutes} minutes. Please do not share it with anyone.\n\nIf you did not request this code, you can safely ignore this email.`;
  const html = buildEmailHtml({
    title: `${purposeLabel}`,
    bodyHtml: `<p>Hi ${username || 'there'},</p>
      <p>Use this 6-digit code to complete your ${purposeLabel.toLowerCase()} on DocCare:</p>`,
    highlightCode: otp,
    footerNote: `This code expires in ${ttlMinutes} minutes and can only be used once. Please do not share it with anyone.`,
  });

  return sendEmail({ to, subject, text, html });
}

async function sendReminderEmail({ to, username, title, message }) {
  const subject = `Reminder: ${title}`;
  const text = `Hi ${username || 'there'},\n\n${title}\n${message}\n\nYou can review or update this record anytime in your DocCare vault.`;
  const html = buildEmailHtml({
    title,
    bodyHtml: `<p>Hi ${username || 'there'},</p><p>${message}</p>`,
    footerNote: 'You can review this item or adjust your reminder settings anytime in your DocCare account.',
  });

  return sendEmail({ to, subject, text, html });
}

async function sendEmergencyLinkEmail({ to, trustedName, ownerName, shareUrl, qrImageUrl = null, isReset = false, expiresAt = null }) {
  const safeOwner = ownerName || 'A DocCare user';
  const greetingName = trustedName || 'Trusted Contact';
  const subject = isReset
    ? `Updated Emergency Vault Link & QR Code from ${safeOwner} (DocCare)`
    : `Emergency Vault Access Link & QR Code from ${safeOwner} (DocCare)`;
  const expiryText = expiresAt
    ? `This link and QR code are active until ${new Date(expiresAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}.`
    : 'This link and QR code stay active indefinitely until revoked, and always show the latest pinned emergency documents automatically.';

  const introText = isReset
    ? `${safeOwner} has reset their Emergency Vault PIN and generated a new secure link and QR code for you. Any previous Emergency Vault link or QR code has been deactivated.`
    : `${safeOwner} has added you as their trusted Emergency Contact on DocCare and shared access to their Emergency Medical & ID Vault.`;

  const text = `Hi ${greetingName},\n\n${introText}\n\nEmergency Vault Link:\n${shareUrl}\n${qrImageUrl ? `\nScannable QR Code Image:\n${qrImageUrl}\n` : ''}\nIMPORTANT FOR SECURITY: The secret Family Access PIN is NOT included in this email. Please ask ${safeOwner} directly for the PIN so you can unlock their emergency documents whenever needed.\n\n${expiryText}\n\nPlease save this email safely in case of an emergency.`;

  const qrBlockHtml = qrImageUrl
    ? `<div style="margin:20px auto;padding:18px 16px;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;text-align:center;max-width:260px;">
         <img src="${qrImageUrl}" alt="Emergency Vault QR Code" width="200" height="200" style="display:block;margin:0 auto;border:0;outline:none;text-decoration:none;" />
         <div style="margin-top:10px;font-size:13px;font-weight:700;color:#0F172A;">Scan QR Code to Open Vault</div>
         <div style="margin-top:3px;font-size:11px;color:#64748B;">Scan with any phone camera, then enter the secret Family PIN</div>
       </div>`
    : '';

  const html = buildEmailHtml({
    title: isReset ? 'Updated Emergency Vault Access Link & QR Code' : 'Emergency Vault Access Link & QR Code',
    bodyHtml: `<p>Hi ${greetingName},</p>
      <p>${introText}</p>
      <div style="margin:20px 0;text-align:center;">
        <a href="${shareUrl}" style="display:inline-block;padding:12px 24px;background:#DC2626;color:#FFFFFF;text-decoration:none;border-radius:10px;font-weight:600;font-size:14px;">Open Emergency Vault</a>
      </div>
      ${qrBlockHtml}
      <p style="font-size:13px;color:#475569;word-break:break-all;">Direct link: <a href="${shareUrl}" style="color:#007AFF;">${shareUrl}</a></p>
      <div style="margin-top:16px;padding:12px 14px;background:#FEF2F2;border:1px solid #FECACA;border-radius:10px;font-size:13px;color:#991B1B;">
        <strong>Security Note:</strong> For your safety, the secret Family PIN is <strong>not</strong> included in this email. Please get the PIN directly from ${safeOwner}.
      </div>`,
    footerNote: `${expiryText} Save this email safely — you can scan the QR code or open the link anytime to unlock the latest pinned emergency documents without needing ${safeOwner}'s password or OTP.`,
  });

  return sendEmail({ to, subject, text, html });
}

module.exports = {
  sendEmail,
  sendOtpEmail,
  sendReminderEmail,
  sendEmergencyLinkEmail,
  buildEmailHtml,
};