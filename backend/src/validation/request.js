const Joi = require('joi');
const { fail } = require('../utils/transaction');
const id = Joi.string().hex().length(24);
const text = max => Joi.string().trim().max(max).allow('', null);
function parse(schema, value) {
  const result = schema.required().validate(value, { abortEarly: false, allowUnknown: false });
  if (result.error) fail(422, result.error.details.map(d => d.message).join(', '));
  return result.value;
}
const option = Joi.object({ name: Joi.string().max(100).required(), price: Joi.number().optional() });
const order = Joi.object({
  tenantId: id,
  fulfillment: Joi.string().valid('dine_in', 'takeaway').default('dine_in'),
  tableId: id.when('fulfillment', {
    is: 'takeaway',
    then: Joi.forbidden(),
    otherwise: id.required(),
  }),
  customerName: text(100), customerPhone: text(32),
  customerEmail: Joi.string().email().max(254).allow('', null), couponCode: text(64),
  paymentMethod: Joi.string().valid('online', 'cash', 'pay_at_counter').default('pay_at_counter'),
  idempotencyKey: Joi.string().min(8).max(100), notes: text(1000),
  items: Joi.array().min(1).max(100).items(Joi.object({
    menuItemId: id.required(), name: text(150), quantity: Joi.number().integer().min(1).max(99).required(),
    variant: option.allow(null), addons: Joi.array().items(option).max(20).unique('name'),
    specialInstructions: text(500),
  })).required(),
});
function fields(input, allowed) {
  const bad = Object.keys(input || {}).find(key => !allowed.includes(key));
  if (bad) fail(422, 'Unsupported field: ' + bad);
  return input || {};
}
function searchLiteral(value) {
  const term = parse(Joi.string().max(100).required(), value);
  return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
module.exports = { searchLiteral, Joi, id, parse, order, fields };