const mongoose = require('mongoose');

const emailDeliverySchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    archiveId: { type: mongoose.Schema.Types.ObjectId, ref: 'ReportArchive' },
    kind: {
      type: String,
      enum: ['quarterly_report', 'annual_report', 'download_reminder', 'deletion_warning', 'regeneration', 'cleanup_alert'],
      required: true,
    },
    to: { type: String, required: true },
    subject: { type: String, required: true },
    status: {
      type: String,
      enum: ['queued', 'sent', 'delivered', 'failed', 'bounced'],
      default: 'queued',
    },
    providerMessageId: String,
    attempt: { type: Number, default: 0 },
    lastError: String,
    nextRetryAt: Date,
    sentAt: Date,
    deliveredAt: Date,
    idempotencyKey: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
);

emailDeliverySchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true });
emailDeliverySchema.index({ status: 1, nextRetryAt: 1 });
emailDeliverySchema.index({ tenantId: 1, createdAt: -1 });

module.exports = mongoose.model('EmailDelivery', emailDeliverySchema);
