const tenantService = require('../services/tenant.service');
const ApiResponse = require('../utils/apiResponse');
const asyncHandler = require('../middleware/asyncHandler');

const createTenant = asyncHandler(async (req, res) => {
  const { tenantData, ownerData, planId } = req.body;
  if (!tenantData || !ownerData || !planId) {
    return ApiResponse.error(res, 'tenantData, ownerData, and planId are required', 400);
  }
  const result = await tenantService.createTenant({ tenantData, ownerData, planId });
  return ApiResponse.success(res, result, 'Tenant created successfully', 201);
});

const listTenants = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, search, isActive, isSuspended } = req.query;
  const result = await tenantService.listTenants(
    { search, isActive: isActive !== undefined ? isActive === 'true' : undefined, isSuspended: isSuspended !== undefined ? isSuspended === 'true' : undefined },
    { page, limit }
  );
  return ApiResponse.paginated(res, result.data, result.pagination, 'Tenants fetched');
});

const updateTenant = asyncHandler(async (req, res) => {
  const tenantId = req.params.tenantId || req.tenantId;
  const tenant = await tenantService.updateTenant(tenantId, req.body);
  return ApiResponse.success(res, { tenant }, 'Tenant updated');
});

const toggleStatus = asyncHandler(async (req, res) => {
  const { tenantId } = req.params;
  const { isActive, isSuspended } = req.body;
  const tenant = await tenantService.toggleTenantStatus(tenantId, { isActive, isSuspended });
  return ApiResponse.success(res, { tenant }, 'Tenant status updated');
});

const getTenantProfile = asyncHandler(async (req, res) => {
  const Tenant = require('../models/Tenant.model');
  const tenant = await Tenant.findById(req.tenantId).lean();
  if (!tenant) return ApiResponse.error(res, 'Tenant not found', 404);
  return ApiResponse.success(res, { tenant }, 'Profile fetched');
});

const settingsModel = require('../models/BusinessSettings.model');
const { parse, Joi } = require('../validation/request');
const settingsFields = 'taxRate taxName serviceChargeRate serviceChargeName enableOnlinePayment enableCashPayment enablePayAtCounter enableReviews enableCoupons enableReservations enableWaitlist enableLoyalty bookingDurationMinutes reservationSlotMinutes loyaltyEarnPointsPerUnit loyaltyRedeemUnitPerPoint operatingHours';
const getSettings = asyncHandler(async (req, res) => {
  const settings = await settingsModel.findOne({ tenantId: req.tenantId }).select(settingsFields).lean();
  if (!settings) return ApiResponse.error(res, 'Settings not found', 404);
  return ApiResponse.success(res, { settings });
});
const updateSettings = asyncHandler(async (req, res) => {
  const rate = Joi.number().min(0).max(100);
  const label = Joi.string().trim().min(1).max(60);
  const flag = Joi.boolean().strict();
  const changes = parse(Joi.object({
    taxRate: rate, serviceChargeRate: rate, taxName: label, serviceChargeName: label,
    enableOnlinePayment: flag, enableCashPayment: flag, enablePayAtCounter: flag, enableReviews: flag, enableCoupons: flag,
    enableReservations: flag, enableWaitlist: flag, enableLoyalty: flag,
    bookingDurationMinutes: Joi.number().min(30).max(240),
    reservationSlotMinutes: Joi.number().valid(15, 30, 60),
    loyaltyEarnPointsPerUnit: Joi.number().min(0).max(100),
    loyaltyRedeemUnitPerPoint: Joi.number().min(0).max(100),
  }).min(1).required(), req.body);
  const settings = await settingsModel.findOneAndUpdate({ tenantId: req.tenantId }, { $set: changes },
    { new: true, runValidators: true }).select(settingsFields);
  if (!settings) return ApiResponse.error(res, 'Settings not found', 404);
  return ApiResponse.success(res, { settings });
});
module.exports = { getSettings, updateSettings, createTenant, listTenants, updateTenant, toggleStatus, getTenantProfile };