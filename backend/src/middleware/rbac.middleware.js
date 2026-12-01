const ApiResponse = require('../utils/apiResponse');

const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return ApiResponse.error(res, 'Authentication required', 401);
    }
    if (!roles.includes(req.user.role)) {
      return ApiResponse.error(res, 'You do not have permission to access this resource', 403);
    }
    next();
  };
};

module.exports = { authorize };

const { can } = require('../constants/permissions');
module.exports.permit = capability => (req, res, next) => {
  if (!can(req.user, capability)) return ApiResponse.error(res, 'Permission required', 403);
  next();
};