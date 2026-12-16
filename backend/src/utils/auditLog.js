const AuditLog = require('../models/AuditLog.model');
const logger = require('./logger');

const SENSITIVE = /password|token|secret|authorization|cookie|key|hash|otp|cvv|pan/i;

function redact(value, depth = 0) {
  if (depth > 4) return '[omitted]';
  if (value == null || value instanceof Date || value._bsontype === 'ObjectId') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (typeof value !== 'object') return value;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (SENSITIVE.test(key)) out[key] = '[redacted]';
    else out[key] = redact(child, depth + 1);
  }
  return out;
}

const logAction = async ({
  tenantId = null,
  userId,
  userRole,
  action,
  resource,
  resourceId,
  oldValues,
  newValues,
  reason,
  result = 'success',
  req,
}) => {
  try {
    await AuditLog.create({
      tenantId,
      userId,
      userRole: userRole || req?.user?.role,
      action,
      resource,
      resourceId,
      reason,
      result,
      oldValues: oldValues ? redact(oldValues) : undefined,
      newValues: newValues ? redact(newValues) : undefined,
      ipAddress: req?.ip,
      userAgent: req?.get?.('user-agent'),
    });
  } catch (err) {
    logger.error(`Failed to write audit log: ${err.message}`);
  }
};

module.exports = { logAction, redact };









































































