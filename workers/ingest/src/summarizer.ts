import type { IngestEnv } from './types.ts';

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
4. Keep English <= 140 characters, Chinese <= 40 characters.
5. Output MUST be strictly valid raw JSON with keys "event_kind", "summary_en", and "summary_zh". No markdown, no explanations.`;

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
