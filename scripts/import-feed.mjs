#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const inputFilePath = path.join(rootDir, 'data', 'historical-resets.json');
const outputSqlPath = path.join(rootDir, 'migrations', '0002_seed_data.sql');

function validateResetItem(item, index) {
  const prefix = `[Item #${index + 1} (${item?.event_uid || 'unknown'})]`;
  const requiredFields = [
    'event_uid',
    'reset_at',
    'status',
    'confidence',
    'scope',
    'source_type',
    'source_url',
    'summary_en',
    'summary_zh'
  ];

  for (const field of requiredFields) {
    if (!item[field] || typeof item[field] !== 'string' || item[field].trim() === '') {
      throw new Error(`${prefix} Missing or empty required field: '${field}'`);
    }
  }

  // Validate ISO-8601 UTC date format: YYYY-MM-DDTHH:mm:ssZ
  const isoUtcRegex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
  if (!isoUtcRegex.test(item.reset_at)) {
    throw new Error(`${prefix} Invalid reset_at format: '${item.reset_at}'. Expected ISO-8601 UTC (e.g. 2024-11-20T18:00:00Z)`);
  }
  const parsedDate = new Date(item.reset_at);
  if (Number.isNaN(parsedDate.getTime())) {
    throw new Error(`${prefix} Invalid date in reset_at: '${item.reset_at}'`);
  }

  // Validate enumerated fields
  const validStatuses = ['published', 'pending', 'rejected'];
  if (!validStatuses.includes(item.status)) {
    throw new Error(`${prefix} Invalid status '${item.status}'. Expected one of: ${validStatuses.join(', ')}`);
  }

  const validConfidences = ['high', 'low', 'manual'];
  if (!validConfidences.includes(item.confidence)) {
    throw new Error(`${prefix} Invalid confidence '${item.confidence}'. Expected one of: ${validConfidences.join(', ')}`);
  }

  const validScopes = ['global', 'pro_tier', 'all_tiers'];
  if (!validScopes.includes(item.scope)) {
    throw new Error(`${prefix} Invalid scope '${item.scope}'. Expected one of: ${validScopes.join(', ')}`);
  }

  const validSourceTypes = ['primary_tracker', 'x_rss', 'manual'];
  if (!validSourceTypes.includes(item.source_type)) {
    throw new Error(`${prefix} Invalid source_type '${item.source_type}'. Expected one of: ${validSourceTypes.join(', ')}`);
  }

  // Validate source_url
  try {
    const parsedUrl = new URL(item.source_url);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new Error('Must start with http:// or https://');
    }
  } catch (err) {
    throw new Error(`${prefix} Invalid source_url '${item.source_url}': ${err.message}`);
  }
}

function escapeSqlString(str) {
  if (str === null || str === undefined) return 'NULL';
  return `'${String(str).replace(/'/g, "''")}'`;
}

function generateSeedSql(items) {
  const header = `-- 0002_seed_data.sql: Idempotent Seed Data for Historical Google Antigravity Resets
-- Generated automatically by scripts/import-feed.mjs
-- Total records: ${items.length}

`;

  const statements = items.map((item) => {
    const fields = [
      'event_uid',
      'reset_at',
      'status',
      'confidence',
      'scope',
      'source_type',
      'source_url',
      'source_author',
      'summary_en',
      'summary_zh'
    ];

    const values = [
      escapeSqlString(item.event_uid),
      escapeSqlString(item.reset_at),
      escapeSqlString(item.status),
      escapeSqlString(item.confidence),
      escapeSqlString(item.scope),
      escapeSqlString(item.source_type),
      escapeSqlString(item.source_url),
      escapeSqlString(item.source_author || null),
      escapeSqlString(item.summary_en),
      escapeSqlString(item.summary_zh)
    ];

    return `INSERT INTO resets (${fields.join(', ')})
VALUES (${values.join(', ')})
ON CONFLICT(event_uid) DO UPDATE SET
  reset_at = excluded.reset_at,
  status = excluded.status,
  confidence = excluded.confidence,
  scope = excluded.scope,
  source_type = excluded.source_type,
  source_url = excluded.source_url,
  source_author = excluded.source_author,
  summary_en = excluded.summary_en,
  summary_zh = excluded.summary_zh;`;
  });

  return header + statements.join('\n\n') + '\n';
}

function run() {
  console.log(`[Import Feed] Reading historical resets from: ${inputFilePath}`);
  if (!fs.existsSync(inputFilePath)) {
    console.error(`[Error] File not found: ${inputFilePath}`);
    process.exit(1);
  }

  const rawData = fs.readFileSync(inputFilePath, 'utf8');
  let items;
  try {
    items = JSON.parse(rawData);
  } catch (err) {
    console.error(`[Error] Failed to parse JSON: ${err.message}`);
    process.exit(1);
  }

  if (!Array.isArray(items) || items.length === 0) {
    console.error(`[Error] Data must be a non-empty array of reset objects.`);
    process.exit(1);
  }

  console.log(`[Import Feed] Validating ${items.length} reset records...`);
  const uidSet = new Set();

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    validateResetItem(item, i);

    if (uidSet.has(item.event_uid)) {
      throw new Error(`Duplicate event_uid found: '${item.event_uid}'`);
    }
    uidSet.add(item.event_uid);
  }

  console.log(`[Import Feed] All ${items.length} records passed data validation!`);

  // Ensure migrations directory exists
  const migrationsDir = path.dirname(outputSqlPath);
  if (!fs.existsSync(migrationsDir)) {
    fs.mkdirSync(migrationsDir, { recursive: true });
  }

  const sqlContent = generateSeedSql(items);
  fs.writeFileSync(outputSqlPath, sqlContent, 'utf8');
  console.log(`[Import Feed] Successfully generated idempotent seed migration: ${outputSqlPath}`);
}

run();
