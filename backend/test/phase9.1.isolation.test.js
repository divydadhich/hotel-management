const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { can } = require('../src/constants/permissions');
const { assertTenant } = require('../src/utils/tenantScope');
const { fail } = require('../src/utils/transaction');

describe('Phase 9.1 tenant scope helpers', () => {
  it('assertTenant rejects cross-tenant documents as not found', () => {
    assert.throws(
      () => assertTenant({ _id: '1', tenantId: 'aaa' }, 'bbb', 'Order'),
      (err) => err.statusCode === 404
    );
  });

  it('assertTenant accepts matching tenant', () => {
    const doc = { _id: '1', tenantId: 'aaa' };
    assert.equal(assertTenant(doc, 'aaa'), doc);
  });

  it('fail helper preserves status codes used by isolation middleware', () => {
    try {
      fail(403, 'Property mismatch');
      assert.fail('expected throw');
    } catch (err) {
      assert.equal(err.statusCode, 403);
      assert.match(err.message, /mismatch/i);
    }
  });
});

describe('Phase 9.1 RBAC preserved capabilities', () => {
  it('keeps receptionist from property.manage and loyalty.manage', () => {
    assert.equal(can({ role: 'receptionist' }, 'property.manage'), false);
    assert.equal(can({ role: 'receptionist' }, 'loyalty.manage'), false);
    assert.equal(can({ role: 'receptionist' }, 'reservations.manage'), true);
    assert.equal(can({ role: 'receptionist' }, 'bills.settle'), true);
  });

  it('keeps kitchen from cash and bills settle', () => {
    assert.equal(can({ role: 'kitchen' }, 'cash.collect'), false);
    assert.equal(can({ role: 'kitchen' }, 'bills.settle'), false);
    assert.equal(can({ role: 'kitchen' }, 'orders.prep'), true);
  });

  it('owner retains platform restaurant ops', () => {
    assert.equal(can({ role: 'owner' }, 'tables.write'), true);
    assert.equal(can({ role: 'owner' }, 'loyalty.manage'), true);
    assert.equal(can({ role: 'owner' }, 'stock.manage'), true);
  });
});

describe('Phase 9.1 Order idempotency index shape', () => {
  it('declares tenant-scoped partial unique idempotencyKey', () => {
    const Order = require('../src/models/Order.model');
    const indexes = Order.schema.indexes();
    const match = indexes.find((entry) => {
      const [keys, opts] = Array.isArray(entry) ? entry : [entry, {}];
      return keys.tenantId === 1 && keys.idempotencyKey === 1 && opts?.unique;
    });
    assert.ok(match, 'expected { tenantId, idempotencyKey } unique index');
    const opts = match[1] || {};
    assert.equal(opts.unique, true);
    assert.equal(opts.partialFilterExpression?.idempotencyKey?.$type, 'string');
  });
});
