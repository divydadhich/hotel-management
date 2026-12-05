const mongoose = require('mongoose');

const RESERVATION_STATUS = ['confirmed', 'arrived', 'seated', 'cancelled', 'no_show'];

const reservationSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    reference: { type: String, required: true, trim: true },
    guestName: { type: String, required: true, trim: true },
    guestPhone: { type: String, required: true, trim: true },
    partySize: { type: Number, required: true, min: 1, max: 50 },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    status: { type: String, enum: RESERVATION_STATUS, default: 'confirmed', index: true },
    /** Soft-held table for the slot; live session only when seated. */
    tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', default: null },
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'TableSession', default: null },
    source: { type: String, enum: ['guest', 'phone', 'staff'], default: 'guest' },
    notes: { type: String, trim: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    /** Opaque token returned at booking — required (with phone) for guest self-service. */
    guestAccessToken: { type: String, required: true, select: false },
    seatedAt: Date,
    cancelledAt: Date,
    noShowAt: Date,
  },
  { timestamps: true }
);

reservationSchema.index({ tenantId: 1, reference: 1 }, { unique: true });
reservationSchema.index({ tenantId: 1, startsAt: 1, status: 1 });
reservationSchema.index({ tenantId: 1, tableId: 1, startsAt: 1, endsAt: 1 });
reservationSchema.index({ tenantId: 1, guestAccessToken: 1 }, { unique: true });

module.exports = mongoose.model('Reservation', reservationSchema);
module.exports.RESERVATION_STATUS = RESERVATION_STATUS;
