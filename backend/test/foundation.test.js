const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, createHmac } = require('node:crypto');
const { once } = require('node:events');
const secret = () => randomBytes(48).toString('hex');
Object.assign(process.env, { NODE_ENV: 'test', FRONTEND_URL: 'http://localhost:5173',
  MONGODB_URI: 'mongodb://127.0.0.1/unused', JWT_SECRET: secret(), JWT_REFRESH_SECRET: secret(),
  RAZORPAY_WEBHOOK_SECRET: secret() });
const app = require('../src/app');
const { readConfig } = require('../src/config/env');
const { can } = require('../src/constants/permissions');
const { parse, order, searchLiteral } = require('../src/validation/request');
const { priceLine } = require('../src/services/order.service');
const { movement } = require('../src/services/inventory.service');
const { validSignature, verifyCapture } = require('../src/services/payment.service');
const guest = require('../src/services/guest.service');
let server, base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port + '/api/v1';
});
after(() => new Promise(resolve => server.close(resolve)));

test('configuration requires separate signing keys', () => {
  assert.throws(() => readConfig({ ...process.env, JWT_REFRESH_SECRET: process.env.JWT_SECRET }));
});
test('cash collection and kitchen permissions follow the staff role', () => {
  assert.ok(can({ role: 'cashier' }, 'cash.collect'));
  assert.equal(can({ role: 'chef' }, 'cash.collect'), false);
  assert.equal(can({ role: 'super_admin' }, 'orders.read'), false);
});
test('order quantities and search input use their declared formats', () => {
  const id = 'a'.repeat(24);
  const line = { menuItemId: id, quantity: 2 };
  assert.equal(parse(order, { tableId: id, items: [line] }).paymentMethod, 'pay_at_counter');
  assert.throws(() => parse(order, { tableId: id, items: [{ ...line, quantity: 0 }] }));
  assert.ok(new RegExp(searchLiteral('tea [hot]')).test('tea [hot]'));
});
test('line totals use the menu snapshot, variant and mandatory modifiers', () => {
  const dish = { name: 'Coffee', price: 85, isAvailable: true, variants: [{ name: 'Large', price: 95.65 }],
    addons: [{ name: 'Oat', price: 5.15, isRequired: true }] };
  const line = { variant: { name: 'Large' }, addons: [{ name: 'Oat' }], quantity: 3 };
  assert.equal(priceLine(line, dish).subtotal, 302.40);
  assert.throws(() => priceLine({ ...line, addons: [] }, dish));
  assert.equal(priceLine({ quantity: 1 }, { ...dish, addons: [], discountedPrice: 0 }).subtotal, 0);
});
test('stock movements retain fractional units and reject shortages', () => {
  assert.equal(movement(1, 'sale_deduction', 0.125).after, 0.875);
  assert.throws(() => movement(1, 'wastage', 2), { statusCode: 409 });
});
test('signatures bind to original bytes and captures bind to stored order terms', () => {
  const data = Buffer.from('{"event":"payment.authorized"}');
  const sig = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(data).digest('hex');
  assert.ok(validSignature(process.env.RAZORPAY_WEBHOOK_SECRET, data, sig));
  assert.equal(validSignature(process.env.RAZORPAY_WEBHOOK_SECRET, Buffer.concat([data, Buffer.from(' ')]), sig), false);
  const attempt = { gatewayOrderId: 'order_test', amount: 85.5, currency: 'INR' };
  const capture = { order_id: 'order_test', id: 'pay_test', status: 'captured', amount: 8550, currency: 'INR' };
  verifyCapture(capture, attempt);
  for (const change of [{ amount: 1 }, { currency: 'USD' }, { status: 'authorized' }]) {
    assert.throws(() => verifyCapture({ ...capture, ...change }, attempt), { statusCode: 409 });
  }
});
test('guest receipt projection excludes private identifiers and contact information', () => {
  const receipt = guest.guestView({ orderNumber: 'N', guestId: 'session', customerPhone: 'private' });
  assert.equal(receipt.orderNumber, 'N');
  assert.ok(!('guestId' in receipt) && !('customerPhone' in receipt));
});
test('health, readiness and API contract reflect the running HTTP server', async () => {
  assert.equal((await fetch(base + '/health')).status, 200);
  assert.equal((await fetch(base + '/ready')).status, 503);
  const doc = await (await fetch(base + '/openapi.json')).json();
  assert.equal(doc.openapi, '3.1.0');
  assert.ok(doc.paths['/inventory/items'].post);
});
test('staff resource collections require a staff session', async () => {
  for (const path of ['/orders','/inventory/items','/recipes','/tenants/me','/super/stats']) {
    assert.equal((await fetch(base + path)).status, 401, path);
  }
});
test('table scan and receipt are required for guest mutations', async () => {
  for (const [path, body] of [['/public/orders', {}], ['/payments/create-order', { orderId: 'a'.repeat(24) }]]) {
    const response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) });
    assert.equal(response.status, 403);
  }
});
test('webhook route receives the original body before the JSON parser', async () => {
  const raw = '{ "event" : "payment.authorized" }';
  const signature = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(raw).digest('hex');
  const response = await fetch(base + '/payments/webhook', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': signature }, body: raw });
  assert.equal(response.status, 200);
});