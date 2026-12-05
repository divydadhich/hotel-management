const mongoose = require('mongoose');

const purchaseLineSchema = new mongoose.Schema(
  {
    inventoryItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryItem', required: true },
    name: { type: String, required: true },
    quantity: { type: Number, required: true, min: 0 },
    unit: { type: String, required: true },
    lineCost: { type: Number, required: true, min: 0 },
    quantityInStockUnit: { type: Number, required: true, min: 0 },
    stockUnit: { type: String, required: true },
    unitCost: { type: Number, required: true, min: 0 },
    averageCostBefore: { type: Number, default: 0 },
    averageCostAfter: { type: Number, default: 0 },
  },
  { _id: false }
);

const purchaseSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    purchaseDate: { type: Date, required: true },
    invoiceNumber: { type: String, trim: true, maxlength: 80 },
    lines: { type: [purchaseLineSchema], required: true },
    totalCost: { type: Number, required: true, min: 0 },
    idempotencyKey: { type: String },
    requestHash: { type: String, select: false },
    performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    marginImpact: [{
      menuItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem' },
      menuItemName: String,
      costPerServingBefore: Number,
      costPerServingAfter: Number,
      marginBefore: Number,
      marginAfter: Number,
      marginChange: Number,
    }],
  },
  { timestamps: true }
);

purchaseSchema.index({ tenantId: 1, createdAt: -1 });
purchaseSchema.index({ tenantId: 1, supplierId: 1, purchaseDate: -1 });
purchaseSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

module.exports = mongoose.model('Purchase', purchaseSchema);
