const mongoose = require('mongoose');

const cleanupJobSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
    reportingYear: { type: Number, required: true },
    status: {
      type: String,
      enum: ['scheduled', 'paused', 'running', 'verified', 'completed', 'failed', 'skipped'],
      default: 'scheduled',
    },
    dryRun: { type: Boolean, default: true },
    downloadDeadline: Date,
    eligibleCounts: { type: mongoose.Schema.Types.Mixed, default: {} },
    deletedCounts: { type: mongoose.Schema.Types.Mixed, default: {} },
    checkpoint: { type: mongoose.Schema.Types.Mixed, default: {} },
    verification: { type: mongoose.Schema.Types.Mixed, default: {} },
    holdReason: String,
    errorMessage: String,
    startedAt: Date,
    finishedAt: Date,
    lockUntil: Date,
    lockOwner: String,
    idempotencyKey: { type: String, required: true },
  },
  { timestamps: true }
);

cleanupJobSchema.index({ tenantId: 1, reportingYear: 1 }, { unique: true });
cleanupJobSchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true });
cleanupJobSchema.index({ status: 1, downloadDeadline: 1 });

module.exports = mongoose.model('CleanupJob', cleanupJobSchema);
