const express = require('express');
const router = express.Router();
const billController = require('../controllers/billController');
const { protect } = require('../middleware/authMiddleware');
const { uploadPdf } = require('../middleware/uploadMiddleware');
const { validateObjectId } = require('../middleware/validateMiddleware');

router.use(protect);

// OCR extraction preview before saving
router.post('/extract-ocr', uploadPdf.single('file'), billController.extractBillOcr);

router.post('/', uploadPdf.single('file'), billController.createBill);
router.get('/', billController.getBills);
router.get('/:id', validateObjectId('id'), billController.getBillById);
router.put('/:id', validateObjectId('id'), uploadPdf.single('file'), billController.updateBill);
router.put('/:id/pay', validateObjectId('id'), billController.markBillPaid);
router.post('/:id/next-cycle', validateObjectId('id'), billController.scheduleNextCycle);
router.delete('/:id', validateObjectId('id'), billController.deleteBill);

module.exports = router;
