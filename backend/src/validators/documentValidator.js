const Document = require('../../../database/models/Document');

function parseOptionalDate(value, fieldName, errors) {
  if (value === undefined || value === null || value === '') return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    errors.push({ field: fieldName, message: `${fieldName} must be a valid date.` });
    return null;
  }
  return d;
}

function parseReminderConfig(body = {}) {
  const enabled =
    body.reminderEnabled !== undefined
      ? String(body.reminderEnabled) !== 'false' && body.reminderEnabled !== false
      : body.reminderConfig?.enabled !== undefined
        ? Boolean(body.reminderConfig.enabled)
        : true;

  let intervals = [10, 7, 5, 3, 2, 1, 0];
  const rawIntervals = body.reminderIntervals || body.reminderConfig?.intervals;
  if (rawIntervals !== undefined && rawIntervals !== null && rawIntervals !== '') {
    try {
      const parsed = typeof rawIntervals === 'string' ? JSON.parse(rawIntervals) : rawIntervals;
      if (Array.isArray(parsed)) {
        const allowed = new Set([10, 7, 5, 3, 2, 1, 0]);
        const filtered = parsed.map(Number).filter((n) => allowed.has(n));
        if (filtered.length > 0) intervals = Array.from(new Set(filtered)).sort((a, b) => b - a);
      }
    } catch {
      // keep defaults
    }
  }

  return { enabled, intervals };
}

function validateDocumentInput(body = {}, { isUpdate = false } = {}) {
  const errors = [];
  const sanitized = {};

  if (!isUpdate || body.documentName !== undefined) {
    const name = String(body.documentName || '').trim();
    if (!name) {
      errors.push({ field: 'documentName', message: 'Document name is required.' });
    } else if (name.length > 150) {
      errors.push({ field: 'documentName', message: 'Document name cannot exceed 150 characters.' });
    } else {
      sanitized.documentName = name;
    }
  }

  if (!isUpdate || body.category !== undefined) {
    const category = String(body.category || '').trim();
    if (!Document.CATEGORIES.includes(category)) {
      errors.push({
        field: 'category',
        message: `Category must be one of: ${Document.CATEGORIES.join(', ')}.`,
      });
    } else {
      sanitized.category = category;
    }
  }

  if (body.description !== undefined) {
    const desc = String(body.description || '').trim();
    if (desc.length > 1000) {
      errors.push({ field: 'description', message: 'Description cannot exceed 1000 characters.' });
    } else {
      sanitized.description = desc;
    }
  }

  if (body.issueDate !== undefined) {
    sanitized.issueDate = parseOptionalDate(body.issueDate, 'issueDate', errors);
  }
  if (body.expiryDate !== undefined) {
    sanitized.expiryDate = parseOptionalDate(body.expiryDate, 'expiryDate', errors);
  }

  if (sanitized.issueDate && sanitized.expiryDate && sanitized.expiryDate < sanitized.issueDate) {
    errors.push({ field: 'expiryDate', message: 'Expiry date cannot be earlier than issue date.' });
  }

  if (body.status !== undefined && body.status !== '') {
    const status = String(body.status).trim();
    if (!Document.STATUSES.includes(status)) {
      errors.push({
        field: 'status',
        message: `Status must be one of: ${Document.STATUSES.join(', ')}.`,
      });
    } else {
      sanitized.status = status;
    }
  }

  if (!isUpdate || body.reminderEnabled !== undefined || body.reminderConfig !== undefined || body.reminderIntervals !== undefined) {
    sanitized.reminderConfig = parseReminderConfig(body);
  }

  if (body.isEmergency !== undefined) {
    sanitized.isEmergency = body.isEmergency === true || String(body.isEmergency).toLowerCase() === 'true';
  }

  return { valid: errors.length === 0, errors, sanitized };
}

module.exports = {
  validateDocumentInput,
  parseReminderConfig,
};
