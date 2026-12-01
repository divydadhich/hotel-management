const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, required: true },
  type: { type: String, enum: ['created', 'updated'], required: true },
  availableAt: { type: Date, default: Date.now }, lease: String, sentAt: Date,
}, { timestamps: true });
schema.index({ sentAt: 1, availableAt: 1, createdAt: 1 });
schema.index({ sentAt: 1 }, { expireAfterSeconds: 604800 });
module.exports = mongoose.model('OutboxEvent', schema);