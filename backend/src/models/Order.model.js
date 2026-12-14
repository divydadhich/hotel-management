const mongoose = require('mongoose');
const { ORDER_STATUS, PAYMENT_STATUS } = require('../constants/orderStatus');
const { STATIONS, PREP_STATUS, ORDER_SOURCE } = require('../constants/stations');

const orderItemSchema = new mongoose.Schema({
  lineId: { type: String, required: true },
  menuItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem' },
  name: { type: String, required: true },
  image: String,
  price: { type: Number, required: true },
  discountedPrice: Number,
  variant: { name: String, price: Number },
  addons: [{ name: String, price: Number }],
  quantity: { type: Number, required: true, min: 1 },
  specialInstructions: String,
  subtotal: { type: Number, required: true },
  station: { type: String, enum: Object.values(STATIONS), default: STATIONS.KITCHEN },
  prepStatus: { type: String, enum: Object.values(PREP_STATUS), default: PREP_STATUS.QUEUED },
  stockPostedAt: Date,
  voidedAt: Date,
  voidReason: String,
}, { _id: false });

const orderSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    orderNumber: { type: String, required: true },
    tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table' },
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'TableSession', index: true },
    customerName: { type: String, trim: true },
    customerPhone: { type: String, trim: true },
    customerEmail: { type: String, trim: true },
    items: { type: [orderItemSchema], required: true },
    subtotal: { type: Number, required: true },
    discountAmount: { type: Number, default: 0 },
    couponCode: { type: String },
    taxAmount: { type: Number, default: 0 },
    taxRate: { type: Number, default: 0 },
    serviceChargeAmount: { type: Number, default: 0 },
    serviceChargeRate: { type: Number, default: 0 },
    grandTotal: { type: Number, required: true },
    status: { type: String, enum: Object.values(ORDER_STATUS), default: ORDER_STATUS.PENDING, index: true },
    paymentStatus: { type: String, enum: Object.values(PAYMENT_STATUS), default: PAYMENT_STATUS.PENDING },
    paymentMethod: { type: String, enum: ['online', 'cash', 'pay_at_counter'], default: 'online' },
    source: { type: String, enum: Object.values(ORDER_SOURCE), default: ORDER_SOURCE.STAFF },
    fulfillment: { type: String, enum: ['dine_in', 'takeaway'], default: 'dine_in', index: true },
    /** Short counter pickup token, e.g. T-023 — unique per tenant business day. */
    pickupToken: { type: String, trim: true },
    pickupDay: { type: String, trim: true },
    roundNumber: { type: Number, default: 1, min: 1 },
    placedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    guestId: { type: String, select: false },
    requestHash: { type: String, select: false },
    stockPostedAt: Date,
    currency: { type: String, default: 'INR' },
    idempotencyKey: { type: String },
    notes: String,
    estimatedReadyTime: Date,
    servedAt: Date,
    collectedAt: Date,
    completedAt: Date,
    adjustmentReason: String,
  },
  { timestamps: true }
);

orderSchema.index({ tenantId: 1, orderNumber: 1 }, { unique: true });
orderSchema.index({ tenantId: 1, status: 1 });
orderSchema.index({ tenantId: 1, tableId: 1 });
orderSchema.index({ tenantId: 1, sessionId: 1, createdAt: 1 });
orderSchema.index({ tenantId: 1, createdAt: -1 });
orderSchema.index({ tenantId: 1, fulfillment: 1, status: 1, createdAt: -1 });
orderSchema.index(
  { tenantId: 1, pickupDay: 1, pickupToken: 1 },
  { unique: true, partialFilterExpression: { pickupToken: { $type: 'string' } } }
);
orderSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  }
);

module.exports = mongoose.model('Order', orderSchema);
