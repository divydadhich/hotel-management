const express = require('express');
const router = express.Router();
const couponController = require('../../controllers/coupon.controller');
const { authenticate } = require('../../middleware/auth.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');

// Public validation for customer checkout
router.post('/validate', couponController.validateCoupon);

// Owner routes
router.use(authenticate, resolveTenant, permit('coupons.manage'));
router.get('/', couponController.getCoupons);
router.post('/', couponController.createCoupon);
router.delete('/:id', couponController.deleteCoupon);

module.exports = router;