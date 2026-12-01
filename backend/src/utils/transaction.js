const mongoose = require('mongoose');

// Every Mongoose operation in the callback, including a service it calls, uses this session.
mongoose.set('transactionAsyncLocalStorage', true);
function transaction(work) {
  return mongoose.connection.transaction(work, {
    readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
  });
}
function fail(statusCode, message) {
  throw Object.assign(new Error(message), { statusCode });
}
module.exports = { transaction, fail };