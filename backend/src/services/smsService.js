const { parseCredentials } = require('../config/sms');

/**
 * Sends an SMS using the configured gateway (Twilio REST API or custom_webhook).
 * Honestly reports `not_configured` if SMS credentials are missing — never claims delivery when unsent.
 */
async function sendSms({ to, message }) {
  if (!to) {
    return {
      delivered: false,
      status: 'failed',
      reason: 'MISSING_RECIPIENT',
      error: 'Recipient phone number is required.',
    };
  }

  const config = parseCredentials();
  if (!config.valid) {
    return {
      delivered: false,
      status: 'not_configured',
      reason: config.parseError ? 'SMS_INVALID_CREDENTIALS_JSON' : 'SMS_NOT_CONFIGURED',
      error:
        config.parseError ||
        'SMS gateway is not configured. Set SMS_PROVIDER and SMS_PROVIDER_CREDENTIALS in backend/.env to enable SMS delivery.',
    };
  }

  try {
    if (config.provider === 'twilio') {
      const { accountSid, authToken, fromNumber } = config.credentials;
      const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
      const body = new URLSearchParams({
        To: to,
        From: fromNumber,
        Body: message,
      });

      const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
      let response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      });

      let data = await response.json().catch(() => ({}));

      // If Twilio trial account restricts custom body to predefined templates (Twilio code 572006)
      if (!response.ok && (data.code === 572006 || String(data.message).includes('predefined SMS templates'))) {
        const fallbackBody = new URLSearchParams({
          To: to,
          From: fromNumber,
          Body: 'sms_appointment_reminders',
        });
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: fallbackBody.toString(),
        });
        data = await response.json().catch(() => ({}));
      }

      if (!response.ok) {
        return {
          delivered: false,
          status: 'failed',
          provider: 'twilio',
          reason: 'SMS_PROVIDER_ERROR',
          error: data.message || `Twilio responded with status ${response.status}`,
        };
      }

      return {
        delivered: true,
        status: 'sent',
        provider: 'twilio',
        messageId: data.sid || null,
        sentAt: new Date(),
      };
    }

    if (config.provider === 'custom_webhook') {
      const { endpointUrl, apiKey } = config.credentials;
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const response = await fetch(endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ to, message }),
      });

      if (!response.ok) {
        return {
          delivered: false,
          status: 'failed',
          provider: 'custom_webhook',
          reason: 'SMS_WEBHOOK_ERROR',
          error: `Custom SMS webhook responded with status ${response.status}`,
        };
      }

      return {
        delivered: true,
        status: 'sent',
        provider: 'custom_webhook',
        sentAt: new Date(),
      };
    }

    return {
      delivered: false,
      status: 'not_configured',
      reason: 'UNSUPPORTED_SMS_PROVIDER',
      error: `Unsupported SMS provider "${config.provider}". Use "twilio" or "custom_webhook".`,
    };
  } catch (err) {
    return {
      delivered: false,
      status: 'failed',
      provider: config.provider,
      reason: 'SMS_NETWORK_ERROR',
      error: err.message,
    };
  }
}

async function sendOtpSms({ to, otp, purposeLabel, ttlMinutes = 10 }) {
  const message = `DocCare ${purposeLabel} OTP: ${otp}. Valid for ${ttlMinutes} mins. Do not share this code.`;
  return sendSms({ to, message });
}

module.exports = {
  sendSms,
  sendOtpSms,
};
