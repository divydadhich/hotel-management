const crypto = require('node:crypto');
const Customer = require('../models/Customer.model');
const LoyaltyLedger = require('../models/LoyaltyLedger.model');
const BusinessSettings = require('../models/BusinessSettings.model');
const Order = require('../models/Order.model');
const TableSession = require('../models/TableSession.model');
const Payment = require('../models/Payment.model');
const { transaction, fail } = require('../utils/transaction');
const { normalizePhone } = require('../utils/phone');

const toMinor = (amount) => Math.round(Number(amount || 0) * 100);
const fromMinor = (minor) => Number((minor / 100).toFixed(2));

function accessToken() {
  return crypto.randomBytes(24).toString('hex');
}

async function settingsFor(tenantId) {
  const settings = await BusinessSettings.findOne({ tenantId });
  return {
    enableLoyalty: settings?.enableLoyalty !== false,
    earn: Number(settings?.loyaltyEarnPointsPerUnit ?? 1),
    redeem: Number(settings?.loyaltyRedeemUnitPerPoint ?? 0.1),
  };
}

function publicProfile(customer, { includeToken = false } = {}) {
  if (!customer) return null;
  const row = customer.toObject ? customer.toObject() : { ...customer };
  const out = {
    id: row._id,
    name: row.name,
    phone: row.phone,
    loyaltyOptIn: !!row.loyaltyOptIn,
    pointsBalance: row.pointsBalance || 0,
    visitCount: row.visitCount || 0,
    lastVisitAt: row.lastVisitAt || null,
    eligibleSpend: row.eligibleSpend || 0,
    totalSpent: row.totalSpent || 0,
  };
  if (includeToken && row.guestAccessToken) out.guestAccessToken = row.guestAccessToken;
  return out;
}

async function findByPhone(tenantId, phone) {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  return Customer.findOne({ tenantId, phone: normalized });
}

async function enroll(tenantId, { name, phone, confirmOptIn }) {
  const rules = await settingsFor(tenantId);
  if (!rules.enableLoyalty) fail(403, 'Loyalty is not enabled at this restaurant');
  if (!confirmOptIn) fail(422, 'Confirm loyalty enrollment to continue');
  const guestName = String(name || '').trim();
  const guestPhone = normalizePhone(phone);
  if (!guestName) fail(422, 'Name is required');
  if (!guestPhone || guestPhone.length < 8) fail(422, 'A valid contact number is required');

  let customer = await Customer.findOne({ tenantId, phone: guestPhone }).select('+guestAccessToken');
  const token = accessToken();
  if (!customer) {
    customer = await Customer.create({
      tenantId,
      name: guestName,
      phone: guestPhone,
      loyaltyOptIn: true,
      loyaltyOptInAt: new Date(),
      guestAccessToken: token,
    });
  } else {
    if (customer.loyaltyOptIn && customer.guestAccessToken) {
      fail(409, 'Already enrolled — use your loyalty access code to view history');
    }
    customer.name = guestName || customer.name;
    customer.loyaltyOptIn = true;
    customer.loyaltyOptInAt = new Date();
    customer.loyaltyOptOutAt = undefined;
    customer.guestAccessToken = token;
    await customer.save();
  }
  const lean = customer.toObject();
  lean.guestAccessToken = token;
  return {
    profile: publicProfile(lean, { includeToken: true }),
    rules: { earnPointsPerUnit: rules.earn, redeemUnitPerPoint: rules.redeem },
  };
}

async function optOut(tenantId, { phone, guestAccessToken }) {
  const customer = await requireAccess(tenantId, phone, guestAccessToken);
  customer.loyaltyOptIn = false;
  customer.loyaltyOptOutAt = new Date();
  // Keep points balance but stop earning; clear token so phone alone cannot reopen
  customer.guestAccessToken = undefined;
  await customer.save();
  return { profile: publicProfile(customer) };
}

async function requireAccess(tenantId, phone, guestAccessToken) {
  const guestPhone = normalizePhone(phone);
  const token = String(guestAccessToken || '').trim();
  if (!guestPhone || !token) fail(401, 'Phone and loyalty access code are required');
  const customer = await Customer.findOne({
    tenantId,
    phone: guestPhone,
    guestAccessToken: token,
  }).select('+guestAccessToken');
  if (!customer || !customer.loyaltyOptIn) fail(404, 'Loyalty profile not found');
  return customer;
}

async function guestLookup(tenantId, { phone, guestAccessToken }) {
  const customer = await requireAccess(tenantId, phone, guestAccessToken);
  const rules = await settingsFor(tenantId);
  const ledger = await LoyaltyLedger.find({ tenantId, customerId: customer._id })
    .sort({ createdAt: -1 })
    .limit(20)
    .lean();
  return {
    profile: publicProfile(customer),
    rules: { earnPointsPerUnit: rules.earn, redeemUnitPerPoint: rules.redeem },
    recent: ledger.map((e) => ({
      id: e._id,
      type: e.type,
      points: e.points,
      amount: fromMinor(e.amountMinor || 0),
      createdAt: e.createdAt,
      note: e.note,
    })),
  };
}

async function updateRules(tenantId, payload) {
  const settings = await BusinessSettings.findOneAndUpdate(
    { tenantId },
    {
      $set: {
        ...(payload.enableLoyalty != null ? { enableLoyalty: !!payload.enableLoyalty } : {}),
        ...(payload.loyaltyEarnPointsPerUnit != null
          ? { loyaltyEarnPointsPerUnit: Number(payload.loyaltyEarnPointsPerUnit) }
          : {}),
        ...(payload.loyaltyRedeemUnitPerPoint != null
          ? { loyaltyRedeemUnitPerPoint: Number(payload.loyaltyRedeemUnitPerPoint) }
          : {}),
      },
    },
    { new: true, upsert: true }
  );
  return {
    enableLoyalty: settings.enableLoyalty !== false,
    earnPointsPerUnit: settings.loyaltyEarnPointsPerUnit ?? 1,
    redeemUnitPerPoint: settings.loyaltyRedeemUnitPerPoint ?? 0.1,
  };
}

async function getRules(tenantId) {
  const rules = await settingsFor(tenantId);
  return {
    enableLoyalty: rules.enableLoyalty,
    earnPointsPerUnit: rules.earn,
    redeemUnitPerPoint: rules.redeem,
  };
}

async function listMembers(tenantId) {
  const rows = await Customer.find({ tenantId, loyaltyOptIn: true })
    .sort({ lastVisitAt: -1, updatedAt: -1 })
    .lean();
  return rows.map((c) => publicProfile(c));
}

/**
 * Record one dine-in visit + earn points after a settled session closes.
 * Idempotent on session id.
 */
async function recordSessionVisit(tenantId, session, { paidMajor }) {
  const rules = await settingsFor(tenantId);
  if (!rules.enableLoyalty) return null;
  if (!session?.guestPhone) return null;

  const customer = await findByPhone(tenantId, session.guestPhone);
  if (!customer?.loyaltyOptIn) return null;

  const spend = Number(paidMajor || 0);
  const points = Math.floor(spend * rules.earn);
  const visitKey = `visit:session:${session._id}`;
  const earnKey = `earn:session:${session._id}`;

  return transaction(async () => {
    const existingVisit = await LoyaltyLedger.findOne({ tenantId, idempotencyKey: visitKey });
    if (existingVisit) return { alreadyRecorded: true };

    if (!session.loyaltyVisitRecorded) {
      await LoyaltyLedger.create({
        tenantId,
        customerId: customer._id,
        type: 'visit',
        points: 0,
        amountMinor: toMinor(spend),
        sessionId: session._id,
        idempotencyKey: visitKey,
        note: 'Dine-in visit',
      });
      customer.visitCount = (customer.visitCount || 0) + 1;
      customer.lastVisitAt = session.closedAt || new Date();
      await TableSession.updateOne(
        { _id: session._id, tenantId },
        { $set: { loyaltyVisitRecorded: true } }
      );
    }

    if (points > 0) {
      const existingEarn = await LoyaltyLedger.findOne({ tenantId, idempotencyKey: earnKey });
      if (!existingEarn) {
        await LoyaltyLedger.create({
          tenantId,
          customerId: customer._id,
          type: 'earn',
          points,
          amountMinor: toMinor(spend),
          sessionId: session._id,
          idempotencyKey: earnKey,
          note: 'Points on settled dine-in spend',
        });
        customer.pointsBalance = (customer.pointsBalance || 0) + points;
        customer.eligibleSpend = Number(((customer.eligibleSpend || 0) + spend).toFixed(2));
      }
    }
    customer.totalSpent = Number(((customer.totalSpent || 0) + spend).toFixed(2));
    await customer.save();
    return { customerId: customer._id, points, visitCount: customer.visitCount };
  });
}

/**
 * Takeaway: one completed paid order = one visit + points (once).
 */
async function recordTakeawayVisit(tenantId, order) {
  const rules = await settingsFor(tenantId);
  if (!rules.enableLoyalty) return null;
  if (order.fulfillment !== 'takeaway') return null;
  if (order.paymentStatus !== 'paid') return null;
  if (!['completed', 'served'].includes(order.status) && order.status !== 'ready') {
    // Award when paid; visit counts on paid takeaway regardless of kitchen stage once settled
  }
  if (!order.customerPhone) return null;
  const customer = await findByPhone(tenantId, order.customerPhone);
  if (!customer?.loyaltyOptIn) return null;

  const spend = Number(order.grandTotal || 0);
  const points = Math.floor(spend * rules.earn);
  const visitKey = `visit:order:${order._id}`;
  const earnKey = `earn:order:${order._id}`;

  return transaction(async () => {
    if (await LoyaltyLedger.findOne({ tenantId, idempotencyKey: visitKey })) {
      return { alreadyRecorded: true };
    }
    await LoyaltyLedger.create({
      tenantId,
      customerId: customer._id,
      type: 'visit',
      points: 0,
      amountMinor: toMinor(spend),
      orderId: order._id,
      idempotencyKey: visitKey,
      note: 'Takeaway visit',
    });
    customer.visitCount = (customer.visitCount || 0) + 1;
    customer.lastVisitAt = new Date();

    if (points > 0 && !(await LoyaltyLedger.findOne({ tenantId, idempotencyKey: earnKey }))) {
      await LoyaltyLedger.create({
        tenantId,
        customerId: customer._id,
        type: 'earn',
        points,
        amountMinor: toMinor(spend),
        orderId: order._id,
        idempotencyKey: earnKey,
        note: 'Points on paid takeaway',
      });
      customer.pointsBalance = (customer.pointsBalance || 0) + points;
      customer.eligibleSpend = Number(((customer.eligibleSpend || 0) + spend).toFixed(2));
    }
    // totalSpent is maintained by payment.creditGuest for takeaway orders.
    await customer.save();
    return { customerId: customer._id, points, visitCount: customer.visitCount };
  });
}

async function redeemOnSession(tenantId, tableId, { points, actor, idempotencyKey }) {
  const rules = await settingsFor(tenantId);
  if (!rules.enableLoyalty) fail(403, 'Loyalty is not enabled');
  const pts = Math.floor(Number(points));
  if (!(pts > 0)) fail(422, 'Points to redeem must be positive');
  const valueMajor = Number((pts * rules.redeem).toFixed(2));
  if (!(valueMajor > 0)) fail(422, 'Redemption value is zero — check loyalty rules');

  const bill = require('./bill.service');
  const key = String(idempotencyKey || '').trim() || `redeem:${tableId}:${crypto.randomUUID()}`;

  try {
    return await transaction(async () => {
      const existing = await LoyaltyLedger.findOne({ tenantId, idempotencyKey: key });
      if (existing) {
        return { alreadyApplied: true, points: Math.abs(existing.points), amount: fromMinor(existing.amountMinor) };
      }

      const session = await TableSession.findOne({ tenantId, tableId, isActive: true });
      if (!session) fail(409, 'No active dining session');
      if (!session.guestPhone) fail(422, 'Session has no guest phone for loyalty');

      const customer = await findByPhone(tenantId, session.guestPhone);
      if (!customer?.loyaltyOptIn) fail(404, 'Guest is not enrolled in loyalty');
      if ((customer.pointsBalance || 0) < pts) fail(409, 'Insufficient points');

      const current = await bill.computeBill(tenantId, session);
      if (toMinor(valueMajor) > current.balanceMinor) {
        fail(409, `Redemption exceeds remaining balance of ${fromMinor(current.balanceMinor)}`);
      }

      customer.pointsBalance -= pts;
      await customer.save();
      await LoyaltyLedger.create({
        tenantId,
        customerId: customer._id,
        type: 'redeem',
        points: -pts,
        amountMinor: toMinor(valueMajor),
        sessionId: session._id,
        idempotencyKey: key,
        note: `Redeemed ${pts} points`,
      });

      const result = await bill.applySessionDiscountCore(tenantId, tableId, {
        amount: valueMajor,
        reason: `Loyalty redemption (${pts} pts)`,
        actor,
        idempotencyKey: `loyalty-pay:${key}`,
      });

      return {
        points: pts,
        amount: valueMajor,
        pointsBalance: customer.pointsBalance,
        bill: result.bill,
        payment: result.payment,
      };
    });
  } catch (err) {
    if (err.code === 11000) {
      const row = await LoyaltyLedger.findOne({ tenantId, idempotencyKey: key });
      if (row) {
        return { alreadyApplied: true, points: Math.abs(row.points), amount: fromMinor(row.amountMinor) };
      }
    }
    throw err;
  }
}

/**
 * Claw back points once per refund payment (idempotent).
 */
async function adjustForRefund(tenantId, refundPayment, originalPayment) {
  const rules = await settingsFor(tenantId);
  if (!rules.enableLoyalty) return null;
  const refundMajor = Number(refundPayment.amount || 0);
  if (!(refundMajor > 0)) return null;

  const points = Math.floor(refundMajor * rules.earn);
  if (!(points > 0)) return null;

  const key = `refund_adjust:payment:${refundPayment._id}`;
  return transaction(async () => {
    if (await LoyaltyLedger.findOne({ tenantId, idempotencyKey: key })) {
      return { alreadyAdjusted: true };
    }

    let phone = null;
    if (originalPayment.sessionId) {
      const session = await TableSession.findOne({
        _id: originalPayment.sessionId,
        tenantId,
      }).lean();
      phone = session?.guestPhone;
    }
    if (!phone && originalPayment.orderId) {
      const order = await Order.findOne({ _id: originalPayment.orderId, tenantId }).lean();
      phone = order?.customerPhone;
    }
    if (!phone) return null;

    const customer = await findByPhone(tenantId, phone);
    if (!customer?.loyaltyOptIn) return null;

    const claw = Math.min(points, customer.pointsBalance || 0);
    customer.pointsBalance = (customer.pointsBalance || 0) - claw;
    customer.eligibleSpend = Math.max(0, Number(((customer.eligibleSpend || 0) - refundMajor).toFixed(2)));
    await customer.save();
    await LoyaltyLedger.create({
      tenantId,
      customerId: customer._id,
      type: 'refund_adjust',
      points: -claw,
      amountMinor: toMinor(refundMajor),
      paymentId: refundPayment._id,
      orderId: originalPayment.orderId || undefined,
      sessionId: originalPayment.sessionId || undefined,
      idempotencyKey: key,
      note: 'Points adjusted for refund',
    });
    return { points: claw, customerId: customer._id };
  });
}

module.exports = {
  enroll,
  optOut,
  guestLookup,
  updateRules,
  getRules,
  listMembers,
  recordSessionVisit,
  recordTakeawayVisit,
  redeemOnSession,
  adjustForRefund,
  publicProfile,
  settingsFor,
};
