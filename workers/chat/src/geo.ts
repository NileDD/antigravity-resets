export interface CountryInfo {
  code: string;
  flag: string;
  nameZh: string;
  nameEn: string;
  roomId: string;
}

export interface RoomMeta {
  roomId: string;
  kind: 'global' | 'country';
  code: string;
  flag: string;
  nameZh: string;
  nameEn: string;
}

export interface AvatarPreset {
  id: number;
  emoji: string;
  bgFrom: string;
  bgTo: string;
}

export const COUNTRY_CATALOG: Record<string, { nameZh: string; nameEn: string }> = {
  UN: { nameZh: '全球大厅', nameEn: 'Global Lobby' },
  CN: { nameZh: '中国大陆', nameEn: 'China' },
  HK: { nameZh: '中国香港', nameEn: 'Hong Kong' },
  TW: { nameZh: '中国台湾', nameEn: 'Taiwan' },
  MO: { nameZh: '中国澳门', nameEn: 'Macao' },
  SG: { nameZh: '新加坡', nameEn: 'Singapore' },
  JP: { nameZh: '日本', nameEn: 'Japan' },
  KR: { nameZh: '韩国', nameEn: 'South Korea' },
  US: { nameZh: '美国', nameEn: 'United States' },
  GB: { nameZh: '英国', nameEn: 'United Kingdom' },
  CA: { nameZh: '加拿大', nameEn: 'Canada' },
  AU: { nameZh: '澳大利亚', nameEn: 'Australia' },
  NZ: { nameZh: '新西兰', nameEn: 'New Zealand' },
  DE: { nameZh: '德国', nameEn: 'Germany' },
  FR: { nameZh: '法国', nameEn: 'France' },
  NL: { nameZh: '荷兰', nameEn: 'Netherlands' },
  SE: { nameZh: '瑞典', nameEn: 'Sweden' },
  CH: { nameZh: '瑞士', nameEn: 'Switzerland' },
  RU: { nameZh: '俄罗斯', nameEn: 'Russia' },
  IN: { nameZh: '印度', nameEn: 'India' },
  MY: { nameZh: '马来西亚', nameEn: 'Malaysia' },
  TH: { nameZh: '泰国', nameEn: 'Thailand' },
  VN: { nameZh: '越南', nameEn: 'Vietnam' },
  ID: { nameZh: '印度尼西亚', nameEn: 'Indonesia' },
  PH: { nameZh: '菲律宾', nameEn: 'Philippines' },
  BR: { nameZh: '巴西', nameEn: 'Brazil' },
  MX: { nameZh: '墨西哥', nameEn: 'Mexico' },
  AE: { nameZh: '阿联酋', nameEn: 'UAE' },
  ES: { nameZh: '西班牙', nameEn: 'Spain' },
  IT: { nameZh: '意大利', nameEn: 'Italy' },
  PL: { nameZh: '波兰', nameEn: 'Poland' },
  UA: { nameZh: '乌克兰', nameEn: 'Ukraine' },
  IE: { nameZh: '爱尔兰', nameEn: 'Ireland' },
  FI: { nameZh: '芬兰', nameEn: 'Finland' },
  NO: { nameZh: '挪威', nameEn: 'Norway' },
  DK: { nameZh: '丹麦', nameEn: 'Denmark' },
  BE: { nameZh: '比利时', nameEn: 'Belgium' },
  AT: { nameZh: '奥地利', nameEn: 'Austria' },
  PT: { nameZh: '葡萄牙', nameEn: 'Portugal' },
  TR: { nameZh: '土耳其', nameEn: 'Turkey' },
  SA: { nameZh: '沙特阿拉伯', nameEn: 'Saudi Arabia' },
  IL: { nameZh: '以色列', nameEn: 'Israel' },
  AR: { nameZh: '阿根廷', nameEn: 'Argentina' },
  CL: { nameZh: '智利', nameEn: 'Chile' },
  CO: { nameZh: '哥伦比亚', nameEn: 'Colombia' },
  ZA: { nameZh: '南非', nameEn: 'South Africa' },
  EG: { nameZh: '埃及', nameEn: 'Egypt' },
  NG: { nameZh: '尼日利亚', nameEn: 'Nigeria' },
  PK: { nameZh: '巴基斯坦', nameEn: 'Pakistan' },
  BD: { nameZh: '孟加拉国', nameEn: 'Bangladesh' },
  CZ: { nameZh: '捷克', nameEn: 'Czechia' },
  RO: { nameZh: '罗马尼亚', nameEn: 'Romania' },
  HU: { nameZh: '匈牙利', nameEn: 'Hungary' },
  GR: { nameZh: '希腊', nameEn: 'Greece' },
  PE: { nameZh: '秘鲁', nameEn: 'Peru' },
  KZ: { nameZh: '哈萨克斯坦', nameEn: 'Kazakhstan' },
  LU: { nameZh: '卢森堡', nameEn: 'Luxembourg' }
};

export const AVATAR_PRESETS: readonly AvatarPreset[] = [
  { id: 0, emoji: '🚀', bgFrom: '#7c3aed', bgTo: '#2563eb' },
  { id: 1, emoji: '✨', bgFrom: '#9333ea', bgTo: '#f59e0b' },
  { id: 2, emoji: '🦊', bgFrom: '#ec4899', bgTo: '#f97316' },
  { id: 3, emoji: '🦉', bgFrom: '#4f46e5', bgTo: '#06b6d4' },
  { id: 4, emoji: '🐱', bgFrom: '#a855f7', bgTo: '#fb7185' },
  { id: 5, emoji: '🌙', bgFrom: '#312e81', bgTo: '#7c3aed' },
  { id: 6, emoji: '⚡', bgFrom: '#d97706', bgTo: '#fde047' },
  { id: 7, emoji: '🎆', bgFrom: '#6d28d9', bgTo: '#fb7185' },
  { id: 8, emoji: '🪐', bgFrom: '#0891b2', bgTo: '#7c3aed' },
  { id: 9, emoji: '🐼', bgFrom: '#475569', bgTo: '#8b5cf6' },
  { id: 10, emoji: '🎧', bgFrom: '#2563eb', bgTo: '#c084fc' },
  { id: 11, emoji: '💎', bgFrom: '#06b6d4', bgTo: '#a855f7' }
] as const;

const ZH_NICK_POOL = [
  '星辉旅人',
  '香槟守夜人',
  '满额开发者',
  '极光代码猫',
  '跨年领航员',
  '零点烟花师',
  '银河漫游者',
  '紫雾咖啡师',
  '破晓追光者',
  '量子小熊猫',
  '霓虹极客',
  '星尘程序员'
];

const EN_NICK_POOL = [
  'Starlight',
  'Champagne',
  'FullQuota',
  'AuroraDev',
  'MidnightSky',
  'SparkRunner',
  'NovaCoder',
  'VioletBrew',
  'DawnChaser',
  'CosmicPanda',
  'NeonBuilder',
  'Stardust'
];

const SAFE_DATA_IMAGE_REGEX = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const MAX_AVATAR_DATA_URL_LEN = 32768;

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function normalizeCountryCode(raw: unknown): string {
  if (typeof raw !== 'string') return 'UN';
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || code === 'XX' || code === 'T1') {
    return 'UN';
  }
  return code;
}

export function countryCodeToFlag(code: string): string {
  const norm = normalizeCountryCode(code);
  if (norm === 'UN') return '🌍';
  const base = 0x1f1e6;
  return String.fromCodePoint(base + norm.charCodeAt(0) - 65, base + norm.charCodeAt(1) - 65);
}

export function getCountryInfo(raw: unknown): CountryInfo {
  const code = normalizeCountryCode(raw);
  const entry = COUNTRY_CATALOG[code];
  const nameZh = entry?.nameZh || code;
  const nameEn = entry?.nameEn || code;
  return {
    code,
    flag: countryCodeToFlag(code),
    nameZh,
    nameEn,
    roomId: code === 'UN' ? 'global' : `cc-${code.toLowerCase()}`
  };
}

export function isValidRoomId(roomId: string): boolean {
  return roomId === 'global' || /^cc-[a-z]{2}$/.test(roomId);
}

export function getRoomMeta(roomId: string): RoomMeta {
  const clean = isValidRoomId(roomId) ? roomId : 'global';
  if (clean === 'global') {
    return {
      roomId: 'global',
      kind: 'global',
      code: 'UN',
      flag: '🎆',
      nameZh: '全球跨年总大厅',
      nameEn: 'Global New Year Lobby'
    };
  }
  const code = clean.slice(3).toUpperCase();
  const info = getCountryInfo(code);
  return {
    roomId: clean,
    kind: 'country',
    code: info.code,
    flag: info.flag,
    nameZh: info.nameZh,
    nameEn: info.nameEn
  };
}

export function getAutoAvatar(seed: string): string {
  const idx = hashString(seed || 'starlight') % AVATAR_PRESETS.length;
  return `preset:${idx}`;
}

export function getAutoNickname(seed: string, lang: 'zh' | 'en'): string {
  const h = hashString(seed || 'starlight');
  const pool = lang === 'zh' ? ZH_NICK_POOL : EN_NICK_POOL;
  const base = pool[h % pool.length];
  const num = ((h >>> 8) % 90) + 10;
  return `${base} #${num}`;
}

export function sanitizeAvatar(raw: unknown, seed: string): string {
  if (typeof raw !== 'string') return getAutoAvatar(seed);
  const val = raw.trim();
  if (!val) return getAutoAvatar(seed);
  const presetMatch = /^preset:(\d{1,2})$/.exec(val);
  if (presetMatch) {
    const idx = parseInt(presetMatch[1], 10);
    if (idx >= 0 && idx < AVATAR_PRESETS.length) {
      return `preset:${idx}`;
    }
  }
  if (val.length <= MAX_AVATAR_DATA_URL_LEN && SAFE_DATA_IMAGE_REGEX.test(val)) {
    return val;
  }
  return getAutoAvatar(seed);
}

export function sanitizeNickname(raw: unknown, seed: string, lang: 'zh' | 'en'): string {
  if (typeof raw !== 'string') return getAutoNickname(seed, lang);
  // Strip control characters and collapse whitespace/newlines
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return getAutoNickname(seed, lang);
  return Array.from(cleaned).slice(0, 24).join('');
}

export function sanitizeUserId(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (/^[a-zA-Z0-9_-]{4,32}$/.test(trimmed)) return trimmed;
  return fallback;
}
