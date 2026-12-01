const bcrypt = require('bcryptjs');
const User = require('../models/User.model');
const Tenant = require('../models/Tenant.model');
const sessions = require('./session.service');
const { fail } = require('../utils/transaction');
const { parse, Joi, id } = require('../validation/request');

async function register({ name, email, password, role, tenantId, phone }) {
  if (typeof password !== 'string' || password.length < 8 || bcrypt.truncates(password)) {
    fail(422, 'Use at least 8 characters and at most 72 UTF-8 bytes for the password');
  }
  return User.create({ name, email, passwordHash: await bcrypt.hash(password, 12), role, tenantId, phone });
}
async function login(credentials) {
  const args = parse(Joi.object({ email: Joi.string().trim().lowercase().email().required(),
    password: Joi.string().max(256).required(), tenantId: id, propertySlug: Joi.string().trim().lowercase().max(100),
  }), credentials);
  const filter = { email: args.email, isActive: true };
  if (args.propertySlug) {
    const property = await Tenant.findOne({ slug: args.propertySlug }).select('_id').lean();
    if (!property) fail(401, 'Invalid credentials');
    filter.tenantId = property._id;
  } else if (args.tenantId) filter.tenantId = args.tenantId;
  const users = await User.find(filter).limit(2);
  if (users.length > 1) fail(409, 'Enter your property slug to select an account');
  if (!users.length || !await users[0].comparePassword(args.password)) fail(401, 'Invalid credentials');
  return sessions.start(users[0]);
}
module.exports = { register, login, refreshTokens: sessions.rotate, logout: sessions.revoke };