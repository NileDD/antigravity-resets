#!/usr/bin/env node
/**
 * Render 5-locale 1200x630 OpenGraph / X Card PNG covers matching the live
 * Deep Space + Amber Halo (IBM Carbon + Apple HIG) visual system of reset-antigravity.com.
 *
 * Includes an 88px bottom safe zone so X's floating title bar never overlaps card text.
 *
 * Usage:
 *   node scripts/render-og-cards.mjs
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium'
  ].filter(Boolean);
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error('Google Chrome binary not found. Set CHROME_BIN to render OG cards.');
}

function readDataUri(absPath, mimeType) {
  const b64 = fs.readFileSync(absPath).toString('base64');
  return `data:${mimeType};base64,${b64}`;
}

const LOCALE_CARDS = [
  {
    file: 'og-en.png',
    lang: 'en',
    siteHost: 'reset-antigravity.com',
    unofficial: 'Unofficial',
    liveBadge: 'Real-Time Telemetry Live',
    pill1: 'GLOBAL QUOTA RESET',
    pill2: 'OFFICIAL X PROOF',
    titleTop: 'Google Antigravity',
    titleBottom: 'Global Quota Resets',
    subtitle: 'Real-time elapsed stopwatch, projected cadence window, 26-week heatmap & zero-noise alerts.',
    chips: ['5h / 7d Personal Timer', 'Free Email & RSS', 'Live SVG Badge'],
    card1Kicker: 'PROJECTED WINDOW & PULSE',
    card1Status: 'Quota Active',
    card1Title: '26-Week Reset Cadence',
    card1Sub: 'Live elapsed timer & rolling median window',
    card2Kicker: 'PRAY TO SAINT VARUN',
    card2Title: 'Official Team Verified',
    card2Sub: 'Every global replenishment event backed by @_mohansolo & @antigravity X timestamps.',
    card2Badge: 'Snowflake Verified'
  },
  {
    file: 'og-zh.png',
    lang: 'zh-CN',
    siteHost: 'reset-antigravity.com/zh/',
    unofficial: '非官方监测',
    liveBadge: '实时遥测在线',
    pill1: '全球配额重置',
    pill2: '官方 X 核验',
    titleTop: 'Google Antigravity',
    titleBottom: '全球配额重置监测',
    subtitle: '官方 X 实锤实时秒表、26 周重置热力图、个人 5h/7d 倒计时与免费邮件提醒。',
    chips: ['5h / 7d 个人计时', '免费邮件与 RSS', '动态 SVG 徽章'],
    card1Kicker: '预测窗口与脉冲节奏',
    card1Status: '实时追踪中',
    card1Title: '26 周重置热力图',
    card1Sub: '实时统计全球重置间隔与预计下轮窗口',
    card2Kicker: '向瓦伦圣像祈福',
    card2Title: '官方团队一手核验',
    card2Sub: '每条全球配额重置记录均附 @_mohansolo 与官方 X 精确时间戳证据。',
    card2Badge: 'Snowflake 核验'
  },
  {
    file: 'og-zh-hant.png',
    lang: 'zh-Hant',
    siteHost: 'reset-antigravity.com/zh-hant/',
    unofficial: '非官方監測',
    liveBadge: '即時遙測在線',
    pill1: '全球配額重置',
    pill2: '官方 X 核驗',
    titleTop: 'Google Antigravity',
    titleBottom: '全球配額重置監測',
    subtitle: '官方 X 實錘即時秒錶、26 週重置熱力圖、個人 5h/7d 倒數計時與免費郵件提醒。',
    chips: ['5h / 7d 個人計時', '免費郵件與 RSS', '動態 SVG 徽章'],
    card1Kicker: '預測視窗與脈衝節奏',
    card1Status: '即時追蹤中',
    card1Title: '26 週重置熱力圖',
    card1Sub: '即時統計全球重置間隔與預計下輪視窗',
    card2Kicker: '向瓦倫聖像祈福',
    card2Title: '官方團隊一手核驗',
    card2Sub: '每條全球配額重置紀錄均附 @_mohansolo 與官方 X 精確時間戳記證據。',
    card2Badge: 'Snowflake 核驗'
  },
  {
    file: 'og-ja.png',
    lang: 'ja',
    siteHost: 'reset-antigravity.com/ja/',
    unofficial: '非公式モニター',
    liveBadge: 'リアルタイム監視中',
    pill1: 'グローバル配額リセット',
    pill2: '公式 X 検証済み',
    titleTop: 'Google Antigravity',
    titleBottom: 'クォータリセット監視',
    subtitle: '経過秒時計・次回予測ウィンドウ・26 週間ヒートマップ・無料通知。',
    chips: ['5h / 7d 個人タイマー', '無料メール・RSS', '動的 SVG バッジ'],
    card1Kicker: '予測ウィンドウ & パルス',
    card1Status: 'ライブ稼働中',
    card1Title: '26 週間リセット推移',
    card1Sub: '確認済みイベント間隔から次回目安を算出',
    card2Kicker: 'PRAY TO SAINT VARUN',
    card2Title: '公式チーム投稿で検証',
    card2Sub: '全リセット記録に @_mohansolo・公式 X の厳密なタイムスタンプを添付。',
    card2Badge: 'Snowflake 検証'
  },
  {
    file: 'og-ko.png',
    lang: 'ko',
    siteHost: 'reset-antigravity.com/ko/',
    unofficial: '비공식 모니터',
    liveBadge: '실시간 텔레메트리 가동',
    pill1: '글로벌 쿼터 리셋',
    pill2: '공식 X 검증 완료',
    titleTop: 'Google Antigravity',
    titleBottom: '글로벌 쿼터 리셋 모니터',
    subtitle: '실시간 경과 스톱워치 · 26주 리셋 히트맵 · 5h/7d 타이머 및 무료 알림.',
    chips: ['5h / 7d 개인 타이머', '무료 이메일 · RSS', '실시간 SVG 배지'],
    card1Kicker: '예측 윈도우 & 펄스',
    card1Status: '실시간 추적',
    card1Title: '26주 리셋 히트맵',
    card1Sub: '공식 리셋 주기와 다음 예상 구간 실시간 계산',
    card2Kicker: 'PRAY TO SAINT VARUN',
    card2Title: '공식 팀 원문 검증',
    card2Sub: '모든 글로벌 리셋 기록에 @_mohansolo 및 공식 X 정밀 타임스탬프 연동.',
    card2Badge: 'Snowflake 검증'
  }
];

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildHtml(card, logoUri, saintUri) {
  // 26-week cadence bar pattern matching the real heatmap visual grammar
  const pulsePattern = [
    0, 0, 1, 0, 0, 1, 0, 2, 0, 1, 0, 1, 2,
    0, 1, 0, 2, 1, 0, 1, 2, 1, 0, 1, 0, 2
  ];
  const pulseBarsHtml = pulsePattern
    .map((level) => {
      const cls = level === 2 ? 'bar peak' : level === 1 ? 'bar ok' : 'bar empty';
      return `<span class="${cls}"></span>`;
    })
    .join('');

  const chipsHtml = card.chips
    .map((label) => `<span class="chip">${escapeHtml(label)}</span>`)
    .join('');

  return `<!doctype html>
<html lang="${escapeHtml(card.lang)}">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1200px;
    height: 630px;
    overflow: hidden;
    background: #07070b;
    color: #fafafa;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "PingFang SC", "PingFang TC", "Hiragino Sans", "Apple SD Gothic Neo", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: 1200px;
    height: 630px;
    padding: 40px 56px 90px 56px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background-color: #07070b;
    background-image:
      radial-gradient(ellipse 74% 52% at 50% -10%, rgba(245, 158, 11, 0.24), transparent 68%),
      radial-gradient(ellipse 46% 38% at 92% 10%, rgba(6, 182, 212, 0.13), transparent 70%),
      radial-gradient(ellipse 40% 34% at 8% 88%, rgba(16, 185, 129, 0.08), transparent 70%);
  }
  .grid-overlay {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(255, 255, 255, 0.03) 1px, transparent 1px),
      linear-gradient(90deg, rgba(255, 255, 255, 0.03) 1px, transparent 1px);
    background-size: 40px 40px;
    mask-image: radial-gradient(ellipse 85% 80% at 50% 35%, rgba(0,0,0,0.9), transparent 100%);
    pointer-events: none;
  }
  .topbar {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 18px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .brand img {
    width: 32px;
    height: 32px;
    border-radius: 8px;
  }
  .brand-name {
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: #fafafa;
  }
  .unofficial {
    font-size: 12px;
    font-weight: 500;
    color: #b4b4be;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 999px;
    padding: 3px 10px;
  }
  .top-right {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .live-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
    color: #34d399;
    background: rgba(16, 185, 129, 0.12);
    border: 1px solid rgba(16, 185, 129, 0.32);
    border-radius: 999px;
    padding: 5px 14px;
  }
  .live-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #10b981;
    box-shadow: 0 0 10px #10b981;
  }
  .host {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 14px;
    color: #8a8a96;
  }

  .main {
    position: relative;
    z-index: 2;
    display: grid;
    grid-template-columns: 1.25fr 0.95fr;
    gap: 32px;
    align-items: center;
    margin-top: 24px;
    flex: 1;
  }

  .hero-left {
    display: flex;
    flex-direction: column;
    gap: 18px;
    min-width: 0;
  }
  .tag-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .tag-cyan {
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: #22d3ee;
    background: rgba(6, 182, 212, 0.12);
    border: 1px solid rgba(6, 182, 212, 0.30);
    border-radius: 8px;
    padding: 5px 11px;
  }
  .tag-neutral {
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.05em;
    color: #d4d4dc;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 8px;
    padding: 5px 11px;
  }
  .headline {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .headline-top {
    font-size: 46px;
    font-weight: 800;
    line-height: 1.08;
    letter-spacing: -0.03em;
    color: #fafafa;
  }
  .headline-bottom {
    font-size: 50px;
    font-weight: 800;
    line-height: 1.12;
    letter-spacing: -0.03em;
    background: linear-gradient(180deg, #ffffff 18%, #fcd9a0 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
  }
  .subtitle {
    font-size: 19px;
    line-height: 1.5;
    color: #b4b4be;
    max-width: 580px;
  }
  .chips {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-top: 6px;
  }
  .chip {
    font-size: 13px;
    font-weight: 600;
    color: #e4e4ec;
    background: #101015;
    border: 1px solid rgba(255, 255, 255, 0.10);
    border-radius: 10px;
    padding: 8px 14px;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  .hero-right {
    display: flex;
    flex-direction: column;
    gap: 18px;
    min-width: 0;
  }
  .card {
    background: #101015;
    border: 1px solid rgba(255, 255, 255, 0.10);
    border-radius: 16px;
    padding: 20px 22px;
    box-shadow: 0 14px 36px -12px rgba(0, 0, 0, 0.78), inset 0 1px 0 rgba(255, 255, 255, 0.05);
  }
  .card-gold {
    border-color: rgba(245, 158, 11, 0.28);
    background: linear-gradient(155deg, rgba(245, 158, 11, 0.08) 0%, #101015 58%);
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
  }
  .kicker-amber {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: #f59e0b;
    text-transform: uppercase;
  }
  .status-pill {
    font-size: 11px;
    font-weight: 600;
    color: #34d399;
    background: rgba(16, 185, 129, 0.12);
    border: 1px solid rgba(16, 185, 129, 0.28);
    border-radius: 999px;
    padding: 3px 10px;
  }
  .card-title {
    font-size: 22px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: #fafafa;
    margin-bottom: 4px;
  }
  .card-sub {
    font-size: 13px;
    line-height: 1.45;
    color: #9e9eaa;
  }
  .progress-track {
    height: 6px;
    width: 100%;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
    margin: 14px 0 12px 0;
  }
  .progress-fill {
    height: 100%;
    width: 68%;
    border-radius: 999px;
    background: linear-gradient(90deg, #10b981 0%, #06b6d4 100%);
  }
  .pulse-row {
    display: grid;
    grid-template-columns: repeat(26, 1fr);
    gap: 4px;
  }
  .bar {
    height: 18px;
    border-radius: 3px;
  }
  .bar.empty { background: rgba(255, 255, 255, 0.08); }
  .bar.ok { background: #10b981; }
  .bar.peak { background: #06b6d4; box-shadow: 0 0 8px rgba(6, 182, 212, 0.4); }

  .saint-layout {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .saint-frame {
    flex-shrink: 0;
    width: 78px;
    height: 98px;
    border-radius: 12px;
    padding: 3px;
    background: linear-gradient(145deg, #fcd34d 0%, #d97706 55%, #78350f 100%);
    box-shadow: 0 8px 20px rgba(245, 158, 11, 0.25);
  }
  .saint-frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    border-radius: 9px;
    display: block;
  }
  .saint-copy {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .verified-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    width: fit-content;
    margin-top: 2px;
    font-size: 11px;
    font-weight: 600;
    color: #fcd34d;
    background: rgba(245, 158, 11, 0.12);
    border: 1px solid rgba(245, 158, 11, 0.28);
    border-radius: 999px;
    padding: 3px 10px;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="grid-overlay"></div>

    <div class="topbar">
      <div class="brand">
        <img src="${logoUri}" alt="Antigravity Resets" />
        <span class="brand-name">Antigravity Resets</span>
        <span class="unofficial">${escapeHtml(card.unofficial)}</span>
      </div>
      <div class="top-right">
        <span class="live-pill"><span class="live-dot"></span>${escapeHtml(card.liveBadge)}</span>
        <span class="host">${escapeHtml(card.siteHost)}</span>
      </div>
    </div>

    <div class="main">
      <div class="hero-left">
        <div class="tag-row">
          <span class="tag-cyan">${escapeHtml(card.pill1)}</span>
          <span class="tag-neutral">${escapeHtml(card.pill2)}</span>
        </div>
        <div class="headline">
          <div class="headline-top">${escapeHtml(card.titleTop)}</div>
          <div class="headline-bottom">${escapeHtml(card.titleBottom)}</div>
        </div>
        <p class="subtitle">${escapeHtml(card.subtitle)}</p>
        <div class="chips">${chipsHtml}</div>
      </div>

      <div class="hero-right">
        <div class="card">
          <div class="card-head">
            <span class="kicker-amber">⚡ ${escapeHtml(card.card1Kicker)}</span>
            <span class="status-pill">${escapeHtml(card.card1Status)}</span>
          </div>
          <div class="card-title">${escapeHtml(card.card1Title)}</div>
          <div class="card-sub">${escapeHtml(card.card1Sub)}</div>
          <div class="progress-track"><div class="progress-fill"></div></div>
          <div class="pulse-row">${pulseBarsHtml}</div>
        </div>

        <div class="card card-gold">
          <div class="saint-layout">
            <div class="saint-frame">
              <img src="${saintUri}" alt="Saint Varun" />
            </div>
            <div class="saint-copy">
              <span class="kicker-amber">✨ ${escapeHtml(card.card2Kicker)}</span>
              <div class="card-title" style="font-size: 19px;">${escapeHtml(card.card2Title)}</div>
              <div class="card-sub">${escapeHtml(card.card2Sub)}</div>
              <span class="verified-chip">✓ ${escapeHtml(card.card2Badge)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

function main() {
  const chromeBin = findChromeBinary();
  const logoUri = readDataUri(path.join(PUBLIC_DIR, 'logo.svg'), 'image/svg+xml');
  const saintUri = readDataUri(path.join(PUBLIC_DIR, 'saint-varun.jpg'), 'image/jpeg');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-og-'));

  try {
    const rendered = [];
    for (const card of LOCALE_CARDS) {
      const htmlPath = path.join(tmpDir, `${card.file}.html`);
      const outPath = path.join(PUBLIC_DIR, card.file);
      fs.writeFileSync(htmlPath, buildHtml(card, logoUri, saintUri), 'utf8');
      execFileSync(
        chromeBin,
        [
          '--headless=new',
          '--disable-gpu',
          '--no-sandbox',
          '--hide-scrollbars',
          '--window-size=1200,630',
          '--force-device-scale-factor=1',
          '--virtual-time-budget=2000',
          `--screenshot=${outPath}`,
          `file://${htmlPath}`
        ],
        { stdio: 'pipe', timeout: 30000 }
      );
      const bytes = fs.statSync(outPath).size;
      rendered.push({ file: card.file, bytes });
    }
    console.log(JSON.stringify({ ok: true, rendered }, null, 2));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
