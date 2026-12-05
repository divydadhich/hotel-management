const crypto = require('node:crypto');
const Order = require('../models/Order.model');
const Table = require('../models/Table.model');
const Tenant = require('../models/Tenant.model');
const MenuItem = require('../models/MenuItem.model');
const MenuCategory = require('../models/MenuCategory.model');
const TableSession = require('../models/TableSession.model');
const Customer = require('../models/Customer.model');
const Coupon = require('../models/Coupon.model');
const Settings = require('../models/BusinessSettings.model');
const Counter = require('../models/Counter.model');
const Payment = require('../models/Payment.model');
const { onlineEnabled } = require('./payment.service');
const inventory = require('./inventory.service');
const events = require('./orderEvent.service');
const billService = require('./bill.service');
const { transaction, fail } = require('../utils/transaction');
const { fingerprint } = require('./guest.service');
const { parse, order: orderSchema } = require('../validation/request');
const { STATIONS, PREP_STATUS, ORDER_SOURCE, FULFILLMENT } = require('../constants/stations');

const cents = (value) => Math.round(value * 100);

/** UTC calendar day key used for daily pickup token sequences. */
function pickupDayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

async function nextPickupToken(tenantId, day = pickupDayKey()) {
  const counter = await Counter.findOneAndUpdate(
    { _id: `pickup:${tenantId}:${day}` },
    { $inc: { sequence: 1 } },
    { new: true, upsert: true }
  );
  return {
    pickupDay: day,
    pickupToken: `T-${String(counter.sequence).padStart(3, '0')}`,
  };
}

function priceLine(line, dish) {
  if (!dish || !dish.isAvailable) fail(409, `${dish?.name || 'Dish'} is no longer available`, { code: 'ITEM_UNAVAILABLE', menuItemId: line.menuItemId });
  const variant = line.variant ? dish.variants?.find((x) => x.name === line.variant.name) : null;
  if (line.variant && !variant) fail(422, 'Unknown dish variant');
  const addons = (line.addons || []).map((choice) => {
    const addon = dish.addons?.find((x) => x.name === choice.name);
    if (!addon) fail(422, 'Unknown dish option');
    return { name: addon.name, price: addon.price };
  });
  if (dish.addons?.some((a) => a.isRequired && !addons.some((x) => x.name === a.name))) fail(422, 'Select all required options');
  const base = variant?.price ?? dish.discountedPrice ?? dish.price;
  const unit = cents(base) + addons.reduce((sum, a) => sum + cents(a.price), 0);
  if (!Number.isSafeInteger(unit) || unit < 0) fail(422, 'Invalid menu price');
  return {
    lineId: crypto.randomUUID(),
    menuItemId: dish._id,
    name: dish.name,
    image: dish.image,
    price: unit / 100,
    discountedPrice: dish.discountedPrice,
    variant: variant && { name: variant.name, price: variant.price },
    addons,
    quantity: line.quantity,
    specialInstructions: line.specialInstructions || '',
    subtotal: (unit * line.quantity) / 100,
    station: dish.station === STATIONS.BARISTA ? STATIONS.BARISTA : STATIONS.KITCHEN,
    prepStatus: PREP_STATUS.QUEUED,
  };
}

async function discount(tenantId, code, subtotal, settings) {
  if (!code) return 0;
  if (!settings.enableCoupons) fail(409, 'Coupons are disabled');
  const now = new Date();
  const coupon = await Coupon.findOne({
    tenantId, code, isActive: true, validFrom: { $lte: now },
    $or: [{ validUntil: null }, { validUntil: { $gte: now } }],
  });
  if (!coupon || (coupon.usageLimit != null && coupon.usedCount >= coupon.usageLimit)
      || subtotal < cents(coupon.minOrderAmount || 0)) fail(409, 'Coupon no longer applies');
  let value = coupon.discountType === 'percentage'
    ? Math.round((subtotal * coupon.discountValue) / 100)
    : cents(coupon.discountValue);
  if (coupon.maxDiscount != null) value = Math.min(value, cents(coupon.maxDiscount));
  coupon.usedCount++;
  await coupon.save();
  return Math.min(subtotal, Math.max(0, value));
}

const transitions = {
  pending: ['accepted', 'preparing', 'rejected', 'cancelled'],
  accepted: ['preparing', 'cancelled'],
  preparing: ['ready'],
  ready: ['served'],
  served: ['completed'],
  completed: [],
  cancelled: [],
  rejected: [],
};

function activeLines(order) {
  return (order.items || []).filter((i) => i.prepStatus !== PREP_STATUS.VOIDED);
}

function rollupStatus(order) {
  const lines = activeLines(order);
  if (!lines.length) return order.status;
  if (lines.every((l) => l.prepStatus === PREP_STATUS.SERVED)) return 'served';
  if (lines.every((l) => [PREP_STATUS.READY, PREP_STATUS.SERVED].includes(l.prepStatus))) return 'ready';
  if (lines.some((l) => l.prepStatus === PREP_STATUS.PREPARING)) return 'preparing';
  if (lines.some((l) => l.prepStatus === PREP_STATUS.READY)) return 'preparing';
  return order.status;
}

async function postStockForLines(order, lines, userId) {
  // Legacy whole-order guard: if stockPostedAt is set, nothing more is deducted.
  if (order.stockPostedAt) return;
  for (const line of lines) {
    if (line.stockPostedAt || line.prepStatus === PREP_STATUS.VOIDED) continue;
    await inventory.deductIngredientsForOrder({
      tenantId: order.tenantId,
      orderId: order._id,
      items: [line],
      performedBy: userId,
    });
    line.stockPostedAt = new Date();
  }
  const remaining = activeLines(order).filter((l) => !l.stockPostedAt);
  if (!remaining.length) order.stockPostedAt = new Date();
}

async function changeStatus(tenantId, orderId, status, user, readyTime) {
  return transaction(async () => {
    const order = await Order.findOne({ tenantId, _id: orderId });
    if (!order) fail(404, 'Order not found');
    if (status === order.status) return order;
    if (!transitions[order.status]?.includes(status)) fail(409, 'Invalid order transition');
    if (['kitchen', 'chef'].includes(user.role) && !['preparing', 'ready', 'served'].includes(status)) {
      fail(403, 'Kitchen action unavailable');
    }
    if (status === 'completed' && order.paymentStatus !== 'paid') fail(409, 'Collect payment before closing');
    // Takeaway "Mark collected" maps to served — payment must be settled first.
    if (status === 'served' && order.fulfillment === FULFILLMENT.TAKEAWAY && order.paymentStatus !== 'paid') {
      fail(409, 'Collect payment before marking takeaway as collected');
    }
    if (['cancelled', 'rejected'].includes(status) && order.paymentStatus === 'paid') {
      fail(409, 'Reconcile payment before cancelling');
    }
    if (['cancelled', 'rejected'].includes(status)
      && await Payment.exists({ orderId: order._id, tenantId, gateway: 'razorpay', status: 'pending' })) {
      fail(409, 'Reconcile the online checkout before cancelling this order');
    }
    if (status === 'preparing') {
      await postStockForLines(order, activeLines(order), user.userId);
      for (const line of activeLines(order)) {
        if (line.prepStatus === PREP_STATUS.QUEUED) line.prepStatus = PREP_STATUS.PREPARING;
      }
    }
    if (status === 'ready') {
      for (const line of activeLines(order)) {
        if ([PREP_STATUS.QUEUED, PREP_STATUS.PREPARING].includes(line.prepStatus)) {
          line.prepStatus = PREP_STATUS.READY;
        }
      }
    }
    if (status === 'served') {
      for (const line of activeLines(order)) {
        line.prepStatus = PREP_STATUS.SERVED;
      }
      order.servedAt = new Date();
      if (order.fulfillment === FULFILLMENT.TAKEAWAY) order.collectedAt = order.collectedAt || new Date();
    }
    order.status = status;
    if (readyTime) order.estimatedReadyTime = readyTime;
    if (status === 'completed') order.completedAt = new Date();
    await order.save();
    await events.record(order, 'updated', user.userId, 'order.' + status);
    return order;
  });
}

async function updateLinePrep(tenantId, orderId, lineId, prepStatus, user) {
  return transaction(async () => {
    const order = await Order.findOne({ tenantId, _id: orderId });
    if (!order) fail(404, 'Order not found');
    const line = order.items.find((i) => i.lineId === lineId);
    if (!line) fail(404, 'Line item not found');
    if (line.prepStatus === PREP_STATUS.VOIDED) fail(409, 'Line was voided');
    if (line.prepStatus === prepStatus) return order;

    const allowed = {
      [PREP_STATUS.QUEUED]: [PREP_STATUS.PREPARING],
      [PREP_STATUS.PREPARING]: [PREP_STATUS.READY],
      [PREP_STATUS.READY]: [PREP_STATUS.SERVED],
      [PREP_STATUS.SERVED]: [],
    };
    if (!allowed[line.prepStatus]?.includes(prepStatus)) fail(409, 'Invalid item preparation transition');

    if (prepStatus === PREP_STATUS.PREPARING) {
      try {
        await postStockForLines(order, [line], user.userId);
      } catch (err) {
        fail(err.statusCode || 409, err.message || 'Stock deduction failed', {
          code: 'STOCK_FAILED',
          lineId,
          menuItemId: line.menuItemId,
          name: line.name,
        });
      }
      if (['pending', 'accepted'].includes(order.status)) order.status = 'preparing';
    }
    line.prepStatus = prepStatus;
    order.status = rollupStatus(order);
    if (order.status === 'served') {
      order.servedAt = order.servedAt || new Date();
      if (order.fulfillment === FULFILLMENT.TAKEAWAY) {
        if (order.paymentStatus !== 'paid') fail(409, 'Collect payment before marking takeaway as collected');
        order.collectedAt = order.collectedAt || new Date();
      }
    }
    await order.save();
    await events.record(order, 'updated', user.userId, `order.line.${prepStatus}`);
    return order;
  });
}

async function place(input, context) {
  const args = parse(orderSchema, input);
  const { tenantId, guestId, actor, generation, source } = context;
  const isTakeaway = args.fulfillment === FULFILLMENT.TAKEAWAY || source === ORDER_SOURCE.TAKEAWAY;
  if (guestId && isTakeaway) fail(422, 'Guest QR orders cannot be takeaway counter orders');
  const { idempotencyKey: rawKey, ...payload } = args;
  const key = rawKey && fingerprint([tenantId, guestId || actor, rawKey].join(':'));
  const requestHash = fingerprint(JSON.stringify(payload));
  const prior = async () => {
    if (!key) return null;
    const existing = await Order.findOne({ tenantId, idempotencyKey: key }).select('+requestHash');
    if (existing && existing.requestHash !== requestHash) fail(409, 'Request key already used for a different order');
    return existing;
  };
  try {
    return await transaction(async () => {
      const existing = await prior();
      if (existing) return existing;
      const tenant = await Tenant.findOne({ _id: tenantId, isActive: true, isSuspended: false }).lean();
      if (!tenant) fail(403, 'Outlet unavailable');

      let table = null;
      let session = null;
      let roundNumber = 1;
      let pickup = null;

      if (isTakeaway) {
        pickup = await nextPickupToken(tenantId);
      } else {
        table = await Table.findOneAndUpdate(
          { tenantId, _id: args.tableId, isActive: true },
          { $set: { status: 'occupied' } },
          { new: true }
        );
        if (!table || (generation && fingerprint(table.token) !== generation)) fail(403, 'Table unavailable');
      }

      const settings = await Settings.findOne({ tenantId }).select('+razorpayKeySecret').lean();
      const methods = { cash: 'enableCashPayment', pay_at_counter: 'enablePayAtCounter', online: 'enableOnlinePayment' };
      if (!settings?.[methods[args.paymentMethod]]) fail(409, 'Payment method unavailable');
      if (args.paymentMethod === 'online' && !onlineEnabled(settings, tenant.currency)) fail(409, 'Online payment is unavailable');
      const categories = await MenuCategory.find({ tenantId, isActive: true }).distinct('_id');
      const dishes = await MenuItem.find({
        tenantId,
        _id: { $in: args.items.map((x) => x.menuItemId) },
        categoryId: { $in: categories },
      }).lean();
      const byId = new Map(dishes.map((d) => [String(d._id), d]));

      const items = [];
      const unavailable = [];
      for (const line of args.items) {
        const dish = byId.get(line.menuItemId);
        if (!dish || !dish.isAvailable) {
          unavailable.push({ menuItemId: line.menuItemId, name: dish?.name || 'Unknown item' });
          continue;
        }
        items.push(priceLine(line, dish));
      }
      if (unavailable.length && !items.length) {
        fail(409, 'All selected dishes are unavailable', { code: 'ALL_UNAVAILABLE', unavailable });
      }
      if (unavailable.length) {
        fail(409, `${unavailable.map((u) => u.name).join(', ')} sold out`, {
          code: 'PARTIAL_UNAVAILABLE',
          unavailable,
        });
      }

      const subtotal = items.reduce((sum, x) => sum + cents(x.subtotal), 0);
      const couponCode = args.couponCode?.toUpperCase();
      const discounted = await discount(tenantId, couponCode, subtotal, settings);
      const taxable = subtotal - discounted;
      const tax = Math.round((taxable * settings.taxRate) / 100);
      const service = Math.round((taxable * settings.serviceChargeRate) / 100);
      const grandTotal = (taxable + tax + service) / 100;
      if (!Number.isSafeInteger(taxable + tax + service) || grandTotal < 0) fail(422, 'Invalid order total');
      if (!grandTotal && args.paymentMethod === 'online') fail(422, 'Select counter payment for a zero-value order');

      if (!isTakeaway) {
        // Concurrent QR + waiter share one active session via unique partial index + upsert.
        session = await TableSession.findOneAndUpdate(
          { tenantId, tableId: table._id, isActive: true },
          { $inc: { totalOrders: 1, totalAmount: grandTotal } },
          { new: true, upsert: true }
        );
        if (!session.billNumber) {
          const billCounter = await Counter.findOneAndUpdate(
            { _id: `bills:${tenantId}` },
            { $inc: { sequence: 1 } },
            { new: true, upsert: true }
          );
          session.billNumber = `BILL-${String(billCounter.sequence).padStart(5, '0')}`;
          await session.save();
        }
        const priorOrders = await Order.find({ tenantId, sessionId: session._id }).select('roundNumber').lean();
        roundNumber = billService.nextRoundNumber(priorOrders);
      }

      const identity = args.customerPhone
        ? { phone: args.customerPhone }
        : args.customerEmail
          ? { email: args.customerEmail }
          : null;
      if (identity) {
        await Customer.updateOne(
          { tenantId, ...identity },
          { $set: { name: args.customerName || 'Guest', lastOrderAt: new Date() }, $inc: { orderCount: 1 } },
          { upsert: true }
        );
      }
      const counter = await Counter.findOneAndUpdate(
        { _id: 'orders:' + tenantId },
        { $inc: { sequence: 1 } },
        { new: true, upsert: true }
      );

      const resolvedSource = isTakeaway
        ? ORDER_SOURCE.TAKEAWAY
        : (source || (guestId ? ORDER_SOURCE.QR : ORDER_SOURCE.WAITER));

      const order = await Order.create({
        tenantId,
        tableId: table?._id,
        sessionId: session?._id,
        guestId,
        placedBy: guestId ? undefined : actor,
        source: resolvedSource,
        fulfillment: isTakeaway ? FULFILLMENT.TAKEAWAY : FULFILLMENT.DINE_IN,
        pickupToken: pickup?.pickupToken,
        pickupDay: pickup?.pickupDay,
        // Counter takeaway skips the Accept step so stations see the ticket immediately.
        status: isTakeaway ? 'accepted' : 'pending',
        roundNumber,
        requestHash,
        idempotencyKey: key || undefined,
        orderNumber: 'ORD-N' + String(counter.sequence).padStart(5, '0'),
        items,
        customerName: args.customerName || (guestId ? 'Guest' : (isTakeaway ? 'Takeaway' : 'Walk-in')),
        customerPhone: args.customerPhone,
        customerEmail: args.customerEmail,
        notes: args.notes,
        couponCode,
        subtotal: subtotal / 100,
        discountAmount: discounted / 100,
        taxRate: settings.taxRate,
        taxAmount: tax / 100,
        serviceChargeRate: settings.serviceChargeRate,
        serviceChargeAmount: service / 100,
        grandTotal,
        currency: tenant.currency,
        paymentMethod: args.paymentMethod,
      });
      await events.record(order, 'created', actor, isTakeaway ? 'order.takeaway.created' : 'order.created');
      return order;
    });
  } catch (err) {
    if (err.code === 11000 && key) {
      const existing = await prior();
      if (existing) return existing;
    }
    throw err;
  }
}

module.exports = {
  place,
  changeStatus,
  updateLinePrep,
  priceLine,
  transitions,
  rollupStatus,
  postStockForLines,
  pickupDayKey,
  nextPickupToken,
};
