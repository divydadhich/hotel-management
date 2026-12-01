const Tenant = require('../models/Tenant.model');
const { transaction, fail } = require('../utils/transaction');
const { fields } = require('../validation/request');
const Subscription = require('../models/Subscription.model');
const SubscriptionPlan = require('../models/SubscriptionPlan.model');
const BusinessSettings = require('../models/BusinessSettings.model');
const authService = require('./auth.service');
const { ROLES } = require('../constants/roles');
const { SUBSCRIPTION_STATUS } = require('../constants/subscriptionStatus');

const profileFields = ['name','email','phone','address','city','state','country','gstNumber','logo','coverImage','primaryColor','secondaryColor','welcomeMessage','description','businessType','currency','timezone','menuBackground','fontPreference'];
async function createTenant({ tenantData, ownerData, planId }) {
  const crypto = require('node:crypto');
  const sorted = data => Object.fromEntries(Object.keys(data).sort().map(key => [key, data[key]]));
  const hash = crypto.createHmac('sha256', process.env.JWT_SECRET)
    .update(JSON.stringify([sorted(tenantData), sorted(ownerData), String(planId)])).digest('hex');
  async function replay() {
    const existing = await Tenant.findOne({ slug: tenantData.slug }).select('+provisioningHash');
    if (!existing) return null;
    if (existing.provisioningHash !== hash) fail(409, 'Business slug already taken');
    const owner = await require('../models/User.model').findOne({ tenantId: existing._id, role: 'owner' }).select('email name role');
    if (!owner) fail(409, 'Existing tenant requires reconciliation');
    const tenant = existing.toObject();
    delete tenant.provisioningHash;
    return { tenant, owner: { id: owner._id, email: owner.email, name: owner.name, role: owner.role } };
  }
  try { return await transaction(async () => {
  fields(tenantData, [...profileFields, 'slug']);
  if (typeof tenantData.slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tenantData.slug)) fail(422, 'Invalid property slug');
  // Check slug uniqueness
  const previous = await replay();
  if (previous) return previous;

  // Find plan
  const plan = await SubscriptionPlan.findOne({ _id: planId, isActive: true });
  if (!plan) throw Object.assign(new Error('Subscription plan not found'), { statusCode: 404 });

  // Create tenant
  const tenant = await Tenant.create({ ...tenantData, provisioningHash: hash });

  // Create owner user
  const owner = await authService.register({
    name: ownerData.name,
    email: ownerData.email,
    password: ownerData.password,
    role: ROLES.OWNER,
    tenantId: tenant._id,
    phone: ownerData.phone,
  });

  // Create trial subscription
  const trialEndsAt = new Date(Date.now() + (plan.trialDays ?? 14) * 24 * 60 * 60 * 1000);
  await Subscription.create({
    tenantId: tenant._id,
    planId: plan._id,
    status: SUBSCRIPTION_STATUS.TRIAL,
    trialEndsAt,
    endDate: trialEndsAt,
  });

  // Create default business settings
  await BusinessSettings.create({ tenantId: tenant._id });

  const result = tenant.toObject();
  delete result.provisioningHash;
  return { tenant: result, owner: { id: owner._id, email: owner.email, name: owner.name, role: owner.role } };
  }); } catch (err) {
    if (err.code === 11000) { const previous = await replay(); if (previous) return previous; }
    throw err;
  }
}

const getTenantBySlug = async (slug) => {
  return Tenant.findOne({ slug, isActive: true }).lean();
};

const listTenants = async (filters = {}, options = {}) => {
  const { paginate } = require('../utils/pagination');
  const query = {};
  if (filters.search) query.$text = { $search: filters.search };
  if (filters.isActive !== undefined) query.isActive = filters.isActive;
  if (filters.isSuspended !== undefined) query.isSuspended = filters.isSuspended;

  return paginate(Tenant, query, options);
};

const updateTenant = async (tenantId, data) => {
  fields(data, profileFields);
  const tenant = await Tenant.findByIdAndUpdate(tenantId, { $set: data }, { new: true, runValidators: true });
  if (!tenant) throw Object.assign(new Error('Tenant not found'), { statusCode: 404 });
  return tenant;
};

const toggleTenantStatus = async (tenantId, { isActive, isSuspended }) => {
  const update = {};
  if (isActive !== undefined) update.isActive = isActive;
  if (isSuspended !== undefined) update.isSuspended = isSuspended;
  return Tenant.findByIdAndUpdate(tenantId, { $set: update }, { new: true });
};

module.exports = { createTenant, getTenantBySlug, listTenants, updateTenant, toggleTenantStatus };