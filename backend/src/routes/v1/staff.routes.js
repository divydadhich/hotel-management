const express = require('express');
const router = express.Router();
const staffController = require('../../controllers/staff.controller');
const { authenticate } = require('../../middleware/auth.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');

router.use(require('../../middleware/activity.middleware')('staff'));
router.use(authenticate, resolveTenant, permit('staff.manage'));

router.get('/', staffController.getStaff);
router.post('/', staffController.createStaff);
router.put('/:id', staffController.updateStaff);
router.delete('/:id', staffController.deleteStaff);

module.exports = router;









































































