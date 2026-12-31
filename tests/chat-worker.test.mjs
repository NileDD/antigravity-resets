import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeCountryCode,
  countryCodeToFlag,
  getCountryInfo,
  isValidRoomId,
  getRoomMeta,
  getAutoAvatar,
  getAutoNickname,
  sanitizeAvatar,
  sanitizeNickname,
  sanitizeUserId
} from '../workers/chat/src/geo.ts';
import { renderChatHtml } from '../workers/chat/src/ui.ts';

test('geo normalization, flag emojis, and Mode A room routing', () => {
  assert.equal(normalizeCountryCode('cn'), 'CN');
  assert.equal(normalizeCountryCode('XX'), 'UN');
  assert.equal(normalizeCountryCode('T1'), 'UN');
  assert.equal(normalizeCountryCode(undefined), 'UN');

  assert.equal(countryCodeToFlag('CN'), '🇨🇳');
  assert.equal(countryCodeToFlag('JP'), '🇯🇵');
  assert.equal(countryCodeToFlag('US'), '🇺🇸');
  assert.equal(countryCodeToFlag('UN'), '🌍');

  const cn = getCountryInfo('CN');
  assert.equal(cn.roomId, 'cc-cn');
  assert.equal(cn.flag, '🇨🇳');
  assert.equal(cn.nameZh, '中国大陆');

  const unknown = getCountryInfo('XX');
  assert.equal(unknown.roomId, 'global');
  assert.equal(unknown.code, 'UN');

  assert.equal(isValidRoomId('global'), true);
  assert.equal(isValidRoomId('cc-cn'), true);
  assert.equal(isValidRoomId('cc-12'), false);
  assert.equal(isValidRoomId('../admin'), false);

  const globalMeta = getRoomMeta('global');
  assert.equal(globalMeta.kind, 'global');
  assert.equal(getRoomMeta('cc-jp').nameZh, '日本');
});

test('nickname, userId, and avatar sanitization blocks svg+xml and arbitrary URLs', () => {
  const autoAv = getAutoAvatar('seed-1');
  assert.match(autoAv, /^preset:\d{1,2}$/);
  assert.equal(sanitizeAvatar('preset:5', 'seed-1'), 'preset:5');
  assert.equal(sanitizeAvatar('preset:99', 'seed-1'), autoAv);

  const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  assert.equal(sanitizeAvatar(validPng, 'seed-1'), validPng);

  // Must reject SVG (XSS risk) and external/javascript URLs
  assert.equal(sanitizeAvatar('data:image/svg+xml;base64,PHN2Zy8+', 'seed-1'), autoAv);
  assert.equal(sanitizeAvatar('https://evil.example/a.png', 'seed-1'), autoAv);
  assert.equal(sanitizeAvatar('javascript:alert(1)', 'seed-1'), autoAv);

  assert.equal(sanitizeNickname('  星辉\n\t开发者  ', 'seed-1', 'zh'), '星辉 开发者');
  assert.equal(sanitizeNickname('   ', 'seed-1', 'zh'), getAutoNickname('seed-1', 'zh'));
  assert.equal(Array.from(sanitizeNickname('x'.repeat(40), 'seed-1', 'en')).length, 24);

  assert.equal(sanitizeUserId('user_123-abc', 'fallback1'), 'user_123-abc');
  assert.equal(sanitizeUserId('bad<script>', 'fallback1'), 'fallback1');
});

test('renderChatHtml produces Starlight Violet UI with required interactive controls', () => {
  const html = renderChatHtml(getCountryInfo('CN'), 'zh', 'https://reset-antigravity.com');
  assert.ok(html.includes('2027 跨年星辉聊天群'));
  assert.ok(html.includes('Starlight'));
  assert.ok(html.includes('#131024'));
  assert.ok(html.includes('#8b5cf6'));
  assert.ok(html.includes('#fbbf24'));
  assert.ok(html.includes('chat-boot'));
  assert.ok(html.includes('tab-country'));
  assert.ok(html.includes('tab-global'));
  assert.ok(html.includes('profile-modal'));
  assert.ok(html.includes('avatar-file'));
  assert.ok(html.includes('fx-canvas'));
  assert.ok(html.includes('agy_ny_chat_profile_v1'));
});

test('renderChatHtml inline scripts parse cleanly with properly escaped regexes', () => {
  const html = renderChatHtml(getCountryInfo('CN'), 'zh', 'https://reset-antigravity.com');
  const scripts = [...html.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2, 'expected boot JSON script + inline app script');

  const bootScript = scripts[0][1];
  const appScript = scripts[1][1];

  assert.doesNotThrow(() => JSON.parse(bootScript), 'chat-boot JSON must parse cleanly');
  assert.doesNotThrow(() => new Function(appScript), 'inline chat JS must have zero syntax errors');

  assert.ok(
    appScript.includes('/^data:image\\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/'),
    'data image regex must preserve escaped slash'
  );
  assert.ok(
    appScript.includes('/^preset:(\\d{1,2})$/'),
    'preset regex must preserve escaped \\d'
  );
  assert.ok(
    appScript.includes('/^image\\/(png|jpeg|webp|gif)$/'),
    'upload image MIME regex must preserve escaped slash'
  );
});

test('built homepage HTML includes Starlight Chat entry section with locale-matched links', () => {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const enPath = path.join(rootDir, 'dist', 'index.html');
  const zhPath = path.join(rootDir, 'dist', 'zh', 'index.html');
  if (!fs.existsSync(enPath) || !fs.existsSync(zhPath)) return;

  const enHtml = fs.readFileSync(enPath, 'utf8');
  const zhHtml = fs.readFileSync(zhPath, 'utf8');

  assert.ok(enHtml.includes('id="starlight-chat"'), 'EN homepage has starlight-chat section');
  assert.ok(enHtml.includes('https://chat.whersmyfeature.com/?lang=en'), 'EN links to ?lang=en');
  assert.ok(enHtml.includes('https://chat.whersmyfeature.com/?room=global&amp;lang=en') || enHtml.includes('https://chat.whersmyfeature.com/?room=global&lang=en'), 'EN links to global room');

  assert.ok(zhHtml.includes('id="starlight-chat"'), 'ZH homepage has starlight-chat section');
  assert.ok(zhHtml.includes('https://chat.whersmyfeature.com/?lang=zh'), 'ZH links to ?lang=zh');
  assert.ok(zhHtml.includes('https://chat.whersmyfeature.com/?room=global&amp;lang=zh') || zhHtml.includes('https://chat.whersmyfeature.com/?room=global&lang=zh'), 'ZH links to global room');
});
