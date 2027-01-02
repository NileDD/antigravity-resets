import type { IngestEnv, ResetRecord } from './types.ts';

export type WatchBannerLocaleKey = 'en' | 'zh' | 'zh-Hant' | 'ja' | 'ko';
export type WatchBannerCopy = {
  tag: Record<WatchBannerLocaleKey, string>;
  body: Record<WatchBannerLocaleKey, string>;
};

export const WATCH_BANNER_LOCALE_KEYS: WatchBannerLocaleKey[] = ['en', 'zh', 'zh-Hant', 'ja', 'ko'];
const RELATIVE_TIME_WORD_RE = /\bjust now\b|刚刚|剛剛|たった今|방금/i;

export type SemanticKind = 'confirmed' | 'planned' | 'noise';

export interface SummaryResult {
  summary_en: string;
  summary_zh: string;
  event_kind?: SemanticKind;
}

/**
 * Clean and extract JSON from AI response text
 */
function parseAiJsonResponse(text: string): SummaryResult | null {
  if (!text || typeof text !== 'string') return null;

  try {
    // If wrapped in markdown code blocks like ```json ... ```
    const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    const candidate = codeBlockMatch ? codeBlockMatch[1] : text;

    const jsonMatch = candidate.match(/\{[\s\S]*"summary_en"[\s\S]*"summary_zh"[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (typeof parsed.summary_en === 'string' && typeof parsed.summary_zh === 'string') {
        const en = parsed.summary_en.trim().replace(/^["']|["']$/g, '');
        const zh = parsed.summary_zh.trim().replace(/^["']|["']$/g, '');
        const kind =
          parsed.event_kind === 'confirmed' ||
          parsed.event_kind === 'planned' ||
          parsed.event_kind === 'noise'
            ? (parsed.event_kind as SemanticKind)
            : undefined;
        if (en && zh) {
          return { summary_en: en, summary_zh: zh, event_kind: kind };
        }
      }
    }
  } catch {
    // Fail soft
  }

  return null;
}

/**
 * Fallback template summary when AI is unavailable or fails
 */
export function getFallbackSummary(
  rawText: string,
  author?: string,
  eventKind: 'confirmed' | 'planned' = 'confirmed'
): SummaryResult {
  const authorStr = author || 'Official team';
  if (eventKind === 'planned') {
    return {
      summary_en: `Google Antigravity upcoming quota reset notice via ${authorStr}.`,
      summary_zh: `通过 ${authorStr} 发布 Google Antigravity 即将重置配额预告。`,
      event_kind: 'planned'
    };
  }
  return {
    summary_en: `Google Antigravity global quota reset confirmed via ${authorStr}.`,
    summary_zh: `通过 ${authorStr} 确认 Google Antigravity 全球配额已重置。`,
    event_kind: 'confirmed'
  };
}

/**
 * Call Cloudflare Workers AI (@cf/meta/llama-3.1-8b-instruct)
 */
async function callWorkersAi(
  ai: any,
  rawText: string,
  author?: string
): Promise<SummaryResult | null> {
  if (!ai || typeof ai.run !== 'function') return null;

  const systemPrompt = `You are a concise telemetry intelligence assistant for Google Antigravity quota resets.
Given an official post text, classify its tense/semantic kind and extract a faithful, precise summary in both English and Simplified Chinese.
Strict constraints:
1. Classify "event_kind" as:
   - "confirmed": the quota reset HAS already happened / completed / is live now (past or present completed state).
   - "planned": an official notice of an UPCOMING / scheduled / future quota reset or maintenance ("will reset", "scheduled", "soon", "tomorrow").
   - "noise": questions asking when reset happens, jokes, complaints, or unrelated chatter.
2. ONLY state facts directly mentioned in the text (e.g. model names like Gemini, Argon, Neon, caching speedups, anniversary, etc.).
3. NEVER hallucinate or assume models or tiers not explicitly mentioned.
4. Preserve concrete details when present (e.g. unchanged weekly refresh windows, specific models like Gemini/Neon/Helium).
5. FORBID relative time words such as "just now", "today", "刚刚", or "剛剛".
6. Keep English <= 140 characters, Chinese <= 40 characters.
7. Output MUST be strictly valid raw JSON with keys "event_kind", "summary_en", and "summary_zh". No markdown, no explanations.`;

  const userPrompt = `Author: ${author || 'Official team'}
Post Text: "${rawText.replace(/\n+/g, ' ')}"`;

  const response = await ai.run('@cf/meta/llama-3.1-8b-instruct', {
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    temperature: 0.1,
    max_tokens: 150
  });

  const responseText = response?.response || response?.result?.response || (typeof response === 'string' ? response : '');
  return parseAiJsonResponse(responseText);
}

/**
 * Optional Gemini API Fallback
 */
async function callGeminiAi(
  apiKey: string,
  rawText: string,
  author?: string
): Promise<SummaryResult | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4000);

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
    const prompt = `You are a concise telemetry summarizer for Google Antigravity quota resets.
Classify "event_kind" as "confirmed" (already reset / live now), "planned" (upcoming / scheduled future notice), or "noise" (question / unrelated chatter), and extract faithful bilingual summaries from this tweet by ${author || 'Official team'}: "${rawText}".
Output strictly raw JSON without markdown: {"event_kind": "confirmed", "summary_en": "Concise English <= 140 chars", "summary_zh": "简洁中文 <= 40 字"}`;

    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
      })
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = await res.json() as any;
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      return parseAiJsonResponse(text);
    }
  } catch {
    clearTimeout(timeoutId);
  }

  return null;
}

/**
 * Generate high-fidelity bilingual summary using Cloudflare Workers AI or Gemini API,
 * smoothly falling back to standard templates on any error or timeout.
 */
export async function generateResetSummary(
  env: IngestEnv,
  rawText: string,
  author?: string,
  defaultEventKind: 'confirmed' | 'planned' = 'confirmed'
): Promise<SummaryResult> {
  const fallback = getFallbackSummary(rawText, author, defaultEventKind);

  // Short-circuit if empty text
  if (!rawText || !rawText.trim()) {
    return fallback;
  }

  try {
    // 1. Try Workers AI with 4.5s timeout
    if (env.AI) {
      const aiPromise = callWorkersAi(env.AI, rawText, author);
      const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500));
      const res = await Promise.race([aiPromise, timeoutPromise]);
      if (res && res.summary_en && res.summary_zh) {
        return res;
      }
    }

    // 2. Try Gemini API if configured
    if (env.GEMINI_API_KEY) {
      const geminiRes = await callGeminiAi(env.GEMINI_API_KEY, rawText, author);
      if (geminiRes && geminiRes.summary_en && geminiRes.summary_zh) {
        return geminiRes;
      }
    }
  } catch {
    // Fail soft to template
  }

  return fallback;
}

/**
 * Format an ISO timestamp into compact UTC and HKT (UTC+8) display strings.
 */
export function formatResetTimes(iso: string): { utcShort: string; hktShort: string; fullHkt: string } {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) {
    return { utcShort: 'UTC', hktShort: 'HKT', fullHkt: 'HKT' };
  }
  const utcIso = new Date(ts).toISOString();
  const hktIso = new Date(ts + 8 * 3600 * 1000).toISOString();
  return {
    utcShort: `${utcIso.slice(11, 16)} UTC`,
    hktShort: `${hktIso.slice(5, 7)}/${hktIso.slice(8, 10)} ${hktIso.slice(11, 16)} HKT`,
    fullHkt: `${hktIso.slice(0, 10)} ${hktIso.slice(11, 16)} HKT`
  };
}

/**
 * Deterministic 5-locale fallback copy for the top watch banner.
 */
export function getFallbackWatchBannerCopy(
  reset: Pick<ResetRecord, 'reset_at' | 'source_author' | 'event_kind' | 'summary_en' | 'summary_zh'>
): WatchBannerCopy {
  const author = reset.source_author || '@antigravity';
  const { utcShort, hktShort } = formatResetTimes(reset.reset_at);
  const isPlanned = reset.event_kind === 'planned';

  if (isPlanned) {
    return {
      tag: {
        en: '⚡ PLANNED RESET NOTICE',
        zh: '⚡ 官方重置预告',
        'zh-Hant': '⚡ 官方重置預告',
        ja: '⚡ リセット予告',
        ko: '⚡ 리셋 예고'
      },
      body: {
        en: `${author} posted an upcoming Antigravity quota reset notice (${hktShort} / ${utcShort}).`,
        zh: `${author} 于 ${hktShort}（${utcShort}）发布 Google Antigravity 配额即将重置预告。`,
        'zh-Hant': `${author} 於 ${hktShort}（${utcShort}）發布 Google Antigravity 配額即將重置預告。`,
        ja: `${author} が ${hktShort}（${utcShort}）に Antigravity クォータリセット予定を発表しました。`,
        ko: `${author}이 ${hktShort}(${utcShort}) Antigravity 쿼터 리셋 예고를 발표했습니다.`
      }
    };
  }

  return {
    tag: {
      en: '⚡ QUOTA RESET LIVE',
      zh: '⚡ 全员配额重置已生效',
      'zh-Hant': '⚡ 全員配額重置已生效',
      ja: '⚡ クォータリセット実施',
      ko: '⚡ 쿼터 리셋 완료'
    },
    body: {
      en: `${author} confirmed a global Antigravity quota reset (${hktShort} / ${utcShort}) — refresh your app to check live quota.`,
      zh: `${author} 于 ${hktShort}（${utcShort}）官宣 Google Antigravity 全球配额已重置，刷新客户端即可查看最新额度。`,
      'zh-Hant': `${author} 於 ${hktShort}（${utcShort}）官宣 Google Antigravity 全球配額已重置，重新整理用戶端即可查看最新額度。`,
      ja: `${author} が ${hktShort}（${utcShort}）に Antigravity 全体のクォータリセットを公式発表しました。`,
      ko: `${author}이 ${hktShort}(${utcShort}) Antigravity 전체 쿼터 리셋을 공식 발표했습니다.`
    }
  };
}

function parseWatchBannerAiJson(rawOutput: string): Partial<WatchBannerCopy> | null {
  if (!rawOutput || typeof rawOutput !== 'string') return null;
  try {
    const codeBlockMatch = rawOutput.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    const candidate = codeBlockMatch ? codeBlockMatch[1] : rawOutput;
    const jsonMatch = candidate.match(/\{[\s\S]*"tag"[\s\S]*"body"[\s\S]*\}/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      tag: parsed.tag && typeof parsed.tag === 'object' ? parsed.tag : undefined,
      body: parsed.body && typeof parsed.body === 'object' ? parsed.body : undefined
    };
  } catch {
    return null;
  }
}

function sanitizeBannerField(val: unknown, maxLen: number): string | null {
  if (typeof val !== 'string') return null;
  const cleaned = val.replace(/\s+/g, ' ').trim().replace(/^["']|["']$/g, '');
  if (!cleaned || cleaned.length > maxLen) return null;
  if (RELATIVE_TIME_WORD_RE.test(cleaned)) return null;
  return cleaned;
}

/**
 * Generate 5-locale watch banner copy using FREE Cloudflare Workers AI only (never paid Gemini API).
 * Validates every locale individually and falls back cleanly per locale on missing/invalid/timeout output.
 */
export async function generateWatchBannerCopy(
  env: IngestEnv,
  rawText: string,
  reset: ResetRecord
): Promise<{ copy: WatchBannerCopy; source: 'ai' | 'fallback' }> {
  const fallback = getFallbackWatchBannerCopy(reset);
  if (!env.AI || typeof env.AI.run !== 'function' || !rawText || !rawText.trim()) {
    return { copy: fallback, source: 'fallback' };
  }

  const { utcShort, hktShort } = formatResetTimes(reset.reset_at);
  const author = reset.source_author || '@antigravity';

  const systemPrompt = `You write concise breaking-news top banners for reset-antigravity.com in 5 locales: en, zh, zh-Hant, ja, ko.
Rules:
1. Only state facts directly present in the tweet. Never invent tiers, models, or durations.
2. Include exact timestamp "${hktShort} (${utcShort})" and author "${author}" in every body.
3. FORBID relative words ("just now", "刚刚", "剛剛", "たった今", "방금").
4. Keep every tag <= 42 characters and every body <= 240 characters.
5. Output STRICT raw JSON only (no markdown): {"tag":{"en":"","zh":"","zh-Hant":"","ja":"","ko":""},"body":{"en":"","zh":"","zh-Hant":"","ja":"","ko":""}}`;

  const userPrompt = `Author: ${author}\nEvent Kind: ${reset.event_kind}\nTimestamp: ${hktShort} / ${utcShort}\nTweet: "${rawText.replace(/\n+/g, ' ').slice(0, 600)}"`;

  try {
    const aiPromise = env.AI.run('@cf/meta/llama-3.1-8b-instruct', {
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      temperature: 0.1,
      max_tokens: 550
    });
    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500));
    const response = (await Promise.race([aiPromise, timeoutPromise])) as any;
    const responseText =
      response?.response || response?.result?.response || (typeof response === 'string' ? response : '');
    const parsed = parseWatchBannerAiJson(responseText);
    if (!parsed) {
      return { copy: fallback, source: 'fallback' };
    }

    const mergedTag = { ...fallback.tag };
    const mergedBody = { ...fallback.body };
    let aiAcceptedCount = 0;

    for (const loc of WATCH_BANNER_LOCALE_KEYS) {
      const validTag = sanitizeBannerField(parsed.tag?.[loc], 42);
      const validBody = sanitizeBannerField(parsed.body?.[loc], 240);
      if (validTag) mergedTag[loc] = validTag;
      if (validBody) {
        mergedBody[loc] = validBody;
        aiAcceptedCount++;
      }
    }

    if (aiAcceptedCount === 0) {
      return { copy: fallback, source: 'fallback' };
    }

    return {
      copy: { tag: mergedTag, body: mergedBody },
      source: 'ai'
    };
  } catch {
    return { copy: fallback, source: 'fallback' };
  }
}
