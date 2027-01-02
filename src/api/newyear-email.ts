import {
  escapeEmailHtml,
  hasEmailProvider,
  parseSender,
  sendTransactionalEmail,
  type EmailProviderEnv,
  type SubscriberRecipient
} from './email.ts';

export const NEW_YEAR_2027_SEND_AT_UTC = '2026-12-31T16:00:00Z';
export const NEW_YEAR_2027_WINDOW_END_UTC = '2027-01-01T16:00:00Z';
export const NEW_YEAR_EMAIL_KV_KEY = 'ny_2027_care_email_status';
export const DEFAULT_CHAT_URL = 'https://chat.whersmyfeature.com';
export const DEFAULT_APP_URL = 'https://reset-antigravity.com';
const DEFAULT_OPS_NOTIFY_EMAIL = 'zixiagdai@gmail.com';
const DEFAULT_FROM = 'Antigravity Resets <alerts@reset-antigravity.com>';

export type NewYearLocale = 'zh' | 'zh-Hant' | 'en' | 'ja' | 'ko';

export interface NewYearEmailEnv extends EmailProviderEnv {
  DB: D1Database;
  APP_URL?: string;
  OPS_NOTIFY_EMAIL?: string;
  ADMIN_ALERT_EMAIL?: string;
}

export interface NewYearStatusRecord {
  status: 'sending' | 'sent' | 'failed';
  startedAt?: string;
  completedAt?: string;
  triggerSource?: string;
  totalActive?: number;
  sent?: number;
  failed?: number;
  brevoSent?: number;
  resendSent?: number;
  providersUsed?: Array<'brevo' | 'resend'>;
  lastErrorDetail?: string;
  chatUrl?: string;
}

export interface NewYearBroadcastResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  existing?: NewYearStatusRecord | null;
  totalActive?: number;
  sent?: number;
  failed?: number;
  brevoSent?: number;
  resendSent?: number;
  providersUsed?: Array<'brevo' | 'resend'>;
  lastErrorDetail?: string;
  completedAt?: string;
}

interface LocaleCopy {
  htmlLang: string;
  badge: string;
  subject: string;
  title: string;
  greeting: string;
  body1: string;
  body2: string;
  wishLine: string;
  chatBadge: string;
  chatTitle: string;
  chatDesc: string;
  chatBullets: [string, string, string];
  chatUrlLabel: string;
  primaryCta: string;
  secondaryCta: string;
  coffeeText: string;
  coffeeLink: string;
  footerNote: string;
  unsubLink: string;
  signOff: string;
  chatLang: 'zh' | 'en';
  dashPath: string;
}

const LOCALE_COPY: Record<NewYearLocale, LocaleCopy> = {
  zh: {
    htmlLang: 'zh-CN',
    badge: '✦ 2026 → 2027 · 星辉跨年夜',
    subject: '告别 2026，2027 满额出发 · 来跨年星辉夜聊聊吧',
    title: '这一年，辛苦你了。',
    greeting: '嗨，同在屏幕前的朋友：',
    body1:
      '2026 即将翻页，这一年里每一次等待配额刷新、深夜调试、灵感迸发又推倒重来的时刻，很高兴 Antigravity Resets 都能安安静静地陪在你身边。',
    body2:
      '今晚跨年，站长特别搭了一个限时跨年聊天群——不用注册、也不用绑定账号，点开就能进来一起倒数、放烟花、许下 2027 的第一个愿望。',
    wishLine: '愿你新的一年：配额常满、代码一遍过、少一点熬夜、多一点松弛与好梦。',
    chatBadge: '● LIVE · 跨年限定聊天室',
    chatTitle: '2027 跨年星辉聊天群已开房',
    chatDesc: '点击即可一键入座，和来自世界各地的订阅者一起迎接 2027 零点！',
    chatBullets: [
      '✨ 网名与头像随心定（留空自动分配星辉身份）',
      '🌍 按 IP 自动归属国家/地区频道，也可一键切换全球大厅',
      '🎆 实时倒计时 + 全屏烟花举杯互动'
    ],
    chatUrlLabel: 'chat.whersmyfeature.com',
    primaryCta: '✨ 一键加入跨年聊天群',
    secondaryCta: '打开官网看 2027 跨年烟花',
    coffeeText: '☕ 本站无广告、由个人自费维护全球遥测与邮件提醒。如果这一年的陪伴帮到了你，欢迎',
    coffeeLink: '请站长喝杯跨年咖啡 →',
    footerNote: '这是仅在跨年零点发送的一封特别关怀邮件。若不想再收到通知，可随时',
    unsubLink: '一键退订',
    signOff: '2027 新年快乐！—— Antigravity Resets',
    chatLang: 'zh',
    dashPath: '/zh/'
  },
  'zh-Hant': {
    htmlLang: 'zh-Hant',
    badge: '✦ 2026 → 2027 · 星輝跨年夜',
    subject: '告別 2026，2027 滿額出發 · 來跨年星輝夜聊聊吧',
    title: '這一年，辛苦你了。',
    greeting: '嗨，螢幕前的朋友：',
    body1:
      '2026 即將翻頁，這一年裡每一次等待配額重設、深夜除錯、靈感湧現的時刻，很高興 Antigravity Resets 都能安安靜靜地陪在你身邊。',
    body2:
      '今晚跨年，站長特別搭了一個限時跨年聊天室——免註冊、免綁定，點擊就能進來一起倒數、放煙火、許下 2027 的第一個心願。',
    wishLine: '願你新的一年：配額常滿、程式一次過、少一點熬夜、多一點從容與好眠。',
    chatBadge: '● LIVE · 跨年限定聊天室',
    chatTitle: '2027 跨年星輝聊天群已開啟',
    chatDesc: '點擊即可一鍵加入，和來自世界各地的訂閱者一起迎接 2027 零點！',
    chatBullets: [
      '✨ 暱稱與頭像自由設定（留空自動分配星輝身分）',
      '🌍 依 IP 自動分入國家/地區頻道，亦可一鍵切換全球大廳',
      '🎆 即時倒數計時 + 煙火舉杯互動'
    ],
    chatUrlLabel: 'chat.whersmyfeature.com',
    primaryCta: '✨ 一鍵加入跨年聊天群',
    secondaryCta: '前往官網欣賞 2027 煙火',
    coffeeText: '☕ 本站無廣告，由個人自費維護全球監測與郵件通知。若這份陪伴對你有幫助，歡迎',
    coffeeLink: '請站長喝杯跨年咖啡 →',
    footerNote: '這是僅於跨年零點寄出的一封特別關懷信件。若不想再收到通知，可隨時',
    unsubLink: '一鍵退訂',
    signOff: '2027 新年快樂！—— Antigravity Resets',
    chatLang: 'zh',
    dashPath: '/zh-hant/'
  },
  en: {
    htmlLang: 'en',
    badge: '✦ 2026 → 2027 · STARLIGHT NEW YEAR',
    subject: 'Goodbye 2026, Full Quota Ahead in 2027 · Join Our Live New Year Chat',
    title: 'Thank you for building through 2026.',
    greeting: 'Hey friend,',
    body1:
      'As 2026 wraps up, thank you for letting Antigravity Resets sit quietly in your corner through late-night shipping, quota refresh watches, and wild ideas turned real.',
    body2:
      'To celebrate the turn of the year, we spun up a cozy live New Year chat room — no sign-up required. Click in to count down together, set off fireworks, and say hello to builders around the world.',
    wishLine: 'Wishing you full quotas, green builds, lighter nights, and joyful shipping in 2027.',
    chatBadge: '● LIVE · NEW YEAR CHAT ROOM',
    chatTitle: 'The 2027 Starlight Chat Is Open',
    chatDesc: 'One click to enter — pick a nickname & avatar (or let us assign one) and celebrate together.',
    chatBullets: [
      '✨ Custom or auto-assigned Starlight nickname & avatar',
      '🌍 Auto-assigned country/region channel by IP + Global Lobby',
      '🎆 Live midnight countdown & shared fireworks'
    ],
    chatUrlLabel: 'chat.whersmyfeature.com',
    primaryCta: '✨ Join the New Year Chat Room',
    secondaryCta: 'Open 2027 Fireworks Dashboard',
    coffeeText: '☕ Zero pop-up ads — independently run telemetry & alerts. If this year helped you ship, feel free to',
    coffeeLink: 'buy the maintainer a coffee →',
    footerNote: 'A one-time New Year care note from Antigravity Resets. No longer want alerts?',
    unsubLink: 'Unsubscribe here',
    signOff: 'Happy New Year 2027! — Antigravity Resets',
    chatLang: 'en',
    dashPath: '/'
  },
  ja: {
    htmlLang: 'ja',
    badge: '✦ 2026 → 2027 · スターライト年越し',
    subject: '2026年ありがとう、2027年もフル枠で · 年越しチャットへどうぞ',
    title: '2026年、本当にお疲れさまでした。',
    greeting: '画面の前のあなたへ：',
    body1:
      '2026年ももうすぐ終わり。クォータのリセット待ちや深夜のデバッグ、たくさんの開発の瞬間に Antigravity Resets をそばに置いていただきありがとうございました。',
    body2:
      '今夜は登録不要の年越しライブチャットを開設しました。クリックひとつで参加でき、世界中の開発者と一緒にカウントダウンや花火を楽しめます。',
    wishLine: '2027年が、余裕あるクォータ、一発で通るビルド、穏やかな夜に恵まれた一年になりますように。',
    chatBadge: '● LIVE · 年越し限定チャット',
    chatTitle: '2027 スターライトチャット開催中',
    chatDesc: '登録不要・ワンクリック参加。世界中の購読者と一緒に 2027 年を迎えましょう！',
    chatBullets: [
      '✨ ニックネーム＆アイコン自由設定（未入力なら自動割り当て）',
      '🌍 IPで国・地域チャンネルへ自動振り分け＋グローバルロビー',
      '🎆 リアルタイムカウントダウン＆共有花火'
    ],
    chatUrlLabel: 'chat.whersmyfeature.com',
    primaryCta: '✨ 年越しチャットに参加する',
    secondaryCta: '公式サイトで 2027 花火を見る',
    coffeeText: '☕ 広告なし・個人運営で監視と通知を維持しています。役に立っていたらぜひ',
    coffeeLink: 'コーヒーを一杯ご馳走 →',
    footerNote: '年越しにお届けする特別なメッセージです。今後の通知が不要な場合は',
    unsubLink: 'こちらから配信停止',
    signOff: '明けましておめでとうございます！—— Antigravity Resets',
    chatLang: 'en',
    dashPath: '/ja/'
  },
  ko: {
    htmlLang: 'ko',
    badge: '✦ 2026 → 2027 · 스타라이트 새해',
    subject: '2026년 수고 많았어요, 2027년 풀쿼터로 · 새해 라이브 채팅에 놀러오세요',
    title: '올 한 해도 정말 고생 많았습니다.',
    greeting: '안녕하세요, 화면 너머의 친구분:',
    body1:
      '2026년이 저물어 가네요. 쿼터 리셋을 기다리던 순간, 늦은 밤 디버깅과 반짝이던 아이디어의 시간마다 Antigravity Resets가 곁에 함께할 수 있어 기뻤습니다.',
    body2:
      '오늘 밤, 가입 없이 클릭 한 번으로 들어올 수 있는 새해 라이브 채팅방을 열었습니다. 전 세계 구독자들과 함께 카운트다운하고 불꽃놀이를 즐겨보세요.',
    wishLine: '2027년에는 넉넉한 쿼터, 한 번에 통과하는 빌드, 조금 더 편안한 밤이 함께하길 바랍니다.',
    chatBadge: '● LIVE · 새해 한정 채팅방',
    chatTitle: '2027 스타라이트 채팅방 오픈',
    chatDesc: '클릭 한 번으로 바로 입장해 전 세계 개발자들과 2027년을 함께 맞이하세요!',
    chatBullets: [
      '✨ 닉네임·아바타 자유 설정 (비워두면 자동 배정)',
      '🌍 IP 기반 국가/지역 채널 자동 배정 + 글로벌 로비',
      '🎆 실시간 카운트다운 & 불꽃놀이 건배'
    ],
    chatUrlLabel: 'chat.whersmyfeature.com',
    primaryCta: '✨ 새해 채팅방 바로 입장',
    secondaryCta: '공식 사이트에서 2027 불꽃 보기',
    coffeeText: '☕ 광고 없이 개인 비용으로 모니터링과 알림을 운영하고 있습니다. 도움이 되었다면',
    coffeeLink: '커피 한 잔 응원하기 →',
    footerNote: '새해를 맞아 보내드리는 특별한 안부 메일입니다. 수신을 원치 않으시면',
    unsubLink: '구독 해지',
    signOff: '2027년 새해 복 많이 받으세요! — Antigravity Resets',
    chatLang: 'en',
    dashPath: '/ko/'
  }
};

export function normalizeNewYearLocale(locale?: string): NewYearLocale {
  const lower = (locale || '').trim().toLowerCase();
  if (lower === 'zh-hant' || lower === 'zh-tw' || lower === 'zh-hk') return 'zh-Hant';
  if (lower.startsWith('zh')) return 'zh';
  if (lower.startsWith('ja')) return 'ja';
  if (lower.startsWith('ko')) return 'ko';
  return 'en';
}

export function buildNewYearCareEmailTemplate(
  localeInput?: string,
  opts?: { appUrl?: string; chatUrl?: string }
): { locale: NewYearLocale; subject: string; templateHtml: string; chatLang: 'zh' | 'en'; dashPath: string } {
  const locale = normalizeNewYearLocale(localeInput);
  const c = LOCALE_COPY[locale];
  const chatDisplayHost = escapeEmailHtml((opts?.chatUrl || DEFAULT_CHAT_URL).replace(/^https?:\/\//i, '').replace(/\/+$/, ''));

  const bulletsHtml = c.chatBullets
    .map(
      (line) =>
        `<tr><td style="padding:3px 0;font-size:13.5px;line-height:1.55;color:#e9d5ff;">${escapeEmailHtml(line)}</td></tr>`
    )
    .join('');

  const templateHtml = `<!DOCTYPE html>
<html lang="${c.htmlLang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeEmailHtml(c.subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#07070b;color:#fafafa;font-family:-apple-system,BlinkMacSystemFont,'Inter','PingFang SC','Hiragino Sans GB','Microsoft YaHei',Roboto,sans-serif;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#07070b;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;background-color:#131024;border:1px solid #3b2d6b;border-radius:16px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,0.65);">
          <!-- Top Starlight Hairline -->
          <tr>
            <td style="height:4px;font-size:0;line-height:0;background-color:#8b5cf6;background-image:linear-gradient(90deg,#8b5cf6 0%,#fb7185 38%,#fbbf24 72%,#22d3ee 100%);">&nbsp;</td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:32px 28px 26px;">
              <!-- Badge -->
              <table role="presentation" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="background-color:#231942;border:1px solid #7c3aed;border-radius:999px;padding:5px 12px;font-size:11px;font-weight:700;letter-spacing:0.08em;color:#fde68a;">
                    ${escapeEmailHtml(c.badge)}
                  </td>
                </tr>
              </table>

              <h1 style="margin:20px 0 10px;font-size:26px;line-height:1.3;font-weight:700;color:#ffffff;">
                ${escapeEmailHtml(c.title)}
              </h1>

              <p style="margin:0 0 14px;font-size:15px;line-height:1.7;color:#ede9fe;">
                ${escapeEmailHtml(c.greeting)}
              </p>

              <p style="margin:0 0 14px;font-size:15px;line-height:1.75;color:#cbd5e1;">
                ${escapeEmailHtml(c.body1)}
              </p>

              <p style="margin:0 0 18px;font-size:15px;line-height:1.75;color:#cbd5e1;">
                ${escapeEmailHtml(c.body2)}
              </p>

              <!-- Warm Wish Highlight -->
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 22px;background-color:#1c1638;border-left:3px solid #fbbf24;border-radius:8px;">
                <tr>
                  <td style="padding:13px 16px;font-size:14.5px;line-height:1.65;color:#fde68a;font-weight:600;">
                    ${escapeEmailHtml(c.wishLine)}
                  </td>
                </tr>
              </table>

              <!-- Featured Chat Room Card -->
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 24px;background-color:#1b1438;border:1px solid #7c3aed;border-radius:14px;">
                <tr>
                  <td style="padding:20px 20px 18px;">
                    <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;color:#22d3ee;margin-bottom:8px;">
                      ${escapeEmailHtml(c.chatBadge)}
                    </div>
                    <div style="font-size:18px;font-weight:700;color:#ffffff;margin-bottom:6px;">
                      ${escapeEmailHtml(c.chatTitle)}
                    </div>
                    <div style="font-size:13.5px;line-height:1.6;color:#cbd5e1;margin-bottom:12px;">
                      ${escapeEmailHtml(c.chatDesc)}
                    </div>
                    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-bottom:14px;">
                      ${bulletsHtml}
                    </table>
                    <div style="font-size:12px;color:#c4b5fd;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">
                      ${chatDisplayHost}
                    </div>
                  </td>
                </tr>
              </table>

              <!-- Primary CTA -->
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td align="center" style="padding-bottom:12px;">
                    <a href="{{params.CHAT_URL}}" target="_blank" style="display:inline-block;padding:14px 28px;border-radius:12px;background-color:#7c3aed;background-image:linear-gradient(135deg,#7c3aed 0%,#9333ea 60%,#d97706 100%);color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;letter-spacing:0.01em;">
                      ${escapeEmailHtml(c.primaryCta)}
                    </a>
                  </td>
                </tr>
                <tr>
                  <td align="center" style="padding-bottom:20px;">
                    <a href="{{params.DASH_URL}}" target="_blank" style="display:inline-block;padding:10px 20px;border-radius:10px;border:1px solid #4c3b85;background-color:#17122c;color:#fde68a;font-size:13.5px;font-weight:600;text-decoration:none;">
                      ${escapeEmailHtml(c.secondaryCta)}
                    </a>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 18px;font-size:14px;color:#e9d5ff;font-weight:600;text-align:center;">
                ${escapeEmailHtml(c.signOff)}
              </p>

              <!-- Subtle Coffee Support -->
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#100d1d;border:1px solid #2b224b;border-radius:10px;">
                <tr>
                  <td style="padding:12px 14px;font-size:12.5px;line-height:1.6;color:#94a3b8;">
                    ${escapeEmailHtml(c.coffeeText)}
                    <a href="{{params.SUPPORT_URL}}" target="_blank" style="color:#fbbf24;font-weight:600;text-decoration:none;">${escapeEmailHtml(c.coffeeLink)}</a>
                  </td>
                </tr>
              </table>

              <hr style="border:none;border-top:1px solid #2b224b;margin:22px 0 14px;" />
              <p style="margin:0;font-size:11.5px;line-height:1.6;color:#71717a;text-align:center;">
                ${escapeEmailHtml(c.footerNote)}
                <a href="{{params.UNSUB_URL}}" style="color:#94a3b8;text-decoration:underline;">${escapeEmailHtml(c.unsubLink)}</a>.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    locale,
    subject: c.subject,
    templateHtml,
    chatLang: c.chatLang,
    dashPath: c.dashPath
  };
}

function fillTemplateVars(
  html: string,
  vars: { chatUrl: string; dashUrl: string; supportUrl: string; unsubUrl: string }
): string {
  return html
    .replace(/\{\{params\.CHAT_URL\}\}/g, vars.chatUrl)
    .replace(/\{\{params\.DASH_URL\}\}/g, vars.dashUrl)
    .replace(/\{\{params\.SUPPORT_URL\}\}/g, vars.supportUrl)
    .replace(/\{\{params\.UNSUB_URL\}\}/g, vars.unsubUrl);
}

export async function sendNewYearPreviewEmail(
  env: EmailProviderEnv,
  toEmail: string,
  localeInput?: string,
  opts?: { appUrl?: string; chatUrl?: string; isPreview?: boolean }
) {
  const appUrl = (opts?.appUrl || DEFAULT_APP_URL).replace(/\/+$/, '');
  const chatBase = (opts?.chatUrl || DEFAULT_CHAT_URL).replace(/\/+$/, '');
  const tpl = buildNewYearCareEmailTemplate(localeInput, { appUrl, chatUrl: chatBase });
  const isPreview = opts?.isPreview !== false;

  const chatUrl = `${chatBase}/?lang=${tpl.chatLang}`;
  const dashUrl = `${appUrl}${tpl.dashPath}?greet=2027&utm_source=email_ny2027`;
  const supportUrl = `${appUrl}${tpl.dashPath}?support=1#support`;
  const unsubUrl = `${appUrl}/#preview-unsubscribe`;

  const html = fillTemplateVars(tpl.templateHtml, { chatUrl, dashUrl, supportUrl, unsubUrl });
  const subject = isPreview ? `[Preview] ${tpl.subject}` : tpl.subject;

  const res = await sendTransactionalEmail(env, {
    from: DEFAULT_FROM,
    to: toEmail,
    subject,
    html
  });

  return {
    ...res,
    locale: tpl.locale,
    subject,
    chatUrl
  };
}

async function sendBrevoLocaleGroup<
  T extends { email: string; chatUrl: string; dashUrl: string; supportUrl: string; unsubUrl: string }
>(
  env: EmailProviderEnv,
  sender: { name: string; email: string },
  subject: string,
  templateHtml: string,
  recipients: T[]
): Promise<{
  sent: number;
  failedChunks: T[];
  exhausted: boolean;
  error?: string;
}> {
  let sent = 0;
  let lastError: string | undefined;
  let exhausted = false;
  const failedChunks: T[] = [];
  const BATCH_SIZE = 50;

  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const chunk = recipients.slice(i, i + BATCH_SIZE);
    if (exhausted) {
      failedChunks.push(...chunk);
      continue;
    }
    try {
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': env.BREVO_API_KEY!,
          accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sender,
          subject,
          htmlContent: templateHtml,
          messageVersions: chunk.map((r) => ({
            to: [{ email: r.email }],
            params: {
              CHAT_URL: r.chatUrl,
              DASH_URL: r.dashUrl,
              SUPPORT_URL: r.supportUrl,
              UNSUB_URL: r.unsubUrl
            }
          }))
        })
      });

      if (resp.ok) {
        sent += chunk.length;
      } else {
        const bodyText = (await resp.text().catch(() => `HTTP ${resp.status}`)).slice(0, 300);
        lastError = `Brevo (${resp.status}): ${bodyText}`;
        if (resp.status === 429 || resp.status === 402) {
          exhausted = true;
        }
        failedChunks.push(...chunk);
      }
    } catch (err: any) {
      lastError = `Brevo: ${err?.message || String(err)}`;
      failedChunks.push(...chunk);
    }
  }

  return { sent, failedChunks, exhausted, error: lastError };
}

export async function readNewYearEmailStatus(db: D1Database): Promise<NewYearStatusRecord | null> {
  try {
    const row = await db
      .prepare('SELECT value FROM system_kv WHERE key = ? LIMIT 1')
      .bind(NEW_YEAR_EMAIL_KV_KEY)
      .first<{ value: string }>();
    if (!row?.value) return null;
    return JSON.parse(row.value) as NewYearStatusRecord;
  } catch {
    return null;
  }
}

export async function sendNewYearBroadcast(
  env: NewYearEmailEnv,
  opts?: { appUrl?: string; chatUrl?: string; force?: boolean; triggerSource?: string }
): Promise<NewYearBroadcastResult> {
  if (!hasEmailProvider(env)) {
    return {
      ok: false,
      reason: 'unconfigured',
      lastErrorDetail: 'Neither RESEND_API_KEY nor BREVO_API_KEY is configured.'
    };
  }

  const appUrl = (opts?.appUrl || env.APP_URL || DEFAULT_APP_URL).replace(/\/+$/, '');
  const chatBase = (opts?.chatUrl || DEFAULT_CHAT_URL).replace(/\/+$/, '');
  const startedAt = new Date().toISOString();
  const triggerSource = opts?.triggerSource || 'admin_manual';

  const lockPayload: NewYearStatusRecord = {
    status: 'sending',
    startedAt,
    triggerSource,
    chatUrl: chatBase
  };

  if (opts?.force) {
    await env.DB.prepare(
      `INSERT INTO system_kv (key, value, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
      .bind(NEW_YEAR_EMAIL_KV_KEY, JSON.stringify(lockPayload))
      .run();
  } else {
    const lockRes = await env.DB.prepare(
      `INSERT OR IGNORE INTO system_kv (key, value, updated_at)
       VALUES (?, ?, datetime('now'))`
    )
      .bind(NEW_YEAR_EMAIL_KV_KEY, JSON.stringify(lockPayload))
      .run();
    const changes = Number((lockRes as { meta?: { changes?: number } })?.meta?.changes || 0);
    if (changes === 0) {
      const existing = await readNewYearEmailStatus(env.DB);
      return {
        ok: false,
        skipped: true,
        reason: 'already_dispatched',
        existing
      };
    }
  }

  const { results } = await env.DB.prepare(
    'SELECT email, locale, unsub_token_hash FROM subscribers WHERE status = "active"'
  ).all<SubscriberRecipient>();
  const subscribers = results || [];

  if (subscribers.length === 0) {
    const completedAt = new Date().toISOString();
    const doneRecord: NewYearStatusRecord = {
      status: 'sent',
      startedAt,
      completedAt,
      triggerSource,
      totalActive: 0,
      sent: 0,
      failed: 0,
      providersUsed: [],
      chatUrl: chatBase
    };
    await env.DB.prepare(
      "UPDATE system_kv SET value = ?, updated_at = datetime('now') WHERE key = ?"
    )
      .bind(JSON.stringify(doneRecord), NEW_YEAR_EMAIL_KV_KEY)
      .run();
    return { ok: true, totalActive: 0, sent: 0, failed: 0, providersUsed: [], completedAt };
  }

  const tplCache = new Map<NewYearLocale, ReturnType<typeof buildNewYearCareEmailTemplate>>();
  const getTpl = (loc: NewYearLocale) => {
    let t = tplCache.get(loc);
    if (!t) {
      t = buildNewYearCareEmailTemplate(loc, { appUrl, chatUrl: chatBase });
      tplCache.set(loc, t);
    }
    return t;
  };

  const enriched = subscribers.map((sub) => {
    const locale = normalizeNewYearLocale(sub.locale);
    const tpl = getTpl(locale);
    const sid = encodeURIComponent((sub.unsub_token_hash || '').slice(0, 16));
    const chatUrl = `${chatBase}/?lang=${tpl.chatLang}&utm_source=email_ny2027`;
    const dashUrl = `${appUrl}${tpl.dashPath}?sid=${sid}&greet=2027&utm_source=email_ny2027`;
    const supportUrl = `${appUrl}${tpl.dashPath}?support=1#support`;
    const unsubUrl = `${appUrl}/api/unsubscribe?token=${encodeURIComponent(sub.unsub_token_hash || '')}`;

    return {
      email: sub.email,
      locale,
      chatUrl,
      dashUrl,
      supportUrl,
      unsubUrl,
      resendPayload: {
        from: DEFAULT_FROM,
        to: [sub.email],
        subject: tpl.subject,
        html: fillTemplateVars(tpl.templateHtml, { chatUrl, dashUrl, supportUrl, unsubUrl })
      }
    };
  });

  let sent = 0;
  let failed = 0;
  let brevoSent = 0;
  let resendSent = 0;
  let lastErrorDetail = '';
  const providersSet = new Set<'brevo' | 'resend'>();
  const resendQueue: typeof enriched = [];

  if (env.BREVO_API_KEY) {
    const sender = parseSender(DEFAULT_FROM, env);
    const byLocale = new Map<NewYearLocale, typeof enriched>();
    for (const item of enriched) {
      const list = byLocale.get(item.locale) || [];
      list.push(item);
      byLocale.set(item.locale, list);
    }

    let brevoExhaustedGlobal = false;
    for (const [loc, group] of byLocale.entries()) {
      if (brevoExhaustedGlobal) {
        if (env.RESEND_API_KEY) {
          resendQueue.push(...group);
        } else {
          failed += group.length;
        }
        continue;
      }
      const tpl = getTpl(loc);
      const res = await sendBrevoLocaleGroup(env, sender, tpl.subject, tpl.templateHtml, group);
      sent += res.sent;
      brevoSent += res.sent;
      if (res.sent > 0) providersSet.add('brevo');
      if (res.error) lastErrorDetail = res.error;
      if (res.exhausted) brevoExhaustedGlobal = true;
      if (res.failedChunks.length > 0) {
        if (env.RESEND_API_KEY) {
          resendQueue.push(...res.failedChunks);
        } else {
          failed += res.failedChunks.length;
        }
      }
    }
  } else if (env.RESEND_API_KEY) {
    resendQueue.push(...enriched);
  }

  if (resendQueue.length > 0 && env.RESEND_API_KEY) {
    const BATCH_SIZE = 50;
    for (let i = 0; i < resendQueue.length; i += BATCH_SIZE) {
      const chunk = resendQueue.slice(i, i + BATCH_SIZE);
      try {
        const resp = await fetch('https://api.resend.com/emails/batch', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(chunk.map((c) => c.resendPayload))
        });

        if (resp.ok) {
          sent += chunk.length;
          resendSent += chunk.length;
          providersSet.add('resend');
        } else {
          failed += chunk.length;
          const bodyText = (await resp.text().catch(() => `HTTP ${resp.status}`)).slice(0, 300);
          const errStr = `Resend (${resp.status}): ${bodyText}`;
          lastErrorDetail = lastErrorDetail ? `${lastErrorDetail} | ${errStr}` : errStr;
        }
      } catch (err: any) {
        failed += chunk.length;
        const errStr = `Resend: ${err?.message || String(err)}`;
        lastErrorDetail = lastErrorDetail ? `${lastErrorDetail} | ${errStr}` : errStr;
      }
    }
  }

  const providersUsed = Array.from(providersSet);
  const completedAt = new Date().toISOString();

  if (sent === 0 && failed > 0) {
    // Release lock so admin retry or next cron tick can recover
    await env.DB.prepare('DELETE FROM system_kv WHERE key = ?')
      .bind(NEW_YEAR_EMAIL_KV_KEY)
      .run()
      .catch(() => {});
  } else {
    const finalRecord: NewYearStatusRecord = {
      status: 'sent',
      startedAt,
      completedAt,
      triggerSource,
      totalActive: subscribers.length,
      sent,
      failed,
      brevoSent,
      resendSent,
      providersUsed,
      lastErrorDetail: lastErrorDetail || undefined,
      chatUrl: chatBase
    };
    await env.DB.prepare(
      "UPDATE system_kv SET value = ?, updated_at = datetime('now') WHERE key = ?"
    )
      .bind(JSON.stringify(finalRecord), NEW_YEAR_EMAIL_KV_KEY)
      .run();
  }

  try {
    await env.DB.prepare('INSERT INTO ingest_logs (source, status, detail) VALUES (?, ?, ?)')
      .bind(
        'newyear_email',
        sent === 0 && failed > 0 ? 'error' : failed > 0 ? 'partial' : 'ok',
        JSON.stringify({ triggerSource, totalActive: subscribers.length, sent, failed, brevoSent, resendSent, providersUsed, lastErrorDetail })
      )
      .run();
  } catch {
    // Non-fatal in minimal environments
  }

  const notifyTo = (env.OPS_NOTIFY_EMAIL || env.ADMIN_ALERT_EMAIL || DEFAULT_OPS_NOTIFY_EMAIL).trim();
  if (notifyTo && sent > 0) {
    await sendTransactionalEmail(env, {
      from: 'Antigravity Ops <alerts@reset-antigravity.com>',
      to: notifyTo,
      subject: `🎆 2027 跨年关怀邮件已发送完成 (${sent}/${subscribers.length})`,
      html: `<div style="background:#09090b;color:#fafafa;padding:24px;font-family:-apple-system,sans-serif;max-width:560px;margin:0 auto;border-radius:12px;">
        <h2 style="color:#fde68a;margin-top:0;">🎆 2027 跨年星辉关怀邮件群发完成</h2>
        <p style="color:#cbd5e1;line-height:1.7;">触发来源：<code>${escapeEmailHtml(triggerSource)}</code><br/>
        成功送达：<strong>${sent}</strong> / ${subscribers.length}（失败：${failed}）<br/>
        邮件通道：<code>${escapeEmailHtml(providersUsed.join(', ') || 'none')}</code>（Brevo ${brevoSent} / Resend ${resendSent}）<br/>
        聊天群地址：<a href="${escapeEmailHtml(chatBase)}" style="color:#c4b5fd;">${escapeEmailHtml(chatBase)}</a><br/>
        完成时间 (UTC)：${escapeEmailHtml(completedAt)}</p>
        ${lastErrorDetail ? `<p style="color:#fca5a5;font-size:12px;">Fallback/Error: ${escapeEmailHtml(lastErrorDetail)}</p>` : ''}
      </div>`
    }).catch(() => {});
  }

  return {
    ok: sent > 0 || subscribers.length === 0,
    totalActive: subscribers.length,
    sent,
    failed,
    brevoSent,
    resendSent,
    providersUsed,
    lastErrorDetail: lastErrorDetail || undefined,
    completedAt
  };
}

export async function maybeDispatchScheduledNewYearEmail(
  env: NewYearEmailEnv,
  nowMs = Date.now()
): Promise<{ triggered: boolean; reason?: string; result?: NewYearBroadcastResult }> {
  const startMs = Date.parse(NEW_YEAR_2027_SEND_AT_UTC);
  const endMs = Date.parse(NEW_YEAR_2027_WINDOW_END_UTC);
  if (nowMs < startMs || nowMs >= endMs) {
    return { triggered: false, reason: 'outside_window' };
  }

  const existing = await readNewYearEmailStatus(env.DB);
  if (existing && (existing.status === 'sent' || existing.status === 'sending')) {
    return { triggered: false, reason: 'already_sent' };
  }

  const result = await sendNewYearBroadcast(env, {
    appUrl: env.APP_URL || DEFAULT_APP_URL,
    chatUrl: DEFAULT_CHAT_URL,
    triggerSource: 'ingest_cron_midnight_hkt'
  });

  if (result.skipped) {
    return { triggered: false, reason: result.reason || 'already_sent', result };
  }

  return { triggered: true, result };
}
