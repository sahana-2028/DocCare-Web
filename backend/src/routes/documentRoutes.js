const express = require('express');
const router = express.Router();
const documentController = require('../controllers/documentController');
const { protect } = require('../middleware/authMiddleware');
const { uploadPdf } = require('../middleware/uploadMiddleware');
const { validateObjectId } = require('../middleware/validateMiddleware');

router.use(protect);

// OCR extraction preview before saving
router.post('/extract-ocr', uploadPdf.single('file'), documentController.extractDocumentOcr);

// Standard CRUD
router.post('/', uploadPdf.single('file'), documentController.createDocument);
router.get('/', documentController.getDocuments);
router.get('/:id', validateObjectId('id'), documentController.getDocumentById);
router.put('/:id', validateObjectId('id'), documentController.updateDocument);
router.delete('/:id', validateObjectId('id'), documentController.deleteDocument);

// Download, Under Updation & Document Replacement
router.get('/:id/download', validateObjectId('id'), documentController.downloadDocument);
router.put('/:id/under-updation', validateObjectId('id'), documentController.toggleUnderUpdation);
router.put('/:id/replace', validateObjectId('id'), uploadPdf.single('file'), documentController.replaceDocument);

module.exports = router;
