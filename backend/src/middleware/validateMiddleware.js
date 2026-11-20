const mongoose = require('mongoose');
const AppError = require('../utils/AppError');

/**
 * Validates that a route parameter (default `:id`) is a valid MongoDB ObjectId.
 */
function validateObjectId(paramName = 'id') {
  return (req, res, next) => {
    const value = req.params[paramName];
    if (!mongoose.Types.ObjectId.isValid(value)) {
      return next(new AppError(`Invalid ${paramName} parameter.`, 400, 'INVALID_ID'));
    }
    return next();
  };
}

/**
 * Helper to throw a structured 400 AppError if a validator result is invalid.
 */
function assertValid(validationResult) {
  if (!validationResult.valid) {
    const firstMsg = validationResult.errors[0]?.message || 'Validation failed.';
    throw new AppError(firstMsg, 400, 'VALIDATION_ERROR', validationResult.errors);
  }
  return validationResult.sanitized;
}

module.exports = {
  validateObjectId,
  assertValid,
};
