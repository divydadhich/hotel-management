const mongoose = require('mongoose');
const Metric = require('../models/PlatformMetric.model');
const Report = require('../models/ReportArchive.model');
const Tenant = require('../models/Tenant.model');
const Order = require('../models/Order.model');
const Email = require('../models/EmailDelivery.model');
const Cleanup = require('../models/CleanupJob.model');
const Backup = require('../models/BackupRecord.model');
const Subscription = require('../models/Subscription.model');
const { now } = require('../utils/clock');
const { withLock } = require('../lib/jobLock');
async function capture() {
  if (await Metric.exists({ capturedAt: { $gte: new Date(+now() - 86400000) } })) return;
  await withLock('platform-metrics', 3600000, async () => {
    const stats = await mongoose.connection.db.stats();
    const [archive] = await Report.aggregate([
      { $match: { retentionStatus: { $ne: 'deleted' } } },
      { $group: { _id: null, bytes: { $sum: '$fileSize' } } },
    ]);
    const breakdown = {};
    for (const m of Object.values(mongoose.models)) {
      if (!m.schema.path('tenantId')) continue;
      const rows = await m
        .aggregate([{ $group: { _id: '$tenantId', bytes: { $sum: { $bsonSize: '$$ROOT' } } } }])
        .allowDiskUse(true);
      for (const row of rows) if (row._id) (breakdown[row._id] ||= {})[m.modelName] = row.bytes;
    }
    await Metric.create({
      capturedAt: now(),
      dataSize: stats.dataSize,
      storageSize: stats.storageSize,
      indexSize: stats.indexSize,
      archiveBytes: archive?.bytes || 0,
      orderCount: await Order.estimatedDocumentCount(),
      tenantCount: await Tenant.countDocuments(),
      breakdown,
      measured: true,
    });
  });
}
async function overview(year, tenantId) {
  const scope = tenantId ? { tenantId: new mongoose.Types.ObjectId(tenantId) } : {};
  const range = { $gte: new Date(Date.UTC(year, 0)), $lt: new Date(Date.UTC(year + 1, 0)) };
  const monthly = async (model, filter) =>
    model.aggregate([
      { $match: { ...filter, createdAt: range } },
      { $group: { _id: { $month: '$createdAt' }, count: { $sum: 1 } } },
    ]);
  const tenants = await Tenant.find(tenantId ? { _id: tenantId } : {})
    .select('name isActive isSuspended createdAt')
    .lean();
  const metrics = await Metric.find().sort({ capturedAt: -1 }).limit(366).select('-breakdown').lean();
  const current = await Metric.findOne().sort({ capturedAt: -1 }).lean();
  const orders = await monthly(Order, scope);
  const payments = await Subscription.aggregate([
    { $match: scope },
    { $unwind: '$paymentHistory' },
    { $match: { 'paymentHistory.paidAt': range } },
    { $group: { _id: { $month: '$paymentHistory.paidAt' }, sum: { $sum: '$paymentHistory.amount' } } },
  ]);
  const group = async (model, match, field) =>
    model.aggregate([{ $match: match }, { $group: { _id: '$tenantId', value: { $sum: field } } }]);
  const byTenant = async (model, filter, field = 1) =>
    Object.fromEntries((await group(model, { ...scope, ...filter }, field)).map((x) => [x._id, x.value]));
  const counts = await byTenant(Order, { createdAt: range });
  const tables = await byTenant(require('../models/Table.model'), { isActive: true });
  const archives = await byTenant(Report, { retentionStatus: { $ne: 'deleted' } }, '$fileSize');
  const deliveries = await Email.aggregate([
    { $match: { ...scope, createdAt: range } },
    {
      $group: {
        _id: { status: '$status', quarter: { $ceil: { $divide: [{ $month: '$createdAt' }, 3] } } },
        count: { $sum: 1 },
      },
    },
  ]);
  const reports = await Report.find({ ...scope, reportingYear: year })
    .select('tenantId downloadCount deliveryStatus quarter retentionStatus')
    .lean();
  const jobs = await Cleanup.find({ ...scope, reportingYear: year }).lean();
  const subs = await Subscription.find(scope).select('tenantId status endDate').lean();
  const rows = tenants.map((t) => {
    const id = String(t._id),
      breakdown = current?.breakdown?.[id];
    const list = reports.filter((r) => String(r.tenantId) === id);
    const job = jobs.find((x) => String(x.tenantId) === id);
    const sub = subs.find((s) => String(s.tenantId) === id);
    return {
      name: t.name,
      _id: id,
      active: t.isActive && !t.isSuspended,
      subscription: sub?.status,
      renewal: sub?.endDate,
      tables: tables[id] || 0,
      orders: counts[id] || 0,
      bytes: breakdown ? Object.values(breakdown).reduce((a, b) => a + b, 0) : null,
      breakdown,
      archives: archives[id] || 0,
      reports: list.filter((r) => r.deliveryStatus === 'generated' && r.retentionStatus !== 'deleted').length,
      downloads: list.reduce((a, r) => a + r.downloadCount, 0),
      deadline: job?.downloadDeadline,
      cleanup: job?.status,
    };
  });
  const series = Array.from({ length: 12 }, (_, i) => ({
    month: new Date(Date.UTC(year, i)).toLocaleString('en', { month: 'short', timeZone: 'UTC' }),
    orders: orders.find((x) => x._id === i + 1)?.count || 0,
    revenue: payments.find((x) => x._id === i + 1)?.sum || 0,
    newTenants: tenants.filter(
      (t) => t.createdAt?.getUTCFullYear() === year && t.createdAt.getUTCMonth() === i,
    ).length,
  }));
  const trend = metrics
    .filter((m) => m.capturedAt.getUTCFullYear() === year)
    .reverse()
    .map((m) => ({
      date: m.capturedAt.toISOString().slice(0, 10),
      primary: +(m.dataSize / 1048576).toFixed(2),
      archive: +(m.archiveBytes / 1048576).toFixed(2),
    }));
  return {
    rows,
    series,
    trend,
    deliveries,
    current: metrics[0],
    staff: await require('../models/User.model').countDocuments({
      ...scope,
      role: { $ne: 'super_admin' },
      isActive: true,
    }),
    today: await Order.countDocuments({
      ...scope,
      createdAt: { $gte: new Date(now().toISOString().slice(0, 10)) },
    }),
    failed: reports.filter((r) => r.deliveryStatus === 'failed').length,
    backup: await Backup.findOne({ status: 'verified' })
      .sort({ verifiedAt: -1 })
      .select('verifiedAt provider sizeBytes')
      .lean(),
  };
}
module.exports = { capture, overview };

