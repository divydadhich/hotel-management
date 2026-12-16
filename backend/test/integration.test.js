const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const { once } = require('node:events');

test('replica-set integration: onboarding, sessions, QR orders, settlement and stock', async t => {
  const uri = process.env.TEST_MONGODB_URI;
  assert.ok(uri, 'Set TEST_MONGODB_URI to a disposable MongoDB replica set.');
  // Atlas DB names are limited to 38 bytes.
  const dbName = 'p2_' + randomUUID().replaceAll('-', '').slice(0, 24);
  Object.assign(process.env, { NODE_ENV: 'test', MONGODB_URI: uri, FRONTEND_URL: 'http://localhost:5173',
    JWT_SECRET: randomBytes(48).toString('hex'), JWT_REFRESH_SECRET: randomBytes(48).toString('hex') });
  await mongoose.connect(uri, { dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      assert.equal(mongoose.connection.name, dbName);
      await mongoose.connection.dropDatabase();
    } finally { await mongoose.disconnect(); }
  });
  const app = require('../src/app');
  const indexes = require('../src/scripts/indexes');
  const Table = mongoose.model('Table');
  await Table.createCollection();
  const legacyTenantId = new mongoose.Types.ObjectId();
  await Table.collection.insertMany([
    { tenantId: legacyTenantId, number: 'legacy-active' },
    { tenantId: legacyTenantId, number: 'legacy-archived', archivedAt: new Date() },
    { tenantId: legacyTenantId, number: 'explicitly-inactive', isActive: false },
  ]);
  await Table.collection.createIndex({ tenantId: 1, number: 1 }, { unique: true });
  await indexes.apply();
  await indexes.apply();
  await indexes.check();
  const indexPlan = await indexes.plan();
  assert.deepEqual(indexPlan.missing, []);
  assert.deepEqual(indexPlan.old, []);
  const migratedTables = await Table.collection.find({ tenantId: legacyTenantId }).toArray();
  assert.equal(migratedTables.find(table => table.number === 'legacy-active').isActive, true);
  assert.equal(migratedTables.find(table => table.number === 'legacy-archived').isActive, false);
  assert.equal(migratedTables.find(table => table.number === 'explicitly-inactive').isActive, false);
  const tableNumberIndex = (await Table.collection.indexes()).find(index =>
    index.key.tenantId === 1 && index.key.number === 1);
  assert.equal(tableNumberIndex.unique, true);
  assert.deepEqual(tableNumberIndex.partialFilterExpression, { isActive: true });
  const model = name => mongoose.model(name);
  const plan = await model('SubscriptionPlan').create({ name: 'Integration', slug: 'integration' });
  const password = randomBytes(18).toString('hex');
  const input = { tenantData: { name: 'Integration', slug: 'integration' }, planId: plan._id,
    ownerData: { name: 'Test owner', email: 'owner@example.com', password } };
  const tenants = require('../src/services/tenant.service');
  const { tenant, owner } = await tenants.createTenant(input);
  const again = await tenants.createTenant(input);
  assert.equal(String(tenant._id), String(again.tenant._id));
  await assert.rejects(tenants.createTenant({ ...input, tenantData: { name: 'Rollback', slug: 'rollback' },
    ownerData: { ...input.ownerData, password: 'short' } }));
  assert.equal(await model('Tenant').countDocuments({ slug: 'rollback' }), 0);

  const auth = require('../src/services/auth.service');
  const sessions = require('../src/services/session.service');
  const signed = await auth.login({ email: input.ownerData.email, password, propertySlug: tenant.slug });
  const refreshed = await sessions.rotate(signed.refreshToken);
  await assert.rejects(sessions.rotate(signed.refreshToken), { statusCode: 401 });
  assert.equal((await sessions.principal(refreshed.accessToken)).role, 'owner');

  const tenantId = tenant._id;
  const table = await model('Table').create({ tenantId, number: '1' });
  const category = await model('MenuCategory').create({ tenantId, name: 'Beverages', slug: 'beverages' });
  const item = await model('MenuItem').create({ tenantId, categoryId: category._id, name: 'Tea', price: 50.25 });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  const scan = await fetch(base + '/public/menu/integration/table/' + table.token);
  assert.equal(scan.status, 200);
  const cookie = scan.headers.getSetCookie().map(x => x.split(';')[0]).join('; ');
  const payload = { tenantId: String(tenantId), tableId: String(table._id), items: [{ menuItemId: String(item._id), quantity: 2 }],
    paymentMethod: 'cash', idempotencyKey: randomUUID() };
  const place = async () => {
    const response = await fetch(base + '/public/orders', { method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const result = await response.json();
    assert.equal(response.status, 201, result.message);
    return result.data.order;
  };
  const [first, replay] = await Promise.all([place(), place()]);
  assert.equal(first._id, replay._id);
  assert.equal(first.grandTotal, 100.50);
  assert.equal((await fetch(base + '/public/orders/' + first._id + '/status', { headers: { cookie } })).status, 200);
  const otherScan = await fetch(base + '/public/menu/integration/table/' + table.token);
  const otherCookie = otherScan.headers.getSetCookie().map(x => x.split(';')[0]).join('; ');
  assert.equal((await fetch(base + '/public/orders/' + first._id + '/status', { headers: { cookie: otherCookie } })).status, 404);
  const second = await tenants.createTenant({ ...input, tenantData: { name: 'Second property', slug: 'second-property' } });
  const otherOwner = await auth.login({ email: input.ownerData.email, password, propertySlug: 'second-property' });
  assert.notEqual(String(second.tenant._id), String(tenantId));
  const outside = await fetch(base + '/orders/' + first._id, { headers: { Authorization: 'Bearer ' + otherOwner.accessToken } });
  assert.equal(outside.status, 404);
  const { collectCash } = require('../src/services/payment.service');
  await Promise.all([collectCash(tenantId, first._id, owner.id), collectCash(tenantId, first._id, owner.id)]);
  assert.equal(await model('Payment').countDocuments({ orderId: first._id, status: 'captured' }), 1);
  const stock = require('../src/services/inventory.service');
  const ingredient = await model('InventoryItem').create({ tenantId, name: 'Tea leaves', unit: 'g' });
  const entry = { tenantId, inventoryItemId: ingredient._id, unit: 'g', performedBy: owner.id };
  await stock.recordStockTransaction({ ...entry, type: 'opening_stock', quantity: 10 });
  const attempts = await Promise.allSettled([1, 2].map(() =>
    stock.recordStockTransaction({ ...entry, type: 'wastage', quantity: 6 })));
  assert.equal(attempts.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal((await model('InventoryItem').findById(ingredient._id)).currentStock, 4);
  await sessions.revoke(owner.id, (await sessions.principal(refreshed.accessToken)).sid);
  await assert.rejects(sessions.principal(refreshed.accessToken), { statusCode: 401 });
});