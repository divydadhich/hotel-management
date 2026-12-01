const InventoryItem = require('../models/InventoryItem.model');
const Recipe = require('../models/Recipe.model');
const StockTransaction = require('../models/StockTransaction.model');
const { TRANSACTION_TYPES } = StockTransaction;
const { fail, transaction } = require('../utils/transaction');

const outward = new Set(['sale_deduction','adjustment_subtract','wastage','transfer_out']);
function movement(stock, type, quantity) {
  quantity = Number(quantity);
  if (!Object.values(TRANSACTION_TYPES).includes(type) || !Number.isFinite(quantity) || quantity <= 0) fail(422, 'Invalid stock movement');
  const signed = outward.has(type) ? -quantity : quantity;
  const after = Number((stock + signed).toFixed(6));
  if (after < 0) fail(409, 'Insufficient stock');
  if (after === stock) fail(422, 'Stock precision is six decimal places');
  return { signed, after };
}
// Called inside the surrounding purchase, preparation or opening-stock transaction.
async function postMovement(input) {
  const { tenantId, inventoryItemId, type, quantity, referenceType = 'manual', referenceId,
    reason, performedBy, batchNumber, expiryDate } = input;
  const item = await InventoryItem.findOne({ _id: inventoryItemId, tenantId, isActive: true });
  if (!item) fail(404, 'Inventory item unavailable');
  if (input.unit && input.unit !== item.unit) fail(409, 'Recipe and ingredient stock units differ');
  const { signed, after } = movement(item.currentStock, type, quantity);
  const unitCost = Number(input.unitCost ?? item.averageCost ?? 0);
  if (!Number.isFinite(unitCost) || unitCost < 0) fail(422, 'Invalid stock cost');
  const before = item.currentStock;
  if (signed > 0 && unitCost > 0) {
    item.averageCost = Number(((before * item.averageCost + signed * unitCost) / after).toFixed(4));
    item.purchaseCost = unitCost;
    item.lastPurchaseCost = unitCost;
  }
  item.currentStock = after;
  if (batchNumber) item.batchNumber = batchNumber;
  if (expiryDate) item.expiryDate = expiryDate;
  await item.save();
  return StockTransaction.create({ tenantId, inventoryItemId, type, quantity: signed, unitCost,
    totalCost: Number((Math.abs(signed) * unitCost).toFixed(2)), stockBefore: before, stockAfter: after,
    referenceType, referenceId, batchNumber, expiryDate, reason, performedBy });
}
const recordStockTransaction = input => transaction(() => postMovement(input));
async function deductIngredientsForOrder({ tenantId, orderId, items, performedBy }) {
  for (const line of items) {
    const recipe = await Recipe.findOne({ tenantId, menuItemId: line.menuItemId, isActive: true, autoDeductOnOrder: true });
    if (!recipe) continue;
    for (const ingredient of recipe.ingredients) {
      await postMovement({ tenantId, inventoryItemId: ingredient.inventoryItemId, type: 'sale_deduction',
        quantity: ingredient.quantity * line.quantity / recipe.servings, unit: ingredient.unit,
        referenceType: 'order', referenceId: orderId, performedBy, reason: 'Kitchen preparation' });
    }
  }
}
module.exports = { postMovement, recordStockTransaction, deductIngredientsForOrder, movement, TRANSACTION_TYPES };