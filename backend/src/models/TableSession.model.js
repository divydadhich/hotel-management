const mongoose = require('mongoose');

const tableSessionSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
    tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', required: true },
    openedAt: { type: Date, default: Date.now },
    closedAt: { type: Date, default: null },
    isActive: { type: Boolean, default: true },
    customerCount: { type: Number, default: 1 },
    totalOrders: { type: Number, default: 0 },
    /** Cache of placed order grandTotals; authoritative balance is recomputed from orders + payments. */
    totalAmount: { type: Number, default: 0 },
    billNumber: { type: String },
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    /** Minor units reserved by pending online checkouts (blocks overlapping counter collection). */
    reservedMinor: { type: Number, default: 0 },
    notes: String,
    reservationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Reservation', default: null },
    waitlistId: { type: mongoose.Schema.Types.ObjectId, ref: 'WaitlistEntry', default: null },
    guestName: { type: String, trim: true },
    guestPhone: { type: String, trim: true },
    /** Loyalty visit awarded once when the settled session closes. */
    loyaltyVisitRecorded: { type: Boolean, default: false },
  },
  { timestamps: true }
);

tableSessionSchema.index({ tenantId: 1, tableId: 1, isActive: 1 });
tableSessionSchema.index({ tableId: 1, tenantId: 1 }, { unique: true, partialFilterExpression: { isActive: true } });
tableSessionSchema.index(
  { tenantId: 1, billNumber: 1 },
  {
    unique: true,
    partialFilterExpression: {
      billNumber: { $type: 'string' },
    },
  }
);

module.exports = mongoose.model('TableSession', tableSessionSchema);
