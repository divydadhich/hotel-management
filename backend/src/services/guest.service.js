const jwt = require('jsonwebtoken');
const { randomUUID, createHash } = require('node:crypto');
const Tenant = require('../models/Tenant.model');
const Table = require('../models/Table.model');
const Order = require('../models/Order.model');
const { fail } = require('../utils/transaction');

const fingerprint = value => createHash('sha256').update(value).digest('hex');
function read(token, audience) {
  try {
    return jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'], issuer: 'hotel-api', audience });
  } catch { return null; }
}
function setCookie(res, name, payload, hours) {
  const token = jwt.sign(payload, process.env.JWT_SECRET, { algorithm: 'HS256', issuer: 'hotel-api',
    audience: name, expiresIn: hours * 3600 });
  res.cookie(name, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax',
    path: '/', maxAge: hours * 3600000 });
}
function grant(req, res, table) {
  const guest = read(req.cookies?.hotelGuest, 'hotelGuest')?.sub || randomUUID();
  setCookie(res, 'hotelGuest', { sub: guest }, 24 * 30);
  setCookie(res, 'diningTable', { sub: guest, table: String(table._id), tenant: String(table.tenantId),
    generation: fingerprint(table.token) }, 8);
  res.set('Cache-Control', 'private, no-store');
}
async function tableGrant(req) {
  const visit = read(req.cookies?.diningTable, 'diningTable');
  const guest = read(req.cookies?.hotelGuest, 'hotelGuest');
  if (!visit || !guest || visit.sub !== guest.sub) fail(403, 'Scan the table QR code again');
  if (String(req.body.tableId) !== visit.table || String(req.body.tenantId) !== visit.tenant) fail(403, 'Table does not match the scan');
  const table = await Table.findOne({
    _id: visit.table,
    tenantId: visit.tenant,
    isActive: true,
  }).select('token status').lean();
  if (!table || fingerprint(table.token) !== visit.generation) fail(403, 'Scan the current QR code');
  return { tenantId: visit.tenant, tableId: visit.table, guestId: guest.sub, generation: visit.generation };
}
async function receipt(cookies, orderId) {
  const guest = read(cookies?.hotelGuest, 'hotelGuest');
  if (!guest || typeof orderId !== 'string' || !/^[0-9a-f]{24}$/i.test(orderId)) fail(403, 'Guest receipt required');
  // Guest ownership is the ACL — never trust client tenantId. Scope by guestId only.
  const order = await Order.findOne({ _id: orderId, guestId: guest.sub }).select('+guestId');
  if (!order || !await Tenant.exists({ _id: order.tenantId, isActive: true, isSuspended: false })) {
    fail(404, 'Receipt unavailable');
  }
  return order;
}
function guestView(o) {
  const { _id, orderNumber, status, paymentStatus, paymentMethod, grandTotal, items, createdAt, estimatedReadyTime } = o;
  return { _id, orderNumber, status, paymentStatus, paymentMethod, grandTotal, items, createdAt, estimatedReadyTime };
}
module.exports = { grant, tableGrant, receipt, guestView, fingerprint, read };