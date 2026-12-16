const crypto = require('node:crypto');
const CashierShift = require('../models/CashierShift.model');
const Payment = require('../models/Payment.model');
const Order = require('../models/Order.model');
const TableSession = require('../models/TableSession.model');
const Table = require('../models/Table.model');
const Tenant = require('../models/Tenant.model');
const User = require('../models/User.model');
const billService = require('./bill.service');
const { transaction, fail } = require('../utils/transaction');
const { businessDateInTz } = require('../utils/timezone');
const { logAction } = require('../utils/auditLog');

const toMinor = (n) => Math.round(Number(n || 0) * 100);
const fromMinor = (m) => Number((m / 100).toFixed(2));
const fingerprint = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

function categorizePayment(payment) {
  if (payment.metadata?.type === 'discount' || payment.method === 'manager_discount') return 'discount';
  if (payment.metadata?.type === 'cash_refund' || payment.method === 'cash_refund') {
    return 'cash_refund';
  }
  if (payment.status === 'refunded' && payment.gateway === 'cash') return 'cash_collection';
  if (payment.status !== 'captured') return 'other';
  if (payment.gateway === 'cash') return 'cash_collection';
  if (payment.gateway === 'upi_counter') return 'upi';
  if (payment.gateway === 'razorpay') return 'digital';
  return 'other';
}

async function tenantTimezone(tenantId) {
  const tenant = await Tenant.findById(tenantId).select('timezone').lean();
  return tenant?.timezone || 'Asia/Kolkata';
}

async function getOpenShift(tenantId, cashierId) {
  return CashierShift.findOne({ tenantId, cashierId, status: 'open' });
}

async function requireOpenShift(tenantId, cashierId) {
  const shift = await getOpenShift(tenantId, cashierId);
  if (!shift) fail(409, 'Open a cashier shift before collecting cash');
  return shift;
}

/** Resolve shift to stamp on a new payment for this actor (null if none open). */
async function activeShiftIdForActor(tenantId, actorId) {
  if (!actorId) return null;
  const shift = await getOpenShift(tenantId, actorId);
  return shift?._id || null;
}

function summarizePayments(payments) {
  let cashCollections = 0;
  let cashRefunds = 0;
  let upiCollections = 0;
  let digitalCollections = 0;
  let discounts = 0;
  const refs = [];
  for (const payment of payments) {
    const category = categorizePayment(payment);
    const amount = Number(payment.amount || 0);
    if (category === 'cash_collection') cashCollections += amount;
    else if (category === 'cash_refund') cashRefunds += amount;
    else if (category === 'upi') upiCollections += amount;
    else if (category === 'digital') digitalCollections += amount;
    else if (category === 'discount') discounts += amount;
    refs.push({
      paymentId: payment._id,
      gateway: payment.gateway,
      method: payment.method,
      amount,
      status: payment.status,
      category,
      createdAt: payment.createdAt,
    });
  }
  return {
    cashCollections: fromMinor(toMinor(cashCollections)),
    cashRefunds: fromMinor(toMinor(cashRefunds)),
    upiCollections: fromMinor(toMinor(upiCollections)),
    digitalCollections: fromMinor(toMinor(digitalCollections)),
    discounts: fromMinor(toMinor(discounts)),
    payments: refs,
  };
}

async function snapshotOutstanding(tenantId) {
  const sessions = await TableSession.find({ tenantId, isActive: true }).lean();
  const outstanding = [];
  let outstandingMinor = 0;

  for (const session of sessions) {
    const bill = await billService.computeBill(tenantId, session);
    if (bill.balanceMinor <= 0) continue;
    const table = await Table.findOne({ _id: session.tableId, tenantId }).select('number').lean();
    outstanding.push({
      kind: 'table_session',
      referenceId: session._id,
      label: `Table ${table?.number || '?'} · ${session.billNumber || 'session'}`,
      balance: fromMinor(bill.balanceMinor),
      orderIds: bill.billable.map((o) => o._id),
    });
    outstandingMinor += bill.balanceMinor;
  }

  // Standalone unpaid takeaway / counter orders (no session)
  const sessionOrderIds = new Set(
    outstanding.flatMap((row) => (row.orderIds || []).map(String))
  );
  const unpaidOrders = await Order.find({
    tenantId,
    paymentStatus: { $ne: 'paid' },
    status: { $nin: ['cancelled', 'rejected'] },
    $or: [{ sessionId: null }, { sessionId: { $exists: false } }],
  }).select('orderNumber pickupToken grandTotal fulfillment source').lean();

  for (const order of unpaidOrders) {
    if (sessionOrderIds.has(String(order._id))) continue;
    const balance = Number(order.grandTotal || 0);
    if (!(balance > 0)) continue;
    outstanding.push({
      kind: 'order',
      referenceId: order._id,
      label: order.pickupToken
        ? `Takeaway ${order.pickupToken}`
        : `Order ${order.orderNumber}`,
      balance,
      orderIds: [order._id],
    });
    outstandingMinor += toMinor(balance);
  }

  return {
    outstanding,
    outstandingTotal: fromMinor(outstandingMinor),
  };
}

async function openShift(tenantId, cashierId, { openingCash = 0, notes } = {}) {
  const cash = Number(openingCash);
  if (!Number.isFinite(cash) || cash < 0) fail(422, 'Opening cash must be zero or positive');
  const tz = await tenantTimezone(tenantId);
  const now = new Date();

  try {
    return await transaction(async () => {
      const existing = await getOpenShift(tenantId, cashierId);
      if (existing) fail(409, 'You already have an open cashier shift');

      const shift = await CashierShift.create({
        tenantId,
        cashierId,
        businessDate: businessDateInTz(now, tz),
        status: 'open',
        openedAt: now,
        openingCash: fromMinor(toMinor(cash)),
        timezone: tz,
        notes: notes?.trim() || undefined,
      });

      await logAction({
        tenantId,
        userId: cashierId,
        action: 'shift.open',
        resource: 'cashier_shift',
        resourceId: shift._id,
        newValues: { openingCash: shift.openingCash, businessDate: shift.businessDate },
      });
      return shift;
    });
  } catch (err) {
    if (err.code === 11000) fail(409, 'You already have an open cashier shift');
    throw err;
  }
}

async function closeShift(tenantId, cashierId, {
  countedCash, notes, idempotencyKey, actorId,
} = {}) {
  const counted = Number(countedCash);
  if (!Number.isFinite(counted) || counted < 0) fail(422, 'Counted cash must be zero or positive');
  if (!idempotencyKey || String(idempotencyKey).length < 8) fail(422, 'Idempotency key is required');

  const key = fingerprint([tenantId, cashierId, idempotencyKey].join(':'));
  const requestHash = fingerprint(JSON.stringify({ countedCash: fromMinor(toMinor(counted)), notes }));

  const prior = async () => {
    const existing = await CashierShift.findOne({ tenantId, closeIdempotencyKey: key }).select('+closeRequestHash');
    if (!existing) return null;
    if (existing.closeRequestHash && existing.closeRequestHash !== requestHash) {
      fail(409, 'Close key already used with different counted cash');
    }
    return existing;
  };

  try {
    return await transaction(async () => {
      const replay = await prior();
      if (replay) return buildShiftReport(tenantId, replay._id);

      const shift = await CashierShift.findOne({ tenantId, cashierId, status: 'open' });
      if (!shift) fail(409, 'No open cashier shift to close');

      const payments = await Payment.find({ tenantId, shiftId: shift._id }).sort({ createdAt: 1 }).lean();
      const summary = summarizePayments(payments);
      const expectedMinor = toMinor(shift.openingCash)
        + toMinor(summary.cashCollections)
        - toMinor(summary.cashRefunds);
      const expectedCash = fromMinor(expectedMinor);
      const countedNormalized = fromMinor(toMinor(counted));
      const difference = fromMinor(toMinor(countedNormalized) - expectedMinor);
      const variance = difference === 0 ? 'balanced' : difference < 0 ? 'short' : 'over';
      const outstandingSnap = await snapshotOutstanding(tenantId);

      shift.status = 'closed';
      shift.closedAt = new Date();
      shift.closedBy = actorId || cashierId;
      shift.expectedCash = expectedCash;
      shift.countedCash = countedNormalized;
      shift.difference = difference;
      shift.variance = variance;
      shift.closeIdempotencyKey = key;
      shift.closeRequestHash = requestHash;
      if (notes) shift.notes = String(notes).trim();
      shift.snapshot = {
        ...summary,
        outstandingTotal: outstandingSnap.outstandingTotal,
        outstanding: outstandingSnap.outstanding,
      };
      await shift.save();

      await logAction({
        tenantId,
        userId: actorId || cashierId,
        action: 'shift.close',
        resource: 'cashier_shift',
        resourceId: shift._id,
        newValues: {
          expectedCash, countedCash: countedNormalized, difference, variance,
          outstandingTotal: outstandingSnap.outstandingTotal,
        },
      });

      return buildShiftReport(tenantId, shift._id);
    });
  } catch (err) {
    if (err.code === 11000 && key) {
      const existing = await prior();
      if (existing) return buildShiftReport(tenantId, existing._id);
    }
    throw err;
  }
}

async function buildShiftReport(tenantId, shiftId) {
  const shift = await CashierShift.findOne({ _id: shiftId, tenantId })
    .populate({ path: 'cashierId', select: 'name email role', match: { tenantId } })
    .populate({ path: 'closedBy', select: 'name email', match: { tenantId } })
    .lean();
  if (!shift) fail(404, 'Shift not found');

  const livePayments = shift.status === 'open'
    ? await Payment.find({ tenantId, shiftId: shift._id }).sort({ createdAt: 1 }).lean()
    : null;
  const summary = shift.status === 'closed'
    ? {
      cashCollections: shift.snapshot?.cashCollections || 0,
      cashRefunds: shift.snapshot?.cashRefunds || 0,
      upiCollections: shift.snapshot?.upiCollections || 0,
      digitalCollections: shift.snapshot?.digitalCollections || 0,
      discounts: shift.snapshot?.discounts || 0,
      payments: shift.snapshot?.payments || [],
      outstanding: shift.snapshot?.outstanding || [],
      outstandingTotal: shift.snapshot?.outstandingTotal || 0,
    }
    : {
      ...summarizePayments(livePayments || []),
      ...(await snapshotOutstanding(tenantId)),
    };

  const expectedCash = shift.status === 'closed'
    ? shift.expectedCash
    : fromMinor(
      toMinor(shift.openingCash)
        + toMinor(summary.cashCollections)
        - toMinor(summary.cashRefunds)
    );

  const varianceLabel = shift.variance === 'short'
    ? `Short by ₹${Math.abs(shift.difference || 0).toFixed(2)}`
    : shift.variance === 'over'
      ? `Over by ₹${Math.abs(shift.difference || 0).toFixed(2)}`
      : shift.status === 'closed' ? 'Balanced' : null;

  return {
    shift: {
      _id: shift._id,
      status: shift.status,
      businessDate: shift.businessDate,
      timezone: shift.timezone,
      openedAt: shift.openedAt,
      closedAt: shift.closedAt,
      openingCash: shift.openingCash,
      expectedCash,
      countedCash: shift.countedCash,
      difference: shift.difference,
      variance: shift.variance,
      varianceLabel,
      cashier: shift.cashierId,
      closedBy: shift.closedBy,
      notes: shift.notes,
    },
    collectionsByMethod: {
      cash: summary.cashCollections,
      upi: summary.upiCollections,
      digital: summary.digitalCollections,
    },
    refundsByMethod: {
      cash: summary.cashRefunds,
    },
    discounts: summary.discounts,
    outstanding: summary.outstanding,
    outstandingTotal: summary.outstandingTotal,
    payments: summary.payments,
  };
}

async function listShifts(tenantId, { businessDate, cashierId, page = 1, limit = 20 } = {}) {
  const query = { tenantId };
  if (businessDate) query.businessDate = businessDate;
  if (cashierId) query.cashierId = cashierId;
  const skip = (Math.max(1, Number(page)) - 1) * Math.min(50, Math.max(1, Number(limit)));
  const take = Math.min(50, Math.max(1, Number(limit)));
  const [rows, total] = await Promise.all([
    CashierShift.find(query)
      .sort({ openedAt: -1 })
      .skip(skip)
      .limit(take)
      .populate({ path: 'cashierId', select: 'name email', match: { tenantId } })
      .lean(),
    CashierShift.countDocuments(query),
  ]);
  return {
    data: rows.map((s) => ({
      _id: s._id,
      status: s.status,
      businessDate: s.businessDate,
      openedAt: s.openedAt,
      closedAt: s.closedAt,
      openingCash: s.openingCash,
      expectedCash: s.expectedCash,
      countedCash: s.countedCash,
      difference: s.difference,
      variance: s.variance,
      cashier: s.cashierId,
      outstandingTotal: s.snapshot?.outstandingTotal,
      upiCollections: s.snapshot?.upiCollections,
      discounts: s.snapshot?.discounts,
    })),
    pagination: {
      page: Math.max(1, Number(page)),
      limit: take,
      total,
      pages: Math.ceil(total / take) || 1,
    },
  };
}

async function listCashiers(tenantId) {
  return User.find({
    tenantId,
    role: { $in: ['cashier', 'receptionist', 'owner', 'manager'] },
    isActive: { $ne: false },
  }).select('name email role').sort({ name: 1 }).lean();
}

async function refundCashPayment(tenantId, paymentId, {
  amount, reason, actor, idempotencyKey,
}) {
  if (!reason || String(reason).trim().length < 3) fail(422, 'Refund reason is required');
  const refundAmount = Number(amount);
  if (!(refundAmount > 0)) fail(422, 'Refund amount must be positive');
  const key = idempotencyKey ? fingerprint([tenantId, actor, idempotencyKey].join(':')) : null;

  let originalRef = null;
  const refund = await transaction(async () => {
    if (key) {
      const existing = await Payment.findOne({ tenantId, idempotencyKey: key });
      if (existing) return existing;
    }
    const original = await Payment.findOne({ _id: paymentId, tenantId });
    if (!original) fail(404, 'Payment not found');
    if (original.gateway !== 'cash' || original.status !== 'captured') {
      fail(409, 'Only captured cash payments can be refunded at the drawer');
    }
    if (original.metadata?.type === 'discount' || original.metadata?.type === 'cash_refund') {
      fail(409, 'This payment cannot be refunded');
    }
    const refunds = await Payment.find({
      tenantId,
      status: 'refunded',
      gateway: 'cash',
      'metadata.type': 'cash_refund',
      $or: [
        { 'metadata.originalPaymentId': original._id },
        { 'metadata.originalPaymentId': String(original._id) },
      ],
    }).lean();
    const already = refunds.reduce((s, p) => s + toMinor(p.amount), 0);
    if (already + toMinor(refundAmount) > toMinor(original.amount)) {
      fail(409, 'Refund exceeds original cash payment');
    }

    const shiftId = await activeShiftIdForActor(tenantId, actor);
    const created = await Payment.create({
      tenantId,
      orderId: original.orderId,
      sessionId: original.sessionId,
      shiftId: shiftId || undefined,
      amount: fromMinor(toMinor(refundAmount)),
      currency: original.currency || 'INR',
      gateway: 'cash',
      status: 'refunded',
      method: 'cash_refund',
      idempotencyKey: key || undefined,
      collectedBy: actor,
      refundAmount: fromMinor(toMinor(refundAmount)),
      metadata: {
        type: 'cash_refund',
        originalPaymentId: original._id,
        reason: String(reason).trim(),
      },
    });

    original.refundAmount = fromMinor(already + toMinor(refundAmount));
    if (toMinor(original.refundAmount) >= toMinor(original.amount)) {
      original.status = 'refunded';
    }
    await original.save();
    originalRef = original;

    await logAction({
      tenantId,
      userId: actor,
      action: 'payment.cash_refund',
      resource: 'payment',
      resourceId: created._id,
      newValues: { amount: created.amount, originalPaymentId: original._id, shiftId },
    });
    require('../sockets/orderSocket').emitShiftTotalsChanged(tenantId, {
      shiftId,
      reason: 'cash_refund',
    });
    return created;
  });

  if (originalRef) {
    try {
      await require('./loyalty.service').adjustForRefund(tenantId, refund, originalRef);
    } catch (err) {
      console.error('loyalty.adjustForRefund', err.message);
    }
  }
  return refund;
}

module.exports = {
  openShift,
  closeShift,
  getOpenShift,
  requireOpenShift,
  activeShiftIdForActor,
  buildShiftReport,
  listShifts,
  listCashiers,
  refundCashPayment,
  categorizePayment,
  summarizePayments,
  snapshotOutstanding,
  businessDateInTz,
};









































































