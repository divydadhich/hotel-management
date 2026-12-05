const express = require('express');
const router = express.Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const ctrl = require('../../controllers/shift.controller');

router.use(authenticate, resolveTenant);

router.get('/mine', permit('shifts.manage'), ctrl.getMine);
router.post('/open', permit('shifts.manage'), ctrl.openShift);
router.post('/close', permit('shifts.manage'), ctrl.closeShift);
router.post('/payments/:paymentId/refund', permit('cash.collect'), ctrl.refundCash);

router.get('/', permit('shifts.read'), ctrl.listShifts);
router.get('/cashiers', permit('shifts.read'), ctrl.listCashiers);
router.get('/:id', permit('shifts.read'), ctrl.getShiftReport);

module.exports = router;
