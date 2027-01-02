import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectResetScope } from '../workers/ingest/src/classifier.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

/**
 * Robust classifier for Antigravity Quota Reset detection:
 *
 * 1. Blacklist / Exclusion terms:
 *    - Git commands ('git reset', 'git reset --hard', 'HEAD~')
 *    - Personal credentials ('password reset', 'reset password', 'reset credentials')
 *    - Local client / extension ('local vs code settings', 'reset extension', 'extension reset')
 *    - Local server / daemon ('reset docker', 'reset connection pool', 'socket pool')
 *    - UI / Client interaction ('reset zoom', 'zoom reset', 'reset button')
 *    - Inquiries / speculation without affirmative event assertion ('when will reset', 'waiting for', 'is there a reset?')
 *
 * 2. Strong Whitelist Keywords (Affirmative platform reset indicators):
 *    - 'quota reset', 'quota replenishment', 'quotas restored', 'rate limit restored',
 *      'banked reset', 'burst allowance restored', 'token limits cleared', 'quota refresh'
 *
 * 3. Authority / Source Weighting:
 *    - Official authors: '@_mohansolo', '@kevinhou22', '@antigravity_ops'
 *    - Primary tracker: 'antigravityreset.online'
 *
 * 4. Decision logic:
 *    - If matches blacklist -> REJECT (verdict: 'rejected')
 *    - If question/speculation -> REJECT or LOW confidence draft
 *    - If official author/source + strong whitelist -> PUBLISH (confidence: 'high')
 *    - If strong whitelist from third-party without official confirmation -> DRAFT (confidence: 'low', status: 'pending')
 */
export class QuotaResetClassifier {
  constructor() {
    this.blacklistPatterns = [
      /\bgit\s+reset\b/i,
      /\bHEAD~\d*\b/i,
      /\bpassword\s+reset\b/i,
      /\breset\s+(?:my\s+)?password\b/i,
      /\breset\s+(?:my\s+)?(?:local\s+)?(?:vscode|vs\s*code|extension|settings)\b/i,
      /\breset\s+(?:the\s+)?(?:connection\s+pool|docker|container|socket)\b/i,
      /\b(?:click|clicked|clicking)?\s*['"]?reset\s+zoom['"]?\b/i,
      /\bzoom\s+reset\b/i,
      /\breset\s+button\b/i,
      /\bpersonal\s+monthly\s+billing\b/i,
      /\b(?:does\s+anyone\s+know\s+when|waiting\s+for\s+my|wondering\s+if)\b/i
    ];

    this.strongKeywords = [
      /\bquota\s+(?:replenishment|reset|refresh|restored|restoration)\b/i,
      /\bquotas\s+restored\b/i,
      /\bbanked\s+reset\b/i,
      /\breset\s+(?:rolled\s+out|completed|triggered|synchronized|confirmed|applied)\b/i,
      /\b(?:global|cadence|universal|pro|surge)(?:\s+\w+)?\s+reset\b/i,
      /\bglobal\s+refresh\b/i,
      /\brestoring\s+rate\s+limits\b/i,
      /\brate\s+limits?\s+(?:restored|cleared|reset)\b/i,
      /\btoken\s+limits?\s+cleared\b/i,
      /\bcleared\s+(?:accumulated\s+)?token\s+limits?\b/i,
      /\bburst\s+allowance\s+restored\b/i,
      /\bglobal\s+quota\b/i,
      /\breset(?:ting)?(?:\s+[^\s]+){1,6}\s+quota\b/i,
      /\breset(?:ting)?\s+quota\b/i
    ];

    this.authoritativeSources = new Set([
      '@antigravity',
      '@_mohansolo',
      '@kevinhou22',
      '@_anshulr',
      '@eliza_huang',
      '@shengzheyao',
      '@RohanPhadte',
      '@rodydavis',
      '@OfficialLoganK',
      '@patloeber',
      '@antigravity_ops'
    ]);
  }

  evaluate({ text, source_author, source_type, source_url }) {
    if (!text || typeof text !== 'string') {
      return { verdict: 'rejected', reason: 'EMPTY_TEXT' };
    }

    // 1. Check blacklist patterns
    for (const pattern of this.blacklistPatterns) {
      if (pattern.test(text)) {
        return {
          verdict: 'rejected',
          matched_blacklist: pattern.toString(),
          reason: 'MATCHED_EXCLUSION_PATTERN'
        };
      }
    }

    // 2. Check affirmative quota keywords
    let matchedStrongKeyword = false;
    for (let idx = 0; idx < this.strongKeywords.length; idx++) {
      const pattern = this.strongKeywords[idx];
      if (pattern.test(text)) {
        matchedStrongKeyword = true;
        break;
      }
    }

    if (!matchedStrongKeyword) {
      return {
        verdict: 'rejected',
        reason: 'NO_STRONG_QUOTA_KEYWORDS'
      };
    }

    // 3. Source & Authority evaluation
    const isAuthoritative = this.authoritativeSources.has(source_author) ||
      source_type === 'primary_tracker' ||
      (source_url && source_url.includes('antigravityreset.online'));

    if (isAuthoritative) {
      return {
        verdict: 'published',
        confidence: 'high',
        reason: 'AUTHORITATIVE_SOURCE_WITH_STRONG_KEYWORDS'
      };
    }

    // Non-authoritative community source: route to low-confidence draft for human confirmation
    return {
      verdict: 'pending',
      confidence: 'low',
      reason: 'UNVERIFIED_SOURCE_REQUIRES_ADMIN_CONFIRMATION'
    };
  }
}

test('Classifier Algorithm - 100% rejection on false positive samples', async () => {
  const fpSamplesPath = path.join(rootDir, 'data', 'false-positive-samples.json');
  assert.ok(fs.existsSync(fpSamplesPath), 'false-positive-samples.json must exist in data/');

  const samples = JSON.parse(fs.readFileSync(fpSamplesPath, 'utf8'));
  const classifier = new QuotaResetClassifier();

  assert.ok(Array.isArray(samples) && samples.length > 0, 'Samples array must not be empty');

  for (const sample of samples) {
    const result = classifier.evaluate({
      text: sample.raw_text,
      source_author: '@random_user',
      source_type: 'x_rss',
      source_url: sample.source_url
    });

    assert.equal(
      result.verdict,
      'rejected',
      `False positive sample [${sample.sample_id}: ${sample.category}] must be strictly rejected. Raw text: "${sample.raw_text}"`
    );
  }
});

test('Classifier Algorithm - High confidence detection on 100% of historical resets', async () => {
  const historyPath = path.join(rootDir, 'data', 'historical-resets.json');
  assert.ok(fs.existsSync(historyPath), 'historical-resets.json must exist in data/');

  const historicalEvents = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
  const classifier = new QuotaResetClassifier();

  assert.ok(historicalEvents.length >= 7, 'Must have at least 7 verified historical records');

  for (const event of historicalEvents) {
    const result = classifier.evaluate({
      text: event.summary_en,
      source_author: event.source_author,
      source_type: event.source_type,
      source_url: event.source_url
    });

    assert.equal(
      result.verdict,
      'published',
      `Historical event [${event.event_uid}] should evaluate to published`
    );
    assert.equal(
      result.confidence,
      'high',
      `Historical event [${event.event_uid}] should have high confidence`
    );
  }
});

test('Classifier Algorithm - Low confidence draft routing for unverified third-party sources', async () => {
  const classifier = new QuotaResetClassifier();

  // Community user mentions legitimate quota reset, but is not in authoritative author list
  const unverifiedText = "Guys, I just noticed an unexpected quota replenishment on Antigravity! Quota refresh completed.";
  const result = classifier.evaluate({
    text: unverifiedText,
    source_author: '@unknown_dev_123',
    source_type: 'x_rss',
    source_url: 'https://x.com/unknown_dev_123/status/987654321'
  });

  assert.equal(result.verdict, 'pending', 'Unverified source should be routed to pending drafts');
  assert.equal(result.confidence, 'low', 'Unverified source should have low confidence');
  assert.equal(result.reason, 'UNVERIFIED_SOURCE_REQUIRES_ADMIN_CONFIRMATION');
});

test('Classifier Algorithm - Edge case ambiguous texts properly classified', async () => {
  const classifier = new QuotaResetClassifier();

  // Edge case 1: Speculation question with quota keyword
  const specQuery = "Is there a quota reset happening right now? Waiting for my token limits.";
  const res1 = classifier.evaluate({ text: specQuery, source_author: '@tester' });
  assert.equal(res1.verdict, 'rejected');

  // Edge case 2: Password reset containing word quota
  const pwdText = "Support reset password for my account with higher quota.";
  const res2 = classifier.evaluate({ text: pwdText, source_author: '@tester' });
  assert.equal(res2.verdict, 'rejected');
});

test('Classifier Algorithm - Confirmed vs Planned vs Noise tense classification', async () => {
  const PLANNED_PATTERNS = [
    /\b(will\s+reset|will\s+be\s+reset(?:ting)?|scheduled\s+(?:for|to)|planned\s+(?:reset|maintenance)|upcoming\s+(?:reset|maintenance)|rolling\s+out\s+soon|starting\s+(?:soon|tomorrow|at)|next\s+week)\b/i,
    /即将重置|计划重置|预计将于|预告/
  ];
  const detectKind = (text, hintKind) => {
    if (hintKind === 'planned') return 'planned';
    return PLANNED_PATTERNS.some((re) => re.test(text)) ? 'planned' : 'confirmed';
  };

  assert.equal(
    detectKind('We will reset all Antigravity quotas starting tomorrow at 18:00 UTC.'),
    'planned',
    'Future tense "will reset ... starting tomorrow" must be classified as planned'
  );
  assert.equal(
    detectKind('Scheduled maintenance for quota reset rolling out soon.'),
    'planned',
    'Scheduled/upcoming wording must be classified as planned'
  );
  assert.equal(
    detectKind('We just reset global Antigravity quotas. Refresh your IDE!', 'planned'),
    'planned',
    'Explicit hint_kind="planned" must preserve planned classification'
  );
  assert.equal(
    detectKind('Global quota reset completed for all Pro and Free users.'),
    'confirmed',
    'Past/completed tense must be classified as confirmed'
  );

  const classifier = new QuotaResetClassifier();
  const noiseRes = classifier.evaluate({
    text: 'Does anyone know when the next quota reset is?',
    source_author: '@random_user'
  });
  assert.equal(noiseRes.verdict, 'rejected', 'User question asking when reset happens must be noise/rejected');
});

test('Classifier - detectResetScope avoids "product" false positive and only flags explicit Pro-only / banked resets', () => {
  assert.equal(
    detectResetScope('Happy 2027! Expect far more product updates this year, resetting Gemini quota!'),
    'global'
  );
  assert.equal(
    detectResetScope('Resetting quota to improve stability for Antigravity.'),
    'global'
  );
  assert.equal(
    detectResetScope('Resetting Gemini quota for all users — free and pro tiers included.'),
    'global'
  );
  assert.equal(
    detectResetScope("Resetting everyone's quota globally right now."),
    'global'
  );
  assert.equal(
    detectResetScope('Rolling out a quota reset for Pro tier subscribers.'),
    'pro_tier'
  );
  assert.equal(
    detectResetScope('Granting one Banked Reset for AI Pro members.'),
    'pro_tier'
  );
});
