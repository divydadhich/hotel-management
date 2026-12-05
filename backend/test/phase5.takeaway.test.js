const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parse, order } = require('../src/validation/request');
const { pickupDayKey, rollupStatus } = require('../src/services/order.service');
const { ORDER_SOURCE, FULFILLMENT, PREP_STATUS } = require('../src/constants/stations');
const { can } = require('../src/constants/permissions');

describe('Phase 5 counter takeaway', () => {
  it('accepts takeaway orders without a table and rejects tableId on takeaway', () => {
    const id = 'a'.repeat(24);
    const line = { menuItemId: id, quantity: 1 };
    const parsed = parse(order, { fulfillment: 'takeaway', items: [line], paymentMethod: 'pay_at_counter' });
    assert.equal(parsed.fulfillment, 'takeaway');
    assert.equal(parsed.tableId, undefined);
    assert.throws(() => parse(order, { fulfillment: 'takeaway', tableId: id, items: [line] }));
    assert.throws(() => parse(order, { fulfillment: 'dine_in', items: [line] }));
  });

  it('keeps dine-in table requirement and defaults', () => {
    const id = 'a'.repeat(24);
    const parsed = parse(order, { tableId: id, items: [{ menuItemId: id, quantity: 2 }] });
    assert.equal(parsed.fulfillment, 'dine_in');
    assert.equal(parsed.paymentMethod, 'pay_at_counter');
  });

  it('formats a UTC pickup day key', () => {
    assert.match(pickupDayKey(new Date('2026-12-05T18:00:00.000Z')), /^\d{4}-\d{2}-\d{2}$/);
  });

  it('rolls preparation to ready only when every active line is ready', () => {
    const mixed = {
      status: 'preparing',
      items: [
        { prepStatus: PREP_STATUS.READY },
        { prepStatus: PREP_STATUS.PREPARING },
      ],
    };
    assert.equal(rollupStatus(mixed), 'preparing');
    const allReady = {
      status: 'preparing',
      items: [
        { prepStatus: PREP_STATUS.READY },
        { prepStatus: PREP_STATUS.READY },
      ],
    };
    assert.equal(rollupStatus(allReady), 'ready');
  });

  it('exposes takeaway source constant and front-desk create permission', () => {
    assert.equal(ORDER_SOURCE.TAKEAWAY, 'takeaway');
    assert.equal(FULFILLMENT.TAKEAWAY, 'takeaway');
    assert.equal(can({ role: 'receptionist' }, 'orders.create'), true);
    assert.equal(can({ role: 'kitchen' }, 'cash.collect'), false);
  });
});
