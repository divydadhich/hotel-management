const { randomUUID } = require('node:crypto');
const JobLock = require('../models/JobLock.model');

async function acquire(name, ttlMs = 120000) {
  const owner = randomUUID();
  const expiresAt = new Date(Date.now() + ttlMs);
  try {
    await JobLock.create({ _id: name, owner, expiresAt });
    return owner;
  } catch (err) {
    if (err.code !== 11000) throw err;
    const existing = await JobLock.findById(name);
    if (existing && existing.expiresAt < new Date()) {
      const claimed = await JobLock.findOneAndUpdate(
        { _id: name, expiresAt: { $lte: new Date() } },
        { $set: { owner, expiresAt } },
        { returnDocument: 'after' },
      );
      return claimed ? owner : null;
    }
    return null;
  }
}

async function release(name, owner) {
  await JobLock.deleteOne({ _id: name, owner });
}

async function withLock(name, ttlMs, work) {
  const owner = await acquire(name, ttlMs);
  if (!owner) return { skipped: true };
  const pulse = setInterval(
    () => {
      JobLock.updateOne({ _id: name, owner }, { $set: { expiresAt: new Date(Date.now() + ttlMs) } }).catch(
        () => require('../utils/logger').error('Worker lock renewal failed'),
      );
    },
    Math.floor(ttlMs / 3),
  );
  pulse.unref();
  try {
    const result = await work();
    return { skipped: false, result };
  } finally {
    clearInterval(pulse);
    await release(name, owner);
  }
}

module.exports = { acquire, release, withLock };


