const crypto = require('node:crypto');
const Razorpay = require('razorpay');
const BusinessSettings = require('../models/BusinessSettings.model');
const Payment = require('../models/Payment.model');
const Order = require('../models/Order.model');
const Customer = require('../models/Customer.model');
const { transaction, fail } = require('../utils/transaction');
const events = require('./orderEvent.service');

function validSignature(secret, bytes, provided) {
  if (!secret || typeof provided !== 'string' || !/^[0-9a-f]{64}$/i.test(provided)) return false;
  const expected = crypto.createHmac('sha256', secret).update(bytes).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(provided, 'hex'));
}
function amountMinor(amount) {
  const value = Math.round(Number(amount) * 100);
  if (!Number.isSafeInteger(value) || value <= 0) fail(422, 'Invalid payment amount');
  return value;
}
function verifyCapture(entity, attempt) {
  if (!entity || entity.status !== 'captured' || entity.order_id !== attempt.gatewayOrderId ||
      typeof entity.id !== 'string' || Number(entity.amount) !== amountMinor(attempt.amount) ||
      entity.currency !== attempt.currency) fail(409, 'Provider capture does not match the payment attempt');
}
function merchant(settings) {
  const tenantKeys = settings?.razorpayKeyId || settings?.razorpayKeySecret;
  const keyId = tenantKeys ? settings.razorpayKeyId : process.env.RAZORPAY_KEY_ID;
  const secret = tenantKeys ? settings.razorpayKeySecret : process.env.RAZORPAY_KEY_SECRET;
  return keyId && secret && !/placeholder|your_|change_me/i.test(keyId + secret) ? { keyId, secret } : null;
}
function onlineEnabled(settings, currency) {
  return Boolean(settings?.enableOnlinePayment && currency === 'INR' && merchant(settings));
}
async function gateway(tenantId) {
  const settings = await BusinessSettings.findOne({ tenantId }).select('+razorpayKeySecret').lean();
  const keys = merchant(settings);
  if (!keys) fail(503, 'Online payment is not configured');
  const { keyId, secret } = keys;
  return { keyId, secret, enabled: settings?.enableOnlinePayment === true,
    api: new Razorpay({ key_id: keyId, key_secret: secret }) };
}
async function checkout(order) {
  if (order.paymentMethod !== 'online' || order.paymentStatus !== 'pending' || ['rejected','cancelled'].includes(order.status)) {
    fail(409, 'Order is not eligible for checkout');
  }
  const provider = await gateway(order.tenantId);
  if (!provider.enabled) fail(409, 'Online payments are disabled');
  const currency = order.currency || 'INR';
  if (currency !== 'INR') fail(422, 'This gateway integration currently supports INR');
  const amount = amountMinor(order.grandTotal);
  const terms = { tenantId: order.tenantId, orderId: order._id, gateway: 'razorpay' };
  let attempt = await Payment.findOne({ ...terms, status: 'pending', gatewayOrderId: { $type: 'string' } }).sort({ createdAt: -1 });
  if (!attempt) {
    const receipt = String(order._id);
    try {
      attempt = await transaction(async () => {
        const locked = await Order.updateOne({ _id: order._id, tenantId: order.tenantId, paymentStatus: 'pending',
          status: { $nin: ['rejected','cancelled'] } }, { $inc: { __v: 1 } });
        if (!locked.matchedCount) fail(409, 'Order is no longer eligible for checkout');
        return Payment.create({ ...terms, _id: order._id, amount: order.grandTotal, currency, status: 'pending' });
      });
    } catch (err) {
      if (err.code !== 11000) throw err;
      attempt = await Payment.findOne({ ...terms, _id: order._id });
      if (!attempt || attempt.status !== 'pending') fail(409, 'Checkout is no longer pending');
      if (!attempt.gatewayOrderId) {
        // Recover an accepted provider request whose response was lost before the local save.
        const page = await provider.api.orders.all({ receipt, count: 5 });
        const prior = page.items?.find(x => x.receipt === receipt && x.currency === currency && Number(x.amount) === amount);
        if (!prior) fail(409, 'Checkout is awaiting reconciliation. Retry the existing order shortly.');
        attempt.gatewayOrderId = prior.id;
        await attempt.save();
      }
    }
    if (!attempt.gatewayOrderId) {
      let remote;
      try {
        remote = await provider.api.orders.create({ amount, currency, receipt, notes: { orderId: receipt } });
      } catch (err) {
        if (err.statusCode >= 400 && err.statusCode < 500 && err.statusCode !== 429) {
          await Payment.deleteOne({ _id: attempt._id, gatewayOrderId: { $exists: false } });
        }
        fail(503, 'Payment provider could not initialize checkout. Retry the same order.');
      }
      attempt.gatewayOrderId = remote.id;
      await attempt.save();
    }
  }
  if (attempt.amount !== order.grandTotal || attempt.currency !== currency) fail(409, 'Order totals have changed');
  return { keyId: provider.keyId, gatewayOrderId: attempt.gatewayOrderId, amount, currency,
    orderId: order._id, orderNumber: order.orderNumber, grandTotal: order.grandTotal };
}
async function creditGuest(order) {
  const identity = order.customerPhone ? { phone: order.customerPhone } : order.customerEmail ? { email: order.customerEmail } : null;
  if (identity) await Customer.updateOne({ tenantId: order.tenantId, ...identity }, { $inc: { totalSpent: order.grandTotal } });
}
async function settle(attemptId, capture, webhook = false) {
  return transaction(async () => {
    const attempt = await Payment.findById(attemptId);
    if (!attempt) fail(404, 'Payment attempt unavailable');
    verifyCapture(capture, attempt);
    const order = await Order.findOne({ _id: attempt.orderId, tenantId: attempt.tenantId });
    if (!order || order.grandTotal !== attempt.amount || (order.currency || 'INR') !== attempt.currency) fail(409, 'Order totals do not match');
    if (attempt.status === 'captured' && attempt.gatewayPaymentId === capture.id && order.paymentStatus === 'paid') {
      if (webhook && !attempt.webhookVerified) { attempt.webhookVerified = true; await attempt.save(); }
      return order;
    }
    if (attempt.status !== 'pending' || order.paymentStatus !== 'pending') fail(409, 'Payment requires reconciliation');
    attempt.status = 'captured';
    attempt.gatewayPaymentId = capture.id;
    attempt.webhookVerified = webhook;
    await attempt.save();
    order.paymentStatus = 'paid';
    if (order.status === 'pending') order.status = 'accepted';
    await order.save();
    await creditGuest(order);
    await events.record(order, 'updated', null, 'payment.captured');
    return order;
  });
}
async function collectCash(tenantId, orderId, actor) {
  return transaction(async () => {
    const order = await Order.findOne({ tenantId, _id: orderId });
    if (!order) fail(404, 'Order not found');
    if (!['cash', 'pay_at_counter'].includes(order.paymentMethod) || ['rejected', 'cancelled'].includes(order.status)) fail(409, 'Cash collection unavailable');
    if (order.paymentStatus === 'paid') return order;
    if (order.paymentStatus !== 'pending') fail(409, 'Order requires reconciliation');
    await Payment.create({ tenantId, orderId, amount: order.grandTotal, currency: order.currency || 'INR',
      gateway: 'cash', status: 'captured', method: 'cash', metadata: { collectedBy: actor } });
    order.paymentStatus = 'paid';
    await order.save();
    await creditGuest(order);
    await events.record(order, 'updated', actor, 'payment.cash');
    return order;
  });
}
module.exports = { onlineEnabled, validSignature, amountMinor, verifyCapture, checkout, gateway, settle, collectCash };