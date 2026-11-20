const express = require('express');
const router = express.Router();
const dashboardController = require('../controllers/dashboardController');
const { protect } = require('../middleware/authMiddleware');

router.get('/dashboard', protect, dashboardController.getDashboard);
router.get('/search', protect, dashboardController.globalSearch);
router.get('/categories', protect, dashboardController.getCategories);

module.exports = router;
