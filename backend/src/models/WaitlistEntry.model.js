const mongoose = require('mongoose');

const WAITLIST_STATUS = ['waiting', 'seated', 'cancelled', 'left'];

const waitlistEntrySchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    guestName: { type: String, required: true, trim: true },
    guestPhone: { type: String, trim: true },
    partySize: { type: Number, required: true, min: 1, max: 50 },
    joinedAt: { type: Date, default: Date.now },
    status: { type: String, enum: WAITLIST_STATUS, default: 'waiting', index: true },
    source: { type: String, enum: ['guest', 'staff'], default: 'guest' },
    notes: { type: String, trim: true },
    tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', default: null },
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'TableSession', default: null },
    seatedAt: Date,
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    guestAccessToken: { type: String, required: true, select: false },
  },
  { timestamps: true }
);

waitlistEntrySchema.index({ tenantId: 1, status: 1, joinedAt: 1 });
waitlistEntrySchema.index({ tenantId: 1, guestAccessToken: 1 }, { unique: true });

module.exports = mongoose.model('WaitlistEntry', waitlistEntrySchema);
module.exports.WAITLIST_STATUS = WAITLIST_STATUS;
