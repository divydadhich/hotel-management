const mongoose = require('mongoose');

const outstandingSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['table_session', 'order'], required: true },
    referenceId: { type: mongoose.Schema.Types.ObjectId, required: true },
    label: { type: String, required: true },
    balance: { type: Number, required: true, min: 0 },
    orderIds: [{ type: mongoose.Schema.Types.ObjectId }],
  },
  { _id: false }
);

const paymentRefSchema = new mongoose.Schema(
  {
    paymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', required: true },
    gateway: String,
    method: String,
    amount: Number,
    status: String,
    category: {
      type: String,
      enum: ['cash_collection', 'cash_refund', 'upi', 'digital', 'discount', 'other'],
    },
    createdAt: Date,
  },
  { _id: false }
);

const cashierShiftSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    cashierId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    /** Business calendar date (YYYY-MM-DD) in the outlet timezone when the shift opened. */
    businessDate: { type: String, required: true, index: true },
    status: { type: String, enum: ['open', 'closed'], default: 'open', index: true },
    openedAt: { type: Date, required: true },
    closedAt: Date,
    openingCash: { type: Number, required: true, min: 0 },
    expectedCash: { type: Number },
    countedCash: { type: Number },
    difference: { type: Number },
    /** short | over | balanced */
    variance: { type: String, enum: ['short', 'over', 'balanced'] },
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    closeIdempotencyKey: { type: String },
    closeRequestHash: { type: String, select: false },
    timezone: { type: String, default: 'Asia/Kolkata' },
    /** Frozen at close — later collections must not rewrite these figures. */
    snapshot: {
      cashCollections: { type: Number, default: 0 },
      cashRefunds: { type: Number, default: 0 },
      upiCollections: { type: Number, default: 0 },
      digitalCollections: { type: Number, default: 0 },
      discounts: { type: Number, default: 0 },
      outstandingTotal: { type: Number, default: 0 },
      outstanding: [outstandingSchema],
      payments: [paymentRefSchema],
    },
    notes: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true }
);

cashierShiftSchema.index({ tenantId: 1, businessDate: -1, openedAt: -1 });
cashierShiftSchema.index(
  { tenantId: 1, cashierId: 1 },
  { unique: true, partialFilterExpression: { status: 'open' } }
);
cashierShiftSchema.index(
  { tenantId: 1, closeIdempotencyKey: 1 },
  { unique: true, partialFilterExpression: { closeIdempotencyKey: { $type: 'string' } } }
);

module.exports = mongoose.model('CashierShift', cashierShiftSchema);
