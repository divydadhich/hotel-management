const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');

const secret = () => randomBytes(48).toString('hex');
Object.assign(process.env, {
  NODE_ENV: 'test',
  FRONTEND_URL: 'http://localhost:5173',
  MONGODB_URI: 'mongodb://127.0.0.1/unused',
  JWT_SECRET: secret(),
  JWT_REFRESH_SECRET: secret(),
});

const InventoryItem = require('../src/models/InventoryItem.model');
const InventoryCategory = require('../src/models/InventoryCategory.model');
const Supplier = require('../src/models/Supplier.model');
const MenuItem = require('../src/models/MenuItem.model');
const Recipe = require('../src/models/Recipe.model');
const Customer = require('../src/models/Customer.model');
const LoyaltyLedger = require('../src/models/LoyaltyLedger.model');
const BusinessSettings = require('../src/models/BusinessSettings.model');
const Reservation = require('../src/models/Reservation.model');
const WaitlistEntry = require('../src/models/WaitlistEntry.model');
const Table = require('../src/models/Table.model');
const ReportArchive = require('../src/models/ReportArchive.model');
const CleanupJob = require('../src/models/CleanupJob.model');
const AuditLog = require('../src/models/AuditLog.model');

const inventoryController = require('../src/controllers/inventory.controller');
const recipeController = require('../src/controllers/recipe.controller');
const loyaltyService = require('../src/services/loyalty.service');
const reservationService = require('../src/services/reservation.service');
const auditQuery = require('../src/services/auditQuery.service');
const recordsRouter = require('../src/routes/v1/records.routes');
const menuCache = require('../src/lib/menuCache');
const socketsIndex = require('../src/sockets/index');
const { emitNewOrder } = require('../src/sockets/orderSocket');
const { resolveTenant } = require('../src/middleware/tenantIsolation.middleware');
const { ROLES } = require('../src/constants/roles');

const TA = '507f1f77bcf86cd7994390a1';
const TB = '507f1f77bcf86cd7994390b2';
const TC = '507f1f77bcf86cd7994390c3';

function mockReq(overrides = {}) {
  const headers = Object.fromEntries(
    Object.entries(overrides.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    headers,
    cookies: overrides.cookies || {},
    body: overrides.body || {},
    query: overrides.query || {},
    params: overrides.params || {},
    user: overrides.user,
    tenantId: overrides.tenantId,
    get(name) { return headers[name.toLowerCase()]; },
  };
}

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(p) { this.body = p; return this; },
    set() { return this; },
  };
}

function runHandler(fn, req, res) {
  return new Promise((resolve) => {
    let done = false;
    const next = (err) => { if (!done) { done = true; resolve({ nextCalled: !err, err }); } };
    const origJson = res.json.bind(res);
    res.json = (p) => { origJson(p); if (!done) { done = true; resolve({ nextCalled: false, err: null }); } return res; };
    Promise.resolve(fn(req, res, next)).catch((err) => { if (!done) { done = true; resolve({ nextCalled: false, err }); } });
  });
}

function queryChain(rows) {
  const chain = {
    sort() { return this; },
    skip() { return this; },
    limit() { return this; },
    select() { return this; },
    populate() { return this; },
    lean: async () => rows,
    then(resolve, reject) { return Promise.resolve(rows).then(resolve, reject); },
  };
  return chain;
}

describe('Phase 10.3B Extended Multi-Tenant Data Isolation', () => {
  const orig = {
    transaction: mongoose.connection.transaction,
    invFind: InventoryItem.find,
    invCount: InventoryItem.countDocuments,
    invFindOne: InventoryItem.findOne,
    supFind: Supplier.find,
    supExists: Supplier.exists,
    catExists: InventoryCategory.exists,
    menuFindOneAndUpdate: MenuItem.findOneAndUpdate,
    recFind: Recipe.find,
    recCount: Recipe.countDocuments,
    custFindOne: Customer.findOne,
    custFind: Customer.find,
    ledgerFind: LoyaltyLedger.find,
    bsFindOne: BusinessSettings.findOne,
    resFind: Reservation.find,
    waitFind: WaitlistEntry.find,
    tableFind: Table.find,
    repFind: ReportArchive.find,
    repCount: ReportArchive.countDocuments,
    repFindOne: ReportArchive.findOne,
    cleanupFind: CleanupJob.find,
    auditFind: AuditLog.find,
    auditCount: AuditLog.countDocuments,
  };

  beforeEach(() => {
    mongoose.connection.transaction = async (work) => work();
  });

  afterEach(() => {
    mongoose.connection.transaction = orig.transaction;
    InventoryItem.find = orig.invFind;
    InventoryItem.countDocuments = orig.invCount;
    InventoryItem.findOne = orig.invFindOne;
    Supplier.find = orig.supFind;
    Supplier.exists = orig.supExists;
    InventoryCategory.exists = orig.catExists;
    MenuItem.findOneAndUpdate = orig.menuFindOneAndUpdate;
    Recipe.find = orig.recFind;
    Recipe.countDocuments = orig.recCount;
    Customer.findOne = orig.custFindOne;
    Customer.find = orig.custFind;
    LoyaltyLedger.find = orig.ledgerFind;
    BusinessSettings.findOne = orig.bsFindOne;
    Reservation.find = orig.resFind;
    WaitlistEntry.find = orig.waitFind;
    Table.find = orig.tableFind;
    ReportArchive.find = orig.repFind;
    ReportArchive.countDocuments = orig.repCount;
    ReportArchive.findOne = orig.repFindOne;
    CleanupJob.find = orig.cleanupFind;
    AuditLog.find = orig.auditFind;
    AuditLog.countDocuments = orig.auditCount;
  });

  it('1. inventory records remain independent across restaurants A, B, C', async () => {
    const items = [
      { _id: 'i1', tenantId: TA, name: 'Milk', unit: 'l', currentStock: 10, isActive: true },
      { _id: 'i2', tenantId: TB, name: 'Milk', unit: 'l', currentStock: 25, isActive: true },
      { _id: 'i3', tenantId: TC, name: 'Milk', unit: 'l', currentStock: 40, isActive: true },
    ];
    InventoryItem.find = (q) => queryChain(items.filter((x) => String(x.tenantId) === String(q.tenantId)));
    InventoryItem.countDocuments = async (q) => items.filter((x) => String(x.tenantId) === String(q.tenantId)).length;

    for (const [tid, stock] of [[TA, 10], [TB, 25], [TC, 40]]) {
      const req = mockReq({ tenantId: tid, query: {} });
      const res = mockRes();
      await runHandler(inventoryController.getItems, req, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.data.length, 1);
      assert.equal(res.body.data[0].currentStock, stock);
    }
  });

  it('2. supplier records remain independent across restaurants', async () => {
    const suppliers = [
      { _id: 's1', tenantId: TA, name: 'Fresh Dairy', isActive: true },
      { _id: 's2', tenantId: TB, name: 'Fresh Dairy', isActive: true },
    ];
    Supplier.find = (q) => queryChain(suppliers.filter((s) => String(s.tenantId) === String(q.tenantId)));

    const reqA = mockReq({ tenantId: TA });
    const resA = mockRes();
    await runHandler(inventoryController.getSuppliers, reqA, resA);
    assert.equal(resA.body.data.length, 1);
    assert.equal(resA.body.data[0]._id, 's1');
  });

  it('3. recipe references reject cross-tenant inventory ingredients', async () => {
    MenuItem.findOneAndUpdate = async (q) => (q.tenantId === TA ? { _id: q._id, tenantId: TA } : null);
    InventoryItem.findOne = async (q) => (q.tenantId === TA ? { _id: q._id, tenantId: TA, unit: 'g' } : null);

    // Tenant A tries to link Tenant B's ingredient id -> 422
    const req = mockReq({
      tenantId: TA,
      body: { menuItemId: 'm1', ingredients: [{ inventoryItemId: 'inv-from-B', quantity: 100, unit: 'g' }] },
    });
    // Override InventoryItem.findOne to return null because tenantId doesn't match TA
    InventoryItem.findOne = async () => null;
    const res = mockRes();
    const { err } = await runHandler(recipeController.upsertRecipe, req, res);
    assert.equal(err.statusCode, 422);
  });

  it('4, 5 & 6. identical customer mobile numbers maintain independent loyalty balances and visit histories across A, B, C', async () => {
    const customers = [
      { _id: 'cA', tenantId: TA, phone: '9876543210', name: 'Asha', pointsBalance: 100, visitCount: 2, totalSpent: 500, loyaltyOptIn: true, guestAccessToken: 'tok-A' },
      { _id: 'cB', tenantId: TB, phone: '9876543210', name: 'Asha', pointsBalance: 250, visitCount: 5, totalSpent: 800, loyaltyOptIn: true, guestAccessToken: 'tok-B' },
      { _id: 'cC', tenantId: TC, phone: '9876543210', name: 'Asha', pointsBalance: 50, visitCount: 1, totalSpent: 1200, loyaltyOptIn: true, guestAccessToken: 'tok-C' },
    ];
    const ledgers = [
      { _id: 'lA', tenantId: TA, customerId: 'cA', type: 'earn', points: 100 },
      { _id: 'lB', tenantId: TB, customerId: 'cB', type: 'earn', points: 250 },
      { _id: 'lC', tenantId: TC, customerId: 'cC', type: 'earn', points: 50 },
    ];

    BusinessSettings.findOne = async (q) => ({ tenantId: q.tenantId, enableLoyalty: true });
    Customer.findOne = (q) => queryChain(customers.find((c) => String(c.tenantId) === String(q.tenantId) && c.phone === q.phone && c.guestAccessToken === q.guestAccessToken) || null);
    LoyaltyLedger.find = (q) => queryChain(ledgers.filter((l) => String(l.tenantId) === String(q.tenantId) && l.customerId === q.customerId));

    const profA = await loyaltyService.guestLookup(TA, { phone: '9876543210', guestAccessToken: 'tok-A' });
    const profB = await loyaltyService.guestLookup(TB, { phone: '9876543210', guestAccessToken: 'tok-B' });
    const profC = await loyaltyService.guestLookup(TC, { phone: '9876543210', guestAccessToken: 'tok-C' });

    assert.equal(profA.profile.pointsBalance, 100);
    assert.equal(profB.profile.pointsBalance, 250);
    assert.equal(profC.profile.pointsBalance, 50);
    assert.equal(profA.recent[0].id, 'lA');

    // Phone alone or wrong tenant token is rejected (404)
    await assert.rejects(
      () => loyaltyService.guestLookup(TA, { phone: '9876543210', guestAccessToken: 'tok-B' }),
      { statusCode: 404 }
    );
  });

  it('7. identical table numbers and reservation times operate independently across restaurants', async () => {
    const start = new Date('2026-12-20T14:30:00.000Z'); // 8:00 PM IST
    const end = new Date('2026-12-20T16:00:00.000Z');
    const reservations = [
      { _id: 'rA', tenantId: TA, tableId: 'tA1', status: 'confirmed', startsAt: start, endsAt: end },
    ];
    const tablesA = [{ _id: 'tA1', tenantId: TA, number: 'T-01', capacity: 4, isActive: true }];
    const tablesB = [{ _id: 'tB1', tenantId: TB, number: 'T-01', capacity: 4, isActive: true }];
    Reservation.find = (q) => ({
      lean: async () => reservations.filter((r) => String(r.tenantId) === String(q.tenantId)),
    });

    const freeA = await reservationService.freeTablesForWindow(TA, tablesA, 2, start, end);
    const freeB = await reservationService.freeTablesForWindow(TB, tablesB, 2, start, end);
    assert.equal(freeA.length, 0);
    assert.equal(freeB.length, 1);
    assert.equal(freeB[0].number, 'T-01');
  });

  it('8. waitlist entries remain independent across restaurants', async () => {
    const entries = [
      { _id: 'wA', tenantId: TA, guestName: 'Party A', status: 'waiting' },
      { _id: 'wB', tenantId: TB, guestName: 'Party B', status: 'waiting' },
    ];
    WaitlistEntry.find = (q) => queryChain(entries.filter((e) => String(e.tenantId) === String(q.tenantId)));

    const listA = await reservationService.listWaitlist(TA, { status: 'waiting' });
    const listB = await reservationService.listWaitlist(TB, { status: 'waiting' });
    assert.equal(listA.length, 1);
    assert.equal(listA[0].guestName, 'Party A');
    assert.equal(listB.length, 1);
    assert.equal(listB[0].guestName, 'Party B');
  });

  it('9 & 10. restaurant reports and archive downloads enforce tenant authorization', async () => {
    const reports = [
      { _id: '507f1f77bcf86cd7994395a1', tenantId: TA, reference: 'REP-A', reportingYear: 2026, volumes: [{ fileName: 'a.pdf', storageKey: `${TA}/a.pdf` }] },
      { _id: '507f1f77bcf86cd7994395b2', tenantId: TB, reference: 'REP-B', reportingYear: 2026, volumes: [{ fileName: 'b.pdf', storageKey: `${TB}/b.pdf` }] },
    ];
    ReportArchive.find = (q) => queryChain(reports.filter((r) => !q.tenantId || String(r.tenantId) === String(q.tenantId)));
    ReportArchive.countDocuments = async (q) => reports.filter((r) => !q.tenantId || String(r.tenantId) === String(q.tenantId)).length;
    CleanupJob.find = () => queryChain([]);

    // Tenant A lists /mine/reports and sees only REP-A
    const listLayer = recordsRouter.stack.find((l) => l.route?.path === '/mine/:section');
    const listHandler = listLayer.route.stack[listLayer.route.stack.length - 1].handle;
    const reqList = mockReq({ tenantId: TA, user: { userId: 'u1', role: ROLES.OWNER }, params: { section: 'reports' }, query: {} });
    const resList = mockRes();
    await runHandler(listHandler, reqList, resList);
    assert.equal(resList.body.rows.length, 1);
    assert.equal(resList.body.rows[0].reference, 'REP-A');

    // Tenant A attempts to download Tenant B's archive -> 404
    ReportArchive.findOne = async (q) => reports.find((r) => String(r._id) === String(q._id) && String(r.tenantId) === String(q.tenantId)) || null;
    const dlLayer = recordsRouter.stack.find((l) => l.route?.path === '/download/:id/:index');
    const dlHandler = dlLayer.route.stack[dlLayer.route.stack.length - 1].handle;
    const reqDl = mockReq({ tenantId: TA, user: { userId: 'u1', role: ROLES.OWNER }, params: { id: '507f1f77bcf86cd7994395b2', index: '0' } });
    const resDl = mockRes();
    const { err } = await runHandler(dlHandler, reqDl, resDl);
    assert.equal(err.statusCode, 404);
  });

  it('11 & 14. audit logs remain tenant-specific while Super Admin platform queries remain authorized', async () => {
    const logs = [
      { _id: 'logA', tenantId: TA, action: 'order.create' },
      { _id: 'logB', tenantId: TB, action: 'order.create' },
    ];
    AuditLog.find = (q) => queryChain(logs.filter((l) => !q.tenantId || String(l.tenantId) === String(q.tenantId)));
    AuditLog.countDocuments = async (q) => logs.filter((l) => !q.tenantId || String(l.tenantId) === String(q.tenantId)).length;

    const tenantLogs = await auditQuery.queryLogs({ tenantId: TA, platform: false });
    assert.equal(tenantLogs.data.length, 1);
    assert.equal(tenantLogs.data[0]._id, 'logA');

    const platformLogs = await auditQuery.queryLogs({ platform: true });
    assert.equal(platformLogs.data.length, 2);
  });

  it('12. Redis menu cache keys remain tenant-specific and work without Redis', async () => {
    delete process.env.REDIS_URL;
    const menuA = await menuCache.read(TA, async () => [{ name: 'Paneer A' }]);
    const menuB = await menuCache.read(TB, async () => [{ name: 'Paneer B' }]);
    assert.equal(menuA[0].name, 'Paneer A');
    assert.equal(menuB[0].name, 'Paneer B');
    await menuCache.invalidate(TA);
  });

  it('13. Socket.IO events are emitted strictly to tenant-specific rooms', () => {
    const emitted = [];
    const fakeIo = {
      to(room) {
        return {
          emit(event, payload) {
            emitted.push({ room, event, payload });
          },
        };
      },
    };
    const origGetIO = socketsIndex.getIO;
    socketsIndex.getIO = () => fakeIo;
    const osPath = require.resolve('../src/sockets/orderSocket');
    delete require.cache[osPath];
    const { emitNewOrder: emitFresh } = require('../src/sockets/orderSocket');
    try {
      emitFresh(TA, { _id: 'o1', orderNumber: 'ORD-A1' });
      assert.equal(emitted.length, 2);
      assert.deepEqual(emitted.map((e) => e.room), [`tenant:${TA}`, `kitchen:${TA}`]);
      assert.equal(emitted.some((e) => e.room.includes(TB) || e.room.includes(TC)), false);
    } finally {
      socketsIndex.getIO = origGetIO;
      delete require.cache[osPath];
    }
  });

  it('15. missing tenant context is rejected safely by resolveTenant', async () => {
    const req = mockReq({ user: { userId: 'u1', role: ROLES.OWNER, tenantId: null } });
    const res = mockRes();
    const { err } = await runHandler(resolveTenant, req, res);
    assert.equal(err.statusCode, 403);
  });
});
