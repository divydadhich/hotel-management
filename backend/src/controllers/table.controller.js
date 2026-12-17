const { fail, transaction } = require('../utils/transaction');
const crypto = require('crypto');
const QRCode = require('qrcode');
const Table = require('../models/Table.model');
const TableSession = require('../models/TableSession.model');
const Tenant = require('../models/Tenant.model');
const Order = require('../models/Order.model');
const ApiResponse = require('../utils/apiResponse');
const asyncHandler = require('../middleware/asyncHandler');

const generateQR = async (frontendUrl, slug, token) => {
  const url = `${frontendUrl}/menu/${slug}/table/${token}`;
  const qrCodeUrl = await QRCode.toDataURL(url, {
    width: 300,
    margin: 2,
    color: {
      dark: '#000000',
      light: '#ffffff',
    },
  });
  return { url, qrCodeUrl };
};

const getTables = asyncHandler(async (req, res) => {
  const tables = await Table.find({ tenantId: req.tenantId, isActive: true }).sort({ number: 1 }).lean();
  return ApiResponse.success(res, { tables }, 'Tables fetched');
});

const createTable = asyncHandler(async (req, res) => {
  const { number, label, capacity, description } = req.body;
  if (!number) return ApiResponse.error(res, 'Table number is required', 400);

  const existing = await Table.findOne({ tenantId: req.tenantId, number, isActive: true });
  if (existing) return ApiResponse.error(res, `Table ${number} already exists`, 409);

  const tenant = await Tenant.findById(req.tenantId).lean();
  if (!tenant) return ApiResponse.error(res, 'Tenant not found', 404);
  const token = crypto.randomBytes(24).toString('hex');
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  const { url, qrCodeUrl } = await generateQR(frontendUrl, tenant.slug, token);

  const table = await Table.create({
    tenantId: req.tenantId,
    number,
    label: label || `Table ${number}`,
    capacity: capacity || 4,
    description,
    token,
    qrCodeData: url,
    qrCodeUrl,
    status: 'available',
  });

  await logAction({
    tenantId: req.tenantId,
    userId: req.user.userId,
    req,
    action: 'table.create',
    resource: 'table',
    resourceId: table._id,
    newValues: { number: table.number },
  });
  return ApiResponse.success(res, { table }, 'Table created', 201);
});

const updateTable = asyncHandler(async (req, res) => {
  const { number, label, capacity, status, description, isActive } = req.body;
  const updateData = {};
  if (number) {
    const conflict = await Table.findOne({ tenantId: req.tenantId, number, isActive: true, _id: { $ne: req.params.id } });
    if (conflict) return ApiResponse.error(res, `Table ${number} already exists`, 409);
    updateData.number = number;
  }
  if (label !== undefined) updateData.label = label;
  if (capacity !== undefined) updateData.capacity = capacity;
  if (status) updateData.status = status;
  if (description !== undefined) updateData.description = description;
  if (isActive !== undefined) fail(422, 'Use the table removal or restoration action');

  const table = await Table.findOneAndUpdate(
    { _id: req.params.id, tenantId: req.tenantId, isActive: true },
    { $set: updateData },
    { new: true, runValidators: true },
  );
  if (!table) return ApiResponse.error(res, 'Table not found', 404);
  return ApiResponse.success(res, { table }, 'Table updated');
});

const regenerateQR = asyncHandler(async (req, res) => {
  const table = await Table.findOne({ _id: req.params.id, tenantId: req.tenantId, isActive: true });
  if (!table) return ApiResponse.error(res, 'Table not found', 404);

  const tenant = await Tenant.findById(req.tenantId).lean();
  if (!tenant) return ApiResponse.error(res, 'Tenant not found', 404);
  const token = crypto.randomBytes(24).toString('hex');
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  const { url, qrCodeUrl } = await generateQR(frontendUrl, tenant.slug, token);

  table.token = token;
  table.qrCodeData = url;
  table.qrCodeUrl = qrCodeUrl;
  await table.save();

  return ApiResponse.success(res, { table }, 'QR Code regenerated successfully');
});

const resetTableSession = asyncHandler(async (req, res) => {
  const table = await transaction(async () => {
    const table = await Table.findOne({ _id: req.params.id, tenantId: req.tenantId, isActive: true });
    if (!table) fail(404, 'Table not found');

    const open = await require('../models/Order.model').exists({
      tenantId: req.tenantId,
      tableId: table._id,
      status: { $nin: ['completed', 'cancelled', 'rejected'] },
    });
    if (open) fail(409, 'Close all open orders before resetting this table');
    // Close any active session
    await TableSession.updateMany(
      { tenantId: req.tenantId, tableId: table._id, isActive: true },
      { $set: { isActive: false, closedAt: new Date() } },
    );

    table.status = 'available';
    await table.save();

    return table;
  });
  return ApiResponse.success(res, { table }, 'Table reset to available');
});

const lifecycle = require('../services/tableLifecycle.service');
const { logAction } = require('../utils/auditLog');
const deleteTable = asyncHandler(async (req, res) => {
  const result = await lifecycle.removeOrArchive(req.tenantId, req.params.id, {
    actor: req.user.userId,
    req,
    reason: String(req.body?.reason || '').slice(0, 250),
    confirmPermanent: req.body?.confirmPermanent === true,
  });
  return ApiResponse.success(res, result, 'Table ' + result.outcome);
});
const archived = asyncHandler(async (req, res) =>
  ApiResponse.success(res, { tables: await lifecycle.list(req.tenantId, { archived: true }) }),
);
const restore = asyncHandler(async (req, res) =>
  ApiResponse.success(
    res,
    await lifecycle.restore(req.tenantId, req.params.id, {
      actor: req.user.userId,
      req,
      desiredNumber: req.body?.number,
    }),
    'Table restored',
  ),
);
module.exports = {
  archived,
  restore,

  getTables,
  createTable,
  updateTable,
  regenerateQR,
  resetTableSession,
  deleteTable,
};

