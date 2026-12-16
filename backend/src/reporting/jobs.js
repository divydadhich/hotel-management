const { randomUUID } = require('node:crypto');
const { DateTime } = require('luxon');
const { now } = require('../utils/clock');
const { local, period } = require('./period');
const { withLock } = require('../lib/jobLock');
const { generate } = require('./export');
const { logAction } = require('../utils/auditLog');
const Report = require('../models/ReportArchive.model');
const Tenant = require('../models/Tenant.model');
const Email = require('../models/EmailDelivery.model');
const Cleanup = require('../models/CleanupJob.model');
const { fail } = require('../utils/transaction');
const storage = require('./storage');
const fs = require('node:fs/promises');
const path = require('node:path');
const retry = () => new Date(+now() + 600000);
const windowDays = () => Math.max(30, Number(process.env.DOWNLOAD_WINDOW_DAYS) || 30);
async function schedule(t, year, quarter, userId, regenerate = false) {
  const data = period(t, year, quarter);
  const scope = { tenantId: t._id, reportingYear: year, quarter };
  if (quarter === 'annual')
    await Cleanup.updateOne(
      { tenantId: t._id, reportingYear: year },
      { $setOnInsert: { downloadDeadline: data.scheduledDeletionAt, idempotencyKey: String(year) } },
      { upsert: true },
    );
  const last = await Report.findOne(scope).sort({ version: -1 });
  if (last && regenerate && last.deliveryStatus === 'generated' && Date.now() - last.createdAt < 60000)
    fail(429, 'Please wait one minute before regenerating this report');
  if (last && (!regenerate || !['generated', 'failed'].includes(last.deliveryStatus))) return last;
  const version = (last?.version || 0) + 1;
  const idempotencyKey = [year, quarter, version].join('-');
  const reference = idempotencyKey + '-' + randomUUID().slice(0, 8);
  return Report.findOneAndUpdate(
    { tenantId: t._id, idempotencyKey },
    { $setOnInsert: { ...data, reference, version, generatedBy: userId } },
    { upsert: true, returnDocument: 'after' },
  );
}
const ownerAddress = async (t) => {
  const owner = await require('../models/User.model')
    .findOne({ tenantId: t._id, role: 'owner', isActive: true })
    .select('email')
    .lean();
  return owner?.email;
};
async function enqueue(t, r, key, kind, subject, message) {
  const to = await ownerAddress(t);
  const selector = { tenantId: t._id, idempotencyKey: key };
  return Email.findOneAndUpdate(
    selector,
    {
      $setOnInsert: {
        archiveId: r?._id,
        to: to || 'unavailable',
        kind,
        subject,
        payload: { message },
        status: to ? 'queued' : 'failed',
        lastError: to ? undefined : 'Owner address missing',
      },
    },
    { upsert: true, returnDocument: 'after' },
  );
}
async function reportMail(t, r, suffix = '') {
  const label = r.reportingYear + ' ' + r.quarter;
  return enqueue(
    t,
    r,
    r.reference + suffix,
    r.quarter === 'annual' ? 'annual_report' : 'quarterly_report',
    t.name + ' | Business report | ' + label,
    'Your ' +
      label +
      ' business records are ready. Sign in to download the summary PDF and the complete ZIP with detailed PDF volumes, CSV and JSON. Current scheduled cleanup date for eligible records: ' +
      DateTime.fromJSDate(r.scheduledDeletionAt, { zone: r.timezone }).toISODate() +
      '.',
  );
}
async function buildReport(id) {
  return withLock('report:' + id, 3600000, async () => {
    const r = await Report.findById(id);
    if (!r || !['scheduled', 'generating'].includes(r.deliveryStatus)) return;
    const t = await Tenant.findById(r.tenantId);
    if (!t) return;
    r.deliveryStatus = 'generating';
    await r.save();
    try {
      const result = await generate(t, r);
      Object.assign(r, result, {
        generatedAt: now(),
        deliveryStatus: 'generated',
        verificationStatus: 'verified',
      });
      await require('./cleanup').verifyYear(r);
      await r.save();
      await logAction({
        tenantId: t._id,
        userId: r.generatedBy,
        action: 'report.generated',
        resource: 'report',
        resourceId: r._id,
        newValues: { reference: r.reference, bytes: r.fileSize },
      });
    } catch (e) {
      r.deliveryStatus = 'failed';
      r.errorMessage = 'Report generation failed. Review worker logs.';
      await r.save();
      throw e;
    }
    await reportMail(t, r);
    r.mailQueued = true;
    await r.save();
  });
}
async function provider(route, options = {}) {
  const response = await fetch('https://api.resend.com/emails' + route, {
    ...options,
    headers: {
      Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
      'Content-Type': 'application/json',
      ...options.headers,
    },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error('Mail provider HTTP ' + response.status);
  return response.json();
}
async function deliver(id) {
  return withLock('mail:' + id, 180000, async () => {
    const job = await Email.findById(id);
    if (!job || !['sent', 'queued'].includes(job.status) || job.nextRetryAt > now() || job.payload?.preview)
      return;
    const tenant = await Tenant.findById(job.tenantId);
    try {
      if (job.status === 'sent') {
        if (process.env.REPORT_MAIL !== 'resend') return;
        const result = await provider('/' + encodeURIComponent(job.providerMessageId));
        if (['delivered', 'opened', 'clicked'].includes(result.last_event)) {
          job.status = 'delivered';
          job.deliveredAt = now();
          if (job.kind === 'annual_report') {
            const report = await Report.findOne({ _id: job.archiveId, tenantId: job.tenantId });
            if (report) {
              const deadline = new Date(
                Math.max(+report.scheduledDeletionAt, +now() + windowDays() * 86400000),
              );
              await Cleanup.updateOne(
                { tenantId: job.tenantId, reportingYear: report.reportingYear },
                {
                  $max: { downloadDeadline: deadline },
                  $setOnInsert: { idempotencyKey: String(report.reportingYear) },
                },
                { upsert: true },
              );
            }
          }
        } else if (['bounced', 'failed', 'complained', 'suppressed'].includes(result.last_event))
          job.status = 'bounced';
        else job.nextRetryAt = retry();
      } else {
        job.attempt++;
        await job.save();
        if (!tenant || (await ownerAddress(tenant)) !== job.to) throw Error('Owner address changed');
        const link = new URL('/data-archives', process.env.FRONTEND_URL).href;
        const html =
          '<div style="font:16px Arial;color:#163832;max-width:600px;margin:auto"><h2>Restaurant records</h2><p>' +
          job.payload.message +
          '</p><p><a style="color:#126856" href="' +
          link +
          '">Open secure download centre</a></p><p>HotelSaaS</p></div>';
        const body = {
          from: process.env.REPORT_FROM || 'reports@example.invalid',
          to: [job.to],
          subject: job.subject,
          html,
        };
        if (job.archiveId) {
          const report = await Report.findOne({
            _id: job.archiveId,
            tenantId: job.tenantId,
            verificationStatus: 'verified',
            retentionStatus: { $nin: ['eligible', 'deleted'] },
          });
          if (!report) throw Error('Unverified report');
          const pdf = report.volumes.find((v) => v.kind === 'pdf');
          if (pdf && pdf.fileSize < 4000000) {
            await storage.verify(pdf);
            const chunks = [];
            for await (const chunk of await storage.open(pdf.storageKey)) chunks.push(chunk);
            body.attachments = [
              { filename: report.reference + '.pdf', content: Buffer.concat(chunks).toString('base64') },
            ];
          }
        }
        if (process.env.REPORT_MAIL !== 'resend') {
          const dir = path.join(storage.root, 'mail-preview');
          await fs.mkdir(dir, { recursive: true, mode: 0o700 });
          const transport = require('nodemailer').createTransport({
            streamTransport: true,
            buffer: true,
            newline: 'unix',
          });
          const preview = await transport.sendMail({
            ...body,
            attachments: body.attachments?.map((a) => ({ ...a, encoding: 'base64' })),
          });
          await fs.writeFile(path.join(dir, job.id + '.eml'), preview.message, { mode: 0o600 });
          job.payload = { ...job.payload, preview: true };
          job.lastError = 'Local preview only';
        } else {
          const verified = JSON.parse(process.env.REPORT_VERIFIED_OWNERS || '{}');
          if (
            !process.env.RESEND_API_KEY ||
            !process.env.REPORT_FROM ||
            verified[String(job.tenantId)] !== job.to
          )
            throw Error('Verify owner and email configuration');
          const result = await provider('', {
            method: 'POST',
            headers: { 'Idempotency-Key': job.id },
            body: JSON.stringify(body),
          });
          job.providerMessageId = result.id;
          job.status = 'sent';
          job.sentAt = now();
          job.nextRetryAt = retry();
          job.lastError = undefined;
        }
      }
    } catch (e) {
      job.lastError = e.message.slice(0, 120);
      if (job.status === 'queued' && job.attempt >= 5) job.status = 'failed';
      job.nextRetryAt = new Date(+now() + 60000 * 2 ** Math.min(6, job.attempt));
    }
    await job.save();
    await logAction({
      tenantId: job.tenantId,
      action: 'email.' + (job.payload.preview ? 'preview' : job.status),
      resource: 'email',
      resourceId: job._id,
    });
  });
}
const reminders = ['12-01', '12-15', '12-31', '01-15', '01-25', '01-31'];
async function calendar(t) {
  const date = local(t);
  const previous = date.startOf('quarter').minus({ days: 1 });
  const first = DateTime.fromJSDate(t.createdAt, { zone: date.zoneName }).startOf('quarter');
  const start = DateTime.fromISO(process.env.REPORT_START || '2026-01-01', { zone: date.zoneName }).startOf(
    'quarter',
  );
  if (!start.isValid) fail(422, 'Invalid REPORT_START');
  for (let q = first > start ? first : start; q <= previous; q = q.plus({ months: 3 })) {
    await schedule(t, q.year, 'Q' + q.quarter);
    if (q.quarter === 4) await schedule(t, q.year, 'annual');
  }
  const day = date.toFormat('MM-dd');
  if (reminders.includes(day)) {
    const year = date.month === 12 ? date.year : date.year - 1;
    const cleanup = await Cleanup.findOne({ tenantId: t._id, reportingYear: year });
    const deadline = cleanup?.downloadDeadline
      ? DateTime.fromJSDate(cleanup.downloadDeadline, { zone: date.zoneName }).toISODate()
      : year + 1 + '-02-01';
    await enqueue(
      t,
      null,
      year + '-' + day,
      'deletion_warning',
      'Download your ' + year + ' restaurant records',
      'Download your ' +
        year +
        ' records before ' +
        deadline +
        '. Eligible records may be permanently removed from that date. Protected records follow their retention policy.',
    );
  }
}
let nextCalendar = 0;
async function tick() {
  const logger = require('../utils/logger');
  const safe = async (work) => {
    try {
      await work();
    } catch (err) {
      logger.error('Report worker: ' + err.message);
    }
  };
  if (Date.now() >= nextCalendar)
    await withLock('calendar', 300000, async () => {
      for await (const tenant of Tenant.find({ isActive: true, isSuspended: false }).cursor()) {
        await safe(() => calendar(tenant));
      }
      nextCalendar = Date.now() + 900000;
    });
  for (const r of await Report.find({ deliveryStatus: { $in: ['scheduled', 'generating'] } })
    .sort({ createdAt: 1 })
    .limit(5))
    await safe(() => buildReport(r.id));
  // Repair a queue insertion interrupted after an export was committed.
  for (const r of await Report.find({ deliveryStatus: 'generated', mailQueued: { $ne: true } }).limit(10)) {
    await safe(async () => {
      await reportMail(await Tenant.findById(r.tenantId), r);
      r.mailQueued = true;
      await r.save();
    });
  }
  const jobs = await Email.find({
    status: { $in: ['queued', 'sent'] },
    'payload.preview': { $ne: true },
    $or: [{ nextRetryAt: null }, { nextRetryAt: { $lte: now() } }],
  }).limit(20);
  for (const job of jobs) await safe(() => deliver(job.id));
  for (const c of await Cleanup.find({
    downloadDeadline: { $lte: now() },
    status: { $in: ['scheduled', 'running'] },
  }).limit(5))
    await safe(() => require('./cleanup').processYear(c.id));
  await safe(() => require('./cleanup').expireCopies());
  await safe(() => require('./metrics').capture());
  await safe(() => require('./backup').daily());
}
function start() {
  let active,
    stopping = false;
  function run() {
    if (stopping || active) return;
    active = tick()
      .catch((e) => require('../utils/logger').error(e.message))
      .finally(() => {
        active = null;
      });
  }
  const timer = setInterval(run, 60000);
  run();
  return async () => {
    stopping = true;
    clearInterval(timer);
    await active;
  };
}
module.exports = { enqueue, start, tick, schedule, calendar, deliver, buildReport, reportMail, reminders };



