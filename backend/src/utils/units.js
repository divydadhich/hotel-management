const { fail } = require('./transaction');

/** Canonical factors: mass → grams, volume → millilitres. */
const UNIT_FACTORS = {
  mg: { family: 'mass', toBase: 0.001 },
  g: { family: 'mass', toBase: 1 },
  kg: { family: 'mass', toBase: 1000 },
  ml: { family: 'volume', toBase: 1 },
  l: { family: 'volume', toBase: 1000 },
};

const COUNT_UNITS = new Set(['pcs', 'dozen', 'box', 'packet', 'bottle', 'can', 'bunch', 'other']);

function convertQuantity(quantity, fromUnit, toUnit) {
  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty < 0) fail(422, 'Invalid quantity');
  if (!fromUnit || !toUnit) fail(422, 'Unit is required');
  if (fromUnit === toUnit) return Number(qty.toFixed(6));

  const from = UNIT_FACTORS[fromUnit];
  const to = UNIT_FACTORS[toUnit];
  if (from && to && from.family === to.family) {
    return Number(((qty * from.toBase) / to.toBase).toFixed(6));
  }
  if (COUNT_UNITS.has(fromUnit) && COUNT_UNITS.has(toUnit) && fromUnit === toUnit) {
    return Number(qty.toFixed(6));
  }
  fail(409, `Cannot convert ${fromUnit} to ${toUnit}`);
}

/** Cost of one `toUnit` given cost of one `fromUnit`. */
function convertUnitCost(costPerFromUnit, fromUnit, toUnit) {
  const cost = Number(costPerFromUnit);
  if (!Number.isFinite(cost) || cost < 0) fail(422, 'Invalid unit cost');
  if (fromUnit === toUnit) return Number(cost.toFixed(6));
  // 1 toUnit contains convertQuantity(1, toUnit, fromUnit) fromUnits
  const fromPerTo = convertQuantity(1, toUnit, fromUnit);
  return Number((cost * fromPerTo).toFixed(6));
}

function unitsCompatible(a, b) {
  if (a === b) return true;
  const fa = UNIT_FACTORS[a];
  const fb = UNIT_FACTORS[b];
  return Boolean(fa && fb && fa.family === fb.family);
}

module.exports = {
  UNIT_FACTORS,
  convertQuantity,
  convertUnitCost,
  unitsCompatible,
};
