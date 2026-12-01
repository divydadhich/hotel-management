const { randomUUID } = require('node:crypto');
const Outbox = require('../models/OutboxEvent.model');
const Order = require('../models/Order.model');
const { emitNewOrder, emitOrderStatusUpdate } = require('../sockets/orderSocket');
const logger = require('../utils/logger');
function startOrderEvents() {
  let stopped = false;
  let timer;
  async function drain() {
    let delay = 500;
    try {
      const lease = randomUUID();
      const event = await Outbox.findOneAndUpdate({ sentAt: null, availableAt: { $lte: new Date() } },
        { $set: { lease, availableAt: new Date(Date.now() + 30000) } },
        { returnDocument: 'after', sort: { createdAt: 1, _id: 1 } });
      if (event) {
        const order = await Order.findOne({ _id: event.orderId, tenantId: event.tenantId })
          .select('-guestId -idempotencyKey -requestHash').populate({ path: 'tableId', select: 'number label', match: { tenantId: event.tenantId } }).lean();
        if (order) {
          order.table = order.tableId;
          if (event.type === 'created') emitNewOrder(order.tenantId, order);
          else emitOrderStatusUpdate(order.tenantId, order._id, order.status, order);
        }
        await Outbox.updateOne({ _id: event._id, lease }, { $set: { sentAt: new Date() }, $unset: { lease: 1 } });
        delay = 0;
      }
    } catch (err) { logger.error('Order event worker: ' + err.message); delay = 2000; }
    if (!stopped) timer = setTimeout(drain, delay);
  }
  drain();
  return () => { stopped = true; clearTimeout(timer); };
}
module.exports = { startOrderEvents };