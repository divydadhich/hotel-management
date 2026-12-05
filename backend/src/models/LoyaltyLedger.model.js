const mongoose = require('mongoose');

const LEDGER_TYPES = ['earn', 'redeem', 'refund_adjust', 'visit'];

const loyaltyLedgerSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    type: { type: String, enum: LEDGER_TYPES, required: true },
    /** Signed points delta (negative for redeem / refund clawback). */
    points: { type: Number, required: true },
    amountMinor: { type: Number, default: 0 },
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'TableSession', default: null },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
    paymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
    /** Unique per tenant for idempotent awards / refunds / redemptions. */
    idempotencyKey: { type: String, required: true },
    note: String,
  },
  { timestamps: true }
);

loyaltyLedgerSchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true });
loyaltyLedgerSchema.index({ tenantId: 1, customerId: 1, createdAt: -1 });

module.exports = mongoose.model('LoyaltyLedger', loyaltyLedgerSchema);
module.exports.LEDGER_TYPES = LEDGER_TYPES;
