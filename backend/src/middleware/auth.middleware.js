const session = require('../services/session.service');
const asyncHandler = require('./asyncHandler');
const { fail } = require('../utils/transaction');
const authenticate = asyncHandler(async (req, res, next) => {
  const token = req.get('Authorization')?.replace(/^Bearer /i, '') || req.cookies?.accessToken;
  if (!token) fail(401, 'Access token required');
  req.user = await session.principal(token);
  next();
});
module.exports = { authenticate };