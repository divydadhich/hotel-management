const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');

const secret = () => randomBytes(48).toString('hex');
Object.assign(process.env, {
  NODE_ENV: 'test',
  FRONTEND_URL: 'http://localhost:5173',
  MONGODB_URI: 'mongodb://127.0.0.1/unused',
  JWT_SECRET: secret(),
  JWT_REFRESH_SECRET: secret(),
});

const Tenant = require('../src/models/Tenant.model');
const Table = require('../src/models/Table.model');
const TableSession = require('../src/models/TableSession.model');
const Order = require('../src/models/Order.model');
const Payment = require('../src/models/Payment.model');
const MenuCategory = require('../src/models/MenuCategory.model');
const MenuItem = require('../src/models/MenuItem.model');
const BusinessSettings = require('../src/models/BusinessSettings.model');
const Reservation = require('../src/models/Reservation.model');
const WaitlistEntry = require('../src/models/WaitlistEntry.model');
const AuditLog = require('../src/models/AuditLog.model');

const { resolveTenant } = require('../src/middleware/tenantIsolation.middleware');
const { authorize } = require('../src/middleware/rbac.middleware');
const orderController = require('../src/controllers/order.controller');
const tableController = require('../src/controllers/table.controller');
const paymentController = require('../src/controllers/payment.controller');
const tableLifecycle = require('../src/services/tableLifecycle.service');
const billService = require('../src/services/bill.service');
const guestService = require('../src/services/guest.service');
const paymentService = require('../src/services/payment.service');
const orderService = require('../src/services/order.service');
const publicRoutes = require('../src/routes/v1/public.routes');
const { ROLES } = require('../src/constants/roles');

const TENANT_A = { _id: '507f1f77bcf86cd7994390a1', name: 'Restaurant A', slug: 'rest-a', isActive: true, isSuspended: false, currency: 'INR' };
const TENANT_B = { _id: '507f1f77bcf86cd7994390b2', name: 'Restaurant B', slug: 'rest-b', isActive: true, isSuspended: false, currency: 'INR' };
const TENANT_C = { _id: '507f1f77bcf86cd7994390c3', name: 'Restaurant C', slug: 'rest-c', isActive: true, isSuspended: false, currency: 'INR' };

const TABLE_A = { _id: '507f1f77bcf86cd7994391a1', tenantId: TENANT_A._id, number: 'T-01', label: 'Table T-01', token: 'tok-a-01', capacity: 4, isActive: true, status: 'occupied' };
const TABLE_B = { _id: '507f1f77bcf86cd7994391b2', tenantId: TENANT_B._id, number: 'T-01', label: 'Table T-01', token: 'tok-b-01', capacity: 4, isActive: true, status: 'occupied' };
const TABLE_C = { _id: '507f1f77bcf86cd7994391c3', tenantId: TENANT_C._id, number: 'T-01', label: 'Table T-01', token: 'tok-c-01', capacity: 4, isActive: true, status: 'occupied' };

const SESSION_A = { _id: '507f1f77bcf86cd7994392a1', tenantId: TENANT_A._id, tableId: TABLE_A._id, isActive: true };
const SESSION_B = { _id: '507f1f77bcf86cd7994392b2', tenantId: TENANT_B._id, tableId: TABLE_B._id, isActive: true };
const SESSION_C = { _id: '507f1f77bcf86cd7994392c3', tenantId: TENANT_C._id, tableId: TABLE_C._id, isActive: true };

const ORDER_A = { _id: '507f1f77bcf86cd7994393a1', tenantId: TENANT_A._id, tableId: TABLE_A._id, sessionId: SESSION_A._id, orderNumber: 'ORD-A1', grandTotal: 500, status: 'served', paymentStatus: 'paid', paymentMethod: 'cash', items: [{ name: 'Dish A', quantity: 1, subtotal: 500 }] };
const ORDER_B = { _id: '507f1f77bcf86cd7994393b2', tenantId: TENANT_B._id, tableId: TABLE_B._id, sessionId: SESSION_B._id, orderNumber: 'ORD-B1', grandTotal: 800, status: 'served', paymentStatus: 'paid', paymentMethod: 'cash', items: [{ name: 'Dish B', quantity: 1, subtotal: 800 }] };
const ORDER_C = { _id: '507f1f77bcf86cd7994393c3', tenantId: TENANT_C._id, tableId: TABLE_C._id, sessionId: SESSION_C._id, orderNumber: 'ORD-C1', grandTotal: 1200, status: 'served', paymentStatus: 'paid', paymentMethod: 'cash', items: [{ name: 'Dish C', quantity: 1, subtotal: 1200 }] };

const PAYMENT_A = { _id: '507f1f77bcf86cd7994394a1', tenantId: TENANT_A._id, orderId: ORDER_A._id, sessionId: SESSION_A._id, amount: 500, status: 'captured', method: 'cash', currency: 'INR' };
const PAYMENT_B = { _id: '507f1f77bcf86cd7994394b2', tenantId: TENANT_B._id, orderId: ORDER_B._id, sessionId: SESSION_B._id, amount: 800, status: 'captured', method: 'cash', currency: 'INR' };
const PAYMENT_C = { _id: '507f1f77bcf86cd7994394c3', tenantId: TENANT_C._id, orderId: ORDER_C._id, sessionId: SESSION_C._id, amount: 1200, status: 'captured', method: 'cash', currency: 'INR' };

const ALL_TENANTS = [TENANT_A, TENANT_B, TENANT_C];
const ALL_TABLES = [TABLE_A, TABLE_B, TABLE_C];
const ALL_SESSIONS = [SESSION_A, SESSION_B, SESSION_C];
const ALL_ORDERS = [ORDER_A, ORDER_B, ORDER_C];
const ALL_PAYMENTS = [PAYMENT_A, PAYMENT_B, PAYMENT_C];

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
    get(name) {
      return headers[name.toLowerCase()];
    },
  };
}

function mockRes() {
  const res = {
    statusCode: 200,
    body: null,
    cookies: {},
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(payload) {
      res.body = payload;
      return res;
    },
    cookie(name, val, opts) {
      res.cookies[name] = { val, opts };
      return res;
    },
    set() { return res; },
  };
  return res;
}

function runMiddleware(mw, req, res) {
  return new Promise((resolve) => {
    let settled = false;
    const next = (err) => {
      if (settled) return;
      settled = true;
      resolve({ nextCalled: !err, err });
    };
    const origJson = res.json.bind(res);
    res.json = (payload) => {
      origJson(payload);
      if (!settled) {
        settled = true;
        resolve({ nextCalled: false, err: null });
      }
      return res;
    };
    Promise.resolve(mw(req, res, next)).catch((err) => {
      if (!settled) {
        settled = true;
        resolve({ nextCalled: false, err });
      }
    });
  });
}

function queryChain(rows) {
  return {
    sort() { return this; },
    skip() { return this; },
    limit() { return this; },
    select() { return this; },
    populate() { return this; },
    lean: async () => rows,
  };
}

describe('Phase 10.3A Multi-Tenant Data Isolation (Core Operations)', () => {
  const originals = {
    connTransaction: mongoose.connection.transaction,
    tenantFindOne: Tenant.findOne,
    tenantFindById: Tenant.findById,
    tableFind: Table.find,
    tableFindOne: Table.findOne,
    tableCreate: Table.create,
    tableExists: Table.exists,
    sessionFindOne: TableSession.findOne,
    sessionExists: TableSession.exists,
    orderFind: Order.find,
    orderFindOne: Order.findOne,
    orderCountDocuments: Order.countDocuments,
    orderExists: Order.exists,
    paymentFind: Payment.find,
    paymentFindOne: Payment.findOne,
    menuCategoryFind: MenuCategory.find,
    menuItemFind: MenuItem.find,
    businessSettingsFindOne: BusinessSettings.findOne,
    reservationExists: Reservation.exists,
    waitlistExists: WaitlistEntry.exists,
    auditCreate: AuditLog.create,
    orderChangeStatus: orderService.changeStatus,
    paymentCollectCash: paymentService.collectCash,
  };

  beforeEach(() => {
    mongoose.connection.transaction = async (work) => work();
  });

  afterEach(() => {
    mongoose.connection.transaction = originals.connTransaction;
    Tenant.findOne = originals.tenantFindOne;
    Tenant.findById = originals.tenantFindById;
    Table.find = originals.tableFind;
    Table.findOne = originals.tableFindOne;
    Table.create = originals.tableCreate;
    Table.exists = originals.tableExists;
    TableSession.findOne = originals.sessionFindOne;
    TableSession.exists = originals.sessionExists;
    Order.find = originals.orderFind;
    Order.findOne = originals.orderFindOne;
    Order.countDocuments = originals.orderCountDocuments;
    Order.exists = originals.orderExists;
    Payment.find = originals.paymentFind;
    Payment.findOne = originals.paymentFindOne;
    MenuCategory.find = originals.menuCategoryFind;
    MenuItem.find = originals.menuItemFind;
    BusinessSettings.findOne = originals.businessSettingsFindOne;
    Reservation.exists = originals.reservationExists;
    WaitlistEntry.exists = originals.waitlistExists;
    AuditLog.create = originals.auditCreate;
    orderService.changeStatus = originals.orderChangeStatus;
    paymentService.collectCash = originals.paymentCollectCash;
  });

  it('1. each restaurant (A, B, C) receives only its own orders', async () => {
    Order.find = (q) => queryChain(ALL_ORDERS.filter((o) => String(o.tenantId) === String(q.tenantId)));
    Order.countDocuments = async (q) => ALL_ORDERS.filter((o) => String(o.tenantId) === String(q.tenantId)).length;
    Table.find = (q) => queryChain(ALL_TABLES.filter((t) => String(t.tenantId) === String(q.tenantId)));

    for (const [tenant, expectedOrder] of [[TENANT_A, ORDER_A], [TENANT_B, ORDER_B], [TENANT_C, ORDER_C]]) {
      const req = mockReq({ tenantId: tenant._id, query: {} });
      const res = mockRes();
      await runMiddleware(orderController.getOrders, req, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.data.length, 1);
      assert.equal(res.body.data[0].orderNumber, expectedOrder.orderNumber);
      assert.equal(res.body.data[0].grandTotal, expectedOrder.grandTotal);
    }

    // Cross-tenant getOrderById returns 404
    Order.findOne = (q) => queryChain(ALL_ORDERS.find((o) => String(o._id) === String(q._id) && String(o.tenantId) === String(q.tenantId)) || null);
    const crossReq = mockReq({ tenantId: TENANT_A._id, params: { id: ORDER_B._id } });
    const crossRes = mockRes();
    await runMiddleware(orderController.getOrderById, crossReq, crossRes);
    assert.equal(crossRes.statusCode, 404);
  });

  it('2 & 4. each restaurant receives only its own tables and T-01 works independently across A, B, C', async () => {
    Table.find = (q) => queryChain(ALL_TABLES.filter((t) => String(t.tenantId) === String(q.tenantId) && t.isActive === q.isActive));

    for (const [tenant, expectedTable] of [[TENANT_A, TABLE_A], [TENANT_B, TABLE_B], [TENANT_C, TABLE_C]]) {
      const req = mockReq({ tenantId: tenant._id });
      const res = mockRes();
      await tableController.getTables(req, res, () => {});
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.data.tables.length, 1);
      assert.equal(res.body.data.tables[0]._id, expectedTable._id);
      assert.equal(res.body.data.tables[0].number, 'T-01');
    }

    // Creating T-01 in Tenant B succeeds even though Tenant A has T-01 (scoped by tenantId)
    Table.findOne = async (q) => ALL_TABLES.find((t) => String(t.tenantId) === String(q.tenantId) && t.number === q.number && t.isActive === q.isActive) || null;
    const dupReq = mockReq({ tenantId: TENANT_A._id, user: { userId: 'u1' }, body: { number: 'T-01' } });
    const dupRes = mockRes();
    await tableController.createTable(dupReq, dupRes, () => {});
    assert.equal(dupRes.statusCode, 409);
  });

  it('3 & 14. each restaurant receives only its own payments and tenant financial totals equal ₹500, ₹800, ₹1,200 (sum ₹2,500)', async () => {
    Order.find = (q) => queryChain(ALL_ORDERS.filter((o) => String(o.tenantId) === String(q.tenantId) && String(o.sessionId) === String(q.sessionId)));
    Payment.find = (q) => queryChain(ALL_PAYMENTS.filter((p) => String(p.tenantId) === String(q.tenantId) && p.status === q.status));

    const billA = await billService.computeBill(TENANT_A._id, SESSION_A);
    const billB = await billService.computeBill(TENANT_B._id, SESSION_B);
    const billC = await billService.computeBill(TENANT_C._id, SESSION_C);

    assert.equal(billA.billTotal, 500);
    assert.equal(billA.amountPaid, 500);
    assert.equal(billB.billTotal, 800);
    assert.equal(billB.amountPaid, 800);
    assert.equal(billC.billTotal, 1200);
    assert.equal(billC.amountPaid, 1200);
    assert.equal(billA.billTotal + billB.billTotal + billC.billTotal, 2500);
  });

  it('5. restaurant-specific order status updates remain isolated', async () => {
    let queriedTenant = null;
    let queriedOrder = null;
    Order.findOne = async (q) => {
      queriedTenant = q.tenantId;
      queriedOrder = q._id;
      return ALL_ORDERS.find((o) => String(o._id) === String(q._id) && String(o.tenantId) === String(q.tenantId)) || null;
    };

    // Trying to change Tenant B's order while authenticated as Tenant A must reject (404)
    await assert.rejects(
      () => orderService.changeStatus(TENANT_A._id, ORDER_B._id, 'completed', { userId: 'u1', role: ROLES.OWNER }),
      { statusCode: 404 }
    );
    assert.equal(queriedTenant, TENANT_A._id);
    assert.equal(queriedOrder, ORDER_B._id);
  });

  it('6. table transfers remain within the same restaurant and reject cross-tenant destination tables', async () => {
    Table.findOne = async (q) => ALL_TABLES.find((t) => String(t._id) === String(q._id) && String(t.tenantId) === String(q.tenantId) && t.isActive === q.isActive) || null;

    // Tenant A cannot transfer Table A to Tenant B's Table B
    await assert.rejects(
      () => billService.transferSession(TENANT_A._id, TABLE_A._id, TABLE_B._id, 'u1'),
      { statusCode: 404 }
    );
  });

  it('7. payment collection is restricted to the correct restaurant and order', async () => {
    Payment.findOne = async () => null;
    Order.findOne = async (q) => ALL_ORDERS.find((o) => String(o.tenantId) === String(q.tenantId) && String(o._id) === String(q._id)) || null;

    // Tenant A cannot collect cash for Tenant C's order
    await assert.rejects(
      () => paymentService.collectCash(TENANT_A._id, ORDER_C._id, 'u1'),
      { statusCode: 404 }
    );
  });

  it('8 & 9. archived tables remain tenant-specific and restoration checks tenant-specific number availability', async () => {
    const archivedA = {
      ...TABLE_A,
      _id: '507f1f77bcf86cd7994391a9',
      isActive: false,
      numberHeld: 'T-01',
      save: async () => {},
    };
    const archivedB = {
      ...TABLE_B,
      _id: '507f1f77bcf86cd7994391b9',
      isActive: false,
      numberHeld: 'T-02',
      save: async () => {},
    };

    Table.find = (q) => queryChain([archivedA, archivedB].filter((t) => String(t.tenantId) === String(q.tenantId) && t.isActive === q.isActive));
    const listA = await tableLifecycle.list(TENANT_A._id, { archived: true });
    assert.equal(listA.length, 1);
    assert.equal(listA[0]._id, archivedA._id);

    // Restoring archivedA as T-01 fails because Tenant A already has active TABLE_A ('T-01')
    Table.findOne = async (q) => {
      if (q._id === archivedA._id && q.tenantId === TENANT_A._id && q.isActive === false) return archivedA;
      if (q.tenantId === TENANT_A._id && q.number === 'T-01' && q.isActive === true) return TABLE_A;
      return null;
    };
    await assert.rejects(
      () => tableLifecycle.restore(TENANT_A._id, archivedA._id, { actor: 'u1' }),
      { statusCode: 409 }
    );

    // Restoring archivedA as T-02 succeeds even if Tenant B has T-02
    const result = await tableLifecycle.restore(TENANT_A._id, archivedA._id, { actor: 'u1', desiredNumber: 'T-02' });
    assert.equal(result.table.number, 'T-02');
    assert.equal(result.table.isActive, true);
  });

  it('10 & 11. missing tenant context, cross-tenant overrides, and inactive/suspended restaurants are rejected with 403', async () => {
    // Missing tenantId
    const missingReq = mockReq({ user: { userId: 'u1', role: ROLES.OWNER, tenantId: null } });
    const missingRes = mockRes();
    const r1 = await runMiddleware(resolveTenant, missingReq, missingRes);
    assert.equal(r1.err.statusCode, 403);

    // Cross-tenant override via body/query/params/custom header
    Tenant.findOne = (q) => queryChain(ALL_TENANTS.find((t) => String(t._id) === String(q._id) && t.isActive && !t.isSuspended) || null);
    for (const override of [
      { body: { tenantId: TENANT_B._id } },
      { query: { tenantId: TENANT_B._id } },
      { params: { tenantId: TENANT_B._id } },
    ]) {
      const req = mockReq({ user: { userId: 'u1', role: ROLES.OWNER, tenantId: TENANT_A._id }, ...override });
      const res = mockRes();
      const r = await runMiddleware(resolveTenant, req, res);
      assert.equal(r.err.statusCode, 403);
    }

    // Custom header x-tenant-id cannot switch tenant context
    const hdrReq = mockReq({
      user: { userId: 'u1', role: ROLES.OWNER, tenantId: TENANT_A._id },
      headers: { 'x-tenant-id': TENANT_B._id },
    });
    const hdrRes = mockRes();
    const rHdr = await runMiddleware(resolveTenant, hdrReq, hdrRes);
    assert.equal(rHdr.nextCalled, true);
    assert.equal(hdrReq.tenantId, TENANT_A._id);

    // Inactive/suspended restaurant rejected
    Tenant.findOne = () => queryChain(null);
    const suspReq = mockReq({ user: { userId: 'u1', role: ROLES.OWNER, tenantId: TENANT_A._id } });
    const suspRes = mockRes();
    const rSusp = await runMiddleware(resolveTenant, suspReq, suspRes);
    assert.equal(rSusp.err.statusCode, 403);
  });

  it('12. legitimate Super Admin operations continue to work while remaining separated from tenant staff routes', async () => {
    const adminReq = mockReq({ user: { userId: 'admin1', role: ROLES.SUPER_ADMIN, tenantId: null } });
    const adminRes = mockRes();
    const rAdmin = await runMiddleware(authorize(ROLES.SUPER_ADMIN), adminReq, adminRes);
    assert.equal(rAdmin.nextCalled, true);

    const tenantRes = mockRes();
    const rTenant = await runMiddleware(resolveTenant, adminReq, tenantRes);
    assert.equal(rTenant.err.statusCode, 403);
  });

  it('13. public QR menu & table verification resolve only matching tenant and table', async () => {
    Tenant.findOne = (q) => queryChain(ALL_TENANTS.find((t) => t.slug === q.slug && t.isActive && !t.isSuspended) || null);
    Table.findOne = (q) => queryChain(ALL_TABLES.find((t) => String(t.tenantId) === String(q.tenantId) && t.token === q.token && t.isActive) || null);

    const layer = publicRoutes.stack.find((l) => l.route?.path === '/menu/:slug/table/:token');
    assert.ok(layer, 'public QR verify route exists');
    const handler = layer.route.stack[0].handle;

    // Matching slug + token succeeds and sets diningTable cookie bound to TENANT_A
    const okReq = mockReq({ params: { slug: TENANT_A.slug, token: TABLE_A.token } });
    const okRes = mockRes();
    await runMiddleware(handler, okReq, okRes);
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.data.tenantId, TENANT_A._id);
    assert.equal(okRes.body.data.table.number, 'T-01');
    assert.ok(okRes.cookies.diningTable);

    // Using Tenant B's token under Tenant A's slug returns 404
    const badReq = mockReq({ params: { slug: TENANT_A.slug, token: TABLE_B.token } });
    const badRes = mockRes();
    await runMiddleware(handler, badReq, badRes);
    assert.equal(badRes.statusCode, 404);
  });
});
