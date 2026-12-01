const { rolePermissions } = require('../constants/permissions');
const { fail } = require('../utils/transaction');
const staffRoles = Object.keys(rolePermissions).filter(r => r !== 'owner');
const bcrypt = require('bcryptjs');
const User = require('../models/User.model');
const { ROLES } = require('../constants/roles');
const ApiResponse = require('../utils/apiResponse');
const asyncHandler = require('../middleware/asyncHandler');

const getStaff = asyncHandler(async (req, res) => {
  const staff = await User.find({
    tenantId: req.tenantId,
    role: { $in: staffRoles },
  })
    .select('-passwordHash -refreshTokens')
    .sort({ createdAt: -1 })
    .lean();

  return ApiResponse.success(res, { staff }, 'Staff members fetched');
});

const createStaff = asyncHandler(async (req, res) => {
  const { name, email, password, role, phone } = req.body;

  if (!name || !email || !password || !role) {
    return ApiResponse.error(res, 'Name, email, password, and role are required', 400);
  }

  if (!staffRoles.includes(role)) {
    return ApiResponse.error(res, 'Choose a valid staff role', 400);
  }

  const existing = await User.findOne({ tenantId: req.tenantId, email: email.toLowerCase().trim() });
  if (existing) {
    return ApiResponse.error(res, 'A staff member with this email already exists', 409);
  }

  if (typeof password !== 'string' || password.length < 8 || bcrypt.truncates(password)) fail(422, 'Invalid password length');
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.create({
    tenantId: req.tenantId,
    name,
    email: email.toLowerCase().trim(),
    passwordHash,
    role,
    phone,
  });

  return ApiResponse.success(res, {
    staff: { id: user._id, name: user.name, email: user.email, role: user.role, phone: user.phone },
  }, 'Staff member created', 201);
});

const updateStaff = asyncHandler(async (req, res) => {
  const { name, phone, isActive, role, password } = req.body;
  const update = {};
  if (name) update.name = name;
  if (phone !== undefined) update.phone = phone;
  if (isActive !== undefined) update.isActive = isActive;
  if (role && !staffRoles.includes(role)) fail(422, 'Invalid staff role');
  if (role) update.role = role;

  if (password) {
    if (typeof password !== 'string' || password.length < 8 || bcrypt.truncates(password)) fail(422, 'Invalid password length');
    update.passwordHash = await bcrypt.hash(password, 12);
  }

  if (req.body.permissions !== undefined) {
    if (req.user.role !== 'owner' || !Array.isArray(req.body.permissions) || req.body.permissions.some(p => !rolePermissions.owner.includes(p))) fail(403, 'Invalid permission assignment');
    update.permissions = [...new Set(req.body.permissions)];
  }
  if (role || password || isActive === false || update.permissions) update.refreshTokens = [];
  const staff = await User.findOneAndUpdate(
    { _id: req.params.id, tenantId: req.tenantId, role: { $in: staffRoles } },
    { $set: update },
    { new: true, runValidators: true }
  ).select('-passwordHash -refreshTokens');

  if (!staff) return ApiResponse.error(res, 'Staff member not found', 404);
  return ApiResponse.success(res, { staff }, 'Staff member updated');
});

const deleteStaff = asyncHandler(async (req, res) => {
  const staff = await User.findOneAndUpdate({
    _id: req.params.id,
    tenantId: req.tenantId,
    role: { $in: staffRoles },
  }, { $set: { isActive: false, refreshTokens: [] } });

  if (!staff) return ApiResponse.error(res, 'Staff member not found', 404);
  return ApiResponse.success(res, null, 'Staff member deactivated');
});

module.exports = {
  getStaff,
  createStaff,
  updateStaff,
  deleteStaff,
};