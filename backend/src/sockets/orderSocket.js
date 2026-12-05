const { guestView } = require('../services/guest.service');
const { getIO } = require('./index');

const emitNewOrder = (tenantId, order) => {
  const io = getIO();
  io.to(`tenant:${tenantId}`).emit('order:new', { order });
  io.to(`kitchen:${tenantId}`).emit('kitchen:new_order', { order });
};

const emitOrderStatusUpdate = (tenantId, orderId, status, order) => {
  const io = getIO();
  io.to(`tenant:${tenantId}`).emit('order:status_updated', { orderId, status, order });
  io.to(`kitchen:${tenantId}`).emit('kitchen:order_updated', { orderId, status, order });
  io.to(`order:${orderId}`).emit('order:status_changed', { orderId, status, order: guestView(order) });
};

const emitKitchenNotification = (tenantId, order) => {
  const io = getIO();
  io.to(`kitchen:${tenantId}`).emit('kitchen:notification', { order });
};

/** Notify staff UIs that cashier-shift totals should be reloaded from the API. */
const emitShiftTotalsChanged = (tenantId, payload = {}) => {
  try {
    const io = getIO();
    io.to(`tenant:${tenantId}`).emit('shift:totals', {
      shiftId: payload.shiftId || null,
      at: Date.now(),
      reason: payload.reason || 'payment',
    });
  } catch {
    // Socket may be unavailable in unit tests / early boot.
  }
};

module.exports = {
  emitNewOrder,
  emitOrderStatusUpdate,
  emitKitchenNotification,
  emitShiftTotalsChanged,
};