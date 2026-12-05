const asyncHandler = require('../middleware/asyncHandler');
const ApiResponse = require('../utils/apiResponse');
const loyalty = require('../services/loyalty.service');
const Tenant = require('../models/Tenant.model');

async function tenantBySlug(slug) {
  const tenant = await Tenant.findOne({ slug, isActive: true, isSuspended: false }).lean();
  if (!tenant) {
    const err = Object.assign(new Error('Restaurant not found'), { statusCode: 404 });
    throw err;
  }
  return tenant;
}

const publicEnroll = asyncHandler(async (req, res) => {
  const tenant = await tenantBySlug(req.params.slug);
  const data = await loyalty.enroll(tenant._id, req.body);
  return ApiResponse.success(res, data, 'Enrolled in loyalty', 201);
});

const publicLookup = asyncHandler(async (req, res) => {
  const tenant = await tenantBySlug(req.params.slug);
  const data = await loyalty.guestLookup(tenant._id, {
    phone: req.body.phone || req.query.phone,
    guestAccessToken: req.body.guestAccessToken || req.query.guestAccessToken,
  });
  return ApiResponse.success(res, data, 'Loyalty profile');
});

const publicOptOut = asyncHandler(async (req, res) => {
  const tenant = await tenantBySlug(req.params.slug);
  const data = await loyalty.optOut(tenant._id, req.body);
  return ApiResponse.success(res, data, 'Opted out of loyalty');
});

const publicRules = asyncHandler(async (req, res) => {
  const tenant = await tenantBySlug(req.params.slug);
  const data = await loyalty.getRules(tenant._id);
  return ApiResponse.success(res, data, 'Loyalty rules');
});

const listMembers = asyncHandler(async (req, res) => {
  const data = await loyalty.listMembers(req.tenantId);
  return ApiResponse.success(res, data, 'Repeat customers');
});

const getRules = asyncHandler(async (req, res) => {
  const data = await loyalty.getRules(req.tenantId);
  return ApiResponse.success(res, data, 'Loyalty rules');
});

const updateRules = asyncHandler(async (req, res) => {
  const data = await loyalty.updateRules(req.tenantId, req.body);
  return ApiResponse.success(res, data, 'Loyalty rules updated');
});

const redeem = asyncHandler(async (req, res) => {
  const data = await loyalty.redeemOnSession(req.tenantId, req.params.tableId, {
    points: req.body.points,
    actor: req.user.userId,
    idempotencyKey: req.body.idempotencyKey,
  });
  return ApiResponse.success(res, data, 'Points redeemed');
});

module.exports = {
  publicEnroll,
  publicLookup,
  publicOptOut,
  publicRules,
  listMembers,
  getRules,
  updateRules,
  redeem,
};
