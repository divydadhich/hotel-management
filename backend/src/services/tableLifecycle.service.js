const Table = require('../models/Table.model');
const TableSession = require('../models/TableSession.model');
const Order = require('../models/Order.model');

const Reservation = require('../models/Reservation.model');
const { fail, transaction } = require('../utils/transaction');
const { logAction } = require('../utils/auditLog');

const ACTIVE_ORDER = ['pending', 'accepted', 'preparing', 'ready', 'served'];
const UPCOMING_RES = ['confirmed', 'arrived'];

async function usage(tenantId, tableId) {
  const scope = { tenantId, tableId };
  // Transaction queries must run sequentially on the same session.
  const activeOrders = await Order.exists({
    ...scope,
    $or: [
      { status: { $in: ACTIVE_ORDER } },
      { status: 'completed', paymentStatus: { $in: ['pending', 'failed'] } },
    ],
  });
  const activeSessions = await TableSession.exists({ ...scope, isActive: true });
  const upcomingReservations = await Reservation.exists({ ...scope, status: { $in: UPCOMING_RES } });
  const hasHistory = Boolean(
    (await Order.exists(scope)) ||
    (await TableSession.exists(scope)) ||
    (await Reservation.exists(scope)) ||
    (await require('../models/WaitlistEntry.model').exists(scope)),
  );
  return {
    activeOrders: !!activeOrders,
    activeSessions: !!activeSessions,
    upcomingReservations: !!upcomingReservations,
    hasHistory,
  };
}

async function removeOrArchive(
  tenantId,
  tableId,
  { actor, reason, confirmPermanent = false, userRole, req } = {},
) {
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
    const number = String(
      desiredNumber || table.numberHeld || table.number.replace(/^ARCH-/, '').replace(/-[a-z0-9]+$/i, ''),
    ).trim();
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
  return Table.find({ tenantId, isActive: archived ? false : true })
    .sort({ number: 1 })
    .lean();
}

module.exports = { usage, removeOrArchive, restore, list };









































































