const mongoose = require('mongoose');

/**
 * Discrete slot locks for a table. Creating overlapping holds fails with duplicate key,
 * so two guests cannot claim the last table for the same window concurrently.
 */
const reservationHoldSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
    tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', required: true },
    slotStart: { type: Date, required: true },
    reservationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Reservation', required: true },
  },
  { timestamps: true }
);

reservationHoldSchema.index(
  { tenantId: 1, tableId: 1, slotStart: 1 },
  { unique: true }
);
reservationHoldSchema.index({ reservationId: 1 });

module.exports = mongoose.model('ReservationHold', reservationHoldSchema);
