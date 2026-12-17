const Joi = require('joi');

const KNOWN_PLACEHOLDER_SECRETS = new Set([
  'super_secret_hotel_saas_jwt_key_32chars_minimum_length',
  'super_secret_hotel_saas_jwt_refresh_key_32chars_min',
  'hotel_saas_default_jwt_secret_32_characters_long_key',
  'hotel_saas_default_jwt_refresh_secret_32_characters',
]);

const PLACEHOLDER_PATTERN = /^(?:placeholder|changeme|change[-_]?me|replace[-_]?me|your[-_]?secret|example|dummy|secret)$/i;

function isPlaceholderSecret(secret) {
  if (typeof secret !== 'string') return true;
  const trimmed = secret.trim();
  if (KNOWN_PLACEHOLDER_SECRETS.has(trimmed)) return true;
  if (PLACEHOLDER_PATTERN.test(trimmed)) return true;
  if (/(?:placeholder|changeme|replace_me|your_jwt)/i.test(trimmed)) return true;
  if (/^(.)\1{15,}$/.test(trimmed)) return true;
  return false;
}

function isNonEmpty(val) {
  return typeof val === 'string' && val.trim().length > 0;
}

function readConfig(env = process.env) {
  const schema = Joi.object({
    NODE_ENV: Joi.string().valid('production', 'development', 'test').default('development'),
    PORT: Joi.number().port().default(5000),
    MONGODB_URI: Joi.string().trim().pattern(/^mongodb(?:\+srv)?:\/\/.+/).required(),
    FRONTEND_URL: Joi.string().trim().uri({ scheme: ['http', 'https'] }).required(),
    JWT_SECRET: Joi.string().trim().min(32).required(),
    JWT_REFRESH_SECRET: Joi.string().trim().min(32).invalid(Joi.ref('JWT_SECRET')).required(),
    JWT_ACCESS_EXPIRES: Joi.string().trim().pattern(/^\d+[smhd]$/).default('15m'),
    JWT_REFRESH_EXPIRES: Joi.string().trim().pattern(/^\d+[smhd]$/).default('7d'),
    // Optional integrations (validated only when explicitly enabled)
    REDIS_URL: Joi.string().trim().allow('').pattern(/^rediss?:\/\/.+/).optional(),
    ARCHIVE_BUCKET: Joi.string().trim().allow('').optional(),
    AWS_REGION: Joi.string().trim().allow('').optional(),
    RAZORPAY_KEY_ID: Joi.string().trim().allow('').optional(),
    RAZORPAY_KEY_SECRET: Joi.string().trim().allow('').optional(),
    RAZORPAY_WEBHOOK_SECRET: Joi.string().trim().allow('').optional(),
    CLOUDINARY_CLOUD_NAME: Joi.string().trim().allow('').optional(),
    CLOUDINARY_API_KEY: Joi.string().trim().allow('').optional(),
    CLOUDINARY_API_SECRET: Joi.string().trim().allow('').optional(),
    REPORT_MAIL: Joi.string().trim().valid('preview', 'resend').default('preview'),
    REPORT_FROM: Joi.string().trim().allow('').optional(),
    RESEND_API_KEY: Joi.string().trim().allow('').optional(),
    BACKUP_DIR: Joi.string().trim().allow('').optional(),
    BACKUP_KEY: Joi.string().trim().allow('').optional(),
    CLEANUP_ENABLED: Joi.string().trim().valid('true', 'false').default('false'),
    CLEANUP_DRY_RUN: Joi.string().trim().valid('true', 'false').default('true'),
    EXPIRE_REPORT_COPIES: Joi.string().trim().valid('true', 'false').default('false'),
  }).unknown(true);

  const { value, error } = schema.validate(env, { abortEarly: false });
  if (error) {
    const fields = [...new Set(error.details.map((d) => d.path.join('.')))];
    throw new Error('Invalid server configuration: ' + fields.join(', '));
  }

  let origin;
  try {
    origin = new URL(value.FRONTEND_URL);
  } catch {
    throw new Error('Invalid server configuration: FRONTEND_URL');
  }
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('FRONTEND_URL must be a bare origin');
  }
  if (value.NODE_ENV === 'production' && origin.protocol !== 'https:') {
    throw new Error('FRONTEND_URL requires HTTPS in production');
  }

  const invalid = [];

  if (value.NODE_ENV === 'production') {
    if (isPlaceholderSecret(value.JWT_SECRET)) invalid.push('JWT_SECRET');
    if (isPlaceholderSecret(value.JWT_REFRESH_SECRET)) invalid.push('JWT_REFRESH_SECRET');
  }

  // Archive S3 storage: AWS_REGION is required only when ARCHIVE_BUCKET is enabled
  if (isNonEmpty(value.ARCHIVE_BUCKET) && !isNonEmpty(value.AWS_REGION)) {
    invalid.push('AWS_REGION');
  }

  // Email delivery: RESEND_API_KEY & REPORT_FROM required only when REPORT_MAIL === 'resend'
  if (value.REPORT_MAIL === 'resend') {
    if (!isNonEmpty(value.RESEND_API_KEY) || (value.NODE_ENV === 'production' && isPlaceholderSecret(value.RESEND_API_KEY))) {
      invalid.push('RESEND_API_KEY');
    }
    if (!isNonEmpty(value.REPORT_FROM)) {
      invalid.push('REPORT_FROM');
    }
  }

  // Encrypted backups: validate both BACKUP_DIR and 32-byte base64 BACKUP_KEY when either is set
  if (isNonEmpty(value.BACKUP_DIR) || isNonEmpty(value.BACKUP_KEY)) {
    if (!isNonEmpty(value.BACKUP_DIR)) invalid.push('BACKUP_DIR');
    if (!isNonEmpty(value.BACKUP_KEY) || Buffer.from(value.BACKUP_KEY, 'base64').length !== 32) {
      invalid.push('BACKUP_KEY');
    }
  }

  // Razorpay: if key id or key secret is set, require its pair (and reject placeholders in production)
  const hasRzpId = isNonEmpty(value.RAZORPAY_KEY_ID);
  const hasRzpSecret = isNonEmpty(value.RAZORPAY_KEY_SECRET);
  if (hasRzpId !== hasRzpSecret) {
    if (!hasRzpId) invalid.push('RAZORPAY_KEY_ID');
    if (!hasRzpSecret) invalid.push('RAZORPAY_KEY_SECRET');
  }
  if (value.NODE_ENV === 'production' && (hasRzpId || hasRzpSecret)) {
    if (isPlaceholderSecret(value.RAZORPAY_KEY_ID)) invalid.push('RAZORPAY_KEY_ID');
    if (isPlaceholderSecret(value.RAZORPAY_KEY_SECRET)) invalid.push('RAZORPAY_KEY_SECRET');
  }

  // Cloudinary: if any real credential is provided (not 'placeholder'), require the full set
  const cloudVals = [value.CLOUDINARY_CLOUD_NAME, value.CLOUDINARY_API_KEY, value.CLOUDINARY_API_SECRET];
  const cloudEnabled = cloudVals.some((v) => isNonEmpty(v) && v !== 'placeholder');
  if (cloudEnabled) {
    if (!isNonEmpty(value.CLOUDINARY_CLOUD_NAME) || value.CLOUDINARY_CLOUD_NAME === 'placeholder') invalid.push('CLOUDINARY_CLOUD_NAME');
    if (!isNonEmpty(value.CLOUDINARY_API_KEY) || value.CLOUDINARY_API_KEY === 'placeholder') invalid.push('CLOUDINARY_API_KEY');
    if (!isNonEmpty(value.CLOUDINARY_API_SECRET) || value.CLOUDINARY_API_SECRET === 'placeholder') invalid.push('CLOUDINARY_API_SECRET');
  }

  if (invalid.length > 0) {
    throw new Error('Invalid server configuration: ' + [...new Set(invalid)].join(', '));
  }

  return { ...value, frontendOrigin: origin.origin };
}

module.exports = { readConfig };
