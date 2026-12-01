const OutboxEvent = require('../models/OutboxEvent.model');
const AuditLog = require('../models/AuditLog.model');

async function record(order, type, actor, action) {
  await AuditLog.create({
    tenantId: order.tenantId,
    userId: actor,
    action,
    resource: 'order',
    resourceId: order._id,
    newValues: {
      status: order.status,
      paymentStatus: order.paymentStatus,
    },
  });

  await OutboxEvent.create({
    tenantId: order.tenantId,
    orderId: order._id,
    type,
  });
}

module.exports = { record };