const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { convertQuantity, convertUnitCost } = require('../src/utils/units');
const { movement } = require('../src/services/inventory.service');
const { can } = require('../src/constants/permissions');

describe('Phase 6 purchasing, wastage and food cost math', () => {
  it('converts litres and millilitres both ways', () => {
    assert.equal(convertQuantity(3, 'l', 'l'), 3);
    assert.equal(convertQuantity(200, 'ml', 'l'), 0.2);
    assert.equal(convertQuantity(2, 'l', 'ml'), 2000);
    assert.throws(() => convertQuantity(1, 'l', 'kg'));
  });

  it('computes the milk WAC example: 2L@60 then 3L@70 → 5L@66', () => {
    const beforeQty = 2;
    const beforeCost = 60;
    const addQty = convertQuantity(3, 'l', 'l');
    const lineCost = 210;
    const unitCost = lineCost / addQty;
    assert.equal(unitCost, 70);
    const afterQty = beforeQty + addQty;
    const wac = Number(((beforeQty * beforeCost + addQty * unitCost) / afterQty).toFixed(4));
    assert.equal(wac, 66);
    assert.equal(afterQty, 5);
  });

  it('values wastage at current WAC (0.5L of milk @66 = 33)', () => {
    const qty = convertQuantity(0.5, 'l', 'l');
    const valueLost = Number((qty * 66).toFixed(2));
    assert.equal(valueLost, 33);
    const { after } = movement(5, 'wastage', qty);
    assert.equal(after, 4.5);
  });

  it('raises milk cost per serving from 12 to 13.20 for 200ml', () => {
    const qtyInLitres = convertQuantity(200, 'ml', 'l');
    assert.equal(qtyInLitres, 0.2);
    assert.equal(Number((qtyInLitres * 60).toFixed(2)), 12);
    assert.equal(Number((qtyInLitres * 66).toFixed(2)), 13.2);
    const costPerMlBefore = convertUnitCost(60, 'l', 'ml');
    const costPerMlAfter = convertUnitCost(66, 'l', 'ml');
    assert.equal(Number((200 * costPerMlBefore).toFixed(2)), 12);
    assert.equal(Number((200 * costPerMlAfter).toFixed(2)), 13.2);
    assert.equal(Number((13.2 - 12).toFixed(2)), 1.2);
  });

  it('limits stock management to owner and manager', () => {
    assert.equal(can({ role: 'owner' }, 'stock.manage'), true);
    assert.equal(can({ role: 'manager' }, 'stock.manage'), true);
    assert.equal(can({ role: 'receptionist' }, 'stock.manage'), false);
    assert.equal(can({ role: 'kitchen' }, 'stock.manage'), false);
  });
});
