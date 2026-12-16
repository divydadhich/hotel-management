const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'TableSession', index: true },
    /** Cashier shift that collected or refunded this payment (null for pre-Phase-7 / unattended online). */
    shiftId: { type: mongoose.Schema.Types.ObjectId, ref: 'CashierShift', index: true },
    amount: { type: Number, required: true },
    /** Cash tendered by guest; change = tendered - amount when recording cash. */
    tenderedAmount: { type: Number },
    changeAmount: { type: Number, default: 0 },
    currency: { type: String, default: 'INR' },
    gateway: { type: String, enum: ['razorpay', 'cash', 'manual', 'upi_counter'], required: true },
    gatewayOrderId: String,
    gatewayPaymentId: String,
    gatewaySignature: String,
    status: { type: String, enum: ['pending', 'captured', 'failed', 'refunded'], default: 'pending' },
    method: String,
    /** External UPI / counter reference — unique per tenant when set. */
    externalReference: String,
    refundId: String,
    refundAmount: Number,
    metadata: { type: mongoose.Schema.Types.Mixed },
    webhookVerified: { type: Boolean, default: false },
    idempotencyKey: { type: String },
    collectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

paymentSchema.index({tenantId:1,createdAt:-1});
paymentSchema.index({ tenantId: 1, orderId: 1 });
paymentSchema.index({ tenantId: 1, sessionId: 1, createdAt: -1 });
paymentSchema.index({ tenantId: 1, shiftId: 1, createdAt: 1 });
paymentSchema.index({ gatewayPaymentId: 1 }, { sparse: true });
paymentSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      idempotencyKey: { $type: 'string' },
    },
  }
);
paymentSchema.index(
  { tenantId: 1, externalReference: 1 },
  { unique: true, partialFilterExpression: { externalReference: { $type: 'string' } } }
);

paymentSchema.index({ gatewayOrderId: 1, gateway: 1 }, { unique: true, partialFilterExpression: { gatewayOrderId: { $type: 'string' } } });
paymentSchema.index({ gatewayPaymentId: 1, gateway: 1 }, { unique: true, partialFilterExpression: { gatewayPaymentId: { $type: 'string' } } });

module.exports = mongoose.model('Payment', paymentSchema);


