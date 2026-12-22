#!/usr/bin/env node
/**
 * One-Click 2x Retina Social Media Visual Renderer (X + Douyin 9:16 + Fan Group Copy)
 *
 * Uses headless Google Chrome with --force-device-scale-factor=2 to render:
 *   - x-card.png          : 1200x675 @2x (= 2400x1350 native PNG) custom intel-driven X graphic (default: --x-mode intel-card)
 *   - x-shot.png          : 1200x1110 @2x live dashboard or official source screenshot (--x-mode live-dashboard | source-shot)
 *   - douyin-01-cover.png : 540x960 @2x (= 1080x1920 native PNG) Douyin cover card
 *   - douyin-02-guide.png : 540x960 @2x (= 1080x1920 native PNG) Douyin save-worthy guide card
 *   - copy.md             : Verified X post (<=280 weighted chars), Douyin caption (0 URLs), Fan group notice (<=200 chars)
 *
 * Usage:
 *   node scripts/ops-render-social.mjs --config path/to/brief.json [--x-mode intel-card|live-dashboard|source-shot]
 *   node scripts/ops-render-social.mjs --slug mobile-app --x-mode intel-card --badge "官方重磅发布" --title "..." ...
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);

  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error('Headless Chrome not found. Set CHROME_BIN or install Google Chrome.');
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * X (Twitter) non-Premium weighted length calculator:
 * - Every http(s) URL counts as 23 weighted chars
 * - Wide CJK / emoji codepoints count as 2
 * - Standard ASCII / Latin count as 1
 */
export function computeXWeightedLength(text) {
  const withoutUrls = String(text || '').replace(/https?:\/\/\S+/g, () => 'X'.repeat(23));
  let weight = 0;
  for (const ch of withoutUrls) {
    const cp = ch.codePointAt(0) || 0;
    if (
      cp > 0x10ff &&
      !(cp >= 0x2000 && cp <= 0x206f) &&
      !(cp >= 0x2190 && cp <= 0x21ff)
    ) {
      weight += 2;
    } else if (cp >= 0x2600 && cp <= 0x27bf) {
      weight += 2;
    } else {
      weight += 1;
    }
  }
  return weight;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    const name = key.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[name] = true;
    } else {
      args[name] = next;
      i++;
    }
  }
  return args;
}

function getHktDateStr() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function buildXIntelCardHtml(brief) {
  const accent = brief.xAccent || brief.accent || '#00F5D4';
  const badge = brief.xBadge || 'ANTIGRAVITY INTEL';
  const headline = brief.xCardHeadline || brief.xHeadline || brief.title || 'Google Antigravity Update';
  const subtitle = brief.xCardSubtitle || brief.xSubtitle || '';
  const sourceLabel = brief.xSourceLabel || 'Source: Google Antigravity';
  const dateLabel = brief.dateLabel || getHktDateStr();
  const points = Array.isArray(brief.xCardPoints) && brief.xCardPoints.length > 0
    ? brief.xCardPoints.slice(0, 4)
    : (Array.isArray(brief.coverBullets) ? brief.coverBullets.slice(0, 3).map((b, i) => ({
        tag: `0${i + 1}`,
        heading: b,
        desc: ''
      })) : []);

  const gridCols = points.length >= 4 ? '1fr 1fr' : points.length === 3 ? '1fr 1fr 1fr' : '1fr 1fr';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1200px;
    height: 675px;
    overflow: hidden;
    background: #060911;
    color: #F8FAFC;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, "PingFang SC", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: 1200px;
    height: 675px;
    padding: 46px 56px 40px 56px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background:
      radial-gradient(circle at 90% 12%, rgba(0, 245, 212, 0.2), transparent 45%),
      radial-gradient(circle at 8% 88%, rgba(56, 189, 248, 0.16), transparent 46%),
      linear-gradient(155deg, #070B14 0%, #0B1222 55%, #050810 100%);
  }
  .grid-bg {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(148, 163, 184, 0.055) 1px, transparent 1px),
      linear-gradient(90deg, rgba(148, 163, 184, 0.055) 1px, transparent 1px);
    background-size: 40px 40px;
    mask-image: linear-gradient(to bottom, rgba(0,0,0,0.85), rgba(0,0,0,0.15));
    pointer-events: none;
  }
  .top {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 8px 16px;
    border-radius: 999px;
    background: rgba(0, 245, 212, 0.12);
    border: 1px solid rgba(0, 245, 212, 0.42);
    color: ${escapeHtml(accent)};
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 14px;
    font-weight: 700;
    letter-spacing: 0.08em;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: ${escapeHtml(accent)};
    box-shadow: 0 0 12px ${escapeHtml(accent)};
  }
  .meta {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 14px;
    color: #94A3B8;
  }
  .hero {
    position: relative;
    z-index: 2;
    margin-top: 14px;
  }
  h1 {
    font-size: 46px;
    line-height: 1.15;
    font-weight: 800;
    letter-spacing: -0.025em;
    color: #FFFFFF;
    margin-bottom: 12px;
  }
  .sub {
    font-size: 20px;
    line-height: 1.45;
    color: #CBD5E1;
    max-width: 1020px;
  }
  .points {
    position: relative;
    z-index: 2;
    display: grid;
    grid-template-columns: ${gridCols};
    gap: 18px;
    margin-top: 22px;
  }
  .point {
    padding: 20px 22px;
    border-radius: 16px;
    background: rgba(15, 23, 42, 0.82);
    border: 1px solid rgba(148, 163, 184, 0.22);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
  }
  .pt-tag {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 6px;
    background: rgba(56, 189, 248, 0.16);
    border: 1px solid rgba(56, 189, 248, 0.35);
    color: #38BDF8;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
    margin-bottom: 10px;
  }
  .point h3 {
    font-size: 19px;
    line-height: 1.3;
    font-weight: 700;
    color: #F8FAFC;
    margin-bottom: 6px;
  }
  .point p {
    font-size: 15px;
    line-height: 1.48;
    color: #CBD5E1;
  }
  .footer {
    position: relative;
    z-index: 2;
    margin-top: 20px;
    padding-top: 16px;
    border-top: 1px solid rgba(148, 163, 184, 0.18);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 14px;
    color: #94A3B8;
  }
  .handle {
    color: ${escapeHtml(accent)};
    font-weight: 700;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="grid-bg"></div>
    <div class="top">
      <div class="badge"><span class="dot"></span>${escapeHtml(badge)}</div>
      <div class="meta">${escapeHtml(dateLabel)}</div>
    </div>
    <div class="hero">
      <h1>${escapeHtml(headline)}</h1>
      ${subtitle ? `<p class="sub">${escapeHtml(subtitle)}</p>` : ''}
    </div>
    <div class="points">
      ${points
        .map(
          (pt, idx) => `
          <div class="point">
            <div class="pt-tag">${escapeHtml(pt.tag || `KEY 0${idx + 1}`)}</div>
            <h3>${escapeHtml(pt.heading || '')}</h3>
            ${pt.desc ? `<p>${escapeHtml(pt.desc)}</p>` : ''}
          </div>`
        )
        .join('')}
    </div>
    <div class="footer">
      <span>${escapeHtml(sourceLabel)}</span>
      <span class="handle">@Antigravity_res</span>
    </div>
  </div>
</body>
</html>`;
}

function buildDouyinCoverHtml(brief) {
  const accent = brief.accent || '#00F5D4';
  const badge = brief.badge || '官方重磅速报';
  const kicker = brief.kicker || 'ANTIGRAVITY RESETS · 实时快讯';
  const headline = brief.coverHeadline || brief.title || 'Antigravity 官方重磅更新';
  const subtitle = brief.coverSubtitle || '第一时间同步官方动态与配额实测变化';
  const bullets = Array.isArray(brief.coverBullets) && brief.coverBullets.length > 0
    ? brief.coverBullets.slice(0, 4)
    : ['实时追踪全球配额重置窗口', '同步官方最新模型与客户端更新', '关注主页获取最新工具与省额度技巧'];
  const footerNote = brief.footerNote || '关注主页 · 进粉丝群获取实时工具与重置提醒';
  const dateLabel = brief.dateLabel || getHktDateStr();

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 540px;
    height: 960px;
    overflow: hidden;
    background: #060911;
    color: #F8FAFC;
    font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: 540px;
    height: 960px;
    padding: 52px 36px 150px 36px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background:
      radial-gradient(circle at 85% 12%, rgba(0, 245, 212, 0.22), transparent 46%),
      radial-gradient(circle at 12% 78%, rgba(56, 189, 248, 0.16), transparent 48%),
      linear-gradient(165deg, #070B14 0%, #0A1020 52%, #050810 100%);
  }
  .grid {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(148, 163, 184, 0.06) 1px, transparent 1px),
      linear-gradient(90deg, rgba(148, 163, 184, 0.06) 1px, transparent 1px);
    background-size: 36px 36px;
    mask-image: linear-gradient(to bottom, rgba(0,0,0,0.9), rgba(0,0,0,0.2));
    pointer-events: none;
  }
  .top {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
    border-radius: 999px;
    background: rgba(0, 245, 212, 0.14);
    border: 1px solid rgba(0, 245, 212, 0.45);
    color: ${escapeHtml(accent)};
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.04em;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: ${escapeHtml(accent)};
    box-shadow: 0 0 12px ${escapeHtml(accent)};
  }
  .date {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 13px;
    color: #94A3B8;
  }
  .hero {
    position: relative;
    z-index: 2;
    margin-top: 20px;
  }
  .kicker {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 13px;
    letter-spacing: 0.14em;
    color: #38BDF8;
    margin-bottom: 14px;
    font-weight: 600;
  }
  h1 {
    font-size: 46px;
    line-height: 1.22;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: #FFFFFF;
    margin-bottom: 18px;
    text-shadow: 0 6px 28px rgba(0, 245, 212, 0.15);
  }
  .sub {
    font-size: 20px;
    line-height: 1.55;
    color: #CBD5E1;
    font-weight: 500;
  }
  .card {
    position: relative;
    z-index: 2;
    margin-top: 24px;
    padding: 24px;
    border-radius: 20px;
    background: rgba(15, 23, 42, 0.78);
    border: 1px solid rgba(56, 189, 248, 0.26);
    box-shadow: 0 20px 48px rgba(0, 0, 0, 0.45);
  }
  .card-title {
    font-size: 14px;
    font-weight: 700;
    color: ${escapeHtml(accent)};
    letter-spacing: 0.08em;
    margin-bottom: 16px;
  }
  .bullet {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    margin-bottom: 14px;
    font-size: 18px;
    line-height: 1.48;
    color: #F1F5F9;
    font-weight: 500;
  }
  .bullet:last-child { margin-bottom: 0; }
  .num {
    flex-shrink: 0;
    width: 26px;
    height: 26px;
    border-radius: 8px;
    background: rgba(0, 245, 212, 0.16);
    border: 1px solid rgba(0, 245, 212, 0.4);
    color: ${escapeHtml(accent)};
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 13px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: 2px;
  }
  .footer {
    position: relative;
    z-index: 2;
    margin-top: 20px;
    padding-top: 16px;
    border-top: 1px solid rgba(148, 163, 184, 0.18);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 14px;
    color: #94A3B8;
  }
  .swipe {
    color: ${escapeHtml(accent)};
    font-weight: 700;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="grid"></div>
    <div class="top">
      <div class="badge"><span class="dot"></span>${escapeHtml(badge)}</div>
      <div class="date">${escapeHtml(dateLabel)}</div>
    </div>
    <div class="hero">
      <div class="kicker">${escapeHtml(kicker)}</div>
      <h1>${escapeHtml(headline)}</h1>
      <p class="sub">${escapeHtml(subtitle)}</p>
    </div>
    <div class="card">
      <div class="card-title">核心亮点速览</div>
      ${bullets
        .map(
          (b, idx) =>
            `<div class="bullet"><span class="num">0${idx + 1}</span><span>${escapeHtml(b)}</span></div>`
        )
        .join('')}
    </div>
    <div class="footer">
      <span>${escapeHtml(footerNote)}</span>
      <span class="swipe">左滑看干货 →</span>
    </div>
  </div>
</body>
</html>`;
}

function buildDouyinGuideHtml(brief) {
  const accent = brief.accent || '#38BDF8';
  const title = brief.guideTitle || '一图看懂 · 实战攻略与省额度建议';
  const subtitle = brief.guideSubtitle || '建议先收藏，配额告急或出门远程控 Agent 时直接照做';
  const items = Array.isArray(brief.guideItems) && brief.guideItems.length > 0
    ? brief.guideItems.slice(0, 4)
    : [
        { tag: 'STEP 01', heading: '第一时间更新客户端', desc: '确保桌面端与移动端均为最新版本，完整解锁新功能。' },
        { tag: 'STEP 02', heading: '善用轻量模型省额度', desc: '探索与长文检索交给 Flash / Subagent，复杂架构再切主力模型。' },
        { tag: 'STEP 03', heading: '开启免费邮件重置提醒', desc: '第一时间收到全球配额全量重置通知，不再盲等。' }
      ];
  const ctaBox = brief.guideCta || '关注主页 · 进粉丝群免费获取实时重置看板与实操指南';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 540px;
    height: 960px;
    overflow: hidden;
    background: #060911;
    color: #F8FAFC;
    font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: 540px;
    height: 960px;
    padding: 48px 34px 148px 34px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background:
      radial-gradient(circle at 15% 10%, rgba(56, 189, 248, 0.2), transparent 44%),
      radial-gradient(circle at 88% 82%, rgba(0, 245, 212, 0.16), transparent 46%),
      linear-gradient(170deg, #070B14 0%, #0C1324 55%, #050810 100%);
  }
  .header h2 {
    font-size: 32px;
    line-height: 1.28;
    font-weight: 800;
    color: #FFFFFF;
    margin-bottom: 10px;
  }
  .header p {
    font-size: 15px;
    line-height: 1.5;
    color: #94A3B8;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 14px;
    margin: 18px 0;
  }
  .item {
    padding: 18px 20px;
    border-radius: 16px;
    background: rgba(15, 23, 42, 0.84);
    border: 1px solid rgba(148, 163, 184, 0.2);
  }
  .item-top {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
  }
  .tag {
    padding: 3px 9px;
    border-radius: 6px;
    background: rgba(56, 189, 248, 0.16);
    border: 1px solid rgba(56, 189, 248, 0.35);
    color: ${escapeHtml(accent)};
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    font-weight: 700;
  }
  .item h3 {
    font-size: 19px;
    font-weight: 700;
    color: #F8FAFC;
  }
  .item p {
    font-size: 15px;
    line-height: 1.52;
    color: #CBD5E1;
  }
  .cta {
    padding: 16px 20px;
    border-radius: 14px;
    background: linear-gradient(90deg, rgba(0, 245, 212, 0.14), rgba(56, 189, 248, 0.14));
    border: 1px solid rgba(0, 245, 212, 0.4);
    text-align: center;
    font-size: 15px;
    font-weight: 700;
    color: #E2E8F0;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="header">
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(subtitle)}</p>
    </div>
    <div class="list">
      ${items
        .map(
          (it, idx) => `
          <div class="item">
            <div class="item-top">
              <span class="tag">${escapeHtml(it.tag || `TIP 0${idx + 1}`)}</span>
              <h3>${escapeHtml(it.heading || '')}</h3>
            </div>
            <p>${escapeHtml(it.desc || '')}</p>
          </div>`
        )
        .join('')}
    </div>
    <div class="cta">${escapeHtml(ctaBox)}</div>
  </div>
</body>
</html>`;
}

function renderScreenshot(chromeBin, targetUrl, outPath, width, height, budgetMs = 5000) {
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    `--window-size=${width},${height}`,
    '--force-device-scale-factor=2',
    `--virtual-time-budget=${budgetMs}`,
    `--screenshot=${outPath}`,
    targetUrl
  ];
  execFileSync(chromeBin, args, { stdio: 'pipe', timeout: 30000 });
}

function main() {
  const cli = parseArgs(process.argv.slice(2));
  let brief = {};

  if (cli.config) {
    brief = JSON.parse(fs.readFileSync(path.resolve(cli.config), 'utf8'));
  }

  const slug = String(cli.slug || brief.slug || 'daily-update')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '') || 'update';
  const dateStr = String(cli.date || brief.date || getHktDateStr());
  const outDir = path.resolve(cli.out || path.join(ROOT_DIR, 'ops', 'social-queue', `${dateStr}-${slug}`));
  fs.mkdirSync(outDir, { recursive: true });

  const xMode = String(cli['x-mode'] || brief.xMode || 'intel-card').toLowerCase();
  const merged = {
    ...brief,
    slug,
    badge: cli.badge || brief.badge,
    kicker: cli.kicker || brief.kicker,
    coverHeadline: cli.title || brief.coverHeadline || brief.title,
    coverSubtitle: cli.subtitle || brief.coverSubtitle,
    xMode,
    xShotUrl: cli['x-url'] || brief.xShotUrl || 'https://reset-antigravity.com/',
    skipXShot: Boolean(cli['skip-x-shot'] || brief.skipXShot),
    skipDouyin: Boolean(cli['skip-douyin'] || brief.skipDouyin),
    xText: cli['x-text'] || brief.xText || '',
    douyinTitle: cli['douyin-title'] || brief.douyinTitle || '',
    douyinCaption: cli['douyin-caption'] || brief.douyinCaption || '',
    groupNotice: cli['group-notice'] || brief.groupNotice || ''
  };

  // Validate hard constraints
  const warnings = [];
  const xWeightedLen = merged.xText ? computeXWeightedLength(merged.xText) : 0;
  if (xWeightedLen > 280) {
    throw new Error(`X post exceeds 280 weighted chars (${xWeightedLen}/280). Trim before rendering.`);
  }
  if (/https?:\/\//i.test(`${merged.douyinTitle}\n${merged.douyinCaption}`)) {
    throw new Error('Douyin title/caption contains raw http(s):// link! Remove external URLs to avoid throttling.');
  }
  if (merged.groupNotice && merged.groupNotice.length > 200) {
    throw new Error(`Douyin fan group notice exceeds 200 chars (${merged.groupNotice.length}/200).`);
  }

  const chromeBin = findChromeBinary();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-social-'));

  const outputs = {
    outDir,
    files: {},
    validation: {
      xWeightedLength: xWeightedLen,
      xWithin280: xWeightedLen <= 280,
      douyinZeroLinks: true,
      groupNoticeLength: merged.groupNotice.length,
      groupWithin200: merged.groupNotice.length <= 200
    },
    warnings
  };

  try {
    // 1. X visual matched to intel mode:
    //    - intel-card (default): custom 1200x675 @2x editorial intel graphic (x-card.png)
    //    - source-shot: captures official announcement/changelog URL at 1200x800 @2x (x-shot.png)
    //    - live-dashboard: captures live reset-antigravity.com dashboard at 1200x1110 @2x (x-shot.png)
    if (!merged.skipXShot) {
      if (merged.xMode === 'live-dashboard') {
        const xShotPath = path.join(outDir, 'x-shot.png');
        renderScreenshot(chromeBin, merged.xShotUrl, xShotPath, 1200, 1110, 8000);
        outputs.files.xShot = xShotPath;
      } else if (merged.xMode === 'source-shot') {
        const xShotPath = path.join(outDir, 'x-shot.png');
        renderScreenshot(chromeBin, merged.xShotUrl, xShotPath, 1200, 800, 8000);
        outputs.files.xShot = xShotPath;
      } else {
        const xCardHtmlPath = path.join(tmpDir, 'x-card.html');
        const xCardPngPath = path.join(outDir, 'x-card.png');
        fs.writeFileSync(xCardHtmlPath, buildXIntelCardHtml(merged), 'utf8');
        renderScreenshot(chromeBin, `file://${xCardHtmlPath}`, xCardPngPath, 1200, 675, 2000);
        outputs.files.xCard = xCardPngPath;
      }
    }

    if (!merged.skipDouyin) {
      // 2. Douyin Slide 1 (540x960 @2x => 1080x1920)
      const coverHtmlPath = path.join(tmpDir, 'cover.html');
      const coverPngPath = path.join(outDir, 'douyin-01-cover.png');
      fs.writeFileSync(coverHtmlPath, buildDouyinCoverHtml(merged), 'utf8');
      renderScreenshot(chromeBin, `file://${coverHtmlPath}`, coverPngPath, 540, 960, 2000);
      outputs.files.douyinCover = coverPngPath;

      // 3. Douyin Slide 2 (540x960 @2x => 1080x1920)
      const guideHtmlPath = path.join(tmpDir, 'guide.html');
      const guidePngPath = path.join(outDir, 'douyin-02-guide.png');
      fs.writeFileSync(guideHtmlPath, buildDouyinGuideHtml(merged), 'utf8');
      renderScreenshot(chromeBin, `file://${guideHtmlPath}`, guidePngPath, 540, 960, 2000);
      outputs.files.douyinGuide = guidePngPath;
    }

    // 4. Write ready-to-copy copy.md
    const copyPath = path.join(outDir, 'copy.md');
    const copyMd = [
      `# Social Media Bundle — ${dateStr} (${slug})`,
      '',
      `## 1. X (@Antigravity_res) — Weighted Length: ${xWeightedLen}/280`,
      '',
      merged.xText || '_Not provided_',
      '',
      '## 2. 抖音图文（严禁外链）',
      '',
      `**标题**：${merged.douyinTitle || '_Not provided_'}`,
      '',
      '**正文**：',
      merged.douyinCaption || '_Not provided_',
      '',
      `## 3. 抖音粉丝群公告（${merged.groupNotice.length}/200 字）`,
      '',
      merged.groupNotice || '_Not provided_',
      ''
    ].join('\n');
    fs.writeFileSync(copyPath, copyMd, 'utf8');
    outputs.files.copy = copyPath;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(JSON.stringify(outputs, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    main();
  } catch (err) {
    console.error(JSON.stringify({ error: err?.message || String(err) }));
    process.exit(1);
  }
}
