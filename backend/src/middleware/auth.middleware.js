const session = require('../services/session.service');
const asyncHandler = require('./asyncHandler');
const { fail } = require('../utils/transaction');

const authenticate = asyncHandler(async (req, res, next) => {
  const authHeader = req.get('Authorization');
  const bearerMatch = typeof authHeader === 'string' ? authHeader.match(/^Bearer\s+(.+)$/i) : null;
  const token = bearerMatch ? bearerMatch[1].trim() : req.cookies?.accessToken;
  if (!token) fail(401, 'Access token required');
  req.user = await session.principal(token);
  next();
});

module.exports = { authenticate };
