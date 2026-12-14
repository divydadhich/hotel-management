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
  const order = await transaction(async () => {
    const attempt = await Payment.findById(attemptId);
    if (!attempt) fail(404, 'Payment attempt unavailable');
    verifyCapture(capture, attempt);
    const paid = await Order.findOne({ _id: attempt.orderId, tenantId: attempt.tenantId });
    if (!paid || paid.grandTotal !== attempt.amount || (paid.currency || 'INR') !== attempt.currency) fail(409, 'Order totals do not match');
    if (attempt.status === 'captured' && attempt.gatewayPaymentId === capture.id && paid.paymentStatus === 'paid') {
      if (webhook && !attempt.webhookVerified) { attempt.webhookVerified = true; await attempt.save(); }
      return paid;
    }
    if (attempt.status !== 'pending' || paid.paymentStatus !== 'pending') fail(409, 'Payment requires reconciliation');
    attempt.status = 'captured';
    attempt.gatewayPaymentId = capture.id;
    attempt.webhookVerified = webhook;
    await attempt.save();
    paid.paymentStatus = 'paid';
    if (paid.status === 'pending') paid.status = 'accepted';
    await paid.save();
    await creditGuest(paid);
    await events.record(paid, 'updated', null, 'payment.captured');
    return paid;
  });
  try {
    if (order.fulfillment === 'takeaway') {
      await require('./loyalty.service').recordTakeawayVisit(order.tenantId, order);
    }
  } catch (err) {
    console.error('loyalty.recordTakeawayVisit', err.message);
  }
  return order;
}
async function collectCash(tenantId, orderId, actor, { idempotencyKey } = {}) {
  const shift = require('./shift.service');
  const { fingerprint } = require('./guest.service');
  const key = idempotencyKey
    ? fingerprint([tenantId, actor, 'cash', orderId, idempotencyKey].join(':'))
    : fingerprint([tenantId, 'cash', orderId].join(':'));

  let order;
  try {
    order = await transaction(async () => {
      if (key) {
        const priorPay = await Payment.findOne({ tenantId, idempotencyKey: key, status: 'captured' });
        if (priorPay) {
          const paid = await Order.findOne({ tenantId, _id: orderId });
          if (paid) return paid;
        }
      }
      const row = await Order.findOne({ tenantId, _id: orderId });
      if (!row) fail(404, 'Order not found');
      if (!['cash', 'pay_at_counter'].includes(row.paymentMethod) || ['rejected', 'cancelled'].includes(row.status)) fail(409, 'Cash collection unavailable');
      if (row.paymentStatus === 'paid') return row;
      if (row.paymentStatus !== 'pending') fail(409, 'Order requires reconciliation');
      const shiftId = await shift.activeShiftIdForActor(tenantId, actor);
      await Payment.create({
        tenantId,
        orderId,
        sessionId: row.sessionId || undefined,
        shiftId: shiftId || undefined,
        amount: row.grandTotal,
        currency: row.currency || 'INR',
        gateway: 'cash',
        status: 'captured',
        method: 'cash',
        collectedBy: actor,
        idempotencyKey: key || undefined,
        metadata: { collectedBy: actor },
      });
      row.paymentStatus = 'paid';
      await row.save();
      await creditGuest(row);
      await events.record(row, 'updated', actor, 'payment.cash');
      require('../sockets/orderSocket').emitShiftTotalsChanged(tenantId, {
        shiftId,
        reason: 'cash_collect',
      });
      return row;
    });
  } catch (err) {
    if (err.code === 11000 && key) {
      const paid = await Order.findOne({ tenantId, _id: orderId });
      if (paid?.paymentStatus === 'paid') order = paid;
      else throw err;
    } else throw err;
  }
  try {
    if (order.fulfillment === 'takeaway') {
      await require('./loyalty.service').recordTakeawayVisit(tenantId, order);
    }
  } catch (err) {
    console.error('loyalty.recordTakeawayVisit', err.message);
  }
  return order;
}
module.exports = { onlineEnabled, validSignature, amountMinor, verifyCapture, checkout, gateway, settle, collectCash };