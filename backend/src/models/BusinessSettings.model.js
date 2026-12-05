const mongoose = require('mongoose');

const dayScheduleSchema = new mongoose.Schema({
  isOpen: { type: Boolean, default: true },
  openTime: { type: String, default: '09:00' },
  closeTime: { type: String, default: '22:00' },
}, { _id: false });

const businessSettingsSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, unique: true },
    taxRate: { type: Number, default: 0, min: 0, max: 100 },
    taxName: { type: String, default: 'GST' },
    serviceChargeRate: { type: Number, default: 0, min: 0, max: 100 },
    serviceChargeName: { type: String, default: 'Service Charge' },
    enableOnlinePayment: { type: Boolean, default: false },
    enableCashPayment: { type: Boolean, default: true },
    enablePayAtCounter: { type: Boolean, default: true },
    razorpayKeyId: { type: String, default: null },
    razorpayKeySecret: { type: String, default: null, select: false },
    operatingHours: {
      monday: { type: dayScheduleSchema, default: () => ({}) },
      tuesday: { type: dayScheduleSchema, default: () => ({}) },
      wednesday: { type: dayScheduleSchema, default: () => ({}) },
      thursday: { type: dayScheduleSchema, default: () => ({}) },
      friday: { type: dayScheduleSchema, default: () => ({}) },
      saturday: { type: dayScheduleSchema, default: () => ({}) },
      sunday: { type: dayScheduleSchema, default: () => ({}) },
    },
    holidays: { type: [Date], default: [] },
    closedMessage: { type: String, default: 'We are currently closed. Please visit us during our working hours.' },
    enableReviews: { type: Boolean, default: true },
    enableCoupons: { type: Boolean, default: false },
    enableStockTracking: { type: Boolean, default: false },
    notificationEmail: String,
    lowStockThreshold: { type: Number, default: 5 },
    orderConfirmationSms: { type: Boolean, default: false },
    /** Minutes a reserved table is held for a party (availability + holds). */
    bookingDurationMinutes: { type: Number, default: 90, min: 30, max: 240 },
    /** Slot grid for public availability (minutes). */
    reservationSlotMinutes: { type: Number, default: 30, min: 15, max: 60 },
    enableReservations: { type: Boolean, default: true },
    enableWaitlist: { type: Boolean, default: true },
    enableLoyalty: { type: Boolean, default: true },
    /** Points awarded per 1 major currency unit of eligible settled spend. */
    loyaltyEarnPointsPerUnit: { type: Number, default: 1, min: 0 },
    /** Major currency units granted per redeemed point (e.g. 0.1 = ₹0.10 / point). */
    loyaltyRedeemUnitPerPoint: { type: Number, default: 0.1, min: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('BusinessSettings', businessSettingsSchema);
