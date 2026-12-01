const express = require('express');
const router = express.Router();
const tenantController = require('../../controllers/tenant.controller');
const { authenticate } = require('../../middleware/auth.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');

// Owner: get/update own tenant profile & settings
router.get('/me', authenticate, resolveTenant, tenantController.getTenantProfile);
router.put('/me', authenticate, permit('property.manage'), resolveTenant, tenantController.updateTenant);

router.get('/me/settings', authenticate, resolveTenant, permit('property.manage'), tenantController.getSettings);
router.put('/me/settings', authenticate, resolveTenant, permit('property.manage'), tenantController.updateSettings);

module.exports = router;