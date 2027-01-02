import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildExecutionPlan,
  getHktParts,
  markSlotsDone,
  resolveSlotWindow
} from '../scripts/ops-hub-plan.mjs';
import {
  extractSnowflakeInfo,
  validateBannerPayload,
  validateResetPayload
} from '../scripts/ops-live-update.mjs';

test('getHktParts converts UTC to Asia/Shanghai (UTC+8) and ISO week accurately', () => {
  // 2026-12-28 02:00:00Z = 2026-12-28 10:00:00+08:00 (Monday)
  const parts = getHktParts(new Date('2026-12-28T02:00:00Z'));
  assert.equal(parts.dateKey, '2026-12-28');
  assert.equal(parts.hour, 10);
  assert.equal(parts.dayOfWeek, 1);
  assert.equal(parts.isoWeekKey, '2026-W53');
});

test('resolveSlotWindow maps odd sleep-catch-up hours to the active 2-hour even slot', () => {
  assert.equal(resolveSlotWindow(0), 0);
  assert.equal(resolveSlotWindow(1), 0);
  assert.equal(resolveSlotWindow(11), 10);
  assert.equal(resolveSlotWindow(13), 12);
  assert.equal(resolveSlotWindow(21), 20);
  assert.equal(resolveSlotWindow(23), 22);
});

test('quiet sentinel hours (02/04/08/14/22 HKT) plan check_breaking only with idleIfNoBreaking=true', () => {
  for (const h of ['02', '04', '08', '14', '22']) {
    const plan = buildExecutionPlan({
      nowDate: new Date(`2026-12-25T${h}:05:00+08:00`),
      ledger: {}
    });
    assert.equal(plan.idleIfNoBreaking, true, `Expected idleIfNoBreaking at ${h}:05 HKT`);
    assert.deepEqual(
      plan.actions.map((a) => a.id),
      ['check_breaking']
    );
  }
});

test('06:00 HKT schedules check_breaking + pillar_1 (text-only + self-reply)', () => {
  const plan = buildExecutionPlan({
    nowDate: new Date('2026-12-28T06:00:00+08:00'),
    ledger: {}
  });
  assert.equal(plan.idleIfNoBreaking, false);
  assert.deepEqual(
    plan.actions.map((a) => a.id),
    ['check_breaking', 'pillar_1']
  );
  const p1 = plan.actions.find((a) => a.id === 'pillar_1');
  assert.equal(p1.textOnly, true);
  assert.equal(p1.includeSelfReply, true);
});

test('Monday 10:00 HKT schedules check_breaking + pillar_2 + weekly_ops', () => {
  const plan = buildExecutionPlan({
    nowDate: new Date('2026-12-28T10:00:00+08:00'),
    ledger: {}
  });
  assert.equal(plan.idleIfNoBreaking, false);
  assert.deepEqual(
    plan.actions.map((a) => a.id),
    ['check_breaking', 'pillar_2', 'weekly_ops']
  );
  const p2 = plan.actions.find((a) => a.id === 'pillar_2');
  assert.equal(p2.textOnly, true);
  assert.equal(p2.includeSelfReply, false);
});

test('Tuesday 10:00 HKT schedules check_breaking + pillar_2 + backlinks', () => {
  const plan = buildExecutionPlan({
    nowDate: new Date('2026-12-29T10:02:00+08:00'),
    ledger: {}
  });
  assert.deepEqual(
    plan.actions.map((a) => a.id),
    ['check_breaking', 'pillar_2', 'backlinks']
  );
});

test('breaking news within 2h cooldown skips daily X pillar_3 at 16:00 HKT', () => {
  const plan = buildExecutionPlan({
    nowDate: new Date('2026-12-25T16:00:00+08:00'),
    cooldownHours: 2,
    ledger: {
      lastBreakingAt: '2026-12-25T14:45:00+08:00',
      lastPostAt: '2026-12-25T14:45:00+08:00'
    }
  });
  assert.equal(plan.withinXPostCooldown, true);
  assert.deepEqual(
    plan.actions.map((a) => a.id),
    ['check_breaking']
  );
  assert.equal(plan.skipped[0].id, 'pillar_3');
  assert.equal(plan.skipped[0].reason, 'within_cooldown');
});

test('20:00 HKT under cooldown still schedules douyin_bundle and daily_email while skipping pillar_4 X post', () => {
  const plan = buildExecutionPlan({
    nowDate: new Date('2026-12-25T20:00:00+08:00'),
    cooldownHours: 2,
    ledger: {
      lastBreakingAt: '2026-12-25T19:00:00+08:00',
      lastPostAt: '2026-12-25T19:00:00+08:00'
    }
  });
  assert.deepEqual(
    plan.actions.map((a) => a.id),
    ['check_breaking', 'douyin_bundle', 'daily_email']
  );
  assert.equal(plan.skipped[0].id, 'pillar_4');
  assert.equal(plan.skipped[0].reason, 'within_cooldown');
});

test('20:00 HKT without cooldown schedules douyin_bundle -> pillar_4 (X API v2 with image) -> daily_email', () => {
  const plan = buildExecutionPlan({
    nowDate: new Date('2026-12-25T20:00:00+08:00'),
    cooldownHours: 2,
    ledger: {
      lastPostAt: '2026-12-25T16:05:00+08:00'
    }
  });
  assert.deepEqual(
    plan.actions.map((a) => a.id),
    ['check_breaking', 'douyin_bundle', 'pillar_4', 'daily_email']
  );
  const p4 = plan.actions.find((a) => a.id === 'pillar_4');
  assert.equal(p4.textOnly, false);
  assert.equal(p4.mediaChannel, 'x_api_v2');
  assert.equal(p4.includeSelfReply, true);
});

test('12:00 and 18:00 HKT schedule engagement rounds even when X post cooldown is active', () => {
  const plan12 = buildExecutionPlan({
    nowDate: new Date('2026-12-25T12:00:00+08:00'),
    cooldownHours: 2,
    ledger: { lastPostAt: '2026-12-25T11:15:00+08:00' }
  });
  assert.deepEqual(
    plan12.actions.map((a) => a.id),
    ['check_breaking', 'engage_1']
  );

  const plan18 = buildExecutionPlan({
    nowDate: new Date('2026-12-25T18:00:00+08:00'),
    cooldownHours: 2,
    ledger: { lastPostAt: '2026-12-25T16:30:00+08:00' }
  });
  assert.deepEqual(
    plan18.actions.map((a) => a.id),
    ['check_breaking', 'engage_2']
  );
});

test('markSlotsDone prevents duplicate execution within same day/week and prunes old buckets', () => {
  const now = new Date('2026-12-28T10:15:00+08:00');
  const { ledger } = markSlotsDone({}, ['pillar_2', 'weekly_ops'], now);

  const secondPlan = buildExecutionPlan({ nowDate: now, ledger });
  assert.deepEqual(
    secondPlan.actions.map((a) => a.id),
    ['check_breaking']
  );
  assert.deepEqual(
    secondPlan.skipped.map((s) => s.id),
    ['pillar_2', 'weekly_ops']
  );
});

test('extractSnowflakeInfo and validateResetPayload decode verified X Snowflake timestamp accurately', () => {
  const info = extractSnowflakeInfo('https://x.com/_mohansolo/status/2136233307503525904');
  assert.equal(info.tweetId, '2136233307503525904');
  assert.equal(info.eventUid, 'x-status-2136233307503525904');
  assert.equal(info.iso, '2026-12-24T22:51:24.461Z');

  const validated = validateResetPayload({
    source_url: 'https://x.com/_mohansolo/status/2136233307503525904',
    source_author: '@_mohansolo',
    summary_en: 'Holiday Gemini quota reset confirmed.',
    summary_zh: '官方确认圣诞 Gemini 配额全量重置。'
  });
  assert.equal(validated.event_uid, 'x-status-2136233307503525904');
  assert.equal(validated.reset_at, '2026-12-24T22:51:24.461Z');
});

test('validateResetPayload rejects missing verified timestamp instead of fabricating current time', () => {
  assert.throws(() => {
    validateResetPayload({
      source_url: 'https://antigravity.google/docs/changelog/',
      source_author: '@antigravity',
      summary_en: 'Test',
      summary_zh: '测试'
    });
  }, /verified reset_at/i);
});

test('validateBannerPayload enforces 5-locale translations and defaults expiresAt to +7d', () => {
  assert.throws(() => {
    validateBannerPayload({
      id: 'test-banner',
      body: { en: 'Only English' }
    });
  }, /missing non-empty body\.zh/i);

  const valid = validateBannerPayload(
    {
      id: 'holiday-reset-2026',
      body: {
        en: 'Holiday reset live',
        zh: '圣诞重置已生效',
        'zh-Hant': '聖誕重置已生效',
        ja: 'ホリデーリセット実施中',
        ko: '홀리데이 리셋 적용됨'
      }
    },
    new Date('2026-12-25T00:00:00Z')
  );
  assert.equal(valid.expiresAt, '2027-01-01T00:00:00.000Z');
});
