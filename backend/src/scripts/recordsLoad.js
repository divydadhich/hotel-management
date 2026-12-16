// Explicit local-only test. Never use the application's own database.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const db = require('mongoose');
const uri = process.env.TEST_MONGODB_URI || '';
const dbName = 'local_bench_' + randomUUID().replaceAll('-', '');
async function run() {
  assert.match(uri, /^mongodb:\/\/(?:localhost|127\.0\.0\.1):\d+\/(?:\?replicaSet=[\w-]+)?$/);
  await db.connect(uri, { dbName, autoCreate: false, autoIndex: false });
  const Tenant = require('../models/Tenant.model'),
    Table = require('../models/Table.model'),
    Order = require('../models/Order.model');
  await require('./indexes').apply();
  const tenants = Array.from({ length: 150 }, (_, i) => ({
    _id: new db.Types.ObjectId(),
    name: 'Sample ' + i,
    slug: 'sample-' + i,
    isActive: true,
    createdAt: new Date(),
  }));
  await Tenant.collection.insertMany(tenants);
  const seed = performance.now();
  for (const { _id: tenantId } of tenants) {
    const tables = Array.from({ length: 20 }, (_, i) => ({
      _id: new db.Types.ObjectId(),
      tenantId,
      number: 'T' + i,
      token: randomUUID(),
      isActive: true,
    }));
    await Table.collection.insertMany(tables);
    await Order.collection.insertMany(
      Array.from({ length: 100 }, (_, i) => ({
        tenantId,
        orderNumber: 'ORD-' + i,
        tableId: tables[i % 20]._id,
        status: 'completed',
        createdAt: new Date(Date.now() - i * 60000),
        grandTotal: 100,
        items: [{ name: 'Sample', quantity: 1, price: 100 }],
      })),
    );
  }
  const start = performance.now();
  const read = (tenantId) =>
    Order.find({ tenantId }).sort({ createdAt: -1 }).limit(20).select('tenantId orderNumber').lean();
  const durations = [];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: 20 }, async () => {
      while (cursor < 1500) {
        const id = tenants[cursor++ % 150]._id;
        const then = performance.now();
        const rows = await read(id);
        durations.push(performance.now() - then);
        assert.equal(rows.length, 20);
        assert.ok(rows.every((row) => id.equals(row.tenantId)));
      }
    }),
  );
  const elapsed = performance.now() - start;
  durations.sort((a, b) => a - b);
  const { executionStats: s } = await read(tenants[0]._id).explain('executionStats');
  assert.ok(s.totalDocsExamined <= 20);
  console.log(
    JSON.stringify({
      tenants: 150,
      tables: 3000,
      orders: 15000,
      seedMs: Math.round(start - seed),
      readers: 20,
      reads: durations.length,
      p95ms: durations[1424],
      p99ms: durations[1484],
      readsPerSec: Math.round(1500000 / elapsed),
      docsExamined: s.totalDocsExamined,
    }),
  );
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (db.connection.name === dbName && db.connection.readyState === 1) await db.connection.dropDatabase();
    } finally {
      await db.disconnect();
    }
  });



