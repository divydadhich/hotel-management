const Order = require('../models/Order.model');
const Table = require('../models/Table.model');
const service = require('../services/order.service');
const guest = require('../services/guest.service');
const { collectCash } = require('../services/payment.service');
const ApiResponse = require('../utils/apiResponse');
const asyncHandler = require('../middleware/asyncHandler');
const { paginate } = require('../utils/pagination');
const { fail } = require('../utils/transaction');
const { Joi, parse } = require('../validation/request');

const publicPlaceOrder = asyncHandler(async (req, res) => {
  const context = await guest.tableGrant(req);
  const order = await service.place(req.body, context);
  return ApiResponse.success(res, { order: guest.guestView(order) }, 'Order placed', 201);
});
const staffPlaceOrder = asyncHandler(async (req, res) => {
  const order = await service.place(req.body, { tenantId: req.tenantId, actor: req.user.userId });
  return ApiResponse.success(res, { order }, 'Order placed', 201);
});
// List orders for staff/owner
const getOrders = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, status, tableId, startDate, endDate, search } = req.query;
  const query = { tenantId: req.tenantId };

  if (status) query.status = status;
  if (req.query.active === 'true') query.status = { $in: ['pending','accepted','preparing','ready','served'] };
  if (tableId) query.tableId = tableId;

  if (startDate || endDate) {
    query.createdAt = {};
    if (startDate) query.createdAt.$gte = new Date(startDate);
    if (endDate) query.createdAt.$lte = new Date(endDate);
  }

  if (search) {
    const literal = require('../validation/request').searchLiteral(search);
    query.$or = [
      { orderNumber: { $regex: literal, $options: 'i' } },
      { customerName: { $regex: literal, $options: 'i' } },
      { customerPhone: { $regex: literal, $options: 'i' } },
    ];
  }

  const result = await paginate(Order, query, {
    page,
    limit,
    sort: { createdAt: -1 },
  });

  // Populate table numbers
  const tableIds = [...new Set(result.data.map(o => o.tableId).filter(Boolean))];
  const tables = await Table.find({ tenantId: req.tenantId, _id: { $in: tableIds } }).select('number label').lean();
  const tableMap = new Map(tables.map(t => [t._id.toString(), t]));

  result.data = result.data.map(o => ({
    ...o,
    table: o.tableId ? tableMap.get(o.tableId.toString()) : null,
  }));

  return ApiResponse.paginated(res, result.data, result.pagination, 'Orders fetched');
});

const getOrderById = asyncHandler(async (req, res) => {
  const order = await Order.findOne({ _id: req.params.id, tenantId: req.tenantId })
    .populate({ path: 'tableId', select: 'number label capacity', match: { tenantId: req.tenantId } })
    .lean();
  if (!order) return ApiResponse.error(res, 'Order not found', 404);
  return ApiResponse.success(res, { order }, 'Order fetched');
});


const updateOrderStatus = asyncHandler(async (req, res) => {
  const { status, estimatedReadyTime } = parse(Joi.object({ status: Joi.string().required(), estimatedReadyTime: Joi.date() }), req.body);
  const order = await service.changeStatus(req.tenantId, req.params.id, status, req.user, estimatedReadyTime);
  return ApiResponse.success(res, { order }, 'Status updated');
});
const updatePaymentStatus = asyncHandler(async (req, res) => {
  if (req.body?.paymentStatus !== 'paid') fail(422, 'Use cash collection to record a payment');
  const order = await collectCash(req.tenantId, req.params.id, req.user.userId);
  return ApiResponse.success(res, { order }, 'Payment collected');
});
const getPublicOrderStatus = asyncHandler(async (req, res) => {
  const order = await guest.receipt(req.cookies, req.params.orderId);
  res.set('Cache-Control', 'private, no-store');
  return ApiResponse.success(res, { order: guest.guestView(order) }, 'Status fetched');
});
module.exports = { getOrders, getOrderById, publicPlaceOrder, staffPlaceOrder, updateOrderStatus, updatePaymentStatus, getPublicOrderStatus };