let client, connecting;
async function connect() {
  if (!process.env.REDIS_URL) return;
  if (!client) {
    client = require('redis').createClient({
      url: process.env.REDIS_URL,
      disableOfflineQueue: true,
      socket: { connectTimeout: 800, reconnectStrategy: false },
    });
    client.on('error', () => {});
  }
  if (!client.isOpen && !connecting)
    connecting = client
      .connect()
      .catch(() => {})
      .finally(() => {
        connecting = null;
      });
  await connecting;
  if (client.isReady) return client;
}
function key(id) {
  return 'menu:v1:' + id;
}
async function read(id, load) {
  const redis = await connect().catch(() => null);
  if (!redis) return load();
  try {
    const hit = await redis.get(key(id));
    if (hit) return JSON.parse(hit);
  } catch {}
  const rows = await load();
  await redis.set(key(id), JSON.stringify(rows), { EX: 30 }).catch(() => {});
  return rows;
}
async function invalidate(id) {
  try {
    await (await connect())?.del(key(id));
  } catch {}
}
module.exports = { read, invalidate };



