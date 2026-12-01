const Tenant = require('../models/Tenant.model');
const asyncHandler = require('./asyncHandler');
const { fail } = require('../utils/transaction');
const resolveTenant = asyncHandler(async (req, res, next) => {
  if (!req.user?.tenantId || req.user.role === 'super_admin') fail(403, 'A property staff account is required');
  const tenant = await Tenant.findOne({ _id: req.user.tenantId, isActive: true, isSuspended: false }).lean();
  if (!tenant) fail(403, 'Property unavailable');
  for (const selector of [req.body?.tenantId, req.query.tenantId, req.params.tenantId]) {
    if (selector && String(selector) !== String(tenant._id)) fail(403, 'Property mismatch');
  }
  req.tenant = tenant;
  req.tenantId = String(tenant._id);
  next();
});
module.exports = { resolveTenant };