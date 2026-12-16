const express = require('express');
const router = express.Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const ctrl = require('../../controllers/inventory.controller');

// All routes require authentication + tenant context + owner role
router.use(require('../../middleware/activity.middleware')('inventory'));
router.use(authenticate, resolveTenant, permit('stock.manage'));

// Dashboard
router.get('/dashboard', ctrl.getDashboardSummary);
router.get('/low-stock', ctrl.getLowStockAlerts);

// Categories
router.get('/categories', ctrl.getCategories);
router.post('/categories', ctrl.createCategory);
router.put('/categories/:id', ctrl.updateCategory);
router.delete('/categories/:id', ctrl.deleteCategory);

// Items
router.get('/items', ctrl.getItems);
router.get('/items/:id', ctrl.getItem);
router.post('/items', ctrl.createItem);
router.put('/items/:id', ctrl.updateItem);
router.delete('/items/:id', ctrl.deleteItem);

// Stock adjustments
router.post('/items/:id/adjust', ctrl.adjustStock);

// Phase 6 — supplier purchases & wastage
router.post('/purchases', ctrl.recordPurchase);
router.get('/purchases', ctrl.listPurchases);
router.post('/wastage', ctrl.recordWastage);

// Transaction log
router.get('/transactions', ctrl.getTransactions);

// Suppliers
router.get('/suppliers', ctrl.getSuppliers);
router.post('/suppliers', ctrl.createSupplier);
router.put('/suppliers/:id', ctrl.updateSupplier);
router.delete('/suppliers/:id', ctrl.deleteSupplier);

module.exports = router;









































































