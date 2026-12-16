const express = require('express');
const router = express.Router();

router.use('/auth', require('./auth.routes'));
router.use('/records', require('./records.routes'));
router.use('/super', require('./superAdmin.routes'));
router.use('/tenants', require('./tenant.routes'));
router.use('/menu', require('./menu.routes'));
router.use('/tables', require('./table.routes'));
router.use('/orders', require('./order.routes'));
router.use('/payments', require('./payment.routes'));
router.use('/reviews', require('./review.routes'));
router.use('/staff', require('./staff.routes'));
router.use('/coupons', require('./coupon.routes'));
router.use('/analytics', require('./analytics.routes'));
router.use('/shifts', require('./shift.routes'));
router.use('/public', require('./public.routes'));
router.use('/reservations', require('./reservation.routes'));
router.use('/loyalty', require('./loyalty.routes'));

router.use('/inventory', require('./inventory.routes'));
router.use('/recipes', require('./recipe.routes'));
router.get('/openapi.json', (req, res) => res.json(require('../../../docs/openapi.json')));
router.get('/ready', async (req, res) => {
  const db = require('mongoose').connection;
  try {
    if (db.readyState !== 1) throw new Error();
    await db.db.command({ ping: 1 }, { timeoutMS: 2000 });
    res.json({ success: true, message: 'Ready' });
  } catch { res.status(503).json({ success: false, message: 'Database unavailable' }); }
});
router.get('/health', (req, res) => {
  res.json({
    success: true,
    message: 'Restaurant & Hotel SaaS Multi-tenant API is running',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
  });
});

module.exports = router;









































































