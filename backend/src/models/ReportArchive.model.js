const mongoose = require('mongoose');

const STATUS = [
  'scheduled',
  'generating',
  'generated',
  'queued',
  'sent',
  'delivered',
  'failed',
  'bounced',
  'downloaded',
];

const reportArchiveSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    reportingYear: { type: Number, required: true },
    quarter: { type: String, enum: ['Q1', 'Q2', 'Q3', 'Q4', 'annual'], required: true },
    reportType: { type: String, enum: ['quarterly', 'annual', 'export'], required: true },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    timezone: { type: String, default: 'Asia/Kolkata' },
    reference: { type: String, required: true },
    version: { type: Number, default: 1 },
    storageKey: String,
    fileName: String,
    mimeType: { type: String, default: 'application/pdf' },
    fileSize: { type: Number, default: 0 },
    checksum: String,
    volumes: [{
      storageKey: String,
      fileName: String,
      fileSize: Number,
      checksum: String,
      kind: { type: String, enum: ['pdf', 'csv', 'json', 'zip'] },
    }],
    recordCounts: { type: mongoose.Schema.Types.Mixed, default: {} },
    financialTotals: { type: mongoose.Schema.Types.Mixed, default: {} },
    verificationStatus: { type: String, enum: ['pending', 'verified', 'mismatch', 'unreadable'], default: 'pending' },
    deliveryStatus: { type: String, enum: STATUS, default: 'scheduled' },
    downloadStatus: { type: String, enum: ['none', 'downloaded'], default: 'none' },
    downloadCount: { type: Number, default: 0 },
    lastDownloadedAt: Date,
    lastDownloadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    generatedAt: Date,
    mailQueued: Boolean,
    generatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    scheduledDeletionAt: Date,
    retentionStatus: { type: String, enum: ['active', 'held', 'eligible', 'paused', 'deleted'], default: 'active' },
    holdReason: String,
    errorMessage: String,
    idempotencyKey: { type: String, required: true },
  },
  { timestamps: true }
);

reportArchiveSchema.index({ tenantId: 1, reportingYear: 1, quarter: 1, reportType: 1, version: 1 }, { unique: true });
reportArchiveSchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true });
reportArchiveSchema.index({ tenantId: 1, scheduledDeletionAt: 1 });
reportArchiveSchema.index({ deliveryStatus: 1, generatedAt: -1 });

module.exports = mongoose.model('ReportArchive', reportArchiveSchema);
module.exports.REPORT_STATUS = STATUS;









































































