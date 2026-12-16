const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const dbName = 'reports_' + randomUUID().slice(0, 12);
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'records-'));
Object.assign(process.env, {
  JWT_SECRET: randomUUID(),
  JWT_REFRESH_SECRET: randomUUID(),
  MONGODB_URI: process.env.TEST_MONGODB_URI,
  REDIS_URL: '',
  ARCHIVE_DIR: dir,
  REPORT_MAIL: 'preview',
  FRONTEND_URL: 'http://localhost:5173',
  NODE_ENV: 'test',
  REPORT_START: '2026-01-01',
  CLEANUP_ENABLED: 'false',
  ARCHIVE_BUCKET: '',
});
const clock = require('../src/utils/clock');
const jobs = require('../src/reporting/jobs');
const Report = require('../src/models/ReportArchive.model');
const Email = require('../src/models/EmailDelivery.model');
const Cleanup = require('../src/models/CleanupJob.model');
const Ticket = require('../src/models/Notification.model');
const { processYear } = require('../src/reporting/cleanup');
const { apply, check } = require('../src/scripts/indexes');
const model = mongoose.model.bind(mongoose);
test('Archive, isolation, annual cleanup and storage', async (t) => {
  assert.match(process.env.TEST_MONGODB_URI || '', /^mongodb:\/\/(127\.0\.0\.1|localhost):/);
  await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, autoIndex: false, autoCreate: false });
  t.after(async () => {
    clock.resetClock();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    if (!process.env.KEEP_TEST_EXPORT) fs.rmSync(dir, { recursive: true, force: true });
    else console.log(dir);
  });
  await model('Table').collection.createIndex({ tenantId: 1, number: 1 }, { unique: true });
  await apply();
  await check();
  await model('Table').collection.dropIndex('unique_active_table');
  await model('Table').collection.createIndex(
    { tenantId: 1, number: 1 },
    { unique: true, partialFilterExpression: { isActive: true } },
  );
  await apply();
  await check();
  const date = new Date('2026-01-05');
  const a = await model('Tenant').create({ name: 'Palace', slug: 'palace', createdAt: date });
  const b = await model('Tenant').create({ name: 'Garden', slug: 'garden', createdAt: date });
  const scope = { tenantId: a._id };
  const owner = await model('User').create({
    ...scope,
    name: 'Owner',
    role: 'owner',
    passwordHash: 'fake',
    email: 'owner@example.invalid',
  });
  const item = await model('Table').create({ ...scope, number: 'T-01' });
  const other = await model('Table').create({ tenantId: b._id, number: 'T-01' });
  const lifecycle = require('../src/services/tableLifecycle.service');
  await assert.rejects(lifecycle.removeOrArchive(a._id, other._id, { confirmPermanent: true }));
  await assert.rejects(lifecycle.removeOrArchive(a._id, item._id));
  await model('TableSession').create({ ...scope, tableId: item._id, isActive: false, openedAt: date });
  await lifecycle.removeOrArchive(a._id, item._id, { actor: owner._id });
  const replacement = await model('Table').create({ ...scope, number: 'T-01' });
  await assert.rejects(lifecycle.restore(a._id, item._id));
  await lifecycle.removeOrArchive(a._id, replacement._id, { confirmPermanent: true });
  await lifecycle.restore(a._id, item._id);
  await model('Order').collection.insertMany([
    {
      ...scope,
      orderNumber: 'ORD-1',
      status: 'completed',
      grandTotal: 154,
      taxAmount: 14,
      subtotal: 140,
      tableId: item._id,
      createdAt: date,
      items: [{ name: 'Tea', quantity: 1, price: 140, subtotal: 140 }],
      customerPhone: 'secret-number',
    },
    { tenantId: b._id, orderNumber: 'OTHER', createdAt: date },
  ]);
  for (const p of [
    { gateway: 'cash', amount: 100, status: 'refunded' },
    { gateway: 'cash', amount: 100, status: 'refunded', metadata: { type: 'cash_refund' } },
    { gateway: 'upi_counter', amount: 54, status: 'captured' },
  ])
    await model('Payment').create({ ...scope, ...p, createdAt: date });
  await Ticket.create({
    ...scope,
    type: 'temporary',
    isRead: true,
    title: 'Alert',
    message: 'temporary',
    createdAt: date,
  });
  clock.setNow('2027-01-01T03:00Z');
  await jobs.calendar(a);
  await jobs.calendar(a);
  assert.equal(await Report.countDocuments(scope), 5);
  const r = await Report.findOne({ ...scope, quarter: 'annual' });
  await Promise.all([jobs.buildReport(r.id), jobs.buildReport(r.id)]);
  const report = await Report.findById(r.id);
  assert.equal(report.recordCounts.Order, 1);
  assert.equal(report.financialTotals.netReceipts, 54);
  const contents = fs.readFileSync(
    path.join(dir, report.volumes.find((v) => v.fileName === 'Order.json').storageKey),
    'utf8',
  );
  assert.doesNotMatch(contents, /secret-number|OTHER/);
  assert.equal(JSON.parse(contents)[0].orderNumber, 'ORD-1');
  const mail = await Email.findOne({ archiveId: r._id });
  await jobs.deliver(mail.id);
  assert.equal((await Email.findById(mail.id)).payload.preview, true);
  assert.equal(await Email.countDocuments({ archiveId: r._id }), 1);
  const c = await Cleanup.findOne({ ...scope, reportingYear: 2026 });
  const app = require('../src/app');
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/api/v1/records/';
  const login = async (user) => {
    const { accessToken } = await require('../src/services/session.service').start(user);
    return (route) => fetch(url + route, { headers: { Authorization: 'Bearer ' + accessToken } });
  };
  const own = await login(owner);
  const foreign = await login(
    await model('User').create({
      tenantId: b._id,
      name: 'Other',
      role: 'owner',
      passwordHash: 'fake',
      email: 'other@example.invalid',
    }),
  );
  const download = 'download/' + report.id + '/0';
  const list = await own('mine/reports');
  assert.equal(list.status, 200, await list.text());
  const pdf = await own(download);
  assert.equal(pdf.status, 200);
  assert.match(
    Buffer.from(await pdf.arrayBuffer())
      .subarray(0, 4)
      .toString(),
    /^%PDF/,
  );
  assert.ok([403, 404].includes((await foreign(download)).status));
  assert.equal((await own('overview?year=2026')).status, 403);
  const copy = path.join(dir, report.volumes[1].storageKey);
  const original = fs.readFileSync(copy);
  fs.appendFileSync(copy, 'damaged');
  await assert.rejects(processYear(c.id, true), /checksum/);
  fs.writeFileSync(copy, original);
  const preview = await processYear(c.id, true);
  assert.equal(preview.result.eligibleCounts.notifications, 1);
  assert.equal(await Ticket.countDocuments(scope), 1);
  process.env.BACKUP_DIR = path.join(dir, 'backup');
  process.env.BACKUP_KEY = require('node:crypto').randomBytes(32).toString('base64');
  const backup = require('../src/reporting/backup');
  const snapshotId = await backup.snapshot();
  const restored = await backup.rehearse(snapshotId, String(a._id));
  assert.equal(restored.results.orders.existing, 1);
  assert.match(restored.dbName, /^restore_[a-f0-9]{20}$/);
  await mongoose.connection.getClient().db(restored.dbName).dropDatabase();
  const metrics = require('../src/reporting/metrics');
  await metrics.capture();
  assert.equal((await metrics.overview(2026)).rows.length, 2);
  clock.setNow('2027-02-02');
  Object.assign(process.env, { CLEANUP_ENABLED: 'true', CLEANUP_DRY_RUN: 'false' });
  await assert.rejects(processYear(c.id), /evidence/);
  assert.equal(await Ticket.countDocuments(scope), 1);
  for (const day of jobs.reminders)
    await Email.create({
      ...scope,
      to: owner.email,
      subject: 'test',
      kind: 'deletion_warning',
      status: 'delivered',
      idempotencyKey: '2026-' + day,
    });
  await Email.updateOne(
    { _id: mail._id },
    { $set: { status: 'delivered', deliveredAt: new Date('2027-01-01') } },
  );
  await Cleanup.updateOne({ _id: c._id }, { $set: { status: 'scheduled', holdReason: null } });
  await processYear(c.id);
  assert.equal(await Ticket.countDocuments(scope), 0);
  assert.equal(await model('Payment').countDocuments(scope), 3);
  process.env.EXPIRE_REPORT_COPIES = 'true';
  await require('../src/reporting/cleanup').expireCopies();
  assert.equal((await Report.findById(r.id)).retentionStatus, 'deleted');
  assert.equal((await own(download)).status, 404);
  assert.equal(await model('Order').countDocuments(scope), 1);
});



