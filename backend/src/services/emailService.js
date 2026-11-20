const { isEmailConfigured, getTransporter, getFromAddress } = require('../config/email');

function buildEmailHtml({ title, bodyHtml, highlightCode = null, footerNote = '' }) {
  const codeBlock = highlightCode
    ? `<div style="margin:24px 0;padding:18px;background:#F1EEFF;border:1px dashed #8B7CF6;border-radius:12px;text-align:center;">
         <div style="font-size:12px;color:#77758A;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Verification Code</div>
         <div style="font-size:32px;font-weight:700;letter-spacing:6px;color:#242238;">${highlightCode}</div>
       </div>`
    : '';

  return `
  <div style="font-family:Inter,Segoe UI,Arial,sans-serif;background:#F8F7FC;padding:28px 16px;color:#242238;">
    <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #EAE6FA;">
      <div style="background:#8B7CF6;padding:22px 28px;color:#FFFFFF;">
        <div style="font-size:20px;font-weight:700;letter-spacing:0.3px;">DocCare</div>
        <div style="font-size:12px;opacity:0.9;margin-top:4px;">Personal Documents, Bills &amp; Warranty Reminder System</div>
      </div>
      <div style="padding:28px;">
        <h2 style="margin:0 0 12px;font-size:18px;color:#242238;">${title}</h2>
        <div style="font-size:14px;line-height:1.65;color:#4B4863;">${bodyHtml}</div>
        ${codeBlock}
        ${footerNote ? `<p style="font-size:12px;color:#77758A;margin-top:20px;">${footerNote}</p>` : ''}
      </div>
      <div style="background:#F8F7FC;padding:14px 28px;font-size:12px;color:#77758A;border-top:1px solid #EAE6FA;">
        This is an automated message from DocCare. Please do not share OTP codes with anyone.
      </div>
    </div>
  </div>`;
}

/**
 * Sends an email via configured Nodemailer SMTP.
 * Honestly reports `not_configured` if SMTP env vars are missing — never claims delivery when unsent.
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
      reason: 'SMTP_NOT_CONFIGURED',
      error:
        'SMTP email credentials (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS) are not configured in backend/.env. Email was not sent.',
    };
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
      messageId: info.messageId,
      sentAt: new Date(),
    };
  } catch (err) {
    return {
      delivered: false,
      status: 'failed',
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
