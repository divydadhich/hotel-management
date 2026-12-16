const express = require('express');
const router = express.Router();
const asyncHandler = require('../../middleware/asyncHandler');
const ApiResponse = require('../../utils/apiResponse');
const Tenant = require('../../models/Tenant.model');
const Table = require('../../models/Table.model');
const MenuCategory = require('../../models/MenuCategory.model');
const MenuItem = require('../../models/MenuItem.model');
const BusinessSettings = require('../../models/BusinessSettings.model');
const orderController = require('../../controllers/order.controller');
const reservationController = require('../../controllers/reservation.controller');
const loyaltyController = require('../../controllers/loyalty.controller');
const { orderLimiter } = require('../../middleware/rateLimiter.middleware');

// GET /public/menu/:slug — public restaurant menu
router.get(
  '/menu/:slug',
  asyncHandler(async (req, res) => {
    const tenant = await Tenant.findOne({ slug: req.params.slug, isActive: true, isSuspended: false }).lean();
    if (!tenant) return ApiResponse.error(res, 'Restaurant not found', 404);
    if (tenant.isSuspended) return ApiResponse.error(res, 'This restaurant is currently unavailable', 403);

    const settings = await BusinessSettings.findOne({ tenantId: tenant._id })
      .select('+razorpayKeySecret')
      .lean();
    const menu = await require('../../lib/menuCache').read(tenant._id, async () => {
      const categories = await MenuCategory.find({ tenantId: tenant._id, isActive: true })
        .sort({ sortOrder: 1 })
        .lean();

      const categoryIds = categories.map((c) => c._id);
      const items = await MenuItem.find({
        tenantId: tenant._id,
        categoryId: { $in: categoryIds },
        isAvailable: true,
      })
        .sort({ sortOrder: 1 })
        .lean();

      // Group items by category
      const itemsByCategory = {};
      items.forEach((item) => {
        const catId = item.categoryId.toString();
        if (!itemsByCategory[catId]) itemsByCategory[catId] = [];
        itemsByCategory[catId].push(item);
      });

      const menu = categories.map((cat) => ({
        ...cat,
        items: itemsByCategory[cat._id.toString()] || [],
      }));

      return menu;
    });
    return ApiResponse.success(
      res,
      {
        tenant: {
          id: tenant._id,
          name: tenant.name,
          slug: tenant.slug,
          logo: tenant.logo,
          coverImage: tenant.coverImage,
          primaryColor: tenant.primaryColor,
          secondaryColor: tenant.secondaryColor,
          menuBackground: tenant.menuBackground,
          welcomeMessage: tenant.welcomeMessage,
          currency: tenant.currency,
          description: tenant.description,
        },
        menu,
        settings: {
          enableOnlinePayment: require('../../services/payment.service').onlineEnabled(
            settings,
            tenant.currency,
          ),
          enableCashPayment: settings?.enableCashPayment,
          enablePayAtCounter: settings?.enablePayAtCounter,
          taxRate: settings?.taxRate || 0,
          taxName: settings?.taxName || 'GST',
          serviceChargeRate: settings?.serviceChargeRate || 0,
          serviceChargeName: settings?.serviceChargeName || 'Service Charge',
          enableReviews: settings?.enableReviews !== false,
          enableCoupons: settings?.enableCoupons || false,
          enableReservations: settings?.enableReservations !== false,
          enableWaitlist: settings?.enableWaitlist !== false,
          enableLoyalty: settings?.enableLoyalty !== false,
          timezone: tenant.timezone || 'Asia/Kolkata',
          bookingDurationMinutes: settings?.bookingDurationMinutes || 90,
          loyaltyEarnPointsPerUnit: settings?.loyaltyEarnPointsPerUnit ?? 1,
          loyaltyRedeemUnitPerPoint: settings?.loyaltyRedeemUnitPerPoint ?? 0.1,
          operatingHours: settings?.operatingHours || null,
        },
      },
      'Menu fetched',
    );
  }),
);

// Reservations & waitlist (public)
router.get('/:slug/reservations/availability', reservationController.publicAvailability);
router.post('/:slug/reservations', orderLimiter, reservationController.publicCreateReservation);
router.post('/:slug/waitlist', orderLimiter, reservationController.publicJoinWaitlist);

// Loyalty (public) — phone alone is never enough; access token required after enroll
router.get('/:slug/loyalty/rules', loyaltyController.publicRules);
router.post('/:slug/loyalty/enroll', orderLimiter, loyaltyController.publicEnroll);
router.post('/:slug/loyalty/lookup', orderLimiter, loyaltyController.publicLookup);
router.post('/:slug/loyalty/opt-out', orderLimiter, loyaltyController.publicOptOut);

// GET /public/menu/:slug/table/:token — verify table QR token
router.get(
  '/menu/:slug/table/:token',
  asyncHandler(async (req, res) => {
    const tenant = await Tenant.findOne({ slug: req.params.slug, isActive: true, isSuspended: false }).lean();
    if (!tenant) return ApiResponse.error(res, 'Restaurant not found', 404);

    const table = await Table.findOne({
      tenantId: tenant._id,
      token: req.params.token,
      isActive: true,
    }).lean();
    if (!table) return ApiResponse.error(res, 'Invalid or expired table QR code', 404);

    require('../../services/guest.service').grant(req, res, table);
    return ApiResponse.success(
      res,
      {
        tenantId: tenant._id,
        table: {
          id: table._id,
          number: table.number,
          label: table.label,
          capacity: table.capacity,
          status: table.status,
        },
      },
      'Table verified',
    );
  }),
);

// POST /public/orders — customer places order
router.post('/orders', orderLimiter, orderController.publicPlaceOrder);

// GET /public/orders/:orderId/status — customer tracks order status
router.get('/orders/:orderId/status', orderController.getPublicOrderStatus);

module.exports = router;









































































