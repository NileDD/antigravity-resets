import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateSentinelCadence,
  detectOfficialResetTweet,
  snowflakeToIso,
  cleanCapturedTweetText,
  formatResetQuoteSnippet,
  detectResetScope,
  buildCaffeinatedAgentApiPlan,
  resolveEffectiveLiveSnapshot,
  buildSentinelAgentPrompt
} from '../scripts/varun-sentinel-gate.mjs';
import {
  selectPendingAction,
  buildHeartbeatAgentPrompt,
  buildLaunchdPlistXml
} from '../scripts/mac-ops-heartbeat.mjs';

test('Varun Sentinel - <3.5d cooldown scans every 2 hours (even HKT hours at :00 only)', () => {
  const latestResetAt = '2026-12-24T22:51:24Z'; // 06:51 HKT Dec 25

  // 2026-12-26 10:00 HKT (~27h after reset) -> even hour :00 -> SCAN
  const rEvenTop = evaluateSentinelCadence({
    nowDate: new Date('2026-12-26T02:00:00Z'),
    latestResetAt
  });
  assert.equal(rEvenTop.mode, 'cooldown_2h');
  assert.equal(rEvenTop.shouldScan, true);

  // 2026-12-26 10:30 HKT -> skip
  const rEvenHalf = evaluateSentinelCadence({
    nowDate: new Date('2026-12-26T02:30:00Z'),
    latestResetAt
  });
  assert.equal(rEvenHalf.shouldScan, false);

  // 2026-12-26 11:00 HKT (odd hour) -> skip
  const rOdd = evaluateSentinelCadence({
    nowDate: new Date('2026-12-26T03:00:00Z'),
    latestResetAt
  });
  assert.equal(rOdd.shouldScan, false);
});

test('Varun Sentinel - >=3.5d daytime (09:00-22:59 HKT) scans hourly, skipping :30', () => {
  const latestResetAt = '2026-12-24T22:51:24Z';

  // 2026-12-29 15:00 HKT (~104h after reset) -> daytime :00 -> SCAN
  const rDayTop = evaluateSentinelCadence({
    nowDate: new Date('2026-12-29T07:00:00Z'),
    latestResetAt
  });
  assert.equal(rDayTop.mode, 'day_alert_60m');
  assert.equal(rDayTop.shouldScan, true);

  // 2026-12-29 15:30 HKT -> daytime :30 -> skip
  const rDayHalf = evaluateSentinelCadence({
    nowDate: new Date('2026-12-29T07:30:00Z'),
    latestResetAt
  });
  assert.equal(rDayHalf.mode, 'day_alert_60m');
  assert.equal(rDayHalf.shouldScan, false);
});

test('Varun Sentinel - >=3.5d night sleep peak (23:00-08:59 HKT) scans every 30 minutes', () => {
  const latestResetAt = '2026-12-24T22:51:24Z';

  // 2026-12-29 23:30 HKT -> night :30 -> SCAN
  const rLateNight = evaluateSentinelCadence({
    nowDate: new Date('2026-12-29T15:30:00Z'),
    latestResetAt
  });
  assert.equal(rLateNight.mode, 'night_high_alert_30m');
  assert.equal(rLateNight.shouldScan, true);

  // 2026-12-30 06:30 HKT -> early morning peak :30 -> SCAN
  const rMorning = evaluateSentinelCadence({
    nowDate: new Date('2026-12-29T22:30:00Z'),
    latestResetAt
  });
  assert.equal(rMorning.mode, 'night_high_alert_30m');
  assert.equal(rMorning.shouldScan, true);
});

test('Varun Sentinel - detects new @_mohansolo reset tweet, prioritizes Varun, and rejects duplicates/noise', () => {
  const dec24Id = '2136233307503525904'; // 2026-12-24T22:51:24.461Z
  const dec24EchoId = '2136234006907883978'; // 2026-12-24T22:54:11.212Z
  const nowMs = Date.parse('2026-12-25T00:10:00Z'); // ~1.3h later

  // 1. Fresh detection (latest live reset was Dec 5)
  const hit = detectOfficialResetTweet(
    [
      {
        tweetId: dec24EchoId,
        authorHandle: '@antigravity',
        url: `https://x.com/antigravity/status/${dec24EchoId}`,
        text: 'A holiday reset surprise is waiting in the Antigravity app!'
      },
      {
        tweetId: dec24Id,
        authorHandle: '@_mohansolo',
        url: `https://x.com/_mohansolo/status/${dec24Id}`,
        text: 'Santa is in town with gifts, resetting Gemini quota on Antigravity!'
      },
      {
        tweetId: '2136235000000000000',
        authorHandle: '@random_builder',
        url: 'https://x.com/random_builder/status/2136235000000000000',
        text: 'Resetting Gemini quota on Antigravity!'
      }
    ],
    {
      latestResetAt: '2026-12-05T22:05:13Z',
      seenFingerprints: [],
      knownResetUrls: [],
      nowMs
    }
  );

  assert.ok(hit);
  assert.equal(hit.authorHandle, '@_mohansolo');
  assert.equal(hit.tweetId, dec24Id);
  assert.equal(hit.resetAt, snowflakeToIso(dec24Id));
  assert.equal(hit.eventKind, 'confirmed');

  // 2. Duplicate suppression once Dec 24 reset is already live or in seenFingerprints
  const dup = detectOfficialResetTweet(
    [
      {
        tweetId: dec24EchoId,
        authorHandle: '@antigravity',
        url: `https://x.com/antigravity/status/${dec24EchoId}`,
        text: 'A holiday reset surprise is waiting in the Antigravity app!'
      }
    ],
    {
      latestResetAt: '2026-12-24T22:51:24Z',
      seenFingerprints: [`reset:x-status-${dec24Id}`],
      knownResetUrls: [`https://x.com/_mohansolo/status/${dec24Id}`],
      nowMs
    }
  );
  assert.equal(dup, null);

  // 3. Stale archive tweet (>48h old) is ignored
  const stale = detectOfficialResetTweet(
    [
      {
        tweetId: dec24Id,
        authorHandle: '@_mohansolo',
        url: `https://x.com/_mohansolo/status/${dec24Id}`,
        text: 'Santa is in town with gifts, resetting Gemini quota on Antigravity!'
      }
    ],
    {
      latestResetAt: '2026-12-05T22:05:13Z',
      seenFingerprints: [],
      knownResetUrls: [],
      nowMs: Date.parse('2026-12-28T00:00:00Z') // >72h later
    }
  );
  assert.equal(stale, null);
});

test('Varun Sentinel - cleanCapturedTweetText strips X card header prefixes and Show more', () => {
  const raw = 'Varun Mohan @_mohansolo 4m Resetting Gemini quota again for all Antigravity users without changing weekly refresh time! Want to give you all one final push with Neon and Helium for the end of 2026! Show more';
  assert.equal(
    cleanCapturedTweetText(raw),
    'Resetting Gemini quota again for all Antigravity users without changing weekly refresh time! Want to give you all one final push with Neon and Helium for the end of 2026!'
  );
  assert.equal(
    cleanCapturedTweetText('@_mohansolo · 12s Holiday reset is live!'),
    'Holiday reset is live!'
  );
  assert.equal(
    cleanCapturedTweetText('Google Antigravity @antigravity Dec 28 · Weekly refresh timers stay unchanged.'),
    'Weekly refresh timers stay unchanged.'
  );
});

test('Varun Sentinel - formatResetQuoteSnippet truncates on word boundaries and replaces inner quotes', () => {
  const longRaw = 'Varun Mohan @_mohansolo 4m Resetting Gemini quota again for all "Antigravity" users without changing weekly refresh time! Want to give you all one final push with Neon and Helium for the end of the year!';
  const snippet = formatResetQuoteSnippet(longRaw, 150);
  assert.ok(snippet.endsWith('…'), `expected ellipsis at end: ${snippet}`);
  assert.ok(!snippet.includes('"'), `expected double quotes normalized: ${snippet}`);
  assert.ok(!snippet.startsWith('Varun Mohan'), `expected header prefix stripped: ${snippet}`);
  assert.ok(!snippet.endsWith(' for…'), `should not truncate mid-phrase on "for": ${snippet}`);
  assert.ok(snippet.length <= 151, `snippet exceeded budget: ${snippet.length}`);
});

test('Varun Sentinel - detectOfficialResetTweet returns sanitized text without X DOM prefix', () => {
  const dec28Id = '2137657618319728735';
  const hit = detectOfficialResetTweet(
    [
      {
        tweetId: dec28Id,
        authorHandle: '@_mohansolo',
        url: `https://x.com/_mohansolo/status/${dec28Id}`,
        text: 'Varun Mohan @_mohansolo 4m Resetting Gemini quota again for all Antigravity users without changing weekly refresh time!'
      }
    ],
    {
      latestResetAt: '2026-12-24T22:51:24Z',
      seenFingerprints: [],
      knownResetUrls: [],
      nowMs: Date.parse('2026-12-28T21:15:00Z')
    }
  );
  assert.ok(hit);
  assert.equal(
    hit.text,
    'Resetting Gemini quota again for all Antigravity users without changing weekly refresh time!'
  );
});

test('Varun Sentinel - detectResetScope, offline cache fallback, caffeinate wrapper, and status-aware prompts', () => {
  assert.equal(detectResetScope('Expect more product updates while resetting Gemini quota!'), 'global');
  assert.equal(detectResetScope('Resetting quota for Pro tier users only.'), 'pro_tier');

  const offlineFallback = resolveEffectiveLiveSnapshot(
    { latestResetAt: null, knownResetUrls: [], error: 'timeout' },
    { lastKnownResetAt: '2027-01-01T22:48:43.917Z', lastKnownUrls: ['https://x.com/_mohansolo/status/2139131737057951781'] }
  );
  assert.equal(offlineFallback.usedCachedFallback, true);
  assert.equal(offlineFallback.latestResetAt, '2027-01-01T22:48:43.917Z');

  const macPlan = buildCaffeinatedAgentApiPlan(['new-conversation', '--model=flash'], 'darwin');
  assert.equal(macPlan.keepAliveCmd, 'caffeinate');
  assert.deepEqual(macPlan.keepAliveArgs, ['-i', '-t', '600']);
  assert.equal(macPlan.execCmd, 'caffeinate');

  const linuxPlan = buildCaffeinatedAgentApiPlan(['new-conversation', '--model=flash'], 'linux');
  assert.equal(linuxPlan.keepAliveCmd, null);
  assert.equal(linuxPlan.execCmd, 'agentapi');

  const detected = {
    tweetId: '2139131737057951781',
    eventUid: 'x-status-2139131737057951781',
    authorHandle: '@_mohansolo',
    url: 'https://x.com/_mohansolo/status/2139131737057951781',
    resetAt: '2027-01-01T22:48:43.917Z',
    eventKind: 'confirmed',
    scope: 'global',
    text: 'New year reset!'
  };

  const handoffPrompt = buildSentinelAgentPrompt({
    detected,
    hktIso: '2027-01-02T06:50:00+08:00',
    cloudDispatch: { status: 'mac_claimed', resetId: 71, emailCount: 50, scope: 'global' }
  });
  assert.match(handoffPrompt, /NEVER pass --notify/);
  assert.match(handoffPrompt, /mac-ops-heartbeat\.mjs --complete/);

  const catchupPrompt = buildSentinelAgentPrompt({
    detected,
    hktIso: '2027-01-02T08:00:00+08:00',
    cloudDispatch: { status: 'cloud_taken_over', emailCount: 50, bannerUpdated: true, xUrl: 'https://x.com/Antigravity_res/status/999' }
  });
  assert.match(catchupPrompt, /DO NOT re-post an X main tweet/);
  assert.match(catchupPrompt, /x-poster\.mjs reply --url https:\/\/x\.com\/Antigravity_res\/status\/999/);
  assert.match(catchupPrompt, /--catchup-done/);
});

test('Mac Ops Heartbeat - task selection, prompt modes, and LaunchAgent plist generation', () => {
  assert.deepEqual(
    selectPendingAction({ eventUid: 'x-status-1', status: 'awaiting_mac', macCatchupDone: false }),
    { mode: 'flagship', action: 'claim' }
  );
  assert.deepEqual(
    selectPendingAction({ eventUid: 'x-status-1', status: 'cloud_taken_over', macCatchupDone: false }),
    { mode: 'catchup', action: 'start_catchup' }
  );
  assert.equal(
    selectPendingAction({ eventUid: 'x-status-1', status: 'cloud_taken_over', macCatchupDone: true }),
    null
  );
  assert.equal(
    selectPendingAction({ eventUid: 'x-status-1', status: 'mac_completed', macCatchupDone: true }),
    null
  );

  const flagship = buildHeartbeatAgentPrompt(
    { eventUid: 'x-status-2139131737057951781', resetId: 71, sourceUrl: 'https://x.com/_mohansolo/status/2139131737057951781', emailCount: 60 },
    'flagship'
  );
  assert.match(flagship, /NEVER pass --notify/);
  assert.match(flagship, /--complete x-status-2139131737057951781/);

  const catchup = buildHeartbeatAgentPrompt(
    { eventUid: 'x-status-2139131737057951781', xUrl: 'https://x.com/Antigravity_res/status/777', sourceUrl: 'https://x.com/_mohansolo/status/2139131737057951781' },
    'catchup'
  );
  assert.match(catchup, /DO NOT re-post an X main tweet/);
  assert.match(catchup, /--catchup-done x-status-2139131737057951781/);

  const plist = buildLaunchdPlistXml({
    nodeBin: '/opt/homebrew/bin/node',
    scriptPath: '/Users/dztb/Desktop/AGY-reset/scripts/mac-ops-heartbeat.mjs',
    workDir: '/Users/dztb/Desktop/AGY-reset',
    logPath: '/Users/dztb/Desktop/AGY-reset/ops/reports/mac-heartbeat.log'
  });
  assert.match(plist, /<string>com\.agy-reset\.mac-heartbeat<\/string>/);
  assert.match(plist, /<key>StartInterval<\/key>\s*<integer>60<\/integer>/);
});
