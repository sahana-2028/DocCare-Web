/**
 * Configurable SMS Gateway Configuration.
 *
 * Reads:
 *   SMS_PROVIDER=twilio | custom_webhook | none
 *   SMS_PROVIDER_CREDENTIALS=<JSON string>
 *
 * Also supports legacy Twilio env vars (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER)
 * as a fallback if SMS_PROVIDER_CREDENTIALS is not set.
 */

function parseCredentials() {
  const provider = (process.env.SMS_PROVIDER || 'none').trim().toLowerCase();
  let creds = {};

  if (process.env.SMS_PROVIDER_CREDENTIALS && process.env.SMS_PROVIDER_CREDENTIALS.trim()) {
    try {
      creds = JSON.parse(process.env.SMS_PROVIDER_CREDENTIALS);
    } catch (err) {
      return {
        provider,
        valid: false,
        parseError: 'SMS_PROVIDER_CREDENTIALS is not valid JSON.',
        credentials: {},
      };
    }
  } else if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER) {
    return {
      provider: 'twilio',
      valid: true,
      credentials: {
        accountSid: process.env.TWILIO_ACCOUNT_SID.trim(),
        authToken: process.env.TWILIO_AUTH_TOKEN.trim(),
        fromNumber: process.env.TWILIO_PHONE_NUMBER.trim(),
      },
    };
  }

  if (provider === 'twilio') {
    const valid = Boolean(creds.accountSid && creds.authToken && creds.fromNumber);
    return { provider, valid, credentials: creds };
  }

  if (provider === 'custom_webhook') {
    const valid = Boolean(creds.endpointUrl);
    return { provider, valid, credentials: creds };
  }

  return { provider: 'none', valid: false, credentials: {} };
}

function isSmsConfigured() {
  const parsed = parseCredentials();
  return parsed.valid;
}

module.exports = {
  parseCredentials,
  isSmsConfigured,
};
