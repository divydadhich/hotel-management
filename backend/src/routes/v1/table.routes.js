const express = require('express');
const router = express.Router();
const tableController = require('../../controllers/table.controller');
const billController = require('../../controllers/bill.controller');
const { authenticate } = require('../../middleware/auth.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');

router.use(authenticate, resolveTenant);

router.get('/archived', permit('tables.write'), tableController.archived);
router.post('/:id/restore', permit('tables.write'), tableController.restore);
router.get('/floor', permit('tables.read'), billController.getFloor);
router.get('/', permit('tables.read'), tableController.getTables);
router.post('/', permit('tables.write'), tableController.createTable);
router.put('/:id', permit('tables.write'), tableController.updateTable);
router.post('/:id/regenerate-qr', permit('tables.write'), tableController.regenerateQR);
router.post('/:id/reset', permit('tables.reset'), tableController.resetTableSession);
router.delete('/:id', permit('tables.write'), tableController.deleteTable);

router.get('/:id/bill', permit('bills.read'), billController.getTableBill);
router.post('/:id/session', permit('orders.create'), billController.openSession);
router.post('/:id/payments', permit('bills.settle'), billController.collectPayment);
router.post('/:id/close', permit('bills.settle'), billController.closeSession);
router.post('/:id/transfer', permit('tables.transfer'), billController.transferSession);
router.post('/:id/discount', permit('bills.adjust'), billController.applyDiscount);

module.exports = router;









































































