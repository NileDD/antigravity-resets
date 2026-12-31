import { AVATAR_PRESETS, type CountryInfo } from './geo.ts';

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeForScript(obj: unknown): string {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function renderChatHtml(
  countryInfo: CountryInfo,
  initialLang: 'zh' | 'en',
  siteUrl: string
): string {
  const safeSiteUrl = escapeHtmlAttr(siteUrl || 'https://reset-antigravity.com');
  const title =
    initialLang === 'zh'
      ? '2027 跨年星辉聊天群 · Antigravity Resets'
      : '2027 Starlight New Year Chat · Antigravity Resets';

  const bootData = {
    country: countryInfo,
    initialLang,
    siteUrl: siteUrl || 'https://reset-antigravity.com',
    presets: AVATAR_PRESETS,
    midnightUtcMs: Date.UTC(2026, 11, 31, 16, 0, 0)
  };

  return `<!DOCTYPE html>
<html lang="${initialLang === 'zh' ? 'zh-CN' : 'en'}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${escapeHtmlAttr(title)}</title>
  <meta name="description" content="Join the Starlight 2027 New Year chat room — IP auto-assigned country channels & global countdown lobby." />
  <style>
    :root {
      --bg-canvas: #07070b;
      --bg-card: #131024;
      --bg-panel: #1c1638;
      --bg-hover: #251c47;
      --border: rgba(167, 139, 250, 0.22);
      --border-strong: rgba(251, 191, 36, 0.42);
      --text-1: #fafafa;
      --text-2: #cbd5e1;
      --text-muted: #94a3b8;
      --violet: #8b5cf6;
      --violet-bright: #a855f7;
      --gold: #fbbf24;
      --gold-soft: #fde68a;
      --rose: #fb7185;
      --cyan: #22d3ee;
      --ok: #10b981;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      background: var(--bg-canvas);
      color: var(--text-1);
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      overflow: hidden;
    }
    body {
      background-image:
        radial-gradient(ellipse 55% 48% at 10% 8%, rgba(139, 92, 246, 0.24), transparent 72%),
        radial-gradient(ellipse 46% 44% at 88% 12%, rgba(251, 191, 36, 0.16), transparent 72%),
        radial-gradient(ellipse 42% 40% at 22% 94%, rgba(251, 113, 133, 0.14), transparent 72%),
        radial-gradient(ellipse 46% 46% at 86% 90%, rgba(34, 211, 238, 0.13), transparent 72%);
    }
    .top-hairline {
      position: fixed;
      top: 0; left: 0; right: 0;
      height: 2px;
      z-index: 40;
      background: linear-gradient(90deg, #8b5cf6, #fb7185, #fbbf24, #22d3ee, #a855f7);
    }
    #fx-canvas {
      position: fixed;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 60;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-variant-numeric: tabular-nums;
    }
    .app {
      position: relative;
      z-index: 2;
      display: flex;
      flex-direction: column;
      height: 100dvh;
      max-width: 1280px;
      margin: 0 auto;
      padding: 8px 12px 12px;
      gap: 10px;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 14px;
      border-radius: 16px;
      background: rgba(19, 16, 36, 0.88);
      border: 1px solid var(--border);
      backdrop-filter: blur(12px);
      flex-shrink: 0;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .brand-icon {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      background: linear-gradient(135deg, #7c3aed, #fb7185 58%, #fbbf24);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 17px;
      flex-shrink: 0;
      box-shadow: 0 0 20px rgba(139, 92, 246, 0.4);
    }
    .brand-titles { min-width: 0; }
    .brand-name {
      font-size: 14px;
      font-weight: 700;
      background: linear-gradient(135deg, #ffffff 8%, #fde68a 52%, #c4b5fd 100%);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .brand-sub {
      font-size: 11px;
      color: var(--text-muted);
      display: flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .brand-sub a {
      color: #c4b5fd;
      text-decoration: none;
    }
    .brand-sub a:hover { color: var(--gold-soft); }
    .header-mid {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 5px 12px;
      border-radius: 999px;
      background: rgba(251, 191, 36, 0.11);
      border: 1px solid rgba(251, 191, 36, 0.34);
      color: var(--gold-soft);
      font-size: 12px;
      font-weight: 600;
      flex-shrink: 0;
    }
    .header-right {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .btn-chip {
      height: 36px;
      padding: 0 10px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: rgba(28, 22, 56, 0.8);
      color: var(--text-1);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: border-color 0.15s, background 0.15s;
    }
    .btn-chip:hover {
      border-color: var(--border-strong);
      background: var(--bg-hover);
    }
    .profile-chip-name {
      max-width: 96px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 999px;
      background: var(--ok);
      box-shadow: 0 0 8px rgba(16, 185, 129, 0.7);
      flex-shrink: 0;
    }
    .dot.offline { background: var(--rose); box-shadow: 0 0 8px rgba(251, 113, 133, 0.7); }
    .dot.connecting { background: var(--gold); box-shadow: 0 0 8px rgba(251, 191, 36, 0.7); }
    .workspace {
      display: flex;
      flex: 1;
      min-height: 0;
      gap: 10px;
    }
    .sidebar {
      width: 268px;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
      background: rgba(19, 16, 36, 0.86);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 12px;
      min-height: 0;
      overflow-y: auto;
    }
    .side-title {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #c4b5fd;
      margin: 0 0 8px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .room-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .room-item {
      width: 100%;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-2);
      border-radius: 10px;
      padding: 8px 10px;
      font-size: 13px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      cursor: pointer;
      text-align: left;
      transition: background 0.15s, border-color 0.15s;
    }
    .room-item:hover {
      background: rgba(139, 92, 246, 0.14);
    }
    .room-item.active {
      background: linear-gradient(135deg, rgba(124, 58, 237, 0.34), rgba(251, 191, 36, 0.14));
      border-color: rgba(167, 139, 250, 0.55);
      color: #fff;
      font-weight: 600;
    }
    .room-item-left {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }
    .room-item-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .count-pill {
      font-size: 11px;
      padding: 1px 7px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      color: var(--gold-soft);
      flex-shrink: 0;
    }
    .members-box {
      border-top: 1px solid var(--border);
      padding-top: 10px;
      flex: 1;
      min-height: 0;
    }
    .member-group { margin-bottom: 10px; }
    .member-group-head {
      font-size: 11px;
      color: var(--text-muted);
      margin-bottom: 4px;
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .member-row {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 4px 6px;
      border-radius: 8px;
      font-size: 12.5px;
      color: var(--text-2);
    }
    .member-row-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .chat-main {
      flex: 1;
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background: rgba(19, 16, 36, 0.86);
      border: 1px solid var(--border);
      border-radius: 16px;
      overflow: hidden;
    }
    .channel-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      background: rgba(28, 22, 56, 0.55);
      flex-wrap: wrap;
    }
    .segmented {
      display: inline-flex;
      gap: 6px;
      padding: 3px;
      border-radius: 12px;
      background: rgba(7, 7, 11, 0.55);
      border: 1px solid var(--border);
      max-width: 100%;
    }
    .seg-btn {
      border: none;
      background: transparent;
      color: var(--text-2);
      font-size: 12.5px;
      font-weight: 600;
      padding: 7px 12px;
      border-radius: 9px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
      transition: background 0.15s, color 0.15s;
    }
    .seg-btn.active {
      background: linear-gradient(135deg, #7c3aed, #9333ea 65%, #d97706);
      color: #fff;
      box-shadow: 0 2px 12px rgba(124, 58, 237, 0.45);
    }
    .channel-meta {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      color: var(--text-muted);
    }
    .solo-banner {
      display: none;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 9px 14px;
      background: linear-gradient(90deg, rgba(124, 58, 237, 0.2), rgba(251, 191, 36, 0.12));
      border-bottom: 1px solid rgba(251, 191, 36, 0.26);
      font-size: 12.5px;
      color: var(--gold-soft);
    }
    .solo-banner.show { display: flex; }
    .solo-jump {
      border: 1px solid rgba(251, 191, 36, 0.48);
      background: rgba(251, 191, 36, 0.18);
      color: #fff;
      border-radius: 8px;
      padding: 5px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .solo-jump:hover { background: rgba(251, 191, 36, 0.3); }
    .messages {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .empty-state {
      margin: auto;
      text-align: center;
      padding: 28px 20px;
      max-width: 360px;
      color: var(--text-muted);
      font-size: 13.5px;
      line-height: 1.65;
    }
    .msg-row {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      max-width: 88%;
    }
    .msg-row.mine {
      align-self: flex-end;
      flex-direction: row-reverse;
    }
    .msg-body-wrap {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
    }
    .msg-row.mine .msg-body-wrap { align-items: flex-end; }
    .msg-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      font-size: 11.5px;
      color: var(--text-muted);
    }
    .msg-row.mine .msg-meta { flex-direction: row-reverse; }
    .msg-nick {
      color: #e9d5ff;
      font-weight: 600;
    }
    .country-pill {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(139, 92, 246, 0.16);
      border: 1px solid rgba(167, 139, 250, 0.28);
      font-size: 10.5px;
      color: #ddd6fe;
    }
    .msg-bubble {
      padding: 9px 13px;
      border-radius: 14px;
      background: var(--bg-panel);
      border: 1px solid var(--border);
      color: var(--text-1);
      font-size: 14px;
      line-height: 1.55;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .msg-row.mine .msg-bubble {
      background: linear-gradient(135deg, rgba(124, 58, 237, 0.42), rgba(147, 51, 234, 0.34));
      border-color: rgba(192, 132, 252, 0.5);
    }
    .avatar {
      width: 36px;
      height: 36px;
      border-radius: 12px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      flex-shrink: 0;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: linear-gradient(135deg, #7c3aed, #f59e0b);
    }
    .avatar.sm {
      width: 24px;
      height: 24px;
      border-radius: 8px;
      font-size: 13px;
    }
    .avatar.lg {
      width: 58px;
      height: 58px;
      border-radius: 18px;
      font-size: 30px;
      border: 2px solid rgba(251, 191, 36, 0.55);
    }
    .avatar img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .toast-bar {
      position: fixed;
      top: 66px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 70;
      padding: 8px 16px;
      border-radius: 999px;
      background: rgba(25, 19, 43, 0.96);
      border: 1px solid rgba(251, 191, 36, 0.48);
      color: var(--gold-soft);
      font-size: 13px;
      font-weight: 600;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.2s ease, transform 0.2s ease;
    }
    .toast-bar.show {
      opacity: 1;
      transform: translateX(-50%) translateY(4px);
    }
    .composer {
      border-top: 1px solid var(--border);
      padding: 10px 12px;
      background: rgba(14, 11, 28, 0.9);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .composer-tools {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .fx-btns {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .fx-btn {
      border: 1px solid rgba(251, 191, 36, 0.34);
      background: rgba(251, 191, 36, 0.1);
      color: var(--gold-soft);
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .fx-btn:hover { background: rgba(251, 191, 36, 0.22); }
    .char-count { font-size: 11px; color: var(--text-muted); }
    .composer-row {
      display: flex;
      align-items: flex-end;
      gap: 8px;
    }
    .composer-input {
      flex: 1;
      min-height: 44px;
      max-height: 112px;
      resize: none;
      border-radius: 12px;
      border: 1px solid var(--border);
      background: var(--bg-panel);
      color: var(--text-1);
      padding: 10px 12px;
      font-size: 14px;
      font-family: inherit;
      line-height: 1.45;
      outline: none;
    }
    .composer-input:focus {
      border-color: var(--violet-bright);
      box-shadow: 0 0 0 3px rgba(139, 92, 246, 0.2);
    }
    .send-btn {
      height: 44px;
      padding: 0 18px;
      border-radius: 12px;
      border: none;
      background: linear-gradient(135deg, #7c3aed, #9333ea 58%, #d97706);
      color: #fff;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
      flex-shrink: 0;
      transition: filter 0.15s;
    }
    .send-btn:hover { filter: brightness(1.1); }
    .mobile-drawer-btn { display: none; }
    .drawer-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.62);
      z-index: 45;
    }
    .modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 80;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
      background: rgba(5, 4, 10, 0.72);
      backdrop-filter: blur(8px);
    }
    .modal-backdrop.open { display: flex; }
    .modal {
      width: 100%;
      max-width: 440px;
      border-radius: 20px;
      border: 1px solid rgba(167, 139, 250, 0.42);
      background: linear-gradient(160deg, #1b1438 0%, #110e20 65%, #0e1824 100%);
      box-shadow: 0 28px 72px rgba(0, 0, 0, 0.8), 0 0 44px rgba(139, 92, 246, 0.22);
      overflow: hidden;
    }
    .modal-hairline {
      height: 2px;
      background: linear-gradient(90deg, #8b5cf6, #fb7185, #fbbf24, #22d3ee);
    }
    .modal-body {
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .modal-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
    }
    .modal-title {
      margin: 0;
      font-size: 20px;
      font-weight: 700;
      background: linear-gradient(135deg, #fff 10%, #fde68a 55%, #c4b5fd 100%);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
    }
    .geo-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 11px;
      border-radius: 10px;
      background: rgba(139, 92, 246, 0.16);
      border: 1px solid rgba(167, 139, 250, 0.35);
      font-size: 12.5px;
      color: #ede9fe;
    }
    .field-label {
      font-size: 12px;
      color: var(--text-muted);
      margin-bottom: 6px;
      display: block;
      font-weight: 600;
    }
    .nick-row {
      display: flex;
      gap: 8px;
    }
    .text-input {
      flex: 1;
      height: 42px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: rgba(7, 7, 11, 0.65);
      color: var(--text-1);
      padding: 0 12px;
      font-size: 14px;
      outline: none;
    }
    .text-input:focus { border-color: var(--violet-bright); }
    .avatar-preview-row {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .upload-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 12px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: rgba(28, 22, 56, 0.9);
      color: #e9d5ff;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
    }
    .upload-btn:hover { border-color: var(--border-strong); }
    .preset-grid {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 8px;
    }
    .preset-item {
      height: 42px;
      border-radius: 12px;
      border: 2px solid transparent;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
      cursor: pointer;
      transition: transform 0.12s, border-color 0.12s;
    }
    .preset-item:hover { transform: scale(1.06); }
    .preset-item.selected {
      border-color: var(--gold);
      box-shadow: 0 0 14px rgba(251, 191, 36, 0.45);
    }
    .modal-submit {
      width: 100%;
      height: 46px;
      border-radius: 12px;
      border: none;
      background: linear-gradient(135deg, #7c3aed, #9333ea 56%, #d97706);
      color: #fff;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 8px 24px rgba(124, 58, 237, 0.4);
    }
    .modal-submit:hover { filter: brightness(1.08); }
    .modal-close {
      border: none;
      background: transparent;
      color: var(--text-muted);
      font-size: 18px;
      width: 34px;
      height: 34px;
      border-radius: 8px;
      cursor: pointer;
    }
    .modal-close:hover { background: rgba(255,255,255,0.08); color: #fff; }
    @media (max-width: 820px) {
      .sidebar {
        position: fixed;
        top: 0;
        bottom: 0;
        left: 0;
        width: 280px;
        max-width: 82vw;
        border-radius: 0 16px 16px 0;
        z-index: 50;
        transform: translateX(-105%);
        transition: transform 0.22s ease;
      }
      .sidebar.open { transform: translateX(0); }
      .drawer-backdrop.open { display: block; }
      .mobile-drawer-btn { display: inline-flex; }
      .header-mid { display: none; }
      .msg-row { max-width: 94%; }
    }
  </style>
</head>
<body>
  <div class="top-hairline" aria-hidden="true"></div>
  <canvas id="fx-canvas" aria-hidden="true"></canvas>
  <div id="toast" class="toast-bar" role="status" aria-live="polite"></div>

  <div class="app">
    <header class="header">
      <div class="brand">
        <button id="btn-drawer" class="btn-chip mobile-drawer-btn" type="button" aria-label="Toggle channels">☰</button>
        <div class="brand-icon" aria-hidden="true">✦</div>
        <div class="brand-titles">
          <div id="brand-name" class="brand-name">2027 跨年星辉聊天群</div>
          <div class="brand-sub">
            <span id="conn-dot" class="dot connecting"></span>
            <span id="conn-text">连接中…</span>
            <span>·</span>
            <a id="back-link" href="${safeSiteUrl}">← reset-antigravity.com</a>
          </div>
        </div>
      </div>

      <div id="countdown-pill" class="header-mid mono">
        <span>✨</span>
        <span id="countdown-label">距 2027</span>
        <span id="countdown-value">--:--:--</span>
      </div>

      <div class="header-right">
        <button id="btn-lang" class="btn-chip" type="button">EN</button>
        <button id="btn-profile" class="btn-chip" type="button">
          <span id="chip-avatar" class="avatar sm"></span>
          <span id="chip-name" class="profile-chip-name">—</span>
        </button>
      </div>
    </header>

    <div class="workspace">
      <div id="drawer-backdrop" class="drawer-backdrop"></div>
      <aside id="sidebar" class="sidebar">
        <div>
          <h3 class="side-title">
            <span id="side-channels-title">频道列表</span>
            <span id="side-total-online" class="mono">0</span>
          </h3>
          <div id="room-list" class="room-list"></div>
        </div>

        <div class="members-box">
          <h3 class="side-title">
            <span id="side-members-title">当前在线成员</span>
            <span id="side-room-online" class="mono">0</span>
          </h3>
          <div id="member-groups"></div>
        </div>
      </aside>

      <main class="chat-main">
        <div class="channel-bar">
          <div class="segmented" role="tablist">
            <button id="tab-country" class="seg-btn" type="button" role="tab"></button>
            <button id="tab-global" class="seg-btn" type="button" role="tab"></button>
          </div>
          <div class="channel-meta">
            <span id="active-room-meta" class="mono">—</span>
          </div>
        </div>

        <div id="solo-banner" class="solo-banner">
          <span id="solo-text">当前地区频道暂时只有你一人，去全球大厅和大家一起跨年吧 ✨</span>
          <button id="solo-jump-btn" class="solo-jump" type="button">进入全球大厅 →</button>
        </div>

        <div id="messages" class="messages" aria-live="polite"></div>

        <form id="composer-form" class="composer">
          <div class="composer-tools">
            <div class="fx-btns">
              <button id="btn-firework" class="fx-btn" type="button">🎆 放烟花</button>
              <button id="btn-toast" class="fx-btn" type="button">🥂 干杯</button>
            </div>
            <span id="char-count" class="char-count mono">0 / 500</span>
          </div>
          <div class="composer-row">
            <textarea
              id="msg-input"
              class="composer-input"
              rows="1"
              maxlength="500"
              placeholder="说一句新年祝福，回车发送…"
            ></textarea>
            <button id="btn-send" class="send-btn" type="submit">发送</button>
          </div>
        </form>
      </main>
    </div>
  </div>

  <div id="profile-modal" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <div class="modal">
      <div class="modal-hairline"></div>
      <div class="modal-body">
        <div class="modal-head">
          <div>
            <h2 id="modal-title" class="modal-title">加入 2027 跨年星辉群</h2>
          </div>
          <button id="modal-close" class="modal-close" type="button" aria-label="Close">✕</button>
        </div>

        <div id="geo-badge" class="geo-badge"></div>

        <div>
          <label id="label-nick" class="field-label" for="nick-input">你的网名（留空自动分配）</label>
          <div class="nick-row">
            <input id="nick-input" class="text-input" type="text" maxlength="24" placeholder="例如：星辉旅人" />
            <button id="btn-rand-nick" class="btn-chip" type="button">🎲</button>
          </div>
        </div>

        <div>
          <span id="label-avatar" class="field-label">选择或上传头像（未选自动分配）</span>
          <div class="avatar-preview-row">
            <div id="modal-avatar-preview" class="avatar lg"></div>
            <div>
              <label class="upload-btn" for="avatar-file">
                <span id="upload-btn-text">📷 上传图片头像</span>
              </label>
              <input id="avatar-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden />
              <div id="upload-hint" style="font-size:11px;color:var(--text-muted);margin-top:6px;">自动裁剪为 96×96 头像</div>
            </div>
          </div>
        </div>

        <div id="preset-grid" class="preset-grid"></div>

        <button id="modal-submit" class="modal-submit" type="button">✨ 立即加入聊天群</button>
      </div>
    </div>
  </div>

  <script id="chat-boot" type="application/json">${serializeForScript(bootData)}</script>
  <script>
    (function () {
      var boot = JSON.parse(document.getElementById('chat-boot').textContent);
      var STORAGE_KEY = 'agy_ny_chat_profile_v1';
      var presets = boot.presets || [];
      var myCountry = boot.country || { code: 'UN', flag: '🌍', nameZh: '全球大厅', nameEn: 'Global Lobby', roomId: 'global' };
      var lang = boot.initialLang === 'en' ? 'en' : 'zh';

      var I18N = {
        zh: {
          brandName: '2027 跨年星辉聊天群',
          connecting: '连接中…',
          connected: '已连接',
          reconnecting: '重连中…',
          countdownPrefix: '距 2027',
          happyNewYear: '2027 新年快乐',
          channelsTitle: '频道列表',
          membersTitle: '在线成员',
          myRoomPrefix: '我的地区',
          globalLabel: '全球跨年总大厅',
          soloBanner: '当前地区频道暂时只有你一人，去全球大厅和大家一起跨年吧 ✨',
          soloBtn: '进入全球大厅 →',
          emptyMsg: '✨ 还没有消息，发第一句 2027 新年祝福吧！',
          placeholder: '说一句新年祝福，回车发送（Shift+Enter 换行）…',
          send: '发送',
          firework: '🎆 放烟花',
          toast: '🥂 干杯',
          modalTitleJoin: '加入 2027 跨年星辉群',
          modalTitleEdit: '编辑我的昵称与头像',
          geoPrefix: '已根据 IP 自动归属：',
          labelNick: '你的网名（留空自动分配）',
          nickPlaceholder: '输入个性网名…',
          labelAvatar: '选择或上传头像（未选自动分配）',
          uploadBtn: '📷 上传图片头像',
          uploadHint: '自动居中裁剪为 96×96',
          joinBtn: '✨ 立即加入聊天群',
          saveBtn: '保存资料',
          fxSentFirework: ' 燃放了一束跨年烟花！',
          fxSentToast: ' 向大家举杯致意：2027 干杯！',
          onlineSuffix: ' 人在线',
          profileSaved: '资料已更新 ✨',
          invalidImg: '图片格式不支持，请换一张 PNG/JPG/WebP 图片',
          langSwitch: 'EN'
        },
        en: {
          brandName: '2027 Starlight New Year Chat',
          connecting: 'Connecting…',
          connected: 'Live',
          reconnecting: 'Reconnecting…',
          countdownPrefix: '2027 in',
          happyNewYear: 'HAPPY 2027',
          channelsTitle: 'Channels',
          membersTitle: 'Online',
          myRoomPrefix: 'My Region',
          globalLabel: 'Global New Year Lobby',
          soloBanner: 'Just you in this region room right now — hop into the Global Lobby ✨',
          soloBtn: 'Join Global Lobby →',
          emptyMsg: '✨ No messages yet — send the first 2027 wish!',
          placeholder: 'Share a New Year wish (Enter to send, Shift+Enter for newline)…',
          send: 'Send',
          firework: '🎆 Fireworks',
          toast: '🥂 Cheers',
          modalTitleJoin: 'Join 2027 Starlight Chat',
          modalTitleEdit: 'Edit Nickname & Avatar',
          geoPrefix: 'Auto-assigned by IP: ',
          labelNick: 'Nickname (blank = auto-assign)',
          nickPlaceholder: 'Enter a nickname…',
          labelAvatar: 'Avatar (default = auto-assign)',
          uploadBtn: '📷 Upload Image',
          uploadHint: 'Center-cropped to 96×96',
          joinBtn: '✨ Enter Chat Room',
          saveBtn: 'Save Profile',
          fxSentFirework: ' launched New Year fireworks!',
          fxSentToast: ' raised a glass: Cheers to 2027!',
          onlineSuffix: ' online',
          profileSaved: 'Profile updated ✨',
          invalidImg: 'Unsupported image — please upload PNG, JPG, or WebP.',
          langSwitch: '中文'
        }
      };

      var ZH_NICKS = ['星辉旅人', '香槟守夜人', '满额开发者', '极光代码猫', '跨年领航员', '零点烟花师', '银河漫游者', '紫雾咖啡师', '破晓追光者', '量子小熊猫'];
      var EN_NICKS = ['Starlight', 'Champagne', 'FullQuota', 'AuroraDev', 'MidnightSky', 'SparkRunner', 'NovaCoder', 'VioletBrew', 'DawnChaser', 'CosmicPanda'];

      function randomId() {
        if (window.crypto && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        return 'u' + Math.random().toString(36).slice(2, 12);
      }
      function randomPreset() {
        return 'preset:' + Math.floor(Math.random() * Math.max(1, presets.length));
      }
      function randomNick(targetLang) {
        var pool = targetLang === 'en' ? EN_NICKS : ZH_NICKS;
        return pool[Math.floor(Math.random() * pool.length)] + ' #' + (10 + Math.floor(Math.random() * 89));
      }

      var savedProfile = null;
      try {
        var rawSaved = localStorage.getItem(STORAGE_KEY);
        if (rawSaved) savedProfile = JSON.parse(rawSaved);
      } catch (e) {}

      var profile = {
        userId: (savedProfile && typeof savedProfile.userId === 'string' && savedProfile.userId.length >= 4) ? savedProfile.userId : randomId(),
        nickname: (savedProfile && typeof savedProfile.nickname === 'string' && savedProfile.nickname.trim()) ? savedProfile.nickname.trim() : '',
        avatar: (savedProfile && typeof savedProfile.avatar === 'string' && savedProfile.avatar.trim()) ? savedProfile.avatar.trim() : randomPreset(),
        hasJoined: Boolean(savedProfile && savedProfile.nickname)
      };

      function persistProfile() {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify({
            userId: profile.userId,
            nickname: profile.nickname,
            avatar: profile.avatar
          }));
        } catch (e) {}
      }

      var params = new URLSearchParams(window.location.search);
      var reqRoom = (params.get('room') || '').toLowerCase();
      var currentRoom = (reqRoom === 'global' || /^cc-[a-z]{2}$/.test(reqRoom))
        ? reqRoom
        : (myCountry.roomId || 'global');

      var ws = null;
      var reconnectAttempts = 0;
      var reconnectTimer = null;
      var pingTimer = null;
      var dirRooms = [];
      var currentMembers = [];
      var currentRoomOnline = 0;
      var midnightBurstDone = false;
      var modalDraftAvatar = profile.avatar;

      // DOM helpers (safe textContent only, never innerHTML with user data)
      function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (typeof text === 'string') node.textContent = text;
        return node;
      }

      function renderAvatarNode(node, avatarVal) {
        while (node.firstChild) node.removeChild(node.firstChild);
        node.style.background = '';
        if (typeof avatarVal === 'string' && /^data:image\\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(avatarVal)) {
          var img = document.createElement('img');
          img.src = avatarVal;
          img.alt = '';
          node.appendChild(img);
          return;
        }
        var idx = 0;
        var m = typeof avatarVal === 'string' ? /^preset:(\\d{1,2})$/.exec(avatarVal) : null;
        if (m) idx = parseInt(m[1], 10);
        var p = presets[idx] || presets[0] || { emoji: '✨', bgFrom: '#7c3aed', bgTo: '#f59e0b' };
        node.style.background = 'linear-gradient(135deg, ' + p.bgFrom + ', ' + p.bgTo + ')';
        node.textContent = p.emoji;
      }

      function showToast(text) {
        var bar = document.getElementById('toast');
        bar.textContent = text;
        bar.classList.add('show');
        clearTimeout(showToast._t);
        showToast._t = setTimeout(function () { bar.classList.remove('show'); }, 3200);
      }

      // Lightweight Fireworks Canvas
      var fxCanvas = document.getElementById('fx-canvas');
      var fxCtx = fxCanvas.getContext('2d');
      var particles = [];
      var fxRunning = false;
      function resizeFx() {
        fxCanvas.width = window.innerWidth;
        fxCanvas.height = window.innerHeight;
      }
      window.addEventListener('resize', resizeFx);
      resizeFx();

      var PALETTES = [
        ['#fbbf24', '#fde68a', '#ffffff'],
        ['#a855f7', '#c4b5fd', '#fb7185'],
        ['#22d3ee', '#818cf8', '#fde68a']
      ];

      function spawnFireworkBurst(count) {
        var n = Math.min(8, Math.max(1, count || 3));
        for (var b = 0; b < n; b++) {
          var cx = (0.18 + Math.random() * 0.64) * fxCanvas.width;
          var cy = (0.16 + Math.random() * 0.42) * fxCanvas.height;
          var pal = PALETTES[b % PALETTES.length];
          for (var i = 0; i < 36; i++) {
            var angle = (Math.PI * 2 * i) / 36 + (Math.random() - 0.5) * 0.15;
            var speed = 1.6 + Math.random() * 4.2;
            particles.push({
              x: cx,
              y: cy,
              vx: Math.cos(angle) * speed,
              vy: Math.sin(angle) * speed - 0.6,
              alpha: 1,
              size: 1.8 + Math.random() * 2.4,
              color: pal[i % pal.length],
              decay: 0.012 + Math.random() * 0.012
            });
          }
        }
        if (!fxRunning) {
          fxRunning = true;
          requestAnimationFrame(tickFx);
        }
      }

      function tickFx() {
        fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
        for (var i = particles.length - 1; i >= 0; i--) {
          var p = particles[i];
          p.x += p.vx;
          p.y += p.vy;
          p.vy += 0.05;
          p.alpha -= p.decay;
          if (p.alpha <= 0) {
            particles.splice(i, 1);
            continue;
          }
          fxCtx.globalAlpha = Math.max(0, p.alpha);
          fxCtx.fillStyle = p.color;
          fxCtx.beginPath();
          fxCtx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          fxCtx.fill();
        }
        fxCtx.globalAlpha = 1;
        if (particles.length > 0) {
          requestAnimationFrame(tickFx);
        } else {
          fxRunning = false;
        }
      }

      function applyLanguage() {
        var t = I18N[lang];
        document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
        document.getElementById('brand-name').textContent = t.brandName;
        document.getElementById('btn-lang').textContent = t.langSwitch;
        document.getElementById('side-channels-title').textContent = t.channelsTitle;
        document.getElementById('side-members-title').textContent = t.membersTitle;
        document.getElementById('solo-text').textContent = t.soloBanner;
        document.getElementById('solo-jump-btn').textContent = t.soloBtn;
        document.getElementById('msg-input').placeholder = t.placeholder;
        document.getElementById('btn-send').textContent = t.send;
        document.getElementById('btn-firework').textContent = t.firework;
        document.getElementById('btn-toast').textContent = t.toast;
        document.getElementById('label-nick').textContent = t.labelNick;
        document.getElementById('nick-input').placeholder = t.nickPlaceholder;
        document.getElementById('label-avatar').textContent = t.labelAvatar;
        document.getElementById('upload-btn-text').textContent = t.uploadBtn;
        document.getElementById('upload-hint').textContent = t.uploadHint;
        document.getElementById('modal-submit').textContent = profile.hasJoined ? t.saveBtn : t.joinBtn;
        document.getElementById('modal-title').textContent = profile.hasJoined ? t.modalTitleEdit : t.modalTitleJoin;
        var countryName = lang === 'zh' ? myCountry.nameZh : myCountry.nameEn;
        document.getElementById('geo-badge').textContent = t.geoPrefix + myCountry.flag + ' ' + countryName + ' (' + myCountry.code + ')';
        renderTabs();
        renderDirectory();
        renderMembers();
        updateHeaderProfile();
      }

      function updateHeaderProfile() {
        renderAvatarNode(document.getElementById('chip-avatar'), profile.avatar);
        document.getElementById('chip-name').textContent = profile.nickname || '—';
      }

      function getRoomOnlineFromDir(roomId) {
        if (roomId === currentRoom) return currentRoomOnline;
        for (var i = 0; i < dirRooms.length; i++) {
          if (dirRooms[i].roomId === roomId) return dirRooms[i].onlineCount || 0;
        }
        return 0;
      }

      function renderTabs() {
        var t = I18N[lang];
        var tabCountry = document.getElementById('tab-country');
        var tabGlobal = document.getElementById('tab-global');
        if (myCountry.roomId === 'global') {
          tabCountry.style.display = 'none';
        } else {
          tabCountry.style.display = 'inline-flex';
          var cName = lang === 'zh' ? myCountry.nameZh : myCountry.nameEn;
          tabCountry.textContent = myCountry.flag + ' ' + cName + ' · ' + getRoomOnlineFromDir(myCountry.roomId);
          tabCountry.classList.toggle('active', currentRoom === myCountry.roomId);
        }
        tabGlobal.textContent = '🎆 ' + t.globalLabel + ' · ' + getRoomOnlineFromDir('global');
        tabGlobal.classList.toggle('active', currentRoom === 'global');

        var solo = document.getElementById('solo-banner');
        solo.classList.toggle('show', currentRoom !== 'global' && currentRoomOnline <= 1);
      }

      function renderDirectory() {
        var list = document.getElementById('room-list');
        while (list.firstChild) list.removeChild(list.firstChild);

        var items = dirRooms.slice();
        var hasGlobal = items.some(function (r) { return r.roomId === 'global'; });
        if (!hasGlobal) {
          items.unshift({ roomId: 'global', flag: '🎆', nameZh: '全球跨年总大厅', nameEn: 'Global New Year Lobby', onlineCount: currentRoom === 'global' ? currentRoomOnline : 0 });
        }
        if (myCountry.roomId !== 'global' && !items.some(function (r) { return r.roomId === myCountry.roomId; })) {
          items.push({ roomId: myCountry.roomId, flag: myCountry.flag, nameZh: myCountry.nameZh, nameEn: myCountry.nameEn, onlineCount: currentRoom === myCountry.roomId ? currentRoomOnline : 0 });
        }

        var total = 0;
        items.forEach(function (r) {
          var cnt = r.roomId === currentRoom ? currentRoomOnline : (r.onlineCount || 0);
          total += cnt;
          var btn = el('button', 'room-item' + (r.roomId === currentRoom ? ' active' : ''));
          btn.type = 'button';
          var left = el('span', 'room-item-left');
          left.appendChild(el('span', '', r.flag || '🌍'));
          left.appendChild(el('span', 'room-item-label', lang === 'zh' ? (r.nameZh || r.roomId) : (r.nameEn || r.roomId)));
          btn.appendChild(left);
          btn.appendChild(el('span', 'count-pill mono', String(cnt)));
          btn.addEventListener('click', function () {
            switchRoom(r.roomId);
            closeDrawer();
          });
          list.appendChild(btn);
        });
        document.getElementById('side-total-online').textContent = String(total);
      }

      function renderMembers() {
        var container = document.getElementById('member-groups');
        while (container.firstChild) container.removeChild(container.firstChild);
        document.getElementById('side-room-online').textContent = String(currentRoomOnline);
        document.getElementById('active-room-meta').textContent = currentRoomOnline + I18N[lang].onlineSuffix;

        var groups = {};
        currentMembers.forEach(function (m) {
          var code = m.countryCode || 'UN';
          if (!groups[code]) groups[code] = { flag: m.flag || '🌍', label: lang === 'zh' ? m.countryNameZh : m.countryNameEn, list: [] };
          groups[code].list.push(m);
        });

        Object.keys(groups).sort().forEach(function (code) {
          var g = groups[code];
          var wrap = el('div', 'member-group');
          wrap.appendChild(el('div', 'member-group-head', g.flag + ' ' + g.label + ' (' + g.list.length + ')'));
          g.list.forEach(function (m) {
            var row = el('div', 'member-row');
            var av = el('span', 'avatar sm');
            renderAvatarNode(av, m.avatar);
            row.appendChild(av);
            row.appendChild(el('span', 'member-row-name', m.nickname + (m.userId === profile.userId ? ' (me)' : '')));
            wrap.appendChild(row);
          });
          container.appendChild(wrap);
        });
      }

      function formatLocalTime(iso) {
        try {
          var d = new Date(iso);
          return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        } catch (e) {
          return '';
        }
      }

      function clearEmptyPlaceholder(feed) {
        var empty = feed.querySelector('.empty-state');
        if (empty) empty.remove();
      }

      function appendMessageNode(msg, shouldScroll) {
        var feed = document.getElementById('messages');
        clearEmptyPlaceholder(feed);
        var isMine = msg.userId === profile.userId;
        var row = el('div', 'msg-row' + (isMine ? ' mine' : ''));
        row.setAttribute('data-msg-id', String(msg.id));

        var av = el('span', 'avatar');
        renderAvatarNode(av, msg.avatar);
        row.appendChild(av);

        var bodyWrap = el('div', 'msg-body-wrap');
        var meta = el('div', 'msg-meta');
        meta.appendChild(el('span', 'msg-nick', msg.nickname));
        meta.appendChild(el('span', 'country-pill', (msg.flag || '🌍') + ' ' + (msg.countryCode || 'UN')));
        meta.appendChild(el('span', 'mono', formatLocalTime(msg.createdAt)));
        bodyWrap.appendChild(meta);

        bodyWrap.appendChild(el('div', 'msg-bubble', msg.body));
        row.appendChild(bodyWrap);
        feed.appendChild(row);

        if (shouldScroll) {
          feed.scrollTop = feed.scrollHeight;
        }
      }

      function renderHistory(history) {
        var feed = document.getElementById('messages');
        while (feed.firstChild) feed.removeChild(feed.firstChild);
        if (!history || history.length === 0) {
          feed.appendChild(el('div', 'empty-state', I18N[lang].emptyMsg));
          return;
        }
        history.forEach(function (m) { appendMessageNode(m, false); });
        feed.scrollTop = feed.scrollHeight;
      }

      function setConnState(state) {
        var dot = document.getElementById('conn-dot');
        var txt = document.getElementById('conn-text');
        dot.className = 'dot' + (state === 'open' ? '' : state === 'closed' ? ' offline' : ' connecting');
        txt.textContent = state === 'open' ? I18N[lang].connected : state === 'closed' ? I18N[lang].reconnecting : I18N[lang].connecting;
      }

      function sendJson(obj) {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(obj));
          return true;
        }
        return false;
      }

      function connectWs() {
        clearTimeout(reconnectTimer);
        clearInterval(pingTimer);
        if (ws) {
          ws.onclose = null;
          ws.onmessage = null;
          try { ws.close(); } catch (e) {}
          ws = null;
        }
        setConnState('connecting');
        var proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        var wsUrl = proto + '//' + window.location.host + '/api/ws?room=' + encodeURIComponent(currentRoom) + '&lang=' + encodeURIComponent(lang);
        var sock = new WebSocket(wsUrl);
        ws = sock;

        sock.onopen = function () {
          reconnectAttempts = 0;
          setConnState('open');
          if (profile.hasJoined) {
            sendJson({ type: 'join', userId: profile.userId, nickname: profile.nickname, avatar: profile.avatar, lang: lang });
          }
          pingTimer = setInterval(function () {
            sendJson({ type: 'ping' });
          }, 25000);
        };

        sock.onmessage = function (ev) {
          var data;
          try { data = JSON.parse(ev.data); } catch (e) { return; }
          if (!data || !data.type) return;

          if (data.type === 'welcome') {
            if (data.self && !profile.hasJoined) {
              profile.nickname = data.self.nickname;
              profile.avatar = profile.avatar || data.self.avatar;
              updateHeaderProfile();
            }
            currentRoomOnline = data.onlineCount || 0;
            currentMembers = data.members || [];
            renderHistory(data.history || []);
            renderMembers();
            renderTabs();
            renderDirectory();
            refreshRooms();
          } else if (data.type === 'self' && data.self) {
            profile.nickname = data.self.nickname;
            profile.avatar = data.self.avatar;
            profile.userId = data.self.userId;
            persistProfile();
            updateHeaderProfile();
          } else if (data.type === 'presence') {
            currentRoomOnline = data.onlineCount || 0;
            currentMembers = data.members || [];
            renderMembers();
            renderTabs();
            renderDirectory();
          } else if (data.type === 'message' && data.message) {
            var feed = document.getElementById('messages');
            var nearBottom = (feed.scrollHeight - feed.scrollTop - feed.clientHeight) < 120;
            appendMessageNode(data.message, nearBottom || data.message.userId === profile.userId);
          } else if (data.type === 'message_deleted') {
            var target = document.querySelector('[data-msg-id="' + String(data.id) + '"]');
            if (target) target.remove();
          } else if (data.type === 'cleared') {
            renderHistory([]);
          } else if (data.type === 'celebrate') {
            spawnFireworkBurst(data.effect === 'toast' ? 2 : 5);
            var suffix = data.effect === 'toast' ? I18N[lang].fxSentToast : I18N[lang].fxSentFirework;
            showToast((data.flag || '🌍') + ' ' + (data.nickname || '') + suffix);
          } else if (data.type === 'error') {
            showToast(lang === 'zh' ? (data.messageZh || data.messageEn || 'Error') : (data.messageEn || data.messageZh || 'Error'));
          }
        };

        sock.onclose = function () {
          clearInterval(pingTimer);
          setConnState('closed');
          var delay = Math.min(10000, 1000 * Math.pow(2, reconnectAttempts));
          reconnectAttempts++;
          reconnectTimer = setTimeout(connectWs, delay);
        };
      }

      function switchRoom(roomId) {
        if (!roomId || roomId === currentRoom) return;
        currentRoom = roomId;
        var nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set('room', roomId);
        history.replaceState(null, '', nextUrl.toString());
        renderTabs();
        renderDirectory();
        connectWs();
      }

      function refreshRooms() {
        fetch('/api/rooms', { cache: 'no-store' })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (d && Array.isArray(d.rooms)) {
              dirRooms = d.rooms;
              renderTabs();
              renderDirectory();
            }
          })
          .catch(function () {});
      }

      // Countdown timer (UTC+8 midnight)
      function tickCountdown() {
        var rem = boot.midnightUtcMs - Date.now();
        var lbl = document.getElementById('countdown-label');
        var val = document.getElementById('countdown-value');
        if (rem <= 0) {
          lbl.textContent = I18N[lang].happyNewYear;
          val.textContent = '🎆';
          if (!midnightBurstDone) {
            midnightBurstDone = true;
            spawnFireworkBurst(7);
          }
          return;
        }
        lbl.textContent = I18N[lang].countdownPrefix;
        var s = Math.ceil(rem / 1000);
        var h = Math.floor(s / 3600);
        var m = Math.floor((s % 3600) / 60);
        var sec = s % 60;
        var pad = function (n) { return String(n).padStart(2, '0'); };
        val.textContent = pad(h) + ':' + pad(m) + ':' + pad(sec);
      }
      setInterval(tickCountdown, 1000);
      tickCountdown();

      // Modal & Preset Picker
      function renderPresetGrid() {
        var grid = document.getElementById('preset-grid');
        while (grid.firstChild) grid.removeChild(grid.firstChild);
        presets.forEach(function (p) {
          var key = 'preset:' + p.id;
          var btn = el('button', 'preset-item' + (modalDraftAvatar === key ? ' selected' : ''), p.emoji);
          btn.type = 'button';
          btn.style.background = 'linear-gradient(135deg, ' + p.bgFrom + ', ' + p.bgTo + ')';
          btn.addEventListener('click', function () {
            modalDraftAvatar = key;
            renderAvatarNode(document.getElementById('modal-avatar-preview'), modalDraftAvatar);
            renderPresetGrid();
          });
          grid.appendChild(btn);
        });
      }

      function openModal() {
        modalDraftAvatar = profile.avatar || randomPreset();
        document.getElementById('nick-input').value = profile.hasJoined ? profile.nickname : '';
        renderAvatarNode(document.getElementById('modal-avatar-preview'), modalDraftAvatar);
        renderPresetGrid();
        document.getElementById('modal-close').style.display = profile.hasJoined ? 'inline-block' : 'none';
        applyLanguage();
        document.getElementById('profile-modal').classList.add('open');
      }

      function closeModal() {
        document.getElementById('profile-modal').classList.remove('open');
      }

      document.getElementById('btn-rand-nick').addEventListener('click', function () {
        document.getElementById('nick-input').value = randomNick(lang);
      });

      document.getElementById('avatar-file').addEventListener('change', function (e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;
        if (!/^image\\/(png|jpeg|webp|gif)$/.test(file.type)) {
          showToast(I18N[lang].invalidImg);
          return;
        }
        var reader = new FileReader();
        reader.onload = function () {
          var img = new Image();
          img.onload = function () {
            var size = 96;
            var cv = document.createElement('canvas');
            cv.width = size;
            cv.height = size;
            var ctx = cv.getContext('2d');
            var side = Math.min(img.width, img.height);
            var sx = (img.width - side) / 2;
            var sy = (img.height - side) / 2;
            ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
            var dataUrl = cv.toDataURL('image/webp', 0.8);
            if (!dataUrl || dataUrl.length > 24000 || dataUrl.indexOf('data:image/webp') !== 0) {
              dataUrl = cv.toDataURL('image/jpeg', 0.72);
            }
            if (dataUrl.length > 30000) {
              dataUrl = cv.toDataURL('image/jpeg', 0.5);
            }
            if (dataUrl.length <= 32768) {
              modalDraftAvatar = dataUrl;
              renderAvatarNode(document.getElementById('modal-avatar-preview'), modalDraftAvatar);
              renderPresetGrid();
            } else {
              showToast(I18N[lang].invalidImg);
            }
          };
          img.src = String(reader.result);
        };
        reader.readAsDataURL(file);
      });

      document.getElementById('modal-submit').addEventListener('click', function () {
        var rawNick = document.getElementById('nick-input').value.trim();
        profile.nickname = rawNick || randomNick(lang);
        profile.avatar = modalDraftAvatar || randomPreset();
        var wasJoined = profile.hasJoined;
        profile.hasJoined = true;
        persistProfile();
        updateHeaderProfile();
        closeModal();
        sendJson({
          type: wasJoined ? 'profile' : 'join',
          userId: profile.userId,
          nickname: profile.nickname,
          avatar: profile.avatar,
          lang: lang
        });
        if (wasJoined) {
          showToast(I18N[lang].profileSaved);
        } else {
          spawnFireworkBurst(3);
        }
      });

      document.getElementById('modal-close').addEventListener('click', closeModal);
      document.getElementById('btn-profile').addEventListener('click', openModal);

      // Drawer controls
      function closeDrawer() {
        document.getElementById('sidebar').classList.remove('open');
        document.getElementById('drawer-backdrop').classList.remove('open');
      }
      document.getElementById('btn-drawer').addEventListener('click', function () {
        document.getElementById('sidebar').classList.toggle('open');
        document.getElementById('drawer-backdrop').classList.toggle('open');
      });
      document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);

      // Channel Tabs & Language
      document.getElementById('tab-country').addEventListener('click', function () { switchRoom(myCountry.roomId); });
      document.getElementById('tab-global').addEventListener('click', function () { switchRoom('global'); });
      document.getElementById('solo-jump-btn').addEventListener('click', function () { switchRoom('global'); });
      document.getElementById('btn-lang').addEventListener('click', function () {
        lang = lang === 'zh' ? 'en' : 'zh';
        applyLanguage();
      });

      // Composer
      var input = document.getElementById('msg-input');
      var charCount = document.getElementById('char-count');
      input.addEventListener('input', function () {
        charCount.textContent = input.value.length + ' / 500';
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          document.getElementById('composer-form').requestSubmit();
        }
      });
      document.getElementById('composer-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var text = input.value.trim();
        if (!text) return;
        if (sendJson({ type: 'chat', body: text })) {
          input.value = '';
          charCount.textContent = '0 / 500';
        }
      });

      document.getElementById('btn-firework').addEventListener('click', function () {
        sendJson({ type: 'celebrate', effect: 'firework' });
      });
      document.getElementById('btn-toast').addEventListener('click', function () {
        sendJson({ type: 'celebrate', effect: 'toast' });
      });

      applyLanguage();
      connectWs();
      refreshRooms();
      setInterval(refreshRooms, 15000);
      if (!profile.hasJoined) {
        openModal();
      }
    })();
  </script>
</body>
</html>`;
}
