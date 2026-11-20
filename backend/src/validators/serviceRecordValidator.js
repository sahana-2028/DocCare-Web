const mongoose = require('mongoose');

function validateServiceRecordInput(body = {}, { isUpdate = false } = {}) {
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

  if (!isUpdate || body.serviceDate !== undefined) {
    const serviceDate = new Date(body.serviceDate);
    if (!body.serviceDate || Number.isNaN(serviceDate.getTime())) {
      errors.push({ field: 'serviceDate', message: 'A valid service date is required.' });
    } else {
      sanitized.serviceDate = serviceDate;
    }
  }

  if (!isUpdate || body.serviceCentre !== undefined) {
    const serviceCentre = String(body.serviceCentre || '').trim();
    if (!serviceCentre) {
      errors.push({ field: 'serviceCentre', message: 'Service centre is required.' });
    } else if (serviceCentre.length > 150) {
      errors.push({ field: 'serviceCentre', message: 'Service centre cannot exceed 150 characters.' });
    } else {
      sanitized.serviceCentre = serviceCentre;
    }
  }

  if (!isUpdate || body.description !== undefined) {
    const description = String(body.description || '').trim();
    if (!description) {
      errors.push({ field: 'description', message: 'Service description is required.' });
    } else if (description.length > 1000) {
      errors.push({ field: 'description', message: 'Service description cannot exceed 1000 characters.' });
    } else {
      sanitized.description = description;
    }
  }

  if (body.amountPaid !== undefined && body.amountPaid !== '') {
    const amountPaid = Number(body.amountPaid);
    if (Number.isNaN(amountPaid) || amountPaid < 0) {
      errors.push({ field: 'amountPaid', message: 'Amount paid must be a non-negative number.' });
    } else {
      sanitized.amountPaid = amountPaid;
    }
  } else if (!isUpdate) {
    sanitized.amountPaid = 0;
  }

  if (body.nextServiceDate !== undefined && body.nextServiceDate !== '') {
    const nextServiceDate = new Date(body.nextServiceDate);
    if (Number.isNaN(nextServiceDate.getTime())) {
      errors.push({ field: 'nextServiceDate', message: 'Next service date must be a valid date.' });
    } else {
      sanitized.nextServiceDate = nextServiceDate;
    }
  } else if (body.nextServiceDate === '') {
    sanitized.nextServiceDate = null;
  }

  if (body.relatedWarrantyId !== undefined && body.relatedWarrantyId !== '') {
    if (!mongoose.Types.ObjectId.isValid(body.relatedWarrantyId)) {
      errors.push({ field: 'relatedWarrantyId', message: 'Invalid related warranty ID.' });
    } else {
      sanitized.relatedWarrantyId = body.relatedWarrantyId;
    }
  } else if (body.relatedWarrantyId === '') {
    sanitized.relatedWarrantyId = null;
  }

  return { valid: errors.length === 0, errors, sanitized };
}

module.exports = {
  validateServiceRecordInput,
};
