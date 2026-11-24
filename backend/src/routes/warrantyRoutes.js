const express = require('express');
const router = express.Router();
const warrantyController = require('../controllers/warrantyController');
const { protect } = require('../middleware/authMiddleware');
const { uploadPdf } = require('../middleware/uploadMiddleware');
const { validateObjectId } = require('../middleware/validateMiddleware');

router.use(protect);

// OCR extraction preview before saving
router.post('/extract-ocr', uploadPdf.single('file'), warrantyController.extractWarrantyOcr);

router.post('/', uploadPdf.single('file'), warrantyController.createWarranty);
router.get('/', warrantyController.getWarranties);
router.get('/:id', validateObjectId('id'), warrantyController.getWarrantyById);
router.put('/:id', validateObjectId('id'), uploadPdf.single('file'), warrantyController.updateWarranty);
router.delete('/:id', validateObjectId('id'), warrantyController.deleteWarranty);

module.exports = router;
