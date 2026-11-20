const Warranty = require('../../../database/models/Warranty');
const { parseReminderConfig } = require('./documentValidator');

function validateWarrantyInput(body = {}, { isUpdate = false } = {}) {
  const errors = [];
  const sanitized = {};

  if (!isUpdate || body.productName !== undefined) {
    const productName = String(body.productName || '').trim();
    if (!productName) {
      errors.push({ field: 'productName', message: 'Product name is required.' });
    } else if (productName.length > 150) {
      errors.push({ field: 'productName', message: 'Product name cannot exceed 150 characters.' });
    } else {
      sanitized.productName = productName;
    }
  }

  if (body.brand !== undefined) {
    sanitized.brand = String(body.brand || '').trim().slice(0, 100);
  }

  if (body.category !== undefined && body.category !== '') {
    const category = String(body.category).trim();
    if (!Warranty.CATEGORIES.includes(category)) {
      errors.push({
        field: 'category',
        message: `Category must be one of: ${Warranty.CATEGORIES.join(', ')}.`,
      });
    } else {
      sanitized.category = category;
    }
  }

  if (body.purchaseDate !== undefined && body.purchaseDate !== '') {
    const purchaseDate = new Date(body.purchaseDate);
    if (Number.isNaN(purchaseDate.getTime())) {
      errors.push({ field: 'purchaseDate', message: 'Purchase date must be a valid date.' });
    } else {
      sanitized.purchaseDate = purchaseDate;
    }
  } else if (body.purchaseDate === '') {
    sanitized.purchaseDate = null;
  }

  if (!isUpdate || body.warrantyStartDate !== undefined) {
    const start = new Date(body.warrantyStartDate);
    if (!body.warrantyStartDate || Number.isNaN(start.getTime())) {
      errors.push({ field: 'warrantyStartDate', message: 'A valid warranty start date is required.' });
    } else {
      sanitized.warrantyStartDate = start;
    }
  }

  if (!isUpdate || body.warrantyEndDate !== undefined) {
    const end = new Date(body.warrantyEndDate);
    if (!body.warrantyEndDate || Number.isNaN(end.getTime())) {
      errors.push({ field: 'warrantyEndDate', message: 'A valid warranty end date is required.' });
    } else {
      sanitized.warrantyEndDate = end;
    }
  }

  if (sanitized.warrantyStartDate && sanitized.warrantyEndDate && sanitized.warrantyEndDate < sanitized.warrantyStartDate) {
    errors.push({
      field: 'warrantyEndDate',
      message: 'Warranty end date cannot be earlier than warranty start date.',
    });
  }

  if (body.status !== undefined && body.status !== '') {
    const status = String(body.status).trim();
    if (!Warranty.STATUSES.includes(status)) {
      errors.push({
        field: 'status',
        message: `Status must be one of: ${Warranty.STATUSES.join(', ')}.`,
      });
    } else {
      sanitized.status = status;
    }
  }

  if (body.description !== undefined) {
    sanitized.description = String(body.description || '').trim().slice(0, 1000);
  }

  if (!isUpdate || body.reminderEnabled !== undefined || body.reminderConfig !== undefined) {
    sanitized.reminderConfig = parseReminderConfig(body);
  }

  return { valid: errors.length === 0, errors, sanitized };
}

module.exports = {
  validateWarrantyInput,
};
