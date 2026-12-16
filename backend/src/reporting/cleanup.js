const { createInterface } = require('node:readline');
const { now } = require('../utils/clock');
const { transaction, fail } = require('../utils/transaction');
const { withLock } = require('../lib/jobLock');
const Cleanup = require('../models/CleanupJob.model');
const Report = require('../models/ReportArchive.model');
const Email = require('../models/EmailDelivery.model');
const Notification = require('../models/Notification.model');
const Audit = require('../models/AuditLog.model');
const storage = require('./storage');
const { reminders } = require('./jobs');
const { payment } = require('./export');
const enabled = () => process.env.CLEANUP_ENABLED === 'true' && process.env.CLEANUP_DRY_RUN === 'false';
async function* records(r, name) {
  const source = r.volumes.find((v) => v.fileName === name + '.json');
  const reader = createInterface({ input: await storage.open(source.storageKey), crlfDelay: Infinity });
  let count = 0;
  for await (const line of reader) {
    if (line === '[]') continue;
    const content = line.replace(/^\[/, '').replace(/[,\]]$/, '');
    count++;
    yield JSON.parse(content);
  }
  if (count !== r.recordCounts[name]) throw Error('Source count mismatch');
}
async function verifyYear(r) {
  if (r.verificationStatus !== 'verified' || !r.volumes.some((v) => v.kind === 'zip'))
    throw Error('Annual package missing');
  for (const v of r.volumes) await storage.verify(v);
  let received = 0;
  for await (const p of records(r, 'Payment')) {
    const category = payment(p);
    if (category && category !== 'Bill discounts')
      received += Math.round(p.amount * 100) * (category === 'Refunds' ? -1 : 1);
  }
  if (received !== Math.round(r.financialTotals.netReceipts * 100))
    throw Error('Receipt reconciliation failed');
  let total = 0;
  for await (const o of records(r, 'Order'))
    if (o.status === 'completed') total += Math.round(o.grandTotal * 100);
  if (total !== Math.round((r.financialTotals.grandTotal || 0) * 100))
    throw Error('Order reconciliation failed');
}
async function processYear(id, preview = false) {
  return withLock('cleanup:' + id, 3600000, async () => {
    const job = await Cleanup.findById(id);
    if (!job || job.status === 'completed') return;
    const scope = { tenantId: job.tenantId, reportingYear: job.reportingYear };
    const r = await Report.findOne({ ...scope, quarter: 'annual' }).sort({ version: -1 });
    const dry = preview || !enabled();
    try {
      if (!r) fail(409, 'Annual report unavailable');
      await verifyYear(r);
      if (!dry) {
        if (
          job.holdReason ||
          job.status === 'paused' ||
          !job.downloadDeadline ||
          job.downloadDeadline > now()
        )
          fail(409, 'Cleanup is on hold or outside its window');
        const sent = await Email.find({
          tenantId: r.tenantId,
          status: 'delivered',
          $or: [
            { archiveId: r._id },
            { idempotencyKey: { $in: reminders.map((day) => job.reportingYear + '-' + day) } },
          ],
        }).lean();
        const recipient = await require('../models/User.model').findOne({
          tenantId: r.tenantId,
          role: 'owner',
          isActive: true,
        });
        const delivered = sent.filter((e) => e.to === recipient?.email);
        if (
          !delivered.some(
            (e) => String(e.archiveId) === r.id && e.deliveredAt && +now() - e.deliveredAt >= 30 * 86400000,
          ) ||
          reminders.some((day) => !delivered.some((e) => e.idempotencyKey === job.reportingYear + '-' + day))
        )
          fail(409, 'Delivery evidence incomplete');
      }
      let count = 0;
      // Only read, non-business notifications explicitly marked disposable.
      for await (const row of records(r, 'Notification')) {
        if (!row.isRead || row.type !== 'temporary' || !row.updatedAt) continue;
        const match = {
          tenantId: r.tenantId,
          _id: row._id,
          isRead: true,
          type: 'temporary',
          updatedAt: new Date(row.updatedAt),
          createdAt: { $gte: r.periodStart, $lt: r.periodEnd },
          'metadata.retentionHold': { $ne: true },
        };
        if (dry) {
          if (await Notification.exists(match)) count++;
          continue;
        }
        await transaction(async () => {
          const locked = await Cleanup.findOneAndUpdate(
            {
              _id: id,
              status: { $in: ['scheduled', 'running'] },
              downloadDeadline: { $lte: now() },
              holdReason: null,
            },
            { $set: { status: 'running', dryRun: false, 'checkpoint.lastId': row._id } },
          );
          if (!locked || !enabled()) fail(409, 'Cleanup paused');
          const removed = await Notification.deleteOne(match);
          if (removed.deletedCount) {
            await Cleanup.updateOne({ _id: id }, { $inc: { 'deletedCounts.notifications': 1 } });
            await Audit.create({
              tenantId: r.tenantId,
              action: 'cleanup.delete',
              resource: 'notification',
              resourceId: row._id,
              newValues: { reference: r.reference },
            });
          }
        });
      }
      const update = {
        eligibleCounts: { notifications: count },
        verification: { checkedAt: now(), reference: r.reference },
      };
      if (!preview)
        Object.assign(update, { status: dry ? 'verified' : 'completed', finishedAt: now(), dryRun: dry });
      await Cleanup.updateOne(
        { _id: id, ...(!preview ? { status: { $in: ['scheduled', 'running'] } } : {}) },
        { $set: update },
      );
      return update;
    } catch (e) {
      if (!preview)
        await Cleanup.updateOne(
          { _id: id, status: { $ne: 'paused' } },
          {
            $set: {
              status: 'paused',
              holdReason: 'Verification or delivery incomplete',
              errorMessage: e.message.slice(0, 120),
            },
          },
        );
      throw e;
    }
  });
}
// Expire generated copies only after a live, verified cleanup for the same period.
// Never delete a directory, bucket, raw business record or an unrecognised key.
async function expireCopies() {
  if (!enabled() || process.env.EXPIRE_REPORT_COPIES !== 'true') return;
  const deadline = new Date(+now() - Math.max(30, Number(process.env.DOWNLOAD_WINDOW_DAYS) || 30) * 86400000);
  const finished = await Cleanup.find({
    status: 'completed',
    dryRun: false,
    holdReason: null,
    downloadDeadline: { $lte: now() },
  })
    .select('tenantId reportingYear finishedAt')
    .lean();
  if (!finished.length) return;
  const candidates = await Report.find({
    $or: finished.map((j) => ({
      tenantId: j.tenantId,
      reportingYear: j.reportingYear,
      generatedAt: { $lte: j.finishedAt },
    })),
    retentionStatus: { $in: ['active', 'eligible'] },
    deliveryStatus: 'generated',
    verificationStatus: 'verified',
    holdReason: null,
    generatedAt: { $lte: deadline },
    scheduledDeletionAt: { $lte: now() },
  })
    .sort({ generatedAt: 1 })
    .limit(50);
  for (const report of candidates)
    await withLock('expire:' + report.id, 3600000, async () => {
      const scope = { tenantId: report.tenantId, reportingYear: report.reportingYear };
      const job = await Cleanup.findOne({
        ...scope,
        status: 'completed',
        dryRun: false,
        holdReason: null,
        downloadDeadline: { $lte: now() },
      });
      if (!job || !job.verification?.reference || report.generatedAt > job.finishedAt) return;
      const annual = await Report.findOne({ ...scope, quarter: 'annual' }).sort({ version: -1 });
      if (
        !annual ||
        annual.reference !== job.verification.reference ||
        annual.holdReason ||
        annual.retentionStatus === 'held'
      )
        return;
      const prefix =
        [String(report.tenantId), report.reportingYear, report.quarter, report.reference].join('/') + '/';
      if (
        !report.volumes.length ||
        report.volumes.some(
          (v) => v.storageKey !== prefix + v.fileName || !/^[A-Za-z0-9_.-]+$/.test(v.fileName),
        )
      )
        throw Error('Unsafe archive key');
      if (report.retentionStatus === 'active') {
        await verifyYear(report);
        const claim = await Report.updateOne(
          { _id: report._id, retentionStatus: 'active', holdReason: null },
          { $set: { retentionStatus: 'eligible' } },
        );
        if (!claim.modifiedCount) return;
      }
      for (const volume of report.volumes) await storage.expire(volume.storageKey);
      await Report.updateOne({ _id: report._id }, { $set: { retentionStatus: 'deleted' } });
      await Audit.create({
        tenantId: report.tenantId,
        resource: 'report',
        resourceId: report._id,
        action: 'report.expired',
        newValues: { reference: report.reference, bytes: report.fileSize },
      });
    });
}
module.exports = { processYear, enabled, verifyYear, expireCopies };

