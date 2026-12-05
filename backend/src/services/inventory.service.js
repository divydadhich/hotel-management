const crypto = require('node:crypto');
const InventoryItem = require('../models/InventoryItem.model');
const Recipe = require('../models/Recipe.model');
const StockTransaction = require('../models/StockTransaction.model');
const Purchase = require('../models/Purchase.model');
const Supplier = require('../models/Supplier.model');
const MenuItem = require('../models/MenuItem.model');
const { TRANSACTION_TYPES } = StockTransaction;
const { fail, transaction } = require('../utils/transaction');
const { convertQuantity, convertUnitCost, unitsCompatible } = require('../utils/units');

const outward = new Set(['sale_deduction', 'adjustment_subtract', 'wastage', 'transfer_out']);

function movement(stock, type, quantity) {
  quantity = Number(quantity);
  if (!Object.values(TRANSACTION_TYPES).includes(type) || !Number.isFinite(quantity) || quantity <= 0) {
    fail(422, 'Invalid stock movement');
  }
  const signed = outward.has(type) ? -quantity : quantity;
  const after = Number((stock + signed).toFixed(6));
  if (after < 0) fail(409, 'Insufficient stock');
  if (after === stock) fail(422, 'Stock precision is six decimal places');
  return { signed, after };
}

function fingerprint(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

// Called inside the surrounding purchase, preparation or opening-stock transaction.
async function postMovement(input) {
  const {
    tenantId, inventoryItemId, type, quantity, referenceType = 'manual', referenceId,
    reason, performedBy, batchNumber, expiryDate, idempotencyKey,
  } = input;
  const item = await InventoryItem.findOne({ _id: inventoryItemId, tenantId, isActive: true });
  if (!item) fail(404, 'Inventory item unavailable');

  const inputUnit = input.unit || item.unit;
  if (inputUnit !== item.unit && !unitsCompatible(inputUnit, item.unit)) {
    fail(409, `Cannot convert ${inputUnit} to stock unit ${item.unit}`);
  }
  const qtyInStock = convertQuantity(quantity, inputUnit, item.unit);

  let unitCost;
  if (input.lineCost != null) {
    const lineCost = Number(input.lineCost);
    if (!Number.isFinite(lineCost) || lineCost < 0) fail(422, 'Invalid line cost');
    if (qtyInStock <= 0) fail(422, 'Invalid stock quantity');
    unitCost = Number((lineCost / qtyInStock).toFixed(6));
  } else if (input.unitCost != null) {
    // unitCost is cost per input unit — convert to cost per stock unit
    unitCost = convertUnitCost(Number(input.unitCost), inputUnit, item.unit);
  } else {
    unitCost = Number(item.averageCost ?? 0);
  }
  if (!Number.isFinite(unitCost) || unitCost < 0) fail(422, 'Invalid stock cost');

  if (idempotencyKey) {
    const prior = await StockTransaction.findOne({ tenantId, idempotencyKey });
    if (prior) return { transaction: prior, item, replayed: true };
  }

  const { signed, after } = movement(item.currentStock, type, qtyInStock);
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
  const txn = await StockTransaction.create({
    tenantId,
    inventoryItemId,
    type,
    quantity: signed,
    unitCost,
    totalCost: Number((Math.abs(signed) * unitCost).toFixed(2)),
    stockBefore: before,
    stockAfter: after,
    referenceType,
    referenceId,
    batchNumber,
    expiryDate,
    reason,
    performedBy,
    idempotencyKey: idempotencyKey || undefined,
  });
  return { transaction: txn, item, replayed: false };
}

const recordStockTransaction = (input) => transaction(async () => {
  const result = await postMovement(input);
  return result.transaction;
});

async function refreshRecipeCosts(tenantId, inventoryItemIds = null) {
  const query = { tenantId, isActive: true };
  if (inventoryItemIds?.length) {
    query['ingredients.inventoryItemId'] = { $in: inventoryItemIds };
  }
  const recipes = await Recipe.find(query);
  const impacts = [];
  let updated = 0;
  for (const recipe of recipes) {
    const beforeCost = recipe.costPerServing;
    for (const ing of recipe.ingredients) {
      const invItem = await InventoryItem.findOne({ _id: ing.inventoryItemId, tenantId }).lean();
      if (!invItem) continue;
      if (ing.unit !== invItem.unit && !unitsCompatible(ing.unit, invItem.unit)) continue;
      // Snapshot cost in the recipe ingredient's unit
      ing.costPerUnit = convertUnitCost(invItem.averageCost || invItem.purchaseCost || 0, invItem.unit, ing.unit);
    }
    recipe.recalculateCosts();
    await recipe.save();
    updated += 1;

    const dish = await MenuItem.findOne({ _id: recipe.menuItemId, tenantId }).lean();
    if (!dish) continue;
    const selling = dish.discountedPrice ?? dish.price;
    const marginBefore = Number((selling - beforeCost).toFixed(2));
    const marginAfter = Number((selling - recipe.costPerServing).toFixed(2));
    const marginChange = Number((marginAfter - marginBefore).toFixed(2));
    if (marginChange !== 0) {
      impacts.push({
        menuItemId: dish._id,
        menuItemName: dish.name,
        costPerServingBefore: beforeCost,
        costPerServingAfter: recipe.costPerServing,
        marginBefore,
        marginAfter,
        marginChange,
      });
    }
  }
  impacts.sort((a, b) => a.marginChange - b.marginChange);
  return { updated, impacts };
}

async function recordPurchase({
  tenantId, supplierId, purchaseDate, invoiceNumber, lines, performedBy, idempotencyKey,
}) {
  if (!Array.isArray(lines) || !lines.length) fail(422, 'Add at least one purchase line');
  if (lines.length > 100) fail(422, 'Too many purchase lines');
  const key = idempotencyKey ? fingerprint([tenantId, performedBy, idempotencyKey].join(':')) : null;
  const payloadHash = fingerprint(JSON.stringify({
    supplierId, purchaseDate, invoiceNumber, lines: lines.map((l) => ({
      inventoryItemId: String(l.inventoryItemId),
      quantity: Number(l.quantity),
      unit: l.unit,
      lineCost: Number(l.lineCost),
    })),
  }));

  const prior = async () => {
    if (!key) return null;
    const existing = await Purchase.findOne({ tenantId, idempotencyKey: key }).select('+requestHash');
    if (existing && existing.requestHash !== payloadHash) {
      fail(409, 'Request key already used for a different purchase');
    }
    return existing;
  };

  try {
    return await transaction(async () => {
      const existing = await prior();
      if (existing) {
        return Purchase.findOne({ _id: existing._id, tenantId })
          .populate({ path: 'supplierId', select: 'name', match: { tenantId } });
      }

      const supplier = await Supplier.findOne({ _id: supplierId, tenantId, isActive: true });
      if (!supplier) fail(422, 'Invalid supplier');
      const when = purchaseDate ? new Date(purchaseDate) : new Date();
      if (Number.isNaN(when.getTime())) fail(422, 'Invalid purchase date');

      const builtLines = [];
      let totalCost = 0;
      const affectedIds = [];
      const movementIds = [];

      for (const line of lines) {
        const item = await InventoryItem.findOne({ _id: line.inventoryItemId, tenantId, isActive: true });
        if (!item) fail(404, `Ingredient unavailable: ${line.inventoryItemId}`);
        const qty = Number(line.quantity);
        const lineCost = Number(line.lineCost);
        const unit = line.unit || item.unit;
        if (!(qty > 0)) fail(422, `Invalid quantity for ${item.name}`);
        if (!(lineCost >= 0) || !Number.isFinite(lineCost)) fail(422, `Invalid line cost for ${item.name}`);
        if (unit !== item.unit && !unitsCompatible(unit, item.unit)) {
          fail(409, `Cannot convert ${unit} to ${item.unit} for ${item.name}`);
        }
        const quantityInStockUnit = convertQuantity(qty, unit, item.unit);
        const unitCost = Number((lineCost / quantityInStockUnit).toFixed(6));
        const averageCostBefore = item.averageCost;

        const moved = await postMovement({
          tenantId,
          inventoryItemId: item._id,
          type: 'purchase',
          quantity: qty,
          unit,
          lineCost,
          referenceType: 'purchase_order',
          reason: invoiceNumber ? `Invoice ${invoiceNumber}` : 'Supplier purchase',
          performedBy,
        });
        movementIds.push(moved.transaction._id);

        const refreshed = moved.item;
        builtLines.push({
          inventoryItemId: item._id,
          name: item.name,
          quantity: qty,
          unit,
          lineCost,
          quantityInStockUnit,
          stockUnit: item.unit,
          unitCost,
          averageCostBefore,
          averageCostAfter: refreshed.averageCost,
        });
        totalCost += lineCost;
        affectedIds.push(item._id);
      }

      const { impacts } = await refreshRecipeCosts(tenantId, affectedIds);
      const purchase = await Purchase.create({
        tenantId,
        supplierId: supplier._id,
        purchaseDate: when,
        invoiceNumber: invoiceNumber?.trim() || undefined,
        lines: builtLines,
        totalCost: Number(totalCost.toFixed(2)),
        idempotencyKey: key || undefined,
        requestHash: payloadHash,
        performedBy,
        marginImpact: impacts.filter((m) => m.marginChange < 0),
      });

      await StockTransaction.updateMany(
        { _id: { $in: movementIds }, tenantId },
        { $set: { referenceId: purchase._id } }
      );

      return Purchase.findOne({ _id: purchase._id, tenantId })
        .populate({ path: 'supplierId', select: 'name phone', match: { tenantId } });
    });
  } catch (err) {
    if (err.code === 11000 && key) {
      const existing = await prior();
      if (existing) {
        return Purchase.findOne({ _id: existing._id, tenantId })
          .populate({ path: 'supplierId', select: 'name', match: { tenantId } });
      }
    }
    throw err;
  }
}

async function recordWastage({
  tenantId, inventoryItemId, quantity, unit, reason, performedBy, idempotencyKey,
}) {
  if (!reason || String(reason).trim().length < 3) fail(422, 'Wastage reason is required');
  const key = idempotencyKey ? fingerprint([tenantId, performedBy, idempotencyKey].join(':')) : null;

  return transaction(async () => {
    if (key) {
      const prior = await StockTransaction.findOne({ tenantId, idempotencyKey: key });
      if (prior) {
        const item = await InventoryItem.findOne({ _id: prior.inventoryItemId, tenantId }).lean();
        return { transaction: prior, item, valueLost: prior.totalCost, replayed: true };
      }
    }

    const item = await InventoryItem.findOne({ _id: inventoryItemId, tenantId, isActive: true });
    if (!item) fail(404, 'Ingredient not found');
    const inputUnit = unit || item.unit;
    const qtyInStock = convertQuantity(quantity, inputUnit, item.unit);
    if (qtyInStock > item.currentStock) {
      fail(409, `Only ${item.currentStock} ${item.unit} available; cannot waste ${qtyInStock} ${item.unit}`);
    }

    const result = await postMovement({
      tenantId,
      inventoryItemId: item._id,
      type: 'wastage',
      quantity,
      unit: inputUnit,
      referenceType: 'wastage_report',
      reason: String(reason).trim(),
      performedBy,
      idempotencyKey: key || undefined,
    });

    return {
      transaction: result.transaction,
      item: result.item,
      valueLost: result.transaction.totalCost,
      replayed: false,
    };
  });
}

async function deductIngredientsForOrder({ tenantId, orderId, items, performedBy }) {
  for (const line of items) {
    const recipe = await Recipe.findOne({
      tenantId, menuItemId: line.menuItemId, isActive: true, autoDeductOnOrder: true,
    });
    if (!recipe) continue;
    for (const ingredient of recipe.ingredients) {
      const item = await InventoryItem.findOne({ _id: ingredient.inventoryItemId, tenantId, isActive: true });
      if (!item) fail(404, `Ingredient unavailable for ${ingredient.name}`);
      const qtyPerServing = convertQuantity(ingredient.quantity, ingredient.unit, item.unit);
      await postMovement({
        tenantId,
        inventoryItemId: ingredient.inventoryItemId,
        type: 'sale_deduction',
        quantity: (qtyPerServing * line.quantity) / recipe.servings,
        unit: item.unit,
        referenceType: 'order',
        referenceId: orderId,
        performedBy,
        reason: 'Kitchen preparation',
      });
    }
  }
}

async function analyzeFoodCosts(tenantId) {
  const [recipes, menuItems] = await Promise.all([
    Recipe.find({ tenantId, isActive: true })
      .populate({ path: 'menuItemId', select: 'name price discountedPrice image', match: { tenantId } })
      .lean(),
    MenuItem.find({ tenantId, isAvailable: true }).select('name price discountedPrice').lean(),
  ]);

  const withRecipe = new Set(recipes.map((r) => String(r.menuItemId?._id || r.menuItemId)));
  const missingRecipes = menuItems
    .filter((m) => !withRecipe.has(String(m._id)))
    .map((m) => ({ menuItemId: m._id, menuItemName: m.name, flags: ['missing_recipe'] }));

  const items = [];
  for (const recipe of recipes) {
    if (!recipe.menuItemId) continue;
    const flags = [];
    let ingredientCost = 0;
    let complete = true;
    for (const ing of recipe.ingredients) {
      const inv = await InventoryItem.findOne({ _id: ing.inventoryItemId, tenantId, isActive: true }).lean();
      if (!inv) {
        flags.push(`missing_ingredient:${ing.name}`);
        complete = false;
        continue;
      }
      const avg = Number(inv.averageCost || inv.purchaseCost || 0);
      if (!(avg > 0)) {
        flags.push(`missing_cost:${inv.name}`);
        complete = false;
      }
      try {
        const qtyInStock = convertQuantity(ing.quantity, ing.unit, inv.unit);
        ingredientCost += qtyInStock * avg;
      } catch {
        flags.push(`unit_mismatch:${ing.name}`);
        complete = false;
      }
    }
    const servings = recipe.servings || 1;
    const costPerServing = complete ? Number((ingredientCost / servings).toFixed(2)) : null;
    const sellingPrice = recipe.menuItemId.discountedPrice ?? recipe.menuItemId.price;
    if (!(sellingPrice > 0)) {
      flags.push('missing_selling_price');
      complete = false;
    }
    const grossProfit = complete ? Number((sellingPrice - costPerServing).toFixed(2)) : null;
    const marginPercent = complete && sellingPrice > 0
      ? Number(((grossProfit / sellingPrice) * 100).toFixed(2))
      : null;

    items.push({
      menuItemId: recipe.menuItemId._id,
      menuItemName: recipe.menuItemId.name,
      image: recipe.menuItemId.image,
      sellingPrice,
      ingredientCost: complete ? Number(ingredientCost.toFixed(2)) : null,
      costPerServing,
      servings,
      grossProfit,
      marginPercent,
      ingredientCount: recipe.ingredients.length,
      complete,
      flags,
    });
  }

  items.sort((a, b) => {
    if (a.marginPercent == null && b.marginPercent == null) return 0;
    if (a.marginPercent == null) return 1;
    if (b.marginPercent == null) return -1;
    return a.marginPercent - b.marginPercent;
  });

  const completeItems = items.filter((i) => i.complete);
  const avgMargin = completeItems.length
    ? Number((completeItems.reduce((s, a) => s + a.marginPercent, 0) / completeItems.length).toFixed(2))
    : null;

  return {
    items,
    missingRecipes,
    summary: {
      totalRecipes: items.length,
      completeRecipes: completeItems.length,
      incompleteRecipes: items.length - completeItems.length,
      dishesWithoutRecipe: missingRecipes.length,
      averageMargin: avgMargin,
      lowestMarginItem: completeItems[0] || null,
      highestMarginItem: completeItems[completeItems.length - 1] || null,
    },
  };
}

module.exports = {
  postMovement,
  recordStockTransaction,
  recordPurchase,
  recordWastage,
  deductIngredientsForOrder,
  refreshRecipeCosts,
  analyzeFoodCosts,
  movement,
  TRANSACTION_TYPES,
  convertQuantity,
  convertUnitCost,
};
