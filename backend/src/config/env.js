const Joi = require('joi');

function readConfig(env = process.env) {
  const schema = Joi.object({
    NODE_ENV: Joi.string().valid('production', 'development', 'test').default('development'),
    PORT: Joi.number().port().default(5000),
    MONGODB_URI: Joi.string().pattern(/^mongodb(?:\+srv)?:\/\//).required(),
    FRONTEND_URL: Joi.string().uri({ scheme: ['http', 'https'] }).required(),
    JWT_SECRET: Joi.string().min(32).required(),
    JWT_REFRESH_SECRET: Joi.string().min(32).invalid(Joi.ref('JWT_SECRET')).required(),
    JWT_ACCESS_EXPIRES: Joi.string().pattern(/^\d+[smhd]$/).default('15m'),
    JWT_REFRESH_EXPIRES: Joi.string().pattern(/^\d+[smhd]$/).default('7d'),
  }).unknown(true);
  const { value, error } = schema.validate(env, { abortEarly: false });
  if (error) throw new Error('Invalid server configuration: ' + error.details.map(d => d.path.join('.')).join(', '));
  const origin = new URL(value.FRONTEND_URL);
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('FRONTEND_URL must be a bare origin');
  }
  if (value.NODE_ENV === 'production' && origin.protocol !== 'https:') {
    throw new Error('FRONTEND_URL requires HTTPS in production');
  }
  return { ...value, frontendOrigin: origin.origin };
}
module.exports = { readConfig };