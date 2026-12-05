const bill = require('../services/bill.service');
const ApiResponse = require('../utils/apiResponse');
const asyncHandler = require('../middleware/asyncHandler');
const { Joi, parse, id } = require('../validation/request');

const getFloor = asyncHandler(async (req, res) => {
  const tables = await bill.listFloor(req.tenantId);
  return ApiResponse.success(res, { tables }, 'Floor board fetched');
});

const getTableBill = asyncHandler(async (req, res) => {
  const data = await bill.getTableBill(req.tenantId, req.params.id);
  return ApiResponse.success(res, data, 'Table bill fetched');
});

const openSession = asyncHandler(async (req, res) => {
  const body = parse(Joi.object({
    customerCount: Joi.number().integer().min(1).max(50),
  }), req.body || {});
  const session = await bill.ensureActiveSession(req.tenantId, req.params.id, {
    customerCount: body.customerCount,
    actor: req.user.userId,
  });
  const data = await bill.getTableBill(req.tenantId, req.params.id);
  return ApiResponse.success(res, { session, ...data }, 'Session ready', 201);
});

const collectPayment = asyncHandler(async (req, res) => {
  const body = parse(Joi.object({
    amount: Joi.number().positive().required(),
    tenderedAmount: Joi.number().min(0),
    method: Joi.string().valid('cash', 'upi_counter').required(),
    externalReference: Joi.string().trim().min(4).max(120).allow('', null),
    notes: Joi.string().trim().max(500).allow('', null),
    idempotencyKey: Joi.string().min(8).max(100).required(),
  }), req.body);
  const result = await bill.collectSessionPayment({
    tenantId: req.tenantId,
    tableId: req.params.id,
    amount: body.amount,
    tenderedAmount: body.tenderedAmount,
    method: body.method,
    externalReference: body.externalReference,
    notes: body.notes,
    actor: req.user.userId,
    idempotencyKey: body.idempotencyKey,
  });
  return ApiResponse.success(res, result, 'Payment recorded');
});

const closeSession = asyncHandler(async (req, res) => {
  const result = await bill.closeSession(req.tenantId, req.params.id, req.user.userId);
  return ApiResponse.success(res, result, 'Session closed');
});

const transferSession = asyncHandler(async (req, res) => {
  const body = parse(Joi.object({ toTableId: id.required() }), req.body);
  const result = await bill.transferSession(req.tenantId, req.params.id, body.toTableId, req.user.userId);
  return ApiResponse.success(res, result, 'Party transferred');
});

const applyDiscount = asyncHandler(async (req, res) => {
  const body = parse(Joi.object({
    amount: Joi.number().positive().required(),
    reason: Joi.string().trim().min(3).max(500).required(),
    idempotencyKey: Joi.string().min(8).max(100).required(),
  }), req.body);
  const result = await bill.applySessionDiscount(req.tenantId, req.params.id, {
    amount: body.amount,
    reason: body.reason,
    actor: req.user.userId,
    idempotencyKey: body.idempotencyKey,
  });
  return ApiResponse.success(res, result, 'Discount applied');
});

module.exports = {
  getFloor,
  getTableBill,
  openSession,
  collectPayment,
  closeSession,
  transferSession,
  applyDiscount,
};
