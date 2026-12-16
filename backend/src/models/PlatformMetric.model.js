const mongoose = require('mongoose');

const platformMetricSchema = new mongoose.Schema(
  {
    capturedAt: { type: Date, default: Date.now },
    dataSize: Number,
    storageSize: Number,
    indexSize: Number,
    archiveBytes: Number,
    orderCount: Number,
    tenantCount: Number,
    measured: { type: Boolean, default: false },
    breakdown: mongoose.Schema.Types.Mixed,
  },
  { timestamps: true }
);

platformMetricSchema.index({ capturedAt: -1 });

module.exports = mongoose.model('PlatformMetric', platformMetricSchema);

