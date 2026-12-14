const Table = require('../models/Table.model');
const TableSession = require('../models/TableSession.model');
const Order = require('../models/Order.model');
const Payment = require('../models/Payment.model');
const Reservation = require('../models/Reservation.model');
const { fail, transaction } = require('../utils/transaction');
const { logAction } = require('../utils/auditLog');

const ACTIVE_ORDER = ['pending', 'accepted', 'preparing', 'ready', 'served'];
const UPCOMING_RES = ['confirmed', 'arrived'];

async function usage(tenantId, tableId) {
  const [orders, sessions, payments, upcoming, anyHistory] = await Promise.all([
    Order.countDocuments({ tenantId, tableId, status: { $in: ACTIVE_ORDER } }),
    TableSession.countDocuments({ tenantId, tableId, isActive: true }),
    Payment.countDocuments({ tenantId, sessionId: { $exists: true } }).then(() => 0),
    Reservation.countDocuments({
      tenantId,
      tableId,
      status: { $in: UPCOMING_RES },
      startsAt: { $gte: new Date() },
    }),
    Order.exists({ tenantId, tableId }),
  ]);
  const historySessions = await TableSession.exists({ tenantId, tableId });
  const historyPayments = await Payment.exists({
    tenantId,
    $or: [
      { sessionId: { $in: await TableSession.find({ tenantId, tableId }).distinct('_id') } },
    ],
  });
  const historyReservations = await Reservation.exists({ tenantId, tableId });
  return {
    activeOrders: orders,
    activeSessions: sessions,
    upcomingReservations: upcoming,
    hasHistory: Boolean(anyHistory || historySessions || historyPayments || historyReservations),
  };
}

async function removeOrArchive(tenantId, tableId, { actor, reason, confirmPermanent = false, userRole, req } = {}) {
  return transaction(async () => {
    const table = await Table.findOne({ _id: tableId, tenantId });
    if (!table) fail(404, 'Table not found');
    if (!table.isActive) fail(409, 'Table is already archived');

    const stats = await usage(tenantId, table._id);
    if (stats.activeOrders > 0 || stats.activeSessions > 0) {
      fail(409, 'Cannot remove a table with active orders, sessions or unpaid bills');
    }
    if (stats.upcomingReservations > 0) {
      fail(409, 'Reassign or cancel upcoming reservations before removing this table');
    }

    if (!stats.hasHistory) {
      if (!confirmPermanent) fail(422, 'Confirm permanent deletion for unused tables');
      await Table.deleteOne({ _id: table._id, tenantId });
      await logAction({
        tenantId,
        userId: actor,
        userRole,
        action: 'table.delete',
        resource: 'table',
        resourceId: table._id,
        reason,
        oldValues: { number: table.number },
        req,
      });
      return { outcome: 'deleted', table: null };
    }

    table.isActive = false;
    table.archivedAt = new Date();
    table.archivedBy = actor || undefined;
    table.archiveReason = reason || 'Archived with historical records';
    table.numberHeld = table.number;
    table.number = `ARCH-${table.number}-${Date.now().toString(36)}`;
    table.status = 'available';
    await table.save();
    await logAction({
      tenantId,
      userId: actor,
      userRole,
      action: 'table.archive',
      resource: 'table',
      resourceId: table._id,
      reason: table.archiveReason,
      oldValues: { number: table.numberHeld, isActive: true },
      newValues: { isActive: false, number: table.number },
      req,
    });
    return { outcome: 'archived', table };
  });
}

async function restore(tenantId, tableId, { actor, desiredNumber, userRole, req } = {}) {
  return transaction(async () => {
    const table = await Table.findOne({ _id: tableId, tenantId, isActive: false });
    if (!table) fail(404, 'Archived table not found');
    const number = String(desiredNumber || table.numberHeld || table.number.replace(/^ARCH-/, '').replace(/-[a-z0-9]+$/i, '')).trim();
    const clash = await Table.findOne({ tenantId, number, isActive: true, _id: { $ne: table._id } });
    if (clash) fail(409, `Table ${number} is already in use`);
    table.number = number;
    table.isActive = true;
    table.restoredAt = new Date();
    table.restoredBy = actor || undefined;
    table.archivedAt = null;
    table.archiveReason = undefined;
    await table.save();
    await logAction({
      tenantId,
      userId: actor,
      userRole,
      action: 'table.restore',
      resource: 'table',
      resourceId: table._id,
      newValues: { number, isActive: true },
      req,
    });
    return { table };
  });
}

async function list(tenantId, { archived = false } = {}) {
  return Table.find({ tenantId, isActive: archived ? false : true }).sort({ number: 1 }).lean();
}

module.exports = { usage, removeOrArchive, restore, list };
