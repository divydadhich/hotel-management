const mongoose = require('mongoose');

const backupRecordSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['daily', 'weekly', 'monthly', 'manual', 'provider'], required: true },
    status: { type: String, enum: ['unknown', 'configured', 'running', 'verified', 'failed'], default: 'unknown' },
    provider: { type: String, default: 'mongodb_atlas' },
    snapshotId: String,
    startedAt: Date,
    completedAt: Date,
    sizeBytes: Number,
    verifiedAt: Date,
    notes: String,
    measured: { type: Boolean, default: false },
  },
  { timestamps: true }
);

backupRecordSchema.index({ kind: 1, createdAt: -1 });

module.exports = mongoose.model('BackupRecord', backupRecordSchema);
