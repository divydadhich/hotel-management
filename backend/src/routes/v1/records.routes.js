const router = require('express').Router();
const { pipeline } = require('node:stream/promises');
const { isObjectIdOrHexString } = require('mongoose');
const { authenticate } = require('../../middleware/auth.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');
const { authorize, permit } = require('../../middleware/rbac.middleware');
const { fail } = require('../../utils/transaction');
const { logAction } = require('../../utils/auditLog');
const { now } = require('../../utils/clock');
const jobs = require('../../reporting/jobs');
const storage = require('../../reporting/storage');
const cleanup = require('../../reporting/cleanup');
const { overview } = require('../../reporting/metrics');
const Report = require('../../models/ReportArchive.model');
const Email = require('../../models/EmailDelivery.model');
const Tenant = require('../../models/Tenant.model');
const Cleanup = require('../../models/CleanupJob.model');
const platform = authorize('super_admin');
const sections = {
  reports: [
    Report,
    'tenantId reportingYear quarter reference version generatedAt fileSize retentionStatus deliveryStatus verificationStatus downloadCount lastDownloadedAt scheduledDeletionAt errorMessage volumes.fileName volumes.kind volumes.fileSize',
  ],
  activity: [
    require('../../models/AuditLog.model'),
    'tenantId userId userRole action resource resourceId result reason oldValues newValues',
  ],
  emails: [Email, 'tenantId archiveId subject status attempt sentAt deliveredAt lastError payload.preview'],
  cleanup: [
    Cleanup,
    'tenantId reportingYear status dryRun downloadDeadline holdReason eligibleCounts deletedCounts verification errorMessage',
  ],
  backups: [
    require('../../models/BackupRecord.model'),
    'snapshotId kind status provider verifiedAt completedAt sizeBytes measured',
  ],
};
function id(value) {
  if (!isObjectIdOrHexString(value)) fail(422, 'Invalid reference');
  return value;
}
function year(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 2000 || n > 2100) fail(422, 'Invalid year');
  return n;
}
function audit(req, action, resourceId, tenantId = req.tenantId, newValues) {
  return logAction({
    req,
    userId: req.user.userId,
    tenantId,
    action,
    resource: 'records',
    resourceId,
    newValues,
  });
}
router.use(authenticate);
router.get('/overview', platform, async (req, res) =>
  res.json(await overview(year(req.query.year), req.query.tenant ? id(req.query.tenant) : null)),
);
router.get('/policy', platform, (req, res) =>
  res.json({
    expireCopies: cleanup.enabled() && process.env.EXPIRE_REPORT_COPIES === 'true',
    cleanupEnabled: cleanup.enabled(),
    storage: process.env.ARCHIVE_BUCKET ? 'S3' : 'Private filesystem',
    mail: process.env.REPORT_MAIL === 'resend' ? 'Resend' : 'Local preview',
    days: Math.max(30, Number(process.env.DOWNLOAD_WINDOW_DAYS) || 30),
    reminders: jobs.reminders,
  }),
);
router.get('/platform/:section', platform, list);
router.get(
  '/mine/:section',
  resolveTenant,
  (req, res, next) =>
    permit(req.params.section === 'activity' ? 'audit.read' : 'reports.read')(req, res, next),
  list,
);
async function list(req, res) {
  const s = req.params.section,
    admin = req.user.role === 'super_admin';
  if (!Object.hasOwn(sections, s) || (!admin && !['reports', 'activity', 'cleanup'].includes(s)))
    fail(404, 'Unknown section');
  const [model, fields] = sections[s];
  const q = req.query,
    filter = admin ? (q.tenant ? { tenantId: id(q.tenant) } : {}) : { tenantId: req.tenantId };
  const page = Math.max(1, parseInt(q.page) || 1);
  if (q.year && ['reports', 'cleanup'].includes(s)) filter.reportingYear = year(q.year);
  if (q.quarter && s === 'reports') filter.quarter = String(q.quarter);
  if (q.status) filter[s === 'reports' ? 'deliveryStatus' : 'status'] = String(q.status);
  if (q.download && s === 'reports') filter.downloadCount = q.download === 'yes' ? { $gt: 0 } : 0;
  if (q.from || q.to) {
    filter.createdAt = {};
    if (q.from) filter.createdAt.$gte = new Date(q.from);
    if (q.to) filter.createdAt.$lt = new Date(+new Date(q.to) + 86400000);
  }
  if (q.search) {
    const regex = new RegExp(
      String(q.search)
        .slice(0, 60)
        .replace(/[^\w .-]/g, '')
        .replaceAll('.', '[.]'),
      'i',
    );
    const keys = {
      reports: ['reference'],
      emails: ['subject'],
      activity: ['action', 'reason', 'resource'],
      cleanup: ['holdReason'],
      backups: ['provider'],
    };
    filter.$or = keys[s].map((k) => ({ [k]: regex }));
  }
  const rows = await model
    .find(filter)
    .select('createdAt ' + fields)
    .sort({ createdAt: -1, _id: -1 })
    .skip((page - 1) * 20)
    .limit(20)
    .lean();
  if (s === 'reports') {
    const deadlines = await Cleanup.find({
      tenantId: { $in: rows.map((r) => r.tenantId) },
      reportingYear: { $in: rows.map((r) => r.reportingYear) },
    }).lean();
    for (const row of rows) {
      const job = deadlines.find(
        (j) => String(j.tenantId) === String(row.tenantId) && j.reportingYear === row.reportingYear,
      );
      row.scheduledDeletionAt = job?.downloadDeadline || row.scheduledDeletionAt;
      row.cleanupStatus = job?.status;
    }
  }
  if (s === 'activity') {
    const { redact } = require('../../utils/auditLog');
    for (const row of rows) {
      row.oldValues = redact(row.oldValues);
      row.newValues = redact(row.newValues);
    }
  }
  res.json({ rows, total: await model.countDocuments(filter) });
}
router.post('/generate', resolveTenant, permit('reports.manage'), async (req, res) => {
  const r = await jobs.schedule(req.tenant, year(req.body.year), req.body.quarter, req.user.userId, true);
  await audit(req, 'report.request', r._id);
  res.status(202).json({ reference: r.reference });
});
router.get('/download/:id/:index', resolveTenant, permit('reports.read'), async (req, res) => {
  const r = await Report.findOne({
    _id: id(req.params.id),
    tenantId: req.tenantId,
    verificationStatus: 'verified',
    retentionStatus: { $nin: ['eligible', 'deleted'] },
  });
  const index = Number(req.params.index);
  const v = Number.isInteger(index) && r?.volumes[index];
  if (!v || !v.storageKey.startsWith(req.tenantId + '/')) fail(404, 'File unavailable');
  await storage.verify(v);
  const stream = await storage.open(v.storageKey);
  res.attachment(r.reference + '-' + v.fileName).set('Cache-Control', 'private, no-store');
  await pipeline(stream, res);
  await Report.updateOne(
    { _id: r._id, tenantId: req.tenantId },
    {
      $inc: { downloadCount: 1 },
      $set: { downloadStatus: 'downloaded', lastDownloadedAt: now(), lastDownloadedBy: req.user.userId },
    },
  );
  await audit(req, 'report.download', r._id, req.tenantId, { file: v.fileName });
});
router.post('/admin/:section/:id/:action', platform, async (req, res) => {
  const { section, action } = req.params;
  const ref = id(req.params.id);
  if (!['reports', 'cleanup', 'emails'].includes(section)) fail(404, 'Invalid action');
  const record = await sections[section][0].findById(ref);
  if (!record) fail(404, 'Record unavailable');
  const tenant = await Tenant.findById(record.tenantId);
  if (!tenant) fail(404, 'Restaurant unavailable');
  if (section === 'reports' && action === 'regenerate')
    await jobs.schedule(tenant, record.reportingYear, record.quarter, req.user.userId, true);
  else if (
    section === 'reports' &&
    action === 'resend' &&
    record.verificationStatus === 'verified' &&
    !['eligible', 'deleted'].includes(record.retentionStatus)
  )
    await jobs.reportMail(tenant, record, '-resend-' + Math.floor(Date.now() / 60000));
  else if (section === 'emails' && action === 'retry' && ['failed', 'bounced'].includes(record.status)) {
    await jobs.enqueue(
      tenant,
      record.archiveId ? { _id: record.archiveId } : null,
      record.id + '-retry-' + Math.floor(Date.now() / 60000),
      record.kind,
      record.subject,
      record.payload.message,
    );
  } else if (section === 'cleanup' && action === 'preview') await cleanup.processYear(ref, true);
  else if (section === 'cleanup' && ['pause', 'resume', 'extend'].includes(action)) {
    const update =
      action === 'pause'
        ? { $set: { status: 'paused', holdReason: 'Administrative hold' } }
        : action === 'resume'
          ? { $set: { status: 'scheduled' }, $unset: { holdReason: 1, errorMessage: 1 } }
          : {
              $max: {
                downloadDeadline: new Date(Math.max(+now(), +record.downloadDeadline || 0) + 30 * 86400000),
              },
            };
    const result = await Cleanup.updateOne({ _id: ref, status: { $ne: 'completed' } }, update);
    if (!result.matchedCount) fail(409, 'Job already completed');
  } else fail(422, 'Action unavailable');
  await audit(req, section + '.' + action, ref, tenant._id);
  res.json({ success: true });
});
module.exports = router;




