const express = require('express');
const router = express.Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const ctrl = require('../../controllers/loyalty.controller');

router.use(authenticate, resolveTenant);

router.get('/members', permit('loyalty.read'), ctrl.listMembers);
router.get('/rules', permit('loyalty.read'), ctrl.getRules);
router.put('/rules', permit('loyalty.manage'), ctrl.updateRules);
router.post('/tables/:tableId/redeem', permit('bills.settle'), ctrl.redeem);

module.exports = router;
