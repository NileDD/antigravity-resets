#!/usr/bin/env node
/**
 * Zero-Browser, Zero-Approval X Publisher via antigravity-resets-ingest Worker (/post-x)
 *
 * Publishes tweets + optional 2x PNG/JPEG/WEBP images directly via X API v2 OAuth 2.0
 * (with automatic D1 refresh-token rotation) — zero browser UI, zero file-upload approval dialogs!
 *
 * Usage:
 *   node scripts/ops-post-x.mjs --text "Hello world" [--image ops/social-queue/.../x-card.png]
 *   node scripts/ops-post-x.mjs --text-file path/to/tweet.txt [--image path/to/x-card.png]
 *   node scripts/ops-post-x.mjs --media-test path/to/x-card.png
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeXWeightedLength } from './ops-render-social.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_ENDPOINT = 'https://antigravity-resets-ingest.zixiagdai.workers.dev/post-x';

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

function loadAdminToken() {
  if (process.env.ADMIN_TOKEN) return process.env.ADMIN_TOKEN.trim();
  const devVarsPath = path.join(ROOT_DIR, '.dev.vars');
  if (!fs.existsSync(devVarsPath)) {
    throw new Error('ADMIN_TOKEN not found in env or .dev.vars');
  }
  const content = fs.readFileSync(devVarsPath, 'utf8');
  const m = content.match(/^ADMIN_TOKEN=(.+)$/m);
  if (!m) throw new Error('ADMIN_TOKEN entry missing in .dev.vars');
  return m[1].trim().replace(/^["']|["']$/g, '');
}

function guessMediaType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

async function main() {
  const cli = parseArgs(process.argv.slice(2));
  const endpoint = cli.endpoint || process.env.INGEST_POST_X_URL || DEFAULT_ENDPOINT;
  const mediaTestPath = typeof cli['media-test'] === 'string' ? cli['media-test'] : '';
  const imagePath = mediaTestPath || (typeof cli.image === 'string' ? cli.image : '');
  const mediaTestOnly = Boolean(mediaTestPath);

  let text = typeof cli.text === 'string' ? cli.text : '';
  if (!text && typeof cli['text-file'] === 'string') {
    text = fs.readFileSync(path.resolve(cli['text-file']), 'utf8').trim();
  }

  if (!mediaTestOnly) {
    if (!text.trim()) {
      throw new Error('Provide --text or --text-file (or use --media-test <imagePath>).');
    }
    const weighted = computeXWeightedLength(text);
    if (weighted > 280) {
      throw new Error(`X text exceeds 280 weighted chars (${weighted}/280).`);
    }
  }

  const token = loadAdminToken();
  const form = new FormData();
  if (text) form.append('text', text);
  if (mediaTestOnly) form.append('mediaTestOnly', 'true');

  if (imagePath) {
    const absImg = path.resolve(imagePath);
    if (!fs.existsSync(absImg)) {
      throw new Error(`Image file not found: ${absImg}`);
    }
    const buf = fs.readFileSync(absImg);
    const mime = guessMediaType(absImg);
    form.append('mediaType', mime);
    form.append('media', new Blob([buf], { type: mime }), path.basename(absImg));
  }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`
    },
    body: form
  });

  const body = await resp.json().catch(() => ({ error: `Non-JSON response (HTTP ${resp.status})` }));
  console.log(JSON.stringify({ httpStatus: resp.status, ...body }, null, 2));
  if (!resp.ok || !body.success) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ success: false, error: err?.message || String(err) }));
  process.exit(1);
});
