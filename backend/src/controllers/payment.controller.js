const Payment = require('../models/Payment.model');
const guest = require('../services/guest.service');
const service = require('../services/payment.service');
const ApiResponse = require('../utils/apiResponse');
const asyncHandler = require('../middleware/asyncHandler');
const { fail } = require('../utils/transaction');
const { parse, Joi, id } = require('../validation/request');

const createPaymentOrder = asyncHandler(async (req, res) => {
  const { orderId } = parse(Joi.object({ orderId: id.required() }), req.body);
  const order = await guest.receipt(req.cookies, orderId);
  return ApiResponse.success(res, await service.checkout(order), 'Payment order ready');
});
const verifyPayment = asyncHandler(async (req, res) => {
  const body = parse(Joi.object({ orderId: id.required(), razorpayOrderId: Joi.string().max(100).required(),
    razorpayPaymentId: Joi.string().max(100).required(), razorpaySignature: Joi.string().hex().length(64).required() }), req.body);
  const order = await guest.receipt(req.cookies, body.orderId);
  const attempt = await Payment.findOne({ tenantId: order.tenantId, orderId: order._id, gateway: 'razorpay', gatewayOrderId: body.razorpayOrderId });
  if (!attempt) fail(404, 'Payment attempt unavailable');
  const provider = await service.gateway(order.tenantId);
  if (!service.validSignature(provider.secret, attempt.gatewayOrderId + '|' + body.razorpayPaymentId, body.razorpaySignature)) {
    fail(400, 'Payment signature invalid');
  }
  const entity = await provider.api.payments.fetch(body.razorpayPaymentId);
  if (entity.id !== body.razorpayPaymentId) fail(409, 'Payment identity mismatch');
  const settled = await service.settle(attempt._id, entity);
  return ApiResponse.success(res, { order: guest.guestView(settled) }, 'Payment captured');
});
const handleWebhook = asyncHandler(async (req, res) => {
  if (!process.env.RAZORPAY_WEBHOOK_SECRET) fail(503, 'Webhook is not configured');
  if (!Buffer.isBuffer(req.body) || !service.validSignature(process.env.RAZORPAY_WEBHOOK_SECRET, req.body, req.get('x-razorpay-signature'))) {
    fail(400, 'Webhook signature invalid');
  }
  let event;
  try { event = JSON.parse(req.body.toString('utf8')); } catch { fail(400, 'Invalid webhook JSON'); }
  if (event?.event === 'payment.captured') {
    const capture = event.payload?.payment?.entity;
    if (typeof capture?.order_id !== 'string' || typeof capture?.id !== 'string') fail(400, 'Missing provider identifiers');
    const attempt = await Payment.findOne({ gateway: 'razorpay', gatewayOrderId: capture.order_id });
    if (!attempt) fail(409, 'Awaiting local payment attempt');
    const provider = await service.gateway(attempt.tenantId);
    const entity = await provider.api.payments.fetch(capture.id);
    if (entity.id !== capture.id) fail(409, 'Payment identity mismatch');
    await service.settle(attempt._id, entity, true);
  }
  return res.json({ status: 'ok' });
});
module.exports = { createPaymentOrder, verifyPayment, handleWebhook };