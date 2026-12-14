const mongoose = require('mongoose');

const dailySummarySchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
    businessDate: { type: String, required: true },
    timezone: { type: String, default: 'Asia/Kolkata' },
    orders: { type: Number, default: 0 },
    completed: { type: Number, default: 0 },
    cancelled: { type: Number, default: 0 },
    dineIn: { type: Number, default: 0 },
    takeaway: { type: Number, default: 0 },
    grossSales: { type: Number, default: 0 },
    discounts: { type: Number, default: 0 },
    refunds: { type: Number, default: 0 },
    netSales: { type: Number, default: 0 },
    taxCollected: { type: Number, default: 0 },
    paymentsCaptured: { type: Number, default: 0 },
    sourceOrderCount: { type: Number, default: 0 },
    sourcePaymentCount: { type: Number, default: 0 },
    reconciled: { type: Boolean, default: false },
    computedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

dailySummarySchema.index({ tenantId: 1, businessDate: 1 }, { unique: true });
dailySummarySchema.index({ tenantId: 1, businessDate: -1 });

module.exports = mongoose.model('DailySummary', dailySummarySchema);
