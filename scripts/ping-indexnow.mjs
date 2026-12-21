#!/usr/bin/env node
/**
 * Submit all canonical public URLs from dist/sitemap-0.xml to IndexNow
 * (notifies Bing, Yandex, Naver, Seznam, etc. immediately after deployment).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = 'reset-antigravity.com';
const INDEXNOW_KEY = 'a9f3e7c24b1d8065e4c9a1b2f7d0385e';
const KEY_LOCATION = `https://${HOST}/${INDEXNOW_KEY}.txt`;
const ENDPOINT = 'https://api.indexnow.org/indexnow';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sitemapPath = path.join(rootDir, 'dist', 'sitemap-0.xml');

let urlList = [
  `https://${HOST}/`,
  `https://${HOST}/zh/`,
  `https://${HOST}/zh-hant/`,
  `https://${HOST}/ja/`,
  `https://${HOST}/ko/`,
  `https://${HOST}/guide/`,
  `https://${HOST}/zh/guide/`,
  `https://${HOST}/faq/`,
  `https://${HOST}/zh/faq/`,
];

if (fs.existsSync(sitemapPath)) {
  const xml = fs.readFileSync(sitemapPath, 'utf8');
  const matches = [...xml.matchAll(/<loc>(https:\/\/reset-antigravity\.com\/[^<]*)<\/loc>/g)].map((m) => m[1]);
  if (matches.length > 0) {
    urlList = [...new Set(matches)];
  }
}

const payload = {
  host: HOST,
  key: INDEXNOW_KEY,
  keyLocation: KEY_LOCATION,
  urlList,
};

console.log(`[IndexNow] Submitting ${urlList.length} URLs to ${ENDPOINT}...`);
const res = await fetch(ENDPOINT, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify(payload),
});

const text = await res.text().catch(() => '');
if (res.status === 200 || res.status === 202) {
  console.log(`[IndexNow] Accepted (HTTP ${res.status}): ${urlList.length} URLs queued.`);
} else {
  console.warn(`[IndexNow] Non-2xx response (HTTP ${res.status}): ${text.slice(0, 300)}`);
  process.exitCode = 1;
}
