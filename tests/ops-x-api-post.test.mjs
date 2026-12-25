import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildAuthorizeUrl,
  detectImageMimeType,
  generatePkcePair,
  parseEnvFile,
  upsertEnvFileContent,
  validateZeroUrlTweetText
} from '../scripts/ops-x-api-post.mjs';

test('validateZeroUrlTweetText accepts clean <=280 text and blocks external URLs ($0.20 cost guard)', () => {
  const ok = validateZeroUrlTweetText('Google Antigravity Holiday Gemini Quota Reset is LIVE!');
  assert.equal(ok.weightedLength, 54);

  assert.throws(() => {
    validateZeroUrlTweetText('Check live tracker at https://reset-antigravity.com');
  }, /URL_COST_GUARD/);

  assert.throws(() => {
    validateZeroUrlTweetText('Visit www.reset-antigravity.com now');
  }, /URL_COST_GUARD/);

  assert.throws(() => {
    validateZeroUrlTweetText('a'.repeat(281));
  }, /exceeds 280/);
});

test('detectImageMimeType maps PNG/JPEG/WebP and rejects unsupported formats', () => {
  assert.equal(detectImageMimeType('/tmp/x-shot.png'), 'image/png');
  assert.equal(detectImageMimeType('/tmp/photo.JPG'), 'image/jpeg');
  assert.equal(detectImageMimeType('/tmp/card.webp'), 'image/webp');
  assert.throws(() => detectImageMimeType('/tmp/video.mp4'), /Unsupported image extension/);
});

test('upsertEnvFileContent updates existing keys and appends new keys without disturbing comments or unrelated secrets', () => {
  const initial = '# local secrets\nADMIN_TOKEN=abc123\nX_CLIENT_ID=old_id\n';
  const next = upsertEnvFileContent(initial, {
    X_CLIENT_ID: 'new_id',
    X_OAUTH2_ACCESS_TOKEN: 'tok_xyz'
  });
  const parsed = parseEnvFile(next);
  assert.equal(parsed.ADMIN_TOKEN, 'abc123');
  assert.equal(parsed.X_CLIENT_ID, 'new_id');
  assert.equal(parsed.X_OAUTH2_ACCESS_TOKEN, 'tok_xyz');
  assert.match(next, /# local secrets/);
});

test('buildAuthorizeUrl includes PKCE S256 and required media.write + offline.access scopes', () => {
  const { verifier, challenge } = generatePkcePair();
  assert.ok(verifier.length >= 43);
  assert.ok(challenge.length >= 43);

  const url = new URL(
    buildAuthorizeUrl({
      clientId: 'client_123',
      redirectUri: 'http://127.0.0.1:8789/callback',
      state: 'state_xyz',
      codeChallenge: challenge
    })
  );
  assert.equal(url.origin, 'https://x.com');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  const scopes = (url.searchParams.get('scope') || '').split(' ');
  assert.ok(scopes.includes('media.write'));
  assert.ok(scopes.includes('tweet.write'));
  assert.ok(scopes.includes('offline.access'));
});
