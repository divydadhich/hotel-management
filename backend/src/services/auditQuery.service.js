const AuditLog = require('../models/AuditLog.model');
const { paginate } = require('../utils/pagination');

async function queryLogs({ tenantId, action, resource, from, to, search, page, limit, platform = false }) {
  const filter = {};
  if (!platform) filter.tenantId = tenantId;
  else if (tenantId) filter.tenantId = tenantId;
  if (action) filter.action = action;
  if (resource) filter.resource = resource;
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = new Date(from);
    if (to) filter.createdAt.$lte = new Date(to);
  }
  if (search) {
    filter.$or = [
      { action: new RegExp(search, 'i') },
      { resource: new RegExp(search, 'i') },
      { reason: new RegExp(search, 'i') },
    ];
  }
  return paginate(AuditLog, filter, { page, limit, sort: { createdAt: -1 } });
}

module.exports = { queryLogs };
