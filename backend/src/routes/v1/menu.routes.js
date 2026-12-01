const express = require('express');
const router = express.Router();
const menuController = require('../../controllers/menu.controller');
const { authenticate } = require('../../middleware/auth.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');

router.use(authenticate, resolveTenant);

// Categories
router.get('/categories', permit('menu.read'), menuController.getCategories);
router.post('/categories', permit('menu.write'), menuController.createCategory);
router.put('/categories/:id', permit('menu.write'), menuController.updateCategory);
router.delete('/categories/:id', permit('menu.write'), menuController.deleteCategory);

// Menu Items
router.get('/items', permit('menu.read'), menuController.getMenuItems);
router.post('/items', permit('menu.write'), menuController.createMenuItem);
router.put('/items/:id', permit('menu.write'), menuController.updateMenuItem);
router.delete('/items/:id', permit('menu.write'), menuController.deleteMenuItem);
router.patch('/items/:id/availability', permit('menu.availability'), menuController.toggleAvailability);

module.exports = router;