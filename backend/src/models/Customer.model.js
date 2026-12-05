const mongoose = require('mongoose');

const customerSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
    name: { type: String, trim: true },
    phone: { type: String, trim: true },
    email: { type: String, lowercase: true, trim: true },
    orderCount: { type: Number, default: 0 },
    totalSpent: { type: Number, default: 0 },
    lastOrderAt: Date,
    notes: String,
    /** Opt-in loyalty — phone alone never unlocks history; guestAccessToken required. */
    loyaltyOptIn: { type: Boolean, default: false },
    loyaltyOptInAt: Date,
    loyaltyOptOutAt: Date,
    pointsBalance: { type: Number, default: 0, min: 0 },
    visitCount: { type: Number, default: 0, min: 0 },
    lastVisitAt: Date,
    eligibleSpend: { type: Number, default: 0, min: 0 },
    guestAccessToken: { type: String, select: false },
  },
  { timestamps: true }
);

customerSchema.index(
  { tenantId: 1, guestAccessToken: 1 },
  { unique: true, partialFilterExpression: { guestAccessToken: { $type: 'string' } } }
);

customerSchema.index({ phone: 1, tenantId: 1 }, { unique: true, partialFilterExpression: { phone: { $type: 'string' } } });
customerSchema.index({ email: 1, tenantId: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } });

module.exports = mongoose.model('Customer', customerSchema);