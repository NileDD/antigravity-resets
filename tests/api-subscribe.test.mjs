import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

/**
 * Subscription Service logic:
 * - Email validation regex (RFC 5322 compliant simplified check)
 * - Double Opt-in Token generation (cryptographically secure random token)
 * - Token SHA-256 hashing for D1 storage
 * - Verify Token expiration check
 * - Unsubscribe token validation
 */
export class SubscriptionService {
  constructor(options = {}) {
    this.tokenSecret = options.tokenSecret || 'default-jwt-or-hmac-secret';
    this.verificationExpireHours = options.verificationExpireHours || 24;
    // Mock DB table: subscribers
    this.subscribers = new Map(); // email -> record
  }

  static isValidEmail(email) {
    if (!email || typeof email !== 'string') return false;
    // Standard RFC-compatible email regex
    const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
    if (email.length > 254) return false;
    return emailRegex.test(email.trim());
  }

  static generateSecureToken() {
    return crypto.randomBytes(32).toString('hex');
  }

  static hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  async subscribe({ email, locale = 'en' }) {
    const trimmedEmail = email?.trim()?.toLowerCase();
    if (!SubscriptionService.isValidEmail(trimmedEmail)) {
      return {
        status: 400,
        body: {
          success: false,
          error: 'INVALID_EMAIL',
          message: 'A valid email address is required.'
        }
      };
    }

    const validLocales = ['en', 'zh'];
    const safeLocale = validLocales.includes(locale) ? locale : 'en';

    const verifyToken = SubscriptionService.generateSecureToken();
    const unsubToken = SubscriptionService.generateSecureToken();

    const verifyTokenHash = SubscriptionService.hashToken(verifyToken);
    const unsubTokenHash = SubscriptionService.hashToken(unsubToken);

    const expiresAt = new Date(Date.now() + this.verificationExpireHours * 3600 * 1000).toISOString();

    const existing = this.subscribers.get(trimmedEmail);
    if (existing && existing.status === 'active') {
      return {
        status: 200,
        body: {
          success: true,
          message: 'Already subscribed to alerts.',
          status: 'already_active'
        }
      };
    }

    const subscriberRecord = {
      email: trimmedEmail,
      locale: safeLocale,
      status: 'pending',
      verify_token_hash: verifyTokenHash,
      unsub_token_hash: unsubTokenHash,
      verify_expires_at: expiresAt,
      created_at: new Date().toISOString()
    };

    this.subscribers.set(trimmedEmail, subscriberRecord);

    return {
      status: 200,
      body: {
        success: true,
        message: 'Verification email initiated. Please check your inbox.',
        status: 'pending_verification'
      },
      // Tokens returned for email dispatch mock (never exposed in public API response)
      _internal: {
        rawVerifyToken: verifyToken,
        rawUnsubToken: unsubToken
      }
    };
  }

  async verify(token) {
    if (!token || typeof token !== 'string') {
      return {
        status: 400,
        body: { success: false, error: 'TOKEN_REQUIRED', message: 'Verification token is missing.' }
      };
    }

    const tokenHash = SubscriptionService.hashToken(token);
    const now = new Date();

    for (const [email, record] of this.subscribers.entries()) {
      if (record.verify_token_hash === tokenHash) {
        if (new Date(record.verify_expires_at) < now) {
          return {
            status: 410,
            body: { success: false, error: 'TOKEN_EXPIRED', message: 'Verification token has expired.' }
          };
        }

        record.status = 'active';
        record.verify_token_hash = null;
        record.verify_expires_at = null;
        this.subscribers.set(email, record);

        return {
          status: 200,
          body: {
            success: true,
            message: 'Email confirmed successfully. Subscription is now active.',
            email: record.email,
            locale: record.locale
          }
        };
      }
    }

    return {
      status: 404,
      body: { success: false, error: 'TOKEN_NOT_FOUND', message: 'Invalid or already used verification token.' }
    };
  }

  async unsubscribe(token) {
    if (!token || typeof token !== 'string') {
      return {
        status: 400,
        body: { success: false, error: 'TOKEN_REQUIRED', message: 'Unsubscribe token is missing.' }
      };
    }

    const tokenHash = SubscriptionService.hashToken(token);

    for (const [email, record] of this.subscribers.entries()) {
      if (record.unsub_token_hash === tokenHash) {
        record.status = 'unsubscribed';
        this.subscribers.set(email, record);

        return {
          status: 200,
          body: {
            success: true,
            message: 'Successfully unsubscribed from Antigravity quota reset alerts.',
            email: record.email
          }
        };
      }
    }

    return {
      status: 404,
      body: { success: false, error: 'TOKEN_NOT_FOUND', message: 'Invalid unsubscribe token.' }
    };
  }
}

test('API Subscribe Contract - Strict email format validation', async () => {
  const invalidEmails = [
    '',
    'not-an-email',
    'missing@domain',
    '@nodomain.com',
    'spaces in@email.com',
    'double@@domain.com',
    'user@.com',
    'a'.repeat(250) + '@example.com' // > 254 chars
  ];

  for (const badEmail of invalidEmails) {
    assert.equal(
      SubscriptionService.isValidEmail(badEmail),
      false,
      `Email '${badEmail}' should be rejected as invalid`
    );
  }

  const validEmails = [
    'developer@google.com',
    'user.name+tag@sub.domain.co.uk',
    'antigravity_fan_99@gmail.com',
    'ops@reset-antigravity.com'
  ];

  for (const goodEmail of validEmails) {
    assert.equal(
      SubscriptionService.isValidEmail(goodEmail),
      true,
      `Email '${goodEmail}' should be accepted as valid`
    );
  }
});

test('API Subscribe Contract - Double Opt-in Token generation and SHA-256 hashing', async () => {
  const service = new SubscriptionService();
  const res = await service.subscribe({ email: 'test@reset-antigravity.com', locale: 'en' });

  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'pending_verification');

  const { rawVerifyToken, rawUnsubToken } = res._internal;
  assert.ok(rawVerifyToken, 'rawVerifyToken must be generated');
  assert.ok(rawUnsubToken, 'rawUnsubToken must be generated');
  assert.equal(rawVerifyToken.length, 64, 'Token should be 32 bytes hex = 64 chars');

  // Verify that the database stores only SHA-256 hashes, not plaintext tokens
  const record = service.subscribers.get('test@reset-antigravity.com');
  assert.ok(record);
  assert.notEqual(record.verify_token_hash, rawVerifyToken, 'Database must never store raw verification token');
  assert.notEqual(record.unsub_token_hash, rawUnsubToken, 'Database must never store raw unsubscribe token');

  // Check SHA-256 hash match
  const expectedVerifyHash = crypto.createHash('sha256').update(rawVerifyToken).digest('hex');
  assert.equal(record.verify_token_hash, expectedVerifyHash, 'Stored verify_token_hash must match SHA-256 of raw token');

  const expectedUnsubHash = crypto.createHash('sha256').update(rawUnsubToken).digest('hex');
  assert.equal(record.unsub_token_hash, expectedUnsubHash, 'Stored unsub_token_hash must match SHA-256 of raw token');
});

test('API Subscribe Contract - Double Opt-in verification lifecycle and expiration', async () => {
  const service = new SubscriptionService({ verificationExpireHours: 24 });
  const subRes = await service.subscribe({ email: 'verify-flow@example.com', locale: 'zh' });
  const { rawVerifyToken } = subRes._internal;

  // 1. Invalid token returns 404
  const invalidRes = await service.verify('non-existent-token-12345');
  assert.equal(invalidRes.status, 404);

  // 2. Valid token activates subscription
  const validRes = await service.verify(rawVerifyToken);
  assert.equal(validRes.status, 200);
  assert.equal(validRes.body.success, true);
  assert.equal(validRes.body.locale, 'zh');

  const activeRecord = service.subscribers.get('verify-flow@example.com');
  assert.equal(activeRecord.status, 'active');
  assert.equal(activeRecord.verify_token_hash, null, 'verify_token_hash should be cleared after activation');

  // 3. Re-using same token returns 404 (single-use)
  const reuseRes = await service.verify(rawVerifyToken);
  assert.equal(reuseRes.status, 404, 'Reusing token should fail with 404');

  // 4. Expiration check
  const expiredSub = await service.subscribe({ email: 'expired@example.com' });
  const expiredRecord = service.subscribers.get('expired@example.com');
  // Backdate expiration
  expiredRecord.verify_expires_at = new Date(Date.now() - 3600 * 1000).toISOString();
  service.subscribers.set('expired@example.com', expiredRecord);

  const expRes = await service.verify(expiredSub._internal.rawVerifyToken);
  assert.equal(expRes.status, 410, 'Expired token should return 410 Gone');
});

test('API Subscribe Contract - One-click unsubscribe logic using hashed token', async () => {
  const service = new SubscriptionService();
  const subRes = await service.subscribe({ email: 'unsub-test@example.com' });
  const { rawVerifyToken, rawUnsubToken } = subRes._internal;

  // Verify first
  await service.verify(rawVerifyToken);
  assert.equal(service.subscribers.get('unsub-test@example.com').status, 'active');

  // Unsubscribe with rawUnsubToken
  const unsubRes = await service.unsubscribe(rawUnsubToken);
  assert.equal(unsubRes.status, 200);
  assert.equal(unsubRes.body.success, true);

  const record = service.subscribers.get('unsub-test@example.com');
  assert.equal(record.status, 'unsubscribed');

  // Trying with wrong token fails
  const badUnsub = await service.unsubscribe('wrong-token');
  assert.equal(badUnsub.status, 404);
});
