const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { readConfig } = require('./config/env');
const { apiLimiter } = require('./middleware/rateLimiter.middleware');
const { errorHandler, notFound } = require('./middleware/errorHandler.middleware');
const { handleWebhook } = require('./controllers/payment.controller');
const logger = require('./utils/logger');
const config = readConfig();
const app = express();
app.disable('x-powered-by');
if (config.TRUSTED_PROXY) app.set('trust proxy', config.TRUSTED_PROXY.split(',').map(value => value.trim()));
app.use(helmet());
app.use(cors({ origin: config.frontendOrigin, credentials: true }));
app.use(cookieParser());
app.use((req, res, next) => {
  const origin = req.get('origin');
  if (origin && origin !== config.frontendOrigin && !['GET','HEAD','OPTIONS'].includes(req.method)) {
    return res.status(403).json({ success: false, message: 'Origin not permitted' });
  }
  next();
});
app.post('/api/v1/payments/webhook', express.raw({ type: 'application/json', limit: '256kb' }), handleWebhook);
app.use('/api', apiLimiter);
app.use(express.json({ limit: '512kb' }));
function containsUnsafeField(value) {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) => key.startsWith('$') || key.includes('.') ||
    ['__proto__','constructor','prototype'].includes(key) || containsUnsafeField(child));
}
app.use((req, res, next) => {
  req.body ??= {};
  if (containsUnsafeField(req.body) || containsUnsafeField(req.query)) {
    return res.status(422).json({ success: false, message: 'Invalid request fields' });
  }
  // Mutations use JSON. Cross-site form and text submissions cannot use staff cookies.
  if (['POST','PUT','PATCH','DELETE'].includes(req.method) && Number(req.get('content-length') || 0) > 0 && !req.is('application/json')) {
    return res.status(415).json({ success: false, message: 'Use application/json' });
  }
  const started = Date.now();
  res.on('finish', () => {
    if (config.NODE_ENV !== 'test') logger.info(req.method + ' ' + (req.route?.path || 'api') + ' ' + res.statusCode + ' ' + (Date.now() - started) + 'ms');
  });
  next();
});
app.use('/api/v1', require('./routes/v1'));
app.use(notFound);
app.use(errorHandler);
module.exports = app;