const express = require('express');
const router = express.Router();
const fileController = require('../controllers/fileController');
const { protect } = require('../middleware/authMiddleware');
const { uploadPdf } = require('../middleware/uploadMiddleware');

// Allow query `?token=` fallback specifically for browser <iframe> / new-tab PDF previews
// when running frontend & backend across different local ports (same-origin uses HttpOnly cookie automatically).
function attachQueryTokenIfPresent(req, res, next) {
  if (!req.headers.authorization && req.query && typeof req.query.token === 'string' && req.query.token.trim()) {
    req.headers.authorization = `Bearer ${req.query.token.trim()}`;
  }
  return next();
}

router.get('/:recordType/:id', attachQueryTokenIfPresent, protect, fileController.streamRecordPdf);
router.post('/upload', protect, uploadPdf.single('file'), fileController.uploadFile);

module.exports = router;
