const express = require('express');
const router = express.Router();
const fileController = require('../controllers/fileController');
const { protect } = require('../middleware/authMiddleware');
const { uploadPdf } = require('../middleware/uploadMiddleware');

router.use(protect);

router.post('/upload', uploadPdf.single('file'), fileController.uploadFile);

module.exports = router;
