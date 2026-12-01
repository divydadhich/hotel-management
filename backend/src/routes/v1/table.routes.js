const express = require('express');
const router = express.Router();
const tableController = require('../../controllers/table.controller');
const { authenticate } = require('../../middleware/auth.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');

router.use(authenticate, resolveTenant);

router.get('/', permit('tables.read'), tableController.getTables);
router.post('/', permit('tables.write'), tableController.createTable);
router.put('/:id', permit('tables.write'), tableController.updateTable);
router.post('/:id/regenerate-qr', permit('tables.write'), tableController.regenerateQR);
router.post('/:id/reset', permit('tables.reset'), tableController.resetTableSession);
router.delete('/:id', permit('tables.write'), tableController.deleteTable);

module.exports = router;