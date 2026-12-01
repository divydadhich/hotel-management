const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });
const mongoose = require('mongoose');
const { register } = require('../services/auth.service');
const User = require('../models/User.model');
(async () => {
  const { SUPER_ADMIN_EMAIL: email, SUPER_ADMIN_PASSWORD: password, MONGODB_URI } = process.env;
  if (!email || !password) throw new Error('Set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD');
  await mongoose.connect(MONGODB_URI, { autoIndex: false });
  if (await User.exists({ tenantId: null, email: email.toLowerCase(), role: 'super_admin' })) {
    console.log('Platform administrator already exists');
    return;
  }
  await register({ name: 'Platform administrator', email, password, role: 'super_admin', tenantId: null });
  console.log('Platform administrator created');
})().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());