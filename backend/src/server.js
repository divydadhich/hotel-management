const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
const http = require('node:http');
const mongoose = require('mongoose');
const app = require('./app');
const { readConfig } = require('./config/env');
const { initSocket } = require('./sockets');
const { startSubscriptionExpiryJob } = require('./jobs/subscriptionExpiry.job');
const { startOrderEvents } = require('./jobs/orderEvents.job');
const logger = require('./utils/logger');

async function start() {
  const config = readConfig();
  // Explicit index migration is required before accepting traffic.
  await mongoose.connect(config.MONGODB_URI, { autoIndex: false, maxPoolSize: 30, serverSelectionTimeoutMS: 10000 });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('MongoDB transactions require a replica set or sharded cluster');
  await require('./scripts/indexes').check();
  const server = http.createServer(app);
  const io = initSocket(server);
  server.listen(config.PORT, () => logger.info('Hotel API listening on port ' + config.PORT));
  const stopEvents = startOrderEvents();
  const stopReports = require('./reporting/jobs').start();
  const expiryTimer = startSubscriptionExpiryJob();
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    stopEvents();
    await stopReports();
    clearInterval(expiryTimer);
    io.close();
    server.close(async () => { await mongoose.disconnect(); process.exit(0); });
    setTimeout(() => process.exit(1), 10000).unref();
  }
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
start().catch(async err => {
  logger.error('Startup failed: ' + err.message);
  await mongoose.disconnect();
  process.exit(1);
});









































































