const mongoose = require('mongoose');
const fs = require('node:fs');
const path = require('node:path');
for (const file of fs.readdirSync(path.join(__dirname, '../models')).filter((x) => x.endsWith('.model.js'))) {
  require(path.join(__dirname, '../models', file));
}
const replacements = [
  ['Customer', 'tenantId_1_phone_1', 'phone'],
  ['Customer', 'tenantId_1_email_1', 'email'],
  ['InventoryItem', 'tenantId_1_sku_1', 'sku'],
];
/** Legacy indexes to drop after the compound replacement exists (Phase 9.1). */
const legacyUniqueDrops = [
  {
    model: 'Order',
    index: 'idempotencyKey_1',
    expectKey: { idempotencyKey: 1 },
  },
  {
    model: 'Table',
    index: 'tenantId_1_number_1',
    expectKey: { tenantId: 1, number: 1 },
  },
];
async function inspectIndexes(model) {
  try {
    return await model.collection.indexes();
  } catch (err) {
    if (err.code === 26) return [];
    throw err;
  }
}
async function plan() {
  const missing = [];
  const existing = (await inspectIndexes(mongoose.model('Table'))).find(
    (i) => i.name === 'tenantId_1_number_1',
  );
  const activeAlias =
    existing?.unique &&
    JSON.stringify(existing.key) === '{"tenantId":1,"number":1}' &&
    JSON.stringify(existing.partialFilterExpression) === '{"isActive":true}';
  for (const model of Object.values(mongoose.models)) {
    const delta = await model.diffIndexes();
    for (const key of delta.toCreate)
      if (!(
        activeAlias &&
        model.modelName === 'Table' &&
        JSON.stringify(key) === JSON.stringify(existing.key)
      ))
        missing.push(model.modelName + ' ' + JSON.stringify(key));
  }
  const old = [];
  for (const [name, index, field] of replacements) {
    const model = mongoose.model(name);
    const spec = (await inspectIndexes(model)).find((i) => i.name === index);
    if (spec) {
      if (
        !spec.unique ||
        !spec.sparse ||
        JSON.stringify(spec.key) !== JSON.stringify({ tenantId: 1, [field]: 1 })
      ) {
        throw new Error('Unexpected index definition: ' + name + '.' + index + '. Review it manually.');
      }
      old.push({ model, index });
    }
  }
  for (const drop of legacyUniqueDrops) {
    const model = mongoose.model(drop.model);
    const spec = (await inspectIndexes(model)).find((i) => i.name === drop.index);
    if (spec) {
      if (drop.model === 'Table' && activeAlias) continue;
      if (drop.model === 'Table' && spec.partialFilterExpression)
        throw new Error('Review existing partial table index before migration');
      if (!spec.unique || JSON.stringify(spec.key) !== JSON.stringify(drop.expectKey)) {
        throw new Error(
          'Unexpected index definition: ' + drop.model + '.' + drop.index + '. Review it manually.',
        );
      }
      old.push({ model, index: drop.index });
    }
  }
  return { missing, old, activeAlias };
}
async function check() {
  const { missing, old } = await plan();
  if (missing.length || old.length)
    throw new Error('Database indexes require migration. Run npm run db:check and npm run db:migrate.');
}
async function apply() {
  const { old, activeAlias } = await plan();
  // All replacements must build successfully before any legacy index is removed.
  for (const model of Object.values(mongoose.models)) {
    await model.createCollection();
    if (activeAlias && model.modelName === 'Table') {
      for (const [key, options] of model.schema.indexes()) {
        if (options.name !== 'unique_active_table') await model.collection.createIndex(key, options);
      }
    } else await model.createIndexes();
  }
  for (const { model, index } of old) await model.collection.dropIndex(index);
  await check();
}
if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });
  (async () => {
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
    const { missing, old } = await plan();
    console.log('Indexes to create:', missing);
    console.log(
      'Legacy indexes to replace:',
      old.map((x) => x.model.modelName + '.' + x.index),
    );
    if (process.argv.includes('--apply')) {
      await apply();
      console.log('Indexes verified');
    }
  })()
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}
module.exports = { check, apply };









































































