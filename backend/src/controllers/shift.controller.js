const shift = require('../services/shift.service');
const ApiResponse = require('../utils/apiResponse');
const asyncHandler = require('../middleware/asyncHandler');
const { Joi, parse, id } = require('../validation/request');

const getMine = asyncHandler(async (req, res) => {
  const open = await shift.getOpenShift(req.tenantId, req.user.userId);
  if (!open) return ApiResponse.success(res, { shift: null, report: null }, 'No open shift');
  const report = await shift.buildShiftReport(req.tenantId, open._id);
  return ApiResponse.success(res, { shift: report.shift, report }, 'Open shift fetched');
});

const openShift = asyncHandler(async (req, res) => {
  const body = parse(Joi.object({
    openingCash: Joi.number().min(0).default(0),
    notes: Joi.string().trim().max(500).allow('', null),
  }), req.body || {});
  const created = await shift.openShift(req.tenantId, req.user.userId, body);
  const report = await shift.buildShiftReport(req.tenantId, created._id);
  return ApiResponse.success(res, { shift: report.shift, report }, 'Cashier shift opened', 201);
});

const closeShift = asyncHandler(async (req, res) => {
  const body = parse(Joi.object({
    countedCash: Joi.number().min(0).required(),
    notes: Joi.string().trim().max(500).allow('', null),
    idempotencyKey: Joi.string().min(8).max(100).required(),
  }), req.body);
  const report = await shift.closeShift(req.tenantId, req.user.userId, {
    countedCash: body.countedCash,
    notes: body.notes,
    idempotencyKey: body.idempotencyKey,
    actorId: req.user.userId,
  });
  return ApiResponse.success(res, report, 'Cashier shift closed');
});

const listShifts = asyncHandler(async (req, res) => {
  const query = parse(Joi.object({
    businessDate: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/),
    cashierId: id,
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(50).default(20),
  }), req.query || {});
  const result = await shift.listShifts(req.tenantId, query);
  return ApiResponse.paginated(res, result.data, result.pagination, 'Shifts fetched');
});

const getShiftReport = asyncHandler(async (req, res) => {
  const report = await shift.buildShiftReport(req.tenantId, req.params.id);
  return ApiResponse.success(res, report, 'Shift report fetched');
});

const listCashiers = asyncHandler(async (req, res) => {
  const cashiers = await shift.listCashiers(req.tenantId);
  return ApiResponse.success(res, { cashiers }, 'Cashiers fetched');
});

const refundCash = asyncHandler(async (req, res) => {
  const body = parse(Joi.object({
    amount: Joi.number().positive().required(),
    reason: Joi.string().trim().min(3).max(300).required(),
    idempotencyKey: Joi.string().min(8).max(100).required(),
  }), req.body);
  const payment = await shift.refundCashPayment(req.tenantId, req.params.paymentId, {
    amount: body.amount,
    reason: body.reason,
    actor: req.user.userId,
    idempotencyKey: body.idempotencyKey,
  });
  return ApiResponse.success(res, { payment }, 'Cash refund recorded');
});

module.exports = {
  getMine,
  openShift,
  closeShift,
  listShifts,
  getShiftReport,
  listCashiers,
  refundCash,
};
