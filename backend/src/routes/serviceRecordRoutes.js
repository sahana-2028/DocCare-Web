const express = require('express');
const router = express.Router();
const serviceRecordController = require('../controllers/serviceRecordController');
const { protect } = require('../middleware/authMiddleware');
const { uploadPdf } = require('../middleware/uploadMiddleware');
const { validateObjectId } = require('../middleware/validateMiddleware');

router.use(protect);

// OCR extraction preview before saving
router.post('/extract-ocr', uploadPdf.single('file'), serviceRecordController.extractServiceOcr);

router.post('/', uploadPdf.single('file'), serviceRecordController.createServiceRecord);
router.get('/', serviceRecordController.getServiceRecords);
router.get('/:id', validateObjectId('id'), serviceRecordController.getServiceRecordById);
router.put('/:id', validateObjectId('id'), uploadPdf.single('file'), serviceRecordController.updateServiceRecord);
router.delete('/:id', validateObjectId('id'), serviceRecordController.deleteServiceRecord);

module.exports = router;
