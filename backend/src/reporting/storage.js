const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Writable } = require('node:stream');
const root = path.resolve(process.env.ARCHIVE_DIR || path.join(__dirname, '../../private-archives'));
let client;
function location(key) {
  if (!/^[\w./-]+$/.test(key) || key.includes('..') || key.startsWith('/'))
    throw Error('Invalid archive path');
  return path.join(root, key);
}
function s3() {
  const aws = require('@aws-sdk/client-s3');
  client ||= new aws.S3Client({ region: process.env.AWS_REGION });
  return aws;
}
async function open(key) {
  const file = location(key);
  if (!process.env.ARCHIVE_BUCKET) return fs.createReadStream(file);
  const { GetObjectCommand } = s3();
  return (await client.send(new GetObjectCommand({ Bucket: process.env.ARCHIVE_BUCKET, Key: key }))).Body;
}
async function digest(input) {
  const hash = createHash('sha256');
  await pipeline(
    input,
    new Writable({
      write(chunk, enc, cb) {
        hash.update(chunk);
        cb();
      },
    }),
  );
  return hash.digest('hex');
}
async function verify(volume) {
  if ((await digest(await open(volume.storageKey))) !== volume.checksum)
    throw Error('Archive checksum mismatch');
}
async function save(file, prefix) {
  const fileName = path.basename(file),
    storageKey = prefix + '/' + fileName;
  const dest = location(storageKey);
  const volume = {
    fileName,
    storageKey,
    kind: fileName.split('.').pop(),
    fileSize: fs.statSync(file).size,
    checksum: await digest(fs.createReadStream(file)),
  };
  if (process.env.ARCHIVE_BUCKET) {
    const { PutObjectCommand } = s3();
    await client.send(
      new PutObjectCommand({
        Bucket: process.env.ARCHIVE_BUCKET,
        Key: storageKey,
        Body: fs.createReadStream(file),
        ContentLength: volume.fileSize,
        ServerSideEncryption: 'AES256',
      }),
    );
  } else {
    await fs.promises.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
    await fs.promises.copyFile(file, dest);
  }
  await verify(volume);
  return volume;
}
async function expire(key) {
  const file = location(key);
  if (!process.env.ARCHIVE_BUCKET) return fs.promises.rm(file, { force: true });
  const { DeleteObjectCommand } = s3();
  await client.send(new DeleteObjectCommand({ Bucket: process.env.ARCHIVE_BUCKET, Key: key }));
}
module.exports = { open, save, verify, root, expire };



