const express = require('express');
const router = express.Router();
const analyticsController = require('../../controllers/analytics.controller');
const { authenticate } = require('../../middleware/auth.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');

router.use(authenticate, resolveTenant, permit('analytics.read'));

router.get('/summary', analyticsController.getDashboardSummary);
router.get('/revenue', analyticsController.getRevenueAnalytics);

module.exports = router;