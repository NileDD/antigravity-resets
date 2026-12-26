import fs from 'node:fs';
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';

// Derive verified lastmod timestamps from data/historical-resets.json so sitemap entries
// carry honest per-route dates instead of stamping every URL with build-time `new Date()`.
function loadResetLastmodMaps() {
  const bySlug = new Map();
  let latestIso;
  try {
    const raw = fs.readFileSync(new URL('./data/historical-resets.json', import.meta.url), 'utf8');
    const items = JSON.parse(raw);
    if (Array.isArray(items) && items.length > 0) {
      const sorted = [...items]
        .filter((item) => item && typeof item.reset_at === 'string' && Number.isFinite(Date.parse(item.reset_at)))
        .sort((a, b) => Date.parse(a.reset_at) - Date.parse(b.reset_at));

      const seen = new Map();
      let maxMs = 0;
      for (const item of sorted) {
        const ms = Date.parse(item.reset_at);
        const iso = new Date(ms).toISOString();
        if (ms > maxMs) {
          maxMs = ms;
          latestIso = iso;
        }
        const dateStr = item.reset_at.slice(0, 10);
        const count = (seen.get(dateStr) || 0) + 1;
        seen.set(dateStr, count);
        const slug = count === 1 ? dateStr : `${dateStr}-${count}`;
        bySlug.set(`/resets/${slug}/`, iso);
      }
    }
  } catch {
    // Omit lastmod if dataset cannot be read
  }
  return { latestIso, bySlug };
}

const { latestIso: HOME_LASTMOD, bySlug: RESET_ARCHIVE_LASTMOD } = loadResetLastmodMaps();

const STATIC_ROUTE_LASTMOD = {
  '/guide/': '2026-12-27T00:00:00.000Z',
  '/faq/': '2026-12-27T00:00:00.000Z',
  '/banked-reset/': '2026-12-27T00:00:00.000Z',
  '/privacy/': '2026-12-20T00:00:00.000Z',
  '/terms/': '2026-12-20T00:00:00.000Z',
};

function stripLocaleSegment(pathname) {
  const normalized = pathname.endsWith('/') ? pathname : `${pathname}/`;
  const stripped = normalized.replace(/^\/(zh-hant|zh|ja|ko)(?=\/)/, '');
  return stripped === '' ? '/' : stripped;
}

// https://astro.build/config
export default defineConfig({
  site: 'https://reset-antigravity.com',
  output: 'static',
  integrations: [
    sitemap({
      filter: (page) => !page.includes('/admin') && !page.includes('/404'),
      serialize(item) {
        const logicalRoute = stripLocaleSegment(new URL(item.url).pathname);
        if (logicalRoute === '/') {
          if (HOME_LASTMOD) item.lastmod = HOME_LASTMOD;
        } else if (RESET_ARCHIVE_LASTMOD.has(logicalRoute)) {
          item.lastmod = RESET_ARCHIVE_LASTMOD.get(logicalRoute);
        } else if (STATIC_ROUTE_LASTMOD[logicalRoute]) {
          item.lastmod = STATIC_ROUTE_LASTMOD[logicalRoute];
        }
        return item;
      },
      i18n: {
        defaultLocale: 'en',
        locales: {
          en: 'en',
          zh: 'zh-Hans',
          'zh-hant': 'zh-Hant',
          ja: 'ja',
          ko: 'ko',
        },
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
  i18n: {
    defaultLocale: 'en',
    locales: ['en', 'zh', 'zh-hant', 'ja', 'ko'],
    routing: {
      prefixDefaultLocale: false,
    },
  },
});
