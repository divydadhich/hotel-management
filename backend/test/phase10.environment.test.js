const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readConfig } = require('../src/config/env');
const { redactUriCredentials } = require('../src/config/db');

const genSecret = () => randomBytes(32).toString('hex');

const baseDevEnv = () => ({
  NODE_ENV: 'development',
  PORT: '5000',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/hotel_saas?replicaSet=rs0',
  FRONTEND_URL: 'http://localhost:5173',
  JWT_SECRET: genSecret(),
  JWT_REFRESH_SECRET: genSecret(),
  JWT_ACCESS_EXPIRES: '15m',
  JWT_REFRESH_EXPIRES: '7d',
});

const baseProdEnv = () => ({
  NODE_ENV: 'production',
  PORT: '8080',
  MONGODB_URI: 'mongodb+srv://appuser:s3cr3tPass@cluster0.example.mongodb.net/hotel_saas',
  FRONTEND_URL: 'https://app.royalpalace.example.com',
  JWT_SECRET: genSecret(),
  JWT_REFRESH_SECRET: genSecret(),
  JWT_ACCESS_EXPIRES: '15m',
  JWT_REFRESH_EXPIRES: '7d',
});

describe('Phase 10.1 Environment configuration validation', () => {
  it('1. accepts a valid development configuration', () => {
    const cfg = readConfig(baseDevEnv());
    assert.equal(cfg.NODE_ENV, 'development');
    assert.equal(cfg.PORT, 5000);
    assert.equal(cfg.frontendOrigin, 'http://localhost:5173');
    assert.equal(cfg.CLEANUP_ENABLED, 'false');
    assert.equal(cfg.REPORT_MAIL, 'preview');
  });

  it('2. accepts a valid production configuration', () => {
    const cfg = readConfig(baseProdEnv());
    assert.equal(cfg.NODE_ENV, 'production');
    assert.equal(cfg.PORT, 8080);
    assert.equal(cfg.frontendOrigin, 'https://app.royalpalace.example.com');
  });

  it('3. rejects missing MongoDB URI', () => {
    const env = baseDevEnv();
    delete env.MONGODB_URI;
    assert.throws(() => readConfig(env), /MONGODB_URI/);
  });

  it('4. rejects invalid MongoDB URI', () => {
    const env = { ...baseDevEnv(), MONGODB_URI: 'https://not-a-mongo-uri.example.com/db' };
    assert.throws(() => readConfig(env), /MONGODB_URI/);
  });

  it('5. rejects invalid port', () => {
    assert.throws(() => readConfig({ ...baseDevEnv(), PORT: '99999' }), /PORT/);
    assert.throws(() => readConfig({ ...baseDevEnv(), PORT: 'not-a-port' }), /PORT/);
  });

  it('6. rejects invalid frontend URL and non-origin paths', () => {
    assert.throws(() => readConfig({ ...baseDevEnv(), FRONTEND_URL: 'ftp://localhost:5173' }), /FRONTEND_URL/);
    assert.throws(() => readConfig({ ...baseDevEnv(), FRONTEND_URL: 'http://localhost:5173/menu' }), /FRONTEND_URL/);
  });

  it('7. rejects missing JWT secret', () => {
    const env = baseDevEnv();
    delete env.JWT_SECRET;
    assert.throws(() => readConfig(env), /JWT_SECRET/);
  });

  it('8. rejects weak JWT secret', () => {
    const env = { ...baseDevEnv(), JWT_SECRET: 'too-short-secret' };
    assert.throws(() => readConfig(env), /JWT_SECRET/);
  });

  it('9. rejects identical access and refresh secrets', () => {
    const shared = genSecret();
    const env = { ...baseDevEnv(), JWT_SECRET: shared, JWT_REFRESH_SECRET: shared };
    assert.throws(() => readConfig(env), /JWT_REFRESH_SECRET/);
  });

  it('10. rejects invalid JWT expiration format', () => {
    assert.throws(() => readConfig({ ...baseDevEnv(), JWT_ACCESS_EXPIRES: '15minutes' }), /JWT_ACCESS_EXPIRES/);
    assert.throws(() => readConfig({ ...baseDevEnv(), JWT_REFRESH_EXPIRES: 'forever' }), /JWT_REFRESH_EXPIRES/);
  });

  it('11. rejects HTTP frontend URL in production', () => {
    const env = { ...baseProdEnv(), FRONTEND_URL: 'http://app.royalpalace.example.com' };
    assert.throws(() => readConfig(env), /HTTPS/i);
  });

  it('12. rejects known placeholder secrets in production', () => {
    const env1 = {
      ...baseProdEnv(),
      JWT_SECRET: 'super_secret_hotel_saas_jwt_key_32chars_minimum_length',
    };
    assert.throws(() => readConfig(env1), /JWT_SECRET/);

    const env2 = {
      ...baseProdEnv(),
      JWT_REFRESH_SECRET: 'placeholder_secret_value_that_is_over_32_characters',
    };
    assert.throws(() => readConfig(env2), /JWT_REFRESH_SECRET/);
  });

  it('13. allows missing optional integrations in development and validates when enabled', () => {
    const dev = readConfig({
      ...baseDevEnv(),
      REDIS_URL: '',
      ARCHIVE_BUCKET: '',
      AWS_REGION: '',
      RAZORPAY_KEY_ID: '',
      RAZORPAY_KEY_SECRET: '',
      CLOUDINARY_CLOUD_NAME: 'placeholder',
      CLOUDINARY_API_KEY: 'placeholder',
      CLOUDINARY_API_SECRET: 'placeholder',
      BACKUP_DIR: '',
      BACKUP_KEY: '',
    });
    assert.equal(dev.CLEANUP_ENABLED, 'false');

    // Enabling ARCHIVE_BUCKET requires AWS_REGION
    assert.throws(() => readConfig({ ...baseDevEnv(), ARCHIVE_BUCKET: 'my-bucket' }), /AWS_REGION/);
    // Enabling REPORT_MAIL=resend requires RESEND_API_KEY and REPORT_FROM
    assert.throws(() => readConfig({ ...baseDevEnv(), REPORT_MAIL: 'resend' }), /RESEND_API_KEY/);
    // Enabling BACKUP_DIR requires valid 32-byte base64 BACKUP_KEY
    assert.throws(() => readConfig({ ...baseDevEnv(), BACKUP_DIR: './backups', BACKUP_KEY: 'short' }), /BACKUP_KEY/);
    // Valid BACKUP_KEY passes
    const validKey = randomBytes(32).toString('base64');
    const withBackup = readConfig({ ...baseDevEnv(), BACKUP_DIR: './backups', BACKUP_KEY: validKey });
    assert.equal(withBackup.BACKUP_DIR, './backups');
  });

  it('14. never exposes supplied secrets or database credentials in error messages', () => {
    const leakedSecret = 'my_super_sensitive_short_key';
    try {
      readConfig({ ...baseDevEnv(), JWT_SECRET: leakedSecret });
      assert.fail('Expected validation to throw');
    } catch (err) {
      assert.match(err.message, /JWT_SECRET/);
      assert.equal(err.message.includes(leakedSecret), false);
    }

    const leakedRefresh = 'placeholder_leaked_secret_value_for_prod_test_12345';
    try {
      readConfig({ ...baseProdEnv(), JWT_REFRESH_SECRET: leakedRefresh });
      assert.fail('Expected validation to throw');
    } catch (err) {
      assert.match(err.message, /JWT_REFRESH_SECRET/);
      assert.equal(err.message.includes(leakedRefresh), false);
    }

    const rawDbErr = 'Authentication failed for mongodb+srv://dbAdmin:UltraSecretPass99@cluster0.mongodb.net/hotel';
    const safeDbErr = redactUriCredentials(rawDbErr);
    assert.equal(safeDbErr.includes('UltraSecretPass99'), false);
    assert.equal(safeDbErr.includes('dbAdmin'), false);
    assert.match(safeDbErr, /mongodb\+srv:\/\/\*\*\*:\*\*\*@cluster0\.mongodb\.net\/hotel/);
  });
});
