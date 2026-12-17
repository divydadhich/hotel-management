const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
const http = require('node:http');
const mongoose = require('mongoose');
const { readConfig } = require('./config/env');
const { redactUriCredentials } = require('./config/db');
const { initSocket } = require('./sockets');
const { startSubscriptionExpiryJob } = require('./jobs/subscriptionExpiry.job');
const { startOrderEvents } = require('./jobs/orderEvents.job');
const logger = require('./utils/logger');

let jobsStarted = false;

async function start() {
  const config = readConfig();
  const app = require('./app');

  let server;
  let io;
  let stopEvents;
  let stopReports;
  let expiryTimer;

  const cleanupResources = async () => {
    try {
      if (stopEvents) stopEvents();
    } catch {}
    try {
      if (stopReports) await stopReports();
    } catch {}
    try {
      if (expiryTimer) clearInterval(expiryTimer);
    } catch {}
    try {
      if (io) io.close();
    } catch {}
    try {
      if (server && server.listening) {
        await new Promise((resolve) => server.close(resolve));
      }
    } catch {}
    try {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    } catch {}
  };

  try {
    // Explicit index migration is required before accepting traffic.
    await mongoose.connect(config.MONGODB_URI, {
      autoIndex: false,
      maxPoolSize: 30,
      serverSelectionTimeoutMS: 10000,
    });

    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') {
      throw new Error('MongoDB transactions require a replica set or sharded cluster');
    }

    await require('./scripts/indexes').check();

    server = http.createServer(app);
    io = initSocket(server);

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.PORT, () => {
        server.off('error', reject);
        resolve();
      });
    });

    logger.info('Hotel API listening on port ' + config.PORT);

    if (!jobsStarted) {
      jobsStarted = true;
      stopEvents = startOrderEvents();
      stopReports = require('./reporting/jobs').start();
      expiryTimer = startSubscriptionExpiryJob();
    }

    let stopping = false;
    async function stop() {
      if (stopping) return;
      stopping = true;
      const forceExit = setTimeout(() => process.exit(1), 10000);
      forceExit.unref();
      await cleanupResources();
      clearTimeout(forceExit);
      process.exit(0);
    }

    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
  } catch (err) {
    await cleanupResources();
    throw err;
  }
}

start().catch((err) => {
  logger.error('Startup failed: ' + redactUriCredentials(err?.message || 'Unknown startup error'));
  process.exit(1);
});
