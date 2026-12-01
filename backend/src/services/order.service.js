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
const { transaction, fail } = require('../utils/transaction');
const { fingerprint } = require('./guest.service');
const { parse, order: orderSchema } = require('../validation/request');

const cents = value => Math.round(value * 100);
function priceLine(line, dish) {
  if (!dish || !dish.isAvailable) fail(409, 'Dish is no longer available');
  const variant = line.variant ? dish.variants?.find(x => x.name === line.variant.name) : null;
  if (line.variant && !variant) fail(422, 'Unknown dish variant');
  const addons = (line.addons || []).map(choice => {
    const addon = dish.addons?.find(x => x.name === choice.name);
    if (!addon) fail(422, 'Unknown dish option');
    return { name: addon.name, price: addon.price };
  });
  if (dish.addons?.some(a => a.isRequired && !addons.some(x => x.name === a.name))) fail(422, 'Select all required options');
  const base = variant?.price ?? dish.discountedPrice ?? dish.price;
  const unit = cents(base) + addons.reduce((sum, a) => sum + cents(a.price), 0);
  if (!Number.isSafeInteger(unit) || unit < 0) fail(422, 'Invalid menu price');
  return { menuItemId: dish._id, name: dish.name, image: dish.image, price: unit / 100,
    discountedPrice: dish.discountedPrice, variant: variant && { name: variant.name, price: variant.price },
    addons, quantity: line.quantity, specialInstructions: line.specialInstructions || '',
    subtotal: unit * line.quantity / 100 };
}
async function discount(tenantId, code, subtotal, settings) {
  if (!code) return 0;
  if (!settings.enableCoupons) fail(409, 'Coupons are disabled');
  const now = new Date();
  const coupon = await Coupon.findOne({ tenantId, code, isActive: true, validFrom: { $lte: now },
    $or: [{ validUntil: null }, { validUntil: { $gte: now } }] });
  if (!coupon || (coupon.usageLimit != null && coupon.usedCount >= coupon.usageLimit) ||
      subtotal < cents(coupon.minOrderAmount || 0)) fail(409, 'Coupon no longer applies');
  let value = coupon.discountType === 'percentage' ? Math.round(subtotal * coupon.discountValue / 100) : cents(coupon.discountValue);
  if (coupon.maxDiscount != null) value = Math.min(value, cents(coupon.maxDiscount));
  coupon.usedCount++;
  await coupon.save();
  return Math.min(subtotal, Math.max(0, value));
}
const transitions = {
  pending: ['accepted', 'preparing', 'rejected', 'cancelled'], accepted: ['preparing', 'cancelled'],
  preparing: ['ready'], ready: ['served'], served: ['completed'], completed: [], cancelled: [], rejected: [],
};
async function changeStatus(tenantId, orderId, status, user, readyTime) {
  return transaction(async () => {
    const order = await Order.findOne({ tenantId, _id: orderId });
    if (!order) fail(404, 'Order not found');
    if (status === order.status) return order;
    if (!transitions[order.status]?.includes(status)) fail(409, 'Invalid order transition');
    if (['kitchen','chef'].includes(user.role) && !['preparing','ready','served'].includes(status)) fail(403, 'Kitchen action unavailable');
    if (status === 'completed' && order.paymentStatus !== 'paid') fail(409, 'Collect payment before closing');
    if (['cancelled','rejected'].includes(status) && order.paymentStatus === 'paid') fail(409, 'Reconcile payment before cancelling');
    if (['cancelled','rejected'].includes(status) && await Payment.exists({ orderId: order._id, tenantId, gateway: 'razorpay', status: 'pending' })) {
      fail(409, 'Reconcile the online checkout before cancelling this order');
    }
    if (status === 'preparing' && !order.stockPostedAt) {
      await inventory.deductIngredientsForOrder({ tenantId, orderId, items: order.items, performedBy: user.userId });
      order.stockPostedAt = new Date();
    }
    order.status = status;
    if (readyTime) order.estimatedReadyTime = readyTime;
    if (status === 'served') order.servedAt = new Date();
    if (status === 'completed') order.completedAt = new Date();
    await order.save();
    await events.record(order, 'updated', user.userId, 'order.' + status);
    return order;
  });
}
async function place(input, context) {
  const args = parse(orderSchema, input);
  const { tenantId, guestId, actor, generation } = context;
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
      const table = await Table.findOneAndUpdate({ tenantId, _id: args.tableId, isActive: true },
        { $set: { status: 'occupied' } }, { new: true });
      if (!tenant || !table || (generation && fingerprint(table.token) !== generation)) fail(403, 'Table unavailable');
      const settings = await Settings.findOne({ tenantId }).select('+razorpayKeySecret').lean();
      const methods = { cash: 'enableCashPayment', pay_at_counter: 'enablePayAtCounter', online: 'enableOnlinePayment' };
      if (!settings?.[methods[args.paymentMethod]]) fail(409, 'Payment method unavailable');
      if (args.paymentMethod === 'online' && !onlineEnabled(settings, tenant.currency)) fail(409, 'Online payment is unavailable');
      const categories = await MenuCategory.find({ tenantId, isActive: true }).distinct('_id');
      const dishes = await MenuItem.find({ tenantId, _id: { $in: args.items.map(x => x.menuItemId) }, categoryId: { $in: categories } }).lean();
      const byId = new Map(dishes.map(d => [String(d._id), d]));
      const items = args.items.map(x => priceLine(x, byId.get(x.menuItemId)));
      const subtotal = items.reduce((sum, x) => sum + cents(x.subtotal), 0);
      const couponCode = args.couponCode?.toUpperCase();
      const discounted = await discount(tenantId, couponCode, subtotal, settings);
      const taxable = subtotal - discounted;
      const tax = Math.round(taxable * settings.taxRate / 100);
      const service = Math.round(taxable * settings.serviceChargeRate / 100);
      const grandTotal = (taxable + tax + service) / 100;
      if (!Number.isSafeInteger(taxable + tax + service) || grandTotal < 0) fail(422, 'Invalid order total');
      if (!grandTotal && args.paymentMethod === 'online') fail(422, 'Select counter payment for a zero-value order');
      const session = await TableSession.findOneAndUpdate({ tenantId, tableId: table._id, isActive: true },
        { $inc: { totalOrders: 1, totalAmount: grandTotal } }, { new: true, upsert: true });
      const identity = args.customerPhone ? { phone: args.customerPhone } : args.customerEmail ? { email: args.customerEmail } : null;
      if (identity) await Customer.updateOne({ tenantId, ...identity }, {
        $set: { name: args.customerName || 'Guest', lastOrderAt: new Date() }, $inc: { orderCount: 1 },
      }, { upsert: true });
      const counter = await Counter.findOneAndUpdate({ _id: 'orders:' + tenantId },
        { $inc: { sequence: 1 } }, { new: true, upsert: true });
      const order = await Order.create({ tenantId, tableId: table._id, sessionId: session._id, guestId, requestHash,
        idempotencyKey: key || undefined, orderNumber: 'ORD-N' + String(counter.sequence).padStart(5, '0'),
        items, customerName: args.customerName || 'Guest', customerPhone: args.customerPhone, customerEmail: args.customerEmail,
        notes: args.notes, couponCode, subtotal: subtotal / 100, discountAmount: discounted / 100, taxRate: settings.taxRate,
        taxAmount: tax / 100, serviceChargeRate: settings.serviceChargeRate, serviceChargeAmount: service / 100,
        grandTotal, currency: tenant.currency, paymentMethod: args.paymentMethod });
      await events.record(order, 'created', actor, 'order.created');
      return order;
    });
  } catch (err) {
    if (err.code === 11000 && key) { const existing = await prior(); if (existing) return existing; }
    throw err;
  }
}
module.exports = { place, changeStatus, priceLine, transitions };