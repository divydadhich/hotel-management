require('dotenv').config({ path: require('node:path').resolve(__dirname, '../../.env'), quiet: true });
const mongoose = require('mongoose');
const backup = require('../reporting/backup');
async function main() {
  const [action, ref, tenant] = process.argv.slice(2);
  await mongoose.connect(process.env.MONGODB_URI, { autoCreate: false, autoIndex: false });
  await require('./indexes').check();
  if (action === 'snapshot') console.log(await backup.snapshot());
  else if (action === 'rehearse') console.log(await backup.rehearse(ref, tenant));
  else if (action === 'measure') await require('../reporting/metrics').capture();
  else throw Error('Choose snapshot, measure, or rehearse SNAPSHOT_ID TENANT_ID');
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());



