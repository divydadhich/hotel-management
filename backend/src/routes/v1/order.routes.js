const express = require('express');
const router = express.Router();
const orderController = require('../../controllers/order.controller');
const { authenticate } = require('../../middleware/auth.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');
const { orderLimiter } = require('../../middleware/rateLimiter.middleware');

// Authenticated staff/owner routes
router.use(authenticate, resolveTenant);

router.get('/', permit('orders.read'), orderController.getOrders);
router.post('/', orderLimiter, permit('orders.create'), orderController.staffPlaceOrder);
router.get('/:id', permit('orders.read'), orderController.getOrderById);
router.patch('/:id/status', permit('orders.status'), orderController.updateOrderStatus);
router.patch('/:id/payment', permit('cash.collect'), orderController.updatePaymentStatus);

module.exports = router;