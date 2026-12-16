// Do not log request bodies, credentials, customer details or URL parameters.
const { logAction } = require('../utils/auditLog');
const { isObjectIdOrHexString } = require('mongoose');
module.exports = (resource) => (req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    res.once('finish', () => {
      if (!req.user || !req.tenantId) return;
      void logAction({
        req,
        tenantId: req.tenantId,
        userId: req.user.userId,
        resource,
        resourceId: isObjectIdOrHexString(req.params?.id) ? req.params.id : undefined,
        action: resource + '.' + req.method.toLowerCase() + ' ' + (req.route?.path || '/'),
        result: res.statusCode < 400 ? 'success' : res.statusCode === 403 ? 'denied' : 'failed',
      });
    });
  }
  next();
};



