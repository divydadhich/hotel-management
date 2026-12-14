const crypto = require('node:crypto');
const Order = require('../models/Order.model');
const Table = require('../models/Table.model');
const TableSession = require('../models/TableSession.model');
const Payment = require('../models/Payment.model');
const Counter = require('../models/Counter.model');
const { transaction, fail } = require('../utils/transaction');
const { fingerprint } = require('./guest.service');
const { logAction } = require('../utils/auditLog');
const events = require('./orderEvent.service');

const toMinor = (amount) => Math.round(Number(amount || 0) * 100);
const fromMinor = (minor) => Number((minor / 100).toFixed(2));

function deriveOperationalState({ session, orders, balanceMinor, reservedMinor }) {
  if (!session?.isActive) return 'available';
  if (balanceMinor > 0 && orders.every((o) => ['served', 'completed'].includes(o.status) || ['cancelled', 'rejected'].includes(o.status))) {
    return 'awaiting_payment';
  }
  if (orders.some((o) => o.status === 'ready' || o.items?.some((i) => i.prepStatus === 'ready'))) return 'ready_to_serve';
  if (orders.some((o) => o.status === 'preparing' || o.items?.some((i) => i.prepStatus === 'preparing'))) return 'preparing';
  if (orders.length || reservedMinor > 0) return 'occupied';
  return 'occupied';
}

async function loadSessionOrders(tenantId, sessionId) {
  return Order.find({ tenantId, sessionId }).sort({ createdAt: 1 }).lean();
}

async function loadSessionPayments(tenantId, sessionId, orderIds) {
  return Payment.find({
    tenantId,
    status: 'captured',
    $or: [
      { sessionId },
      ...(orderIds.length ? [{ orderId: { $in: orderIds } }] : []),
    ],
  }).sort({ createdAt: 1 }).lean();
}

async function pendingOnlineMinor(tenantId, orderIds) {
  if (!orderIds.length) return 0;
  const pending = await Payment.find({
    tenantId,
    orderId: { $in: orderIds },
    gateway: 'razorpay',
    status: 'pending',
  }).lean();
  return pending.reduce((sum, p) => sum + toMinor(p.amount), 0);
}

/**
 * Authoritative running bill for a dining session.
 * Bill = Σ grandTotal of non-cancelled/rejected orders (minor units).
 * Paid = Σ captured Payment amounts for those orders / this session (each payment once).
 * Reserved = pending Razorpay attempts (blocks overlapping counter collection of that amount).
 */
async function computeBill(tenantId, session) {
  const orders = await loadSessionOrders(tenantId, session._id);
  const billable = orders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
  const orderIds = billable.map((o) => o._id);
  const payments = await loadSessionPayments(tenantId, session._id, orderIds);

  const seen = new Set();
  let paidMinor = 0;
  const paymentRows = [];
  for (const payment of payments) {
    const key = String(payment._id);
    if (seen.has(key)) continue;
    seen.add(key);
    paidMinor += toMinor(payment.amount);
    paymentRows.push(payment);
  }

  const billMinor = billable.reduce((sum, o) => sum + toMinor(o.grandTotal), 0);
  const reservedMinor = await pendingOnlineMinor(tenantId, orderIds);
  const balanceMinor = Math.max(0, billMinor - paidMinor);
  const collectibleMinor = Math.max(0, balanceMinor - reservedMinor);

  return {
    session,
    orders,
    billable,
    payments: paymentRows,
    billMinor,
    paidMinor,
    balanceMinor,
    reservedMinor,
    collectibleMinor,
    billTotal: fromMinor(billMinor),
    amountPaid: fromMinor(paidMinor),
    balance: fromMinor(balanceMinor),
    reserved: fromMinor(reservedMinor),
    collectible: fromMinor(collectibleMinor),
    operationalState: deriveOperationalState({ session, orders: billable, balanceMinor, reservedMinor }),
  };
}

async function getActiveSession(tenantId, tableId) {
  return TableSession.findOne({ tenantId, tableId, isActive: true });
}

async function ensureActiveSession(tenantId, tableId, { customerCount, actor } = {}) {
  try {
    return await transaction(async () => {
      const table = await Table.findOne({ _id: tableId, tenantId, isActive: true });
      if (!table) fail(404, 'Table not found');
      let session = await TableSession.findOne({ tenantId, tableId, isActive: true });
      if (session) {
        if (customerCount != null) {
          session.customerCount = customerCount;
          await session.save();
        }
        return session;
      }
      const counter = await Counter.findOneAndUpdate(
        { _id: `bills:${tenantId}` },
        { $inc: { sequence: 1 } },
        { new: true, upsert: true }
      );
      session = await TableSession.create({
        tenantId,
        tableId,
        customerCount: customerCount || 1,
        billNumber: `BILL-${String(counter.sequence).padStart(5, '0')}`,
      });
      table.status = 'occupied';
      await table.save();
      await logAction({
        tenantId,
        userId: actor,
        action: 'session.open',
        resource: 'table_session',
        resourceId: session._id,
        newValues: { tableId, billNumber: session.billNumber },
      });
      return session;
    });
  } catch (err) {
    // Concurrent open → unique active-session index; return the winner.
    if (err.code === 11000) {
      const session = await TableSession.findOne({ tenantId, tableId, isActive: true });
      if (session) return session;
    }
    throw err;
  }
}

async function getTableBill(tenantId, tableId) {
  const table = await Table.findOne({ _id: tableId, tenantId }).lean();
  if (!table) fail(404, 'Table not found');
  const session = await getActiveSession(tenantId, tableId);
  if (!session) {
    return {
      table,
      session: null,
      rounds: [],
      payments: [],
      billTotal: 0,
      amountPaid: 0,
      balance: 0,
      reserved: 0,
      collectible: 0,
      operationalState: table.status === 'cleaning' ? 'cleaning' : 'available',
    };
  }
  const bill = await computeBill(tenantId, session);
  const rounds = bill.billable.map((order) => ({
    orderId: order._id,
    orderNumber: order.orderNumber,
    roundNumber: order.roundNumber || 1,
    source: order.source || (order.guestId ? 'qr' : 'staff'),
    status: order.status,
    paymentStatus: order.paymentStatus,
    placedAt: order.createdAt,
    placedBy: order.placedBy,
    customerName: order.customerName,
    items: order.items,
    subtotal: order.subtotal,
    discountAmount: order.discountAmount,
    taxAmount: order.taxAmount,
    serviceChargeAmount: order.serviceChargeAmount,
    grandTotal: order.grandTotal,
  }));
  return {
    table,
    session: {
      _id: session._id,
      billNumber: session.billNumber,
      openedAt: session.openedAt,
      customerCount: session.customerCount,
      isActive: session.isActive,
      totalOrders: session.totalOrders,
      totalAmount: session.totalAmount,
      guestName: session.guestName,
      guestPhone: session.guestPhone,
    },
    rounds,
    payments: bill.payments,
    billTotal: bill.billTotal,
    amountPaid: bill.amountPaid,
    balance: bill.balance,
    reserved: bill.reserved,
    collectible: bill.collectible,
    operationalState: bill.operationalState,
  };
}

async function listFloor(tenantId) {
  const tables = await Table.find({ tenantId, isActive: true }).sort({ number: 1 }).lean();
  const sessions = await TableSession.find({ tenantId, isActive: true }).lean();
  const byTable = new Map(sessions.map((s) => [String(s.tableId), s]));
  const result = [];
  for (const table of tables) {
    const session = byTable.get(String(table._id));
    if (!session) {
      result.push({
        ...table,
        session: null,
        operationalState: table.status === 'cleaning' ? 'cleaning' : 'available',
        balance: 0,
        billTotal: 0,
        amountPaid: 0,
      });
      continue;
    }
    const bill = await computeBill(tenantId, session);
    result.push({
      ...table,
      session: {
        _id: session._id,
        billNumber: session.billNumber,
        openedAt: session.openedAt,
        customerCount: session.customerCount,
      },
      operationalState: bill.operationalState,
      balance: bill.balance,
      billTotal: bill.billTotal,
      amountPaid: bill.amountPaid,
      reserved: bill.reserved,
      openRounds: bill.billable.length,
    });
  }
  return result;
}

function nextRoundNumber(orders) {
  const max = orders.reduce((n, o) => Math.max(n, o.roundNumber || 1), 0);
  return max + 1;
}

async function collectSessionPayment(input) {
  const {
    tenantId, tableId, amount, tenderedAmount, method, externalReference, actor, idempotencyKey, notes,
  } = input;
  const key = idempotencyKey && fingerprint([tenantId, actor, idempotencyKey].join(':'));
  const requestHash = fingerprint(JSON.stringify({
    tableId, amount, tenderedAmount, method, externalReference, notes,
  }));

  const prior = async () => {
    if (!key) return null;
    const existing = await Payment.findOne({ tenantId, idempotencyKey: key });
    if (!existing) return null;
    if (existing.metadata?.requestHash && existing.metadata.requestHash !== requestHash) {
      fail(409, 'Request key already used for a different payment');
    }
    return existing;
  };

  try {
    return await transaction(async () => {
      const existing = await prior();
      if (existing) {
        const session = await TableSession.findOne({ _id: existing.sessionId, tenantId });
        if (!session) fail(409, 'Payment session unavailable');
        return { payment: existing, bill: await getTableBill(tenantId, session.tableId) };
      }

      const session = await getActiveSession(tenantId, tableId);
      if (!session) fail(409, 'No active dining session on this table');
      const bill = await computeBill(tenantId, session);
      const payMinor = toMinor(amount);
      if (payMinor <= 0) fail(422, 'Payment amount must be positive');
      if (payMinor > bill.collectibleMinor) {
        fail(409, bill.reservedMinor
          ? `Only ${fromMinor(bill.collectibleMinor)} is collectible while online checkout holds ${fromMinor(bill.reservedMinor)}`
          : `Amount exceeds remaining balance of ${fromMinor(bill.balanceMinor)}`);
      }

      if (method === 'upi_counter') {
        if (!externalReference || String(externalReference).trim().length < 4) {
          fail(422, 'UPI received at counter requires a transaction reference');
        }
      }

      let tenderedMinor = tenderedAmount != null ? toMinor(tenderedAmount) : payMinor;
      if (method === 'cash' && tenderedMinor < payMinor) fail(422, 'Cash tendered is less than amount applied');
      if (method !== 'cash') tenderedMinor = payMinor;
      const changeMinor = Math.max(0, tenderedMinor - payMinor);

      const unpaid = bill.billable.filter((o) => o.paymentStatus !== 'paid');
      const primaryOrder = unpaid[0] || bill.billable[0];
      if (!primaryOrder) fail(409, 'No billable orders to settle');

      const gateway = method === 'upi_counter' ? 'upi_counter' : method === 'cash' ? 'cash' : 'manual';
      const shiftId = await require('./shift.service').activeShiftIdForActor(tenantId, actor);
      const payment = await Payment.create({
        tenantId,
        sessionId: session._id,
        orderId: primaryOrder._id,
        shiftId: shiftId || undefined,
        amount: fromMinor(payMinor),
        tenderedAmount: fromMinor(tenderedMinor),
        changeAmount: fromMinor(changeMinor),
        currency: primaryOrder.currency || 'INR',
        gateway,
        status: 'captured',
        method: method === 'upi_counter' ? 'UPI received at counter' : method,
        externalReference: method === 'upi_counter' ? String(externalReference).trim() : undefined,
        idempotencyKey: key || undefined,
        collectedBy: actor,
        metadata: {
          requestHash,
          notes,
          label: method === 'upi_counter' ? 'UPI received at counter' : undefined,
          allocation: 'session',
        },
      });

      // Mark orders paid FIFO as captured payments cover their totals.
      let remainingCredit = bill.paidMinor + payMinor;
      for (const order of bill.billable) {
        const need = toMinor(order.grandTotal);
        if (remainingCredit >= need && order.paymentStatus !== 'paid') {
          await Order.updateOne(
            { _id: order._id, tenantId, paymentStatus: { $ne: 'paid' } },
            { $set: { paymentStatus: 'paid' } }
          );
          remainingCredit -= need;
        } else if (order.paymentStatus === 'paid') {
          remainingCredit -= need;
        } else {
          break;
        }
      }

      await logAction({
        tenantId,
        userId: actor,
        action: 'payment.session_collect',
        resource: 'payment',
        resourceId: payment._id,
        newValues: { amount: payment.amount, method, tableId, sessionId: session._id },
      });

      require('../sockets/orderSocket').emitShiftTotalsChanged(tenantId, {
        shiftId,
        reason: 'session_collect',
      });

      const latest = await getTableBill(tenantId, tableId);
      return { payment, bill: latest };
    });
  } catch (err) {
    if (err.code === 11000 && key) {
      const existing = await prior();
      if (existing) {
        const session = await TableSession.findOne({ _id: existing.sessionId, tenantId });
        if (!session) fail(409, 'Payment session unavailable');
        return { payment: existing, bill: await getTableBill(tenantId, session.tableId) };
      }
      if (String(err.message || '').includes('externalReference')) fail(409, 'This UPI reference was already recorded');
    }
    throw err;
  }
}

async function closeSession(tenantId, tableId, actor) {
  return transaction(async () => {
    const session = await getActiveSession(tenantId, tableId);
    if (!session) {
      // Idempotent reprint-safe close
      return { session: null, bill: await getTableBill(tenantId, tableId) };
    }
    const bill = await computeBill(tenantId, session);
    if (bill.balanceMinor > 0) fail(409, `Balance of ${fromMinor(bill.balanceMinor)} remains`);
    if (bill.reservedMinor > 0) fail(409, 'Resolve pending online checkout before closing');

    for (const order of bill.billable) {
      if (order.paymentStatus === 'paid' && !['completed', 'cancelled', 'rejected'].includes(order.status)) {
        await Order.updateOne(
          { _id: order._id, tenantId },
          { $set: { status: 'completed', completedAt: new Date(), servedAt: order.servedAt || new Date() } }
        );
      }
    }

    if (!session.guestPhone) {
      const withPhone = bill.billable.find((o) => o.customerPhone);
      if (withPhone) {
        session.guestPhone = withPhone.customerPhone;
        session.guestName = session.guestName || withPhone.customerName;
      }
    }
    session.isActive = false;
    session.closedAt = new Date();
    session.closedBy = actor;
    await session.save();
    await Table.updateOne({ _id: tableId, tenantId }, { $set: { status: 'available' } });
    await logAction({
      tenantId,
      userId: actor,
      action: 'session.close',
      resource: 'table_session',
      resourceId: session._id,
      newValues: { tableId, billNumber: session.billNumber, amountPaid: bill.amountPaid },
    });
    const closed = { session, bill: await getTableBill(tenantId, tableId), amountPaid: bill.amountPaid };
    return closed;
  }).then(async (closed) => {
    // Loyalty after commit so nested transactions are not required.
    try {
      if (closed.session && closed.amountPaid > 0) {
        await require('./loyalty.service').recordSessionVisit(tenantId, closed.session, {
          paidMajor: closed.amountPaid,
        });
      }
    } catch (err) {
      console.error('loyalty.recordSessionVisit', err.message);
    }
    return { session: closed.session, bill: closed.bill };
  });
}

async function transferSession(tenantId, fromTableId, toTableId, actor) {
  return transaction(async () => {
    if (String(fromTableId) === String(toTableId)) fail(422, 'Choose a different destination table');
    const from = await Table.findOne({ _id: fromTableId, tenantId, isActive: true });
    const to = await Table.findOne({ _id: toTableId, tenantId, isActive: true });
    if (!from || !to) fail(404, 'Table not found');
    const session = await getActiveSession(tenantId, fromTableId);
    if (!session) fail(409, 'No active session to transfer');
    const destBusy = await getActiveSession(tenantId, toTableId);
    if (destBusy) fail(409, 'Destination table is occupied');

    session.tableId = to._id;
    await session.save();
    await Order.updateMany({ tenantId, sessionId: session._id }, { $set: { tableId: to._id } });
    from.status = 'available';
    to.status = 'occupied';
    await from.save();
    await to.save();

    await logAction({
      tenantId,
      userId: actor,
      action: 'session.transfer',
      resource: 'table_session',
      resourceId: session._id,
      oldValues: { tableId: fromTableId },
      newValues: { tableId: toTableId },
    });

    // Notify staff that tickets moved
    const sample = await Order.findOne({ tenantId, sessionId: session._id }).sort({ createdAt: -1 });
    if (sample) await events.record(sample, 'updated', actor, 'session.transfer');

    return {
      session,
      fromTable: from,
      toTable: to,
      bill: await getTableBill(tenantId, toTableId),
    };
  });
}

async function voidOrderLine(tenantId, orderId, lineId, { reason, actor }) {
  return transaction(async () => {
    if (!reason || String(reason).trim().length < 3) fail(422, 'Void reason is required');
    const order = await Order.findOne({ tenantId, _id: orderId });
    if (!order) fail(404, 'Order not found');
    const line = order.items.find((i) => i.lineId === lineId);
    if (!line) fail(404, 'Line not found');
    if (line.prepStatus === 'voided') return order;
    if (order.paymentStatus === 'paid') fail(409, 'Reconcile payment before voiding a paid order line');
    const pendingOnline = await Payment.exists({
      tenantId, orderId: order._id, gateway: 'razorpay', status: 'pending',
    });
    if (pendingOnline) fail(409, 'Reconcile the online checkout before voiding');

    const old = { lineId, subtotal: line.subtotal, prepStatus: line.prepStatus };
    line.prepStatus = 'voided';
    line.voidedAt = new Date();
    line.voidReason = String(reason).trim();
    // Recalculate order totals from non-voided lines (preserve historical line prices).
    const active = order.items.filter((i) => i.prepStatus !== 'voided');
    const subtotalMinor = active.reduce((sum, i) => sum + toMinor(i.subtotal), 0);
    const discountMinor = Math.min(toMinor(order.discountAmount), subtotalMinor);
    const taxable = subtotalMinor - discountMinor;
    const tax = Math.round(taxable * (order.taxRate || 0) / 100);
    const service = Math.round(taxable * (order.serviceChargeRate || 0) / 100);
    const previousTotal = order.grandTotal;
    order.subtotal = fromMinor(subtotalMinor);
    order.discountAmount = fromMinor(discountMinor);
    order.taxAmount = fromMinor(tax);
    order.serviceChargeAmount = fromMinor(service);
    order.grandTotal = fromMinor(taxable + tax + service);
    order.adjustmentReason = String(reason).trim();
    if (!active.length) {
      order.status = 'cancelled';
    }
    await order.save();

    if (order.sessionId) {
      const delta = toMinor(previousTotal) - toMinor(order.grandTotal);
      await TableSession.updateOne(
        { _id: order.sessionId, tenantId },
        { $inc: { totalAmount: -fromMinor(delta) } }
      );
    }

    await logAction({
      tenantId,
      userId: actor,
      action: 'order.line_void',
      resource: 'order',
      resourceId: order._id,
      oldValues: old,
      newValues: { lineId, reason, grandTotal: order.grandTotal },
    });
    await events.record(order, 'updated', actor, 'order.line_void');
    return order;
  });
}

/** Core discount write — safe to call inside an outer transaction (loyalty redeem). */
async function applySessionDiscountCore(tenantId, tableId, { amount, reason, actor, idempotencyKey }) {
  if (!reason || String(reason).trim().length < 3) fail(422, 'Discount reason is required');
  const discountMinor = toMinor(amount);
  if (discountMinor <= 0) fail(422, 'Discount must be positive');
  const session = await getActiveSession(tenantId, tableId);
  if (!session) fail(409, 'No active session');
  const bill = await computeBill(tenantId, session);
  if (discountMinor > bill.collectibleMinor) fail(409, 'Discount exceeds collectible balance');
  const key = idempotencyKey && fingerprint([tenantId, actor, idempotencyKey].join(':'));
  if (key) {
    const existing = await Payment.findOne({ tenantId, idempotencyKey: key });
    if (existing) return { payment: existing, bill: await getTableBill(tenantId, tableId) };
  }
  const order = bill.billable.find((o) => o.paymentStatus !== 'paid') || bill.billable[0];
  if (!order) fail(409, 'No billable orders');
  const shiftId = await require('./shift.service').activeShiftIdForActor(tenantId, actor);
  const payment = await Payment.create({
    tenantId,
    sessionId: session._id,
    orderId: order._id,
    shiftId: shiftId || undefined,
    amount: fromMinor(discountMinor),
    currency: order.currency || 'INR',
    gateway: 'manual',
    status: 'captured',
    method: 'manager_discount',
    idempotencyKey: key || undefined,
    collectedBy: actor,
    metadata: { type: 'discount', reason: String(reason).trim() },
  });
  let remainingCredit = bill.paidMinor + discountMinor;
  for (const row of bill.billable) {
    const need = toMinor(row.grandTotal);
    if (remainingCredit >= need && row.paymentStatus !== 'paid') {
      await Order.updateOne({ _id: row._id, tenantId }, { $set: { paymentStatus: 'paid' } });
      remainingCredit -= need;
    } else if (row.paymentStatus === 'paid') remainingCredit -= need;
    else break;
  }
  await logAction({
    tenantId,
    userId: actor,
    action: 'bill.discount',
    resource: 'payment',
    resourceId: payment._id,
    newValues: { amount: payment.amount, reason, tableId },
  });
  require('../sockets/orderSocket').emitShiftTotalsChanged(tenantId, {
    shiftId,
    reason: 'discount',
  });
  return { payment, bill: await getTableBill(tenantId, tableId) };
}

async function applySessionDiscount(tenantId, tableId, opts) {
  return transaction(async () => applySessionDiscountCore(tenantId, tableId, opts));
}

module.exports = {
  toMinor,
  fromMinor,
  computeBill,
  getActiveSession,
  ensureActiveSession,
  getTableBill,
  listFloor,
  nextRoundNumber,
  collectSessionPayment,
  closeSession,
  transferSession,
  voidOrderLine,
  applySessionDiscount,
  applySessionDiscountCore,
  deriveOperationalState,
};
