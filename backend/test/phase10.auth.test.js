const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, createHash } = require('node:crypto');
const jwt = require('jsonwebtoken');

const secret = () => randomBytes(48).toString('hex');
Object.assign(process.env, {
  NODE_ENV: 'test',
  FRONTEND_URL: 'http://localhost:5173',
  MONGODB_URI: 'mongodb://127.0.0.1/unused',
  JWT_SECRET: secret(),
  JWT_REFRESH_SECRET: secret(),
  JWT_ACCESS_EXPIRES: '15m',
  JWT_REFRESH_EXPIRES: '7d',
});

const User = require('../src/models/User.model');
const Tenant = require('../src/models/Tenant.model');
const session = require('../src/services/session.service');
const authService = require('../src/services/auth.service');
const authController = require('../src/controllers/auth.controller');
const { authenticate } = require('../src/middleware/auth.middleware');
const { authorize, permit } = require('../src/middleware/rbac.middleware');
const { can, rolePermissions } = require('../src/constants/permissions');
const { ROLES } = require('../src/constants/roles');

const OID_TENANT = '507f1f77bcf86cd799439011';
const OID_USER = '507f1f77bcf86cd799439012';
const OID_ADMIN = '507f1f77bcf86cd799439013';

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
    clearedCookies: [],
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
    clearCookie(name, opts) {
      res.clearedCookies.push({ name, opts });
      return res;
    },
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

describe('Phase 10.2 Authentication and RBAC', () => {
  const originals = {
    userFindOne: User.findOne,
    userFindById: User.findById,
    userUpdateOne: User.updateOne,
    tenantExists: Tenant.exists,
    login: authService.login,
  };

  afterEach(() => {
    User.findOne = originals.userFindOne;
    User.findById = originals.userFindById;
    User.updateOne = originals.userUpdateOne;
    Tenant.exists = originals.tenantExists;
    authService.login = originals.login;
  });

  function makeSignedToken({ sub = OID_USER, sid = 'sid-1', kind = 'access', secretKey = process.env.JWT_SECRET, expiresIn = '15m' } = {}) {
    return jwt.sign({ sub, sid, kind }, secretKey, {
      algorithm: 'HS256',
      audience: 'hotel-staff',
      issuer: 'hotel-api',
      jwtid: randomBytes(8).toString('hex'),
      expiresIn,
    });
  }

  it('1. authenticates a valid user with an active session and tenant', async () => {
    const token = makeSignedToken();
    User.findOne = () => ({
      select: () => ({
        lean: async () => ({
          _id: OID_USER,
          tenantId: OID_TENANT,
          role: ROLES.OWNER,
          name: 'Owner User',
          email: 'owner@example.com',
          permissions: [],
          isActive: true,
        }),
      }),
    });
    Tenant.exists = async () => ({ _id: OID_TENANT });

    const req = mockReq({ headers: { Authorization: `Bearer ${token}` } });
    const res = mockRes();
    const { nextCalled, err } = await runMiddleware(authenticate, req, res);
    assert.equal(err, undefined);
    assert.equal(nextCalled, true);
    assert.equal(req.user.userId, OID_USER);
    assert.equal(req.user.role, ROLES.OWNER);
    assert.equal(req.user.tenantId, OID_TENANT);
  });

  it('2. rejects missing access token with 401', async () => {
    const req = mockReq();
    const res = mockRes();
    const { nextCalled, err } = await runMiddleware(authenticate, req, res);
    assert.equal(nextCalled, false);
    assert.equal(err.statusCode, 401);
  });

  it('3. rejects invalid access token with 401', async () => {
    const req = mockReq({ headers: { Authorization: 'Bearer invalid.jwt.token' } });
    const res = mockRes();
    const { nextCalled, err } = await runMiddleware(authenticate, req, res);
    assert.equal(nextCalled, false);
    assert.equal(err.statusCode, 401);
  });

  it('4. rejects expired access token with 401', async () => {
    const expired = makeSignedToken({ expiresIn: '-10s' });
    const req = mockReq({ headers: { Authorization: `Bearer ${expired}` } });
    const res = mockRes();
    const { nextCalled, err } = await runMiddleware(authenticate, req, res);
    assert.equal(nextCalled, false);
    assert.equal(err.statusCode, 401);
  });

  it('5. rejects refresh token used as access token and access token used as refresh token', async () => {
    const refreshAsAccess = makeSignedToken({ kind: 'refresh', secretKey: process.env.JWT_REFRESH_SECRET });
    const req = mockReq({ headers: { Authorization: `Bearer ${refreshAsAccess}` } });
    const res = mockRes();
    const { nextCalled, err } = await runMiddleware(authenticate, req, res);
    assert.equal(nextCalled, false);
    assert.equal(err.statusCode, 401);

    const accessAsRefresh = makeSignedToken({ kind: 'access', secretKey: process.env.JWT_SECRET });
    await assert.rejects(() => session.rotate(accessAsRefresh), { statusCode: 401 });
  });

  it('6. rejects disabled user with 401', async () => {
    const token = makeSignedToken();
    // Inactive user is excluded by isActive: true filter in User.findOne
    User.findOne = () => ({
      select: () => ({
        lean: async () => null,
      }),
    });
    const req = mockReq({ headers: { Authorization: `Bearer ${token}` } });
    const res = mockRes();
    const { nextCalled, err } = await runMiddleware(authenticate, req, res);
    assert.equal(nextCalled, false);
    assert.equal(err.statusCode, 401);
  });

  it('7. rejects revoked session even with an unexpired access token', async () => {
    const token = makeSignedToken({ sid: 'revoked-sid' });
    // Revoked session is absent from refreshTokens array, so User.findOne returns null
    User.findOne = () => ({
      select: () => ({
        lean: async () => null,
      }),
    });
    const req = mockReq({ headers: { Authorization: `Bearer ${token}` } });
    const res = mockRes();
    const { nextCalled, err } = await runMiddleware(authenticate, req, res);
    assert.equal(nextCalled, false);
    assert.equal(err.statusCode, 401);
  });

  it('8. allows authorized role via authorize middleware', async () => {
    const req = mockReq({ user: { userId: OID_USER, role: ROLES.OWNER } });
    const res = mockRes();
    const { nextCalled } = await runMiddleware(authorize(ROLES.OWNER, ROLES.MANAGER), req, res);
    assert.equal(nextCalled, true);
  });

  it('9. denies unauthorized role with 403', async () => {
    const req = mockReq({ user: { userId: OID_USER, role: ROLES.KITCHEN } });
    const res = mockRes();
    const { nextCalled } = await runMiddleware(authorize(ROLES.OWNER), req, res);
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
  });

  it('10. denies unknown roles by default', async () => {
    assert.equal(can({ role: 'unknown_role' }, 'orders.read'), false);
    assert.equal(can({ role: '__proto__' }, 'orders.read'), false);
    assert.equal(can(null, 'orders.read'), false);

    const req = mockReq({ user: { userId: OID_USER, role: 'unknown_role' } });
    const res = mockRes();
    const { nextCalled } = await runMiddleware(permit('orders.read'), req, res);
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
  });

  it('11. denies missing permission (403) and unauthenticated permit (401)', async () => {
    const unauthReq = mockReq();
    const unauthRes = mockRes();
    await runMiddleware(permit('orders.read'), unauthReq, unauthRes);
    assert.equal(unauthRes.statusCode, 401);

    const req = mockReq({ user: { userId: OID_USER, role: ROLES.WAITER, permissions: [] } });
    const res = mockRes();
    const { nextCalled } = await runMiddleware(permit('staff.manage'), req, res);
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.equal(can({ role: ROLES.WAITER }, undefined), false);
  });

  it('12. ignores role override attempts in request body or query', async () => {
    const req = mockReq({
      user: { userId: OID_USER, role: ROLES.WAITER, permissions: [] },
      body: { role: ROLES.SUPER_ADMIN },
      query: { role: ROLES.OWNER },
    });
    const res = mockRes();
    await runMiddleware(authorize(ROLES.SUPER_ADMIN, ROLES.OWNER), req, res);
    assert.equal(res.statusCode, 403);

    const res2 = mockRes();
    await runMiddleware(permit('property.manage'), req, res2);
    assert.equal(res2.statusCode, 403);
  });

  it('13. denies restaurant owner platform administration operations', async () => {
    const req = mockReq({ user: { userId: OID_USER, role: ROLES.OWNER, tenantId: OID_TENANT } });
    const res = mockRes();
    const { nextCalled } = await runMiddleware(authorize(ROLES.SUPER_ADMIN), req, res);
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);

    // Super admin cannot use tenant-scoped operational capabilities without explicit role
    assert.equal(can({ role: ROLES.SUPER_ADMIN }, 'orders.read'), false);
    // Accountant cannot modify protected property settings
    assert.equal(can({ role: ROLES.ACCOUNTANT }, 'property.manage'), false);
    assert.equal(can({ role: ROLES.ACCOUNTANT }, 'staff.manage'), false);
  });

  it('14. denies kitchen and barista/chef staff financial operations', () => {
    for (const role of [ROLES.KITCHEN, ROLES.CHEF]) {
      assert.equal(can({ role }, 'cash.collect'), false);
      assert.equal(can({ role }, 'bills.settle'), false);
      assert.equal(can({ role }, 'bills.adjust'), false);
      assert.equal(can({ role }, 'analytics.read'), false);
      assert.equal(can({ role }, 'reports.manage'), false);
    }
    // Check no duplicate permissions exist in any role definition
    for (const [role, perms] of Object.entries(rolePermissions)) {
      assert.equal(new Set(perms).size, perms.length, `Duplicate permission in ${role}`);
    }
  });

  it('15. excludes passwordHash and refreshTokens from login and getMe responses', async () => {
    const fakeUser = {
      _id: OID_USER,
      name: 'Rajesh',
      email: 'owner@royalpalace.com',
      role: ROLES.OWNER,
      tenantId: OID_TENANT,
      avatar: null,
      permissions: [],
      passwordHash: '$2b$12$secretHash',
      refreshTokens: [{ sid: 's1', tokenHash: 'secretTokenHash', expiresAt: new Date(Date.now() + 60000) }],
    };

    authService.login = async () => ({
      user: fakeUser,
      accessToken: makeSignedToken(),
      refreshToken: makeSignedToken({ kind: 'refresh', secretKey: process.env.JWT_REFRESH_SECRET }),
    });

    const loginReq = mockReq({ body: { email: 'owner@royalpalace.com', password: 'Password123' } });
    const loginRes = mockRes();
    await authController.login(loginReq, loginRes, () => {});
    assert.equal(loginRes.statusCode, 200);
    assert.equal('passwordHash' in loginRes.body.data.user, false);
    assert.equal('refreshTokens' in loginRes.body.data.user, false);

    let projectedSelect = '';
    User.findById = () => ({
      select: (sel) => {
        projectedSelect = sel;
        return {
          lean: async () => ({
            _id: OID_USER,
            name: 'Rajesh',
            email: 'owner@royalpalace.com',
            role: ROLES.OWNER,
            tenantId: OID_TENANT,
          }),
        };
      },
    });
    const meReq = mockReq({ user: { userId: OID_USER } });
    const meRes = mockRes();
    await authController.getMe(meReq, meRes, () => {});
    assert.equal(meRes.statusCode, 200);
    assert.match(projectedSelect, /-passwordHash/);
    assert.match(projectedSelect, /-refreshTokens/);
    assert.equal('passwordHash' in meRes.body.data.user, false);
    assert.equal('refreshTokens' in meRes.body.data.user, false);
  });

  it('16. rotates refresh token and rejects reuse of previous refresh token', async () => {
    const sid = 'rot-sid-1';
    const initialRefresh = makeSignedToken({ sub: OID_USER, sid, kind: 'refresh', secretKey: process.env.JWT_REFRESH_SECRET });
    const digest = (v) => createHash('sha256').update(v).digest('hex');

    const storedSessions = [
      { sid, tokenHash: digest(initialRefresh), expiresAt: new Date(Date.now() + 60000) },
    ];

    User.findById = async (id) => (id === OID_USER ? { _id: OID_USER, tenantId: OID_TENANT, role: ROLES.OWNER, isActive: true } : null);
    Tenant.exists = async () => ({ _id: OID_TENANT });
    User.updateOne = async (filter, update) => {
      const match = filter.refreshTokens?.$elemMatch;
      const idx = storedSessions.findIndex((s) => s.sid === match.sid && s.tokenHash === match.tokenHash && s.expiresAt > new Date());
      if (idx === -1) return { modifiedCount: 0 };
      storedSessions[idx] = update.$set['refreshTokens.$'];
      return { modifiedCount: 1 };
    };

    const rotated = await session.rotate(initialRefresh);
    assert.ok(rotated.accessToken);
    assert.ok(rotated.refreshToken);
    assert.notEqual(rotated.refreshToken, initialRefresh);

    // Reusing the previous refresh token must fail with 401
    await assert.rejects(() => session.rotate(initialRefresh), { statusCode: 401 });

    // Using the newly rotated token succeeds
    const rotatedAgain = await session.rotate(rotated.refreshToken);
    assert.ok(rotatedAgain.refreshToken);
  });
});
