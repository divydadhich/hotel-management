const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { can } = require('../src/constants/permissions');
const { businessDateInTz } = require('../src/utils/timezone');
const { categorizePayment, summarizePayments } = require('../src/services/shift.service');

describe('Phase 7 cashier shifts', () => {
  it('computes expected cash for the verification scenario', () => {
    const opening = 1000;
    const payments = [
      { _id: '1', gateway: 'manual', method: 'manager_discount', status: 'captured', amount: 50, metadata: { type: 'discount' } },
      { _id: '2', gateway: 'cash', method: 'cash', status: 'captured', amount: 600 },
      { _id: '3', gateway: 'upi_counter', method: 'UPI', status: 'captured', amount: 400 },
      { _id: '4', gateway: 'cash', method: 'cash_refund', status: 'refunded', amount: 100, metadata: { type: 'cash_refund' } },
    ];
    const summary = summarizePayments(payments);
    assert.equal(summary.cashCollections, 600);
    assert.equal(summary.cashRefunds, 100);
    assert.equal(summary.upiCollections, 400);
    assert.equal(summary.discounts, 50);
    const expected = opening + summary.cashCollections - summary.cashRefunds;
    assert.equal(expected, 1500);
    const counted = 1480;
    const difference = counted - expected;
    assert.equal(difference, -20);
    assert.equal(categorizePayment(payments[0]), 'discount');
    assert.equal(categorizePayment(payments[3]), 'cash_refund');
  });

  it('formats business dates in Asia/Kolkata', () => {
    const middayUtc = new Date('2026-12-05T12:00:00.000Z');
    assert.match(businessDateInTz(middayUtc, 'Asia/Kolkata'), /^\d{4}-\d{2}-\d{2}$/);
  });

  it('separates shift manage and shift read permissions', () => {
    assert.equal(can({ role: 'cashier' }, 'shifts.manage'), true);
    assert.equal(can({ role: 'cashier' }, 'shifts.read'), false);
    assert.equal(can({ role: 'receptionist' }, 'shifts.manage'), true);
    assert.equal(can({ role: 'owner' }, 'shifts.read'), true);
    assert.equal(can({ role: 'accountant' }, 'shifts.read'), true);
    assert.equal(can({ role: 'kitchen' }, 'shifts.manage'), false);
  });
});
