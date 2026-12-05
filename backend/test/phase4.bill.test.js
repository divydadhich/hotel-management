const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { can } = require('../src/constants/permissions');
const { toMinor, fromMinor, deriveOperationalState, nextRoundNumber } = require('../src/services/bill.service');

describe('Phase 4 bill arithmetic and roles', () => {
  it('keeps money math in integer minor units', () => {
    assert.equal(toMinor(10.5), 1050);
    assert.equal(toMinor(0.1) + toMinor(0.2), 30);
    assert.equal(fromMinor(1000), 10);
  });

  it('increments kitchen rounds for the same sitting', () => {
    assert.equal(nextRoundNumber([]), 1);
    assert.equal(nextRoundNumber([{ roundNumber: 1 }, { roundNumber: 2 }]), 3);
  });

  it('derives floor states from tickets and balance', () => {
    assert.equal(deriveOperationalState({ session: null, orders: [], balanceMinor: 0, reservedMinor: 0 }), 'available');
    assert.equal(deriveOperationalState({
      session: { isActive: true },
      orders: [{ status: 'preparing', items: [{ prepStatus: 'preparing' }] }],
      balanceMinor: 500,
      reservedMinor: 0,
    }), 'preparing');
    assert.equal(deriveOperationalState({
      session: { isActive: true },
      orders: [{ status: 'served', items: [] }],
      balanceMinor: 700,
      reservedMinor: 0,
    }), 'awaiting_payment');
  });

  it('keeps cashier and kitchen capabilities separated', () => {
    assert.equal(can({ role: 'waiter' }, 'orders.create'), true);
    assert.equal(can({ role: 'waiter' }, 'bills.settle'), false);
    assert.equal(can({ role: 'cashier' }, 'bills.settle'), true);
    assert.equal(can({ role: 'cashier' }, 'bills.adjust'), false);
    assert.equal(can({ role: 'kitchen' }, 'orders.prep'), true);
    assert.equal(can({ role: 'kitchen' }, 'cash.collect'), false);
    assert.equal(can({ role: 'manager' }, 'tables.transfer'), true);
  });
});
