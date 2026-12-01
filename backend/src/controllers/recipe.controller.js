const { transaction, fail } = require('../utils/transaction');
const mongoose = require('mongoose');
const Recipe = require('../models/Recipe.model');
const InventoryItem = require('../models/InventoryItem.model');
const MenuItem = require('../models/MenuItem.model');
const ApiResponse = require('../utils/apiResponse');
const asyncHandler = require('../middleware/asyncHandler');

// Get all recipes for the tenant
const getRecipes = asyncHandler(async (req, res) => {
  const { menuItemId, page = 1, limit = 20 } = req.query;
  const query = { tenantId: req.tenantId, isActive: true };
  if (menuItemId) query.menuItemId = menuItemId;

  const skip = (Math.max(1, Number.parseInt(page) || 1) - 1) * Math.min(100, Math.max(1, Number.parseInt(limit) || 20));
  const [recipes, total] = await Promise.all([
    Recipe.find(query)
      .populate({ path: 'menuItemId', select: 'name price discountedPrice image categoryId', match: { tenantId: req.tenantId } })
      .populate({ path: 'ingredients.inventoryItemId', select: 'name unit currentStock averageCost', match: { tenantId: req.tenantId } })
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(Math.min(100, Math.max(1, Number.parseInt(limit) || 20)))
      .lean(),
    Recipe.countDocuments(query),
  ]);

  return ApiResponse.paginated(res, recipes, {
    page: Math.max(1, Number.parseInt(page) || 1),
    limit: Math.min(100, Math.max(1, Number.parseInt(limit) || 20)),
    total,
    pages: Math.ceil(total / Math.min(100, Math.max(1, Number.parseInt(limit) || 20))),
  }, 'Recipes fetched');
});

// Get a single recipe
const getRecipe = asyncHandler(async (req, res) => {
  const recipe = await Recipe.findOne({ _id: req.params.id, tenantId: req.tenantId })
    .populate({ path: 'menuItemId', select: 'name price discountedPrice image categoryId', match: { tenantId: req.tenantId } })
    .populate({ path: 'ingredients.inventoryItemId', select: 'name unit currentStock averageCost', match: { tenantId: req.tenantId } })
    .lean();
  if (!recipe) return ApiResponse.error(res, 'Recipe not found', 404);
  return ApiResponse.success(res, recipe, 'Recipe fetched');
});

// Get recipe by menu item ID
const getRecipeByMenuItem = asyncHandler(async (req, res) => {
  const recipe = await Recipe.findOne({
    tenantId: req.tenantId,
    menuItemId: req.params.menuItemId,
    isActive: true,
  })
    .populate({ path: 'menuItemId', select: 'name price discountedPrice image', match: { tenantId: req.tenantId } })
    .populate({ path: 'ingredients.inventoryItemId', select: 'name unit currentStock averageCost', match: { tenantId: req.tenantId } })
    .lean();

  // It's OK if no recipe exists yet
  return ApiResponse.success(res, recipe, recipe ? 'Recipe fetched' : 'No recipe found for this item');
});

// Create or update recipe for a menu item
const upsertRecipe = asyncHandler(async (req, res) => {
  const { menuItemId, ingredients = [], servings = 1, preparationSteps, preparationTime, autoDeductOnOrder, notes } = req.body;
  if (!Array.isArray(ingredients) || ingredients.length > 100) fail(422, 'Invalid ingredient list');
  const recipe = await transaction(async () => {
    // Serialize recipe edits for the dish, including concurrent first-time creation.
    const dish = await MenuItem.findOneAndUpdate({ _id: menuItemId, tenantId: req.tenantId }, { $inc: { __v: 1 } });
    if (!dish) fail(404, 'Menu item not found');
    const enriched = [];
    for (const ing of ingredients) {
      const item = await InventoryItem.findOne({ _id: ing.inventoryItemId, tenantId: req.tenantId, isActive: true });
      if (!item || !(Number(ing.quantity) > 0) || (ing.unit && ing.unit !== item.unit)) fail(422, 'Invalid ingredient quantity or stock unit');
      enriched.push({ inventoryItemId: item._id, name: item.name, quantity: ing.quantity,
        unit: item.unit, costPerUnit: item.averageCost || item.purchaseCost });
    }
    const filter = { tenantId: req.tenantId, menuItemId };
    const last = await Recipe.findOne(filter).sort({ version: -1 });
    await Recipe.updateMany({ ...filter, isActive: true }, { $set: { isActive: false } });
    const recipe = new Recipe({ ...filter, version: (last?.version || 0) + 1, servings,
      ingredients: enriched, preparationSteps, preparationTime, notes, autoDeductOnOrder: autoDeductOnOrder ?? last?.autoDeductOnOrder ?? false });
    recipe.recalculateCosts();
    return recipe.save();
  });
  return ApiResponse.success(res, recipe, 'Recipe saved');
});

// Delete recipe (soft delete)
const deleteRecipe = asyncHandler(async (req, res) => {
  const recipe = await Recipe.findOne({ _id: req.params.id, tenantId: req.tenantId, isActive: true });
  if (!recipe) return ApiResponse.error(res, 'Recipe not found', 404);
  recipe.isActive = false;
  await recipe.save();
  return ApiResponse.success(res, null, 'Recipe deactivated');
});

// Get food cost analysis across all recipes
const getFoodCostAnalysis = asyncHandler(async (req, res) => {
  const tenantObjectId = new mongoose.Types.ObjectId(req.tenantId);

  const recipes = await Recipe.find({ tenantId: tenantObjectId, isActive: true })
    .populate({ path: 'menuItemId', select: 'name price discountedPrice image categoryId', match: { tenantId: req.tenantId } })
    .lean();

  const analysis = recipes
    .filter((r) => r.menuItemId) // skip if menu item was deleted
    .map((r) => {
      const sellingPrice = r.menuItemId.discountedPrice || r.menuItemId.price;
      const costPerServing = r.costPerServing || 0;
      const grossProfit = sellingPrice - costPerServing;
      const marginPercent = sellingPrice > 0 ? Math.round((grossProfit / sellingPrice) * 10000) / 100 : 0;

      return {
        menuItemId: r.menuItemId._id,
        menuItemName: r.menuItemId.name,
        image: r.menuItemId.image,
        sellingPrice,
        ingredientCost: r.totalIngredientCost,
        costPerServing,
        servings: r.servings,
        grossProfit: Math.round(grossProfit * 100) / 100,
        marginPercent,
        ingredientCount: r.ingredients.length,
      };
    })
    .sort((a, b) => a.marginPercent - b.marginPercent); // lowest margin first

  const avgMargin = analysis.length > 0
    ? Math.round(analysis.reduce((s, a) => s + a.marginPercent, 0) / analysis.length * 100) / 100
    : 0;

  return ApiResponse.success(res, {
    items: analysis,
    summary: {
      totalRecipes: analysis.length,
      averageMargin: avgMargin,
      lowestMarginItem: analysis[0] || null,
      highestMarginItem: analysis[analysis.length - 1] || null,
    },
  }, 'Food cost analysis');
});

// Recalculate all recipe costs (after inventory price changes)
const recalculateAllCosts = asyncHandler(async (req, res) => {
  const recipes = await Recipe.find({ tenantId: req.tenantId, isActive: true });
  let updated = 0;

  for (const recipe of recipes) {
    for (const ing of recipe.ingredients) {
      const invItem = await InventoryItem.findOne({ _id: ing.inventoryItemId, tenantId: req.tenantId }).lean();
      if (invItem) {
        ing.costPerUnit = invItem.averageCost || invItem.purchaseCost || 0;
      }
    }
    recipe.recalculateCosts();
    await recipe.save();
    updated++;
  }

  return ApiResponse.success(res, { updated }, `${updated} recipe costs recalculated`);
});

module.exports = {
  getRecipes,
  getRecipe,
  getRecipeByMenuItem,
  upsertRecipe,
  deleteRecipe,
  getFoodCostAnalysis,
  recalculateAllCosts,
};