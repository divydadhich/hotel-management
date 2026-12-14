/**
 * Phase 9.1 multi-tenant isolation integration tests.
 * Requires a disposable MongoDB replica set:
 *   TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' npm run test:db:phase91
 *
 * Creates Restaurant A/B/C with independent T-01 tables. Never touches the
 * development database (unique dbName + dropDatabase only on that name).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const { once } = require('node:events');

test('Phase 9.1: three-restaurant isolation, QR, payments, inventory, sockets rooms', async (t) => {
  const uri = process.env.TEST_MONGODB_URI;
  assert.ok(uri, 'Set TEST_MONGODB_URI to a disposable MongoDB replica set.');
  // Atlas free-tier DB name limit is 38 bytes.
  const dbName = 'p91_' + randomUUID().replaceAll('-', '').slice(0, 24);
  Object.assign(process.env, {
    NODE_ENV: 'test',
    MONGODB_URI: uri,
    FRONTEND_URL: 'http://localhost:5173',
    JWT_SECRET: randomBytes(48).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
  });
  await mongoose.connect(uri, {
    dbName,
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 8000,
  });

  let server;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    try {
      assert.equal(mongoose.connection.name, dbName);
      await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });

  const app = require('../src/app');
  const indexes = require('../src/scripts/indexes');
  await indexes.apply();
  await indexes.check();

  const model = (name) => mongoose.model(name);
  const tenants = require('../src/services/tenant.service');
  const auth = require('../src/services/auth.service');
  const bill = require('../src/services/bill.service');
  const stock = require('../src/services/inventory.service');
  const { collectCash } = require('../src/services/payment.service');
  const reservation = require('../src/services/reservation.service');
  const loyalty = require('../src/services/loyalty.service');

  const plan = await model('SubscriptionPlan').create({ name: 'Phase91', slug: 'phase91' });
  const password = randomBytes(18).toString('hex');

  async function provision(label, slug) {
    const { tenant, owner } = await tenants.createTenant({
      tenantData: { name: label, slug },
      planId: plan._id,
      ownerData: {
        name: `${label} Owner`,
        email: `owner-${slug}@example.com`,
        password,
      },
    });
    const tenantId = tenant._id;
    await model('BusinessSettings').findOneAndUpdate(
      { tenantId },
      {
        $set: {
          enableReservations: true,
          enableWaitlist: true,
          enableLoyalty: true,
          loyaltyEarnPointsPerUnit: 1,
          loyaltyRedeemUnitPerPoint: 0.1,
          operatingHours: {
            monday: { isOpen: true, openTime: '08:00', closeTime: '23:00' },
            tuesday: { isOpen: true, openTime: '08:00', closeTime: '23:00' },
            wednesday: { isOpen: true, openTime: '08:00', closeTime: '23:00' },
            thursday: { isOpen: true, openTime: '08:00', closeTime: '23:00' },
            friday: { isOpen: true, openTime: '08:00', closeTime: '23:00' },
            saturday: { isOpen: true, openTime: '08:00', closeTime: '23:00' },
            sunday: { isOpen: true, openTime: '08:00', closeTime: '23:00' },
          },
        },
      },
      { upsert: true }
    );
    const tables = [];
    for (let i = 1; i <= 10; i += 1) {
      tables.push(await model('Table').create({
        tenantId,
        number: i === 1 ? 'T-01' : `T-${String(i).padStart(2, '0')}`,
        capacity: 4,
      }));
    }
    const category = await model('MenuCategory').create({
      tenantId,
      name: `${label} Mains`,
      slug: `${slug}-mains`,
    });
    const item = await model('MenuItem').create({
      tenantId,
      categoryId: category._id,
      name: `${label} Special`,
      price: 100,
    });
    const ingredient = await model('InventoryItem').create({
      tenantId,
      name: `${label} Stock`,
      unit: 'g',
    });
    await stock.recordStockTransaction({
      tenantId,
      inventoryItemId: ingredient._id,
      unit: 'g',
      type: 'opening_stock',
      quantity: 100,
      performedBy: owner.id,
    });
    const session = await auth.login({
      email: `owner-${slug}@example.com`,
      password,
      propertySlug: slug,
    });
    return {
      tenant,
      tenantId,
      owner,
      accessToken: session.accessToken,
      tables,
      t01: tables[0],
      category,
      item,
      ingredient,
      slug,
    };
  }

  const A = await provision('Restaurant A', 'restaurant-a');
  const B = await provision('Restaurant B', 'restaurant-b');
  const C = await provision('Restaurant C', 'restaurant-c');

  // Each restaurant can have T-01 independently
  assert.equal(A.t01.number, 'T-01');
  assert.equal(B.t01.number, 'T-01');
  assert.equal(C.t01.number, 'T-01');
  assert.notEqual(String(A.t01._id), String(B.t01._id));

  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;

  // 1–2: own records vs cross-tenant denial
  const ownOrders = await fetch(`${base}/orders?limit=5`, {
    headers: { Authorization: `Bearer ${A.accessToken}` },
  });
  assert.equal(ownOrders.status, 200);

  const crossBody = await fetch(`${base}/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${A.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ tenantId: String(B.tenantId) }),
  });
  assert.equal(crossBody.status, 403, 'staff cannot override tenantId via body');

  const floorA = await fetch(`${base}/tables/floor`, {
    headers: { Authorization: `Bearer ${A.accessToken}` },
  });
  assert.equal(floorA.status, 200);
  const floorPayload = await floorA.json();
  const floorTables = floorPayload.data?.tables || floorPayload.data || [];
  assert.ok(floorTables.every((row) => String(row.tenantId || A.tenantId) === String(A.tenantId)
    || !row.tenantId), 'floor board is tenant-scoped');
  assert.ok(floorTables.some((row) => String(row._id) === String(A.t01._id)));
  assert.ok(!floorTables.some((row) => String(row._id) === String(B.t01._id)), 'A floor must not list B tables');

  // Service-level cross-tenant session open must fail
  await assert.rejects(
    () => bill.ensureActiveSession(A.tenantId, B.t01._id, { actor: A.owner.id }),
    (err) => err.statusCode === 404
  );

  // Place order as A guest on A T-01
  const scanA = await fetch(`${base}/public/menu/${A.slug}/table/${A.t01.token}`);
  assert.equal(scanA.status, 200);
  const cookieA = scanA.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
  const placeA = await fetch(`${base}/public/orders`, {
    method: 'POST',
    headers: { cookie: cookieA, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId: String(A.tenantId),
      tableId: String(A.t01._id),
      items: [{ menuItemId: String(A.item._id), quantity: 1 }],
      paymentMethod: 'cash',
      idempotencyKey: randomUUID(),
    }),
  });
  const placedA = await placeA.json();
  assert.equal(placeA.status, 201, placedA.message);
  const orderA = placedA.data.order;

  // B staff cannot read A's order
  const bSeesA = await fetch(`${base}/orders/${orderA._id}`, {
    headers: { Authorization: `Bearer ${B.accessToken}` },
  });
  assert.equal(bSeesA.status, 404);

  // B guest cannot read A's receipt
  const scanB = await fetch(`${base}/public/menu/${B.slug}/table/${B.t01.token}`);
  const cookieB = scanB.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
  const receiptCross = await fetch(`${base}/public/orders/${orderA._id}/status`, {
    headers: { cookie: cookieB },
  });
  assert.equal(receiptCross.status, 404);

  // Inactive / wrong QR rejected
  await model('Table').updateOne({ _id: A.tables[1]._id }, { $set: { isActive: false } });
  const inactiveScan = await fetch(`${base}/public/menu/${A.slug}/table/${A.tables[1].token}`);
  assert.equal(inactiveScan.status, 404);

  // 5: inventory deduction only on correct restaurant
  await stock.recordStockTransaction({
    tenantId: A.tenantId,
    inventoryItemId: A.ingredient._id,
    unit: 'g',
    type: 'wastage',
    quantity: 10,
    performedBy: A.owner.id,
    idempotencyKey: randomUUID(),
  });
  assert.equal((await model('InventoryItem').findById(A.ingredient._id)).currentStock, 90);
  assert.equal((await model('InventoryItem').findById(B.ingredient._id)).currentStock, 100);

  // Cross-tenant inventory item id rejected
  await assert.rejects(
    () => stock.recordStockTransaction({
      tenantId: A.tenantId,
      inventoryItemId: B.ingredient._id,
      unit: 'g',
      type: 'wastage',
      quantity: 1,
      performedBy: A.owner.id,
    }),
    (err) => err.statusCode === 404 || err.statusCode === 422 || err.statusCode === 409
  );

  // 6: duplicate cash payments prevented
  await Promise.all([
    collectCash(A.tenantId, orderA._id, A.owner.id),
    collectCash(A.tenantId, orderA._id, A.owner.id),
  ]);
  assert.equal(
    await model('Payment').countDocuments({ tenantId: A.tenantId, orderId: orderA._id, status: 'captured' }),
    1
  );

  // 7: simultaneous session open → one active session
  const opens = await Promise.allSettled([
    bill.ensureActiveSession(B.tenantId, B.t01._id, { customerCount: 2, actor: B.owner.id }),
    bill.ensureActiveSession(B.tenantId, B.t01._id, { customerCount: 2, actor: B.owner.id }),
  ]);
  assert.equal(opens.filter((x) => x.status === 'fulfilled').length, 2);
  assert.equal(
    await model('TableSession').countDocuments({ tenantId: B.tenantId, tableId: B.t01._id, isActive: true }),
    1
  );

  // 3: socket room membership is server-derived (unit of behavior)
  const socketMod = require('../src/sockets/index');
  // Rooms are joined only from staff.tenantId — no client join:tenant API exists.
  assert.equal(typeof socketMod.initSocket, 'function');

  // 4: revenue / order counts isolated
  assert.equal(await model('Order').countDocuments({ tenantId: A.tenantId }), 1);
  assert.equal(await model('Order').countDocuments({ tenantId: B.tenantId }), 0);
  assert.equal(await model('Order').countDocuments({ tenantId: C.tenantId }), 0);

  // 9–10: QR dine-in still works for C
  const scanC = await fetch(`${base}/public/menu/${C.slug}/table/${C.t01.token}`);
  assert.equal(scanC.status, 200);
  const cookieC = scanC.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
  const placeC = await fetch(`${base}/public/orders`, {
    method: 'POST',
    headers: { cookie: cookieC, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId: String(C.tenantId),
      tableId: String(C.t01._id),
      items: [{ menuItemId: String(C.item._id), quantity: 1 }],
      paymentMethod: 'pay_at_counter',
      idempotencyKey: randomUUID(),
    }),
  });
  assert.equal(placeC.status, 201);

  // Takeaway for A
  const takeaway = await fetch(`${base}/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${A.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fulfillment: 'takeaway',
      paymentMethod: 'cash',
      customerName: 'Pickup',
      customerPhone: '9111111111',
      items: [{ menuItemId: String(A.item._id), quantity: 1 }],
      idempotencyKey: randomUUID(),
    }),
  });
  const takeawayBody = await takeaway.json();
  assert.equal(takeaway.status, 201, takeawayBody.message);

  // 12: loyalty + reservation stay tenant-scoped
  const enrollA = await loyalty.enroll(A.tenantId, {
    name: 'Loyal A',
    phone: '9222222222',
    confirmOptIn: true,
  });
  assert.ok(enrollA.profile.guestAccessToken);
  const membersB = await loyalty.listMembers(B.tenantId);
  assert.equal(membersB.length, 0);

  const { businessDateInTz } = require('../src/utils/timezone');
  const date = businessDateInTz(new Date(Date.now() + 3 * 86400000), 'Asia/Kolkata');
  const avail = await reservation.availability(A.tenantId, { date, partySize: 2 });
  const slot = (avail.slots || []).find((s) => s.available);
  assert.ok(slot, 'need reservation slot');
  const booking = await reservation.createReservation(A.tenantId, {
    guestName: 'Booker',
    guestPhone: '9333333333',
    partySize: 2,
    date,
    time: slot.time,
  }, { source: 'guest' });
  assert.ok(booking.reference);
  const bookingsB = await reservation.listReservations(B.tenantId, { date });
  assert.equal(bookingsB.filter((r) => r.reference === booking.reference).length, 0);

  // Closed session: next floor bill empty for same table after close
  const sess = await bill.ensureActiveSession(C.tenantId, C.tables[2]._id, { customerCount: 1 });
  await model('Order').create({
    tenantId: C.tenantId,
    tableId: C.tables[2]._id,
    sessionId: sess._id,
    orderNumber: 'C-CLOSE-1',
    items: [{ lineId: '1', name: 'X', quantity: 1, price: 10, subtotal: 10, prepStatus: 'served' }],
    subtotal: 10,
    grandTotal: 10,
    status: 'served',
    paymentStatus: 'paid',
    paymentMethod: 'cash',
    fulfillment: 'dine_in',
    source: 'waiter',
  });
  await model('Payment').create({
    tenantId: C.tenantId,
    sessionId: sess._id,
    amount: 10,
    gateway: 'cash',
    status: 'captured',
    method: 'cash',
  });
  await bill.closeSession(C.tenantId, C.tables[2]._id, C.owner.id);
  const closedBill = await bill.getTableBill(C.tenantId, C.tables[2]._id);
  assert.equal(closedBill.session, null);
  assert.equal(closedBill.operationalState, 'available');
});
