// Independent, encrypted BSON snapshot. Keep the key outside the backup volume.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const { createInterface } = require('node:readline');
const mongoose = require('mongoose');
const { EJSON } = mongoose.mongo.BSON;
const Backup = require('../models/BackupRecord.model');
const { withLock } = require('../lib/jobLock');
const { now } = require('../utils/clock');
function config() {
  const key = Buffer.from(process.env.BACKUP_KEY || '', 'base64');
  if (key.length !== 32 || !process.env.BACKUP_DIR)
    throw Error('Configure BACKUP_DIR and a 32-byte base64 BACKUP_KEY');
  return { key, root: path.resolve(process.env.BACKUP_DIR) };
}
async function* source(session, names) {
  for (const name of names) {
    const cursor = mongoose.connection.db
      .collection(name)
      .find({}, { session, batchSize: 100, promoteValues: false });
    for await (const doc of cursor) yield EJSON.stringify({ name, doc }, { relaxed: false }) + '\n';
  }
}
async function read(file, handle) {
  const { key } = config();
  const fd = await fs.promises.open(file, 'r');
  let size, iv, tag;
  try {
    size = (await fd.stat()).size;
    iv = (await fd.read(Buffer.alloc(12), 0, 12, 0)).buffer;
    tag = (await fd.read(Buffer.alloc(16), 0, 16, size - 16)).buffer;
  } finally {
    await fd.close();
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  let count = 0;
  await pipeline(
    fs.createReadStream(file, { start: 12, end: size - 17 }),
    decipher,
    zlib.createGunzip(),
    async (stream) => {
      for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
        const row = EJSON.parse(line, { relaxed: false });
        if (handle) await handle(row);
        count++;
      }
    },
  );
  return count;
}
async function snapshot(kind = 'manual') {
  const { key, root } = config();
  await fs.promises.mkdir(root, { recursive: true, mode: 0o700 });
  const stamp = now();
  const job = await Backup.create({
    kind,
    status: 'running',
    provider: 'encrypted-snapshot',
    startedAt: stamp,
  });
  const file = path.join(root, job.id + '.enc');
  const session = mongoose.connection.getClient().startSession({ snapshot: true });
  try {
    const names = (await mongoose.connection.db.listCollections({ type: 'collection' }).toArray())
      .map((x) => x.name)
      .filter((x) => !x.startsWith('system.') && !['joblocks', 'outboxevents'].includes(x));
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    await fs.promises.writeFile(file + '.partial', iv, { flag: 'wx', mode: 0o600 });
    await pipeline(
      Readable.from(source(session, names)),
      zlib.createGzip(),
      cipher,
      fs.createWriteStream(file + '.partial', { flags: 'a' }),
    );
    await fs.promises.appendFile(file + '.partial', cipher.getAuthTag());
    const count = await read(file + '.partial');
    await fs.promises.rename(file + '.partial', file);
    Object.assign(job, {
      status: 'verified',
      snapshotId: job.id,
      completedAt: now(),
      verifiedAt: now(),
      measured: true,
      sizeBytes: (await fs.promises.stat(file)).size,
      notes: count + ' documents verified',
    });
    await job.save();
    await require('../utils/auditLog').logAction({
      action: 'backup.verified',
      resource: 'backup',
      resourceId: job._id,
    });
    return job.id;
  } catch (e) {
    job.status = 'failed';
    await job.save();
    throw e;
  } finally {
    await session.endSession();
  }
}
async function daily() {
  if (!process.env.BACKUP_DIR || !process.env.BACKUP_KEY) return;
  await withLock('backup', 3600000, async () => {
    const d = now(),
      midnight = new Date(d.toISOString().slice(0, 10));
    if (
      await Backup.exists({
        startedAt: { $gte: midnight },
        provider: 'encrypted-snapshot',
        status: 'verified',
      })
    )
      return;
    if (await Backup.exists({ startedAt: { $gt: new Date(+d - 3600000) }, status: 'failed' })) return;
    await snapshot(d.getUTCDate() === 1 ? 'monthly' : d.getUTCDay() === 0 ? 'weekly' : 'daily');
  });
}
// A recovery rehearsal only writes to a new, explicitly named staging database.
async function rehearse(snapshotId, tenantId) {
  if (![snapshotId, tenantId].every((x) => mongoose.isObjectIdOrHexString(x)))
    throw Error('Supply a snapshot ID and restaurant ID');
  const file = path.join(config().root, snapshotId + '.enc');
  await read(file);
  const dbName = 'restore_' + crypto.randomBytes(10).toString('hex');
  const dest = mongoose.connection.getClient().db(dbName);
  const results = {};
  const omit = [
    'emaildeliveries',
    'cleanupjobs',
    'notifications',
    'reportarchives',
    'platformmetrics',
    'backuprecords',
    'joblocks',
    'outboxevents',
  ];
  await read(file, async ({ name, doc }) => {
    if (omit.includes(name) || String(name === 'tenants' ? doc._id : doc.tenantId) !== tenantId) return;
    if (name === 'users') doc.refreshTokens = [];
    const existing = await mongoose.connection.db.collection(name).findOne({ _id: doc._id });
    const stats = (results[name] ||= { existing: 0, missing: 0 });
    stats[existing ? 'existing' : 'missing']++;
    await dest.collection(name).insertOne(doc);
  });
  await require('../utils/auditLog').logAction({
    tenantId,
    action: 'recovery.preview',
    resource: 'backup',
    resourceId: snapshotId,
    newValues: { dbName },
  });
  return { dbName, results };
}
module.exports = { daily, snapshot, rehearse };
