const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/User.model');
const Tenant = require('../models/Tenant.model');
const { fail } = require('../utils/transaction');

const digest = value => crypto.createHash('sha256').update(value).digest('hex');
function sign(user, sid, kind) {
  const refresh = kind === 'refresh';
  return jwt.sign({ sub: String(user._id), sid, kind }, refresh ? process.env.JWT_REFRESH_SECRET : process.env.JWT_SECRET, {
    algorithm: 'HS256', audience: 'hotel-staff', issuer: 'hotel-api', jwtid: crypto.randomUUID(),
    expiresIn: refresh ? process.env.JWT_REFRESH_EXPIRES || '7d' : process.env.JWT_ACCESS_EXPIRES || '15m',
  });
}
function verify(token, kind) {
  try {
    const data = jwt.verify(token, kind === 'refresh' ? process.env.JWT_REFRESH_SECRET : process.env.JWT_SECRET,
      { algorithms: ['HS256'], audience: 'hotel-staff', issuer: 'hotel-api' });
    if (data.kind === kind && data.sid && /^[0-9a-f]{24}$/i.test(data.sub)) return data;
  } catch {}
  fail(401, 'Please sign in again');
}
async function activeTenant(user) {
  if (!user || !user.isActive) fail(401, 'Account unavailable');
  if (user.role === 'super_admin' && !user.tenantId) return;
  if (!user.tenantId || !await Tenant.exists({ _id: user.tenantId, isActive: true, isSuspended: false })) {
    fail(403, 'Property unavailable');
  }
}
function tokens(user, sid) {
  const refreshToken = sign(user, sid, 'refresh');
  return { refreshToken, accessToken: sign(user, sid, 'access'),
    session: { sid, tokenHash: digest(refreshToken), expiresAt: new Date(jwt.decode(refreshToken).exp * 1000) } };
}
async function start(user) {
  await activeTenant(user);
  const pair = tokens(user, crypto.randomUUID());
  const result = await User.updateOne({ _id: user._id, isActive: true }, {
    $push: { refreshTokens: { $each: [pair.session], $slice: -5 } }, $set: { lastLogin: new Date() },
  });
  if (!result.matchedCount) fail(401, 'Account unavailable');
  return { user, accessToken: pair.accessToken, refreshToken: pair.refreshToken };
}
async function rotate(token) {
  const { sub, sid } = verify(token, 'refresh');
  const user = await User.findById(sub);
  await activeTenant(user);
  const pair = tokens(user, sid);
  const result = await User.updateOne({ _id: sub, isActive: true, refreshTokens: { $elemMatch: {
    sid, tokenHash: digest(token), expiresAt: { $gt: new Date() },
  } } }, { $set: { 'refreshTokens.$': pair.session } });
  if (!result.modifiedCount) fail(401, 'Session has expired');
  return { user, refreshToken: pair.refreshToken, accessToken: pair.accessToken };
}
async function principal(token) {
  const { sub, sid, exp } = verify(token, 'access');
  const user = await User.findOne({ _id: sub, isActive: true,
    refreshTokens: { $elemMatch: { sid, expiresAt: { $gt: new Date() } } },
  }).select('tenantId role name email permissions isActive').lean();
  await activeTenant(user);
  return { userId: sub, sid, exp, tenantId: user.tenantId?.toString(), role: user.role,
    name: user.name, email: user.email, permissions: user.permissions || [] };
}
const revoke = (userId, sid) => User.updateOne({ _id: userId }, { $pull: { refreshTokens: { sid } } });
module.exports = { start, rotate, principal, revoke };