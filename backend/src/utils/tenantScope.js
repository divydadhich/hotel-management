const { fail } = require('./transaction');

/** Require a document's tenantId to match the authorized restaurant context. */
function assertTenant(doc, tenantId, label = 'Record') {
  if (!doc) fail(404, `${label} not found`);
  if (String(doc.tenantId) !== String(tenantId)) fail(404, `${label} not found`);
  return doc;
}

/** Load by id only when it belongs to the authorized tenant. */
async function findOwned(Model, tenantId, id, options = {}) {
  if (!id) return null;
  const query = Model.findOne({ _id: id, tenantId });
  if (options.lean) query.lean();
  if (options.select) query.select(options.select);
  return query;
}

module.exports = { assertTenant, findOwned };
