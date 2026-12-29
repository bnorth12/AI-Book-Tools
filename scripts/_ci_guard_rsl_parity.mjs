#!/usr/bin/env node
/**
 * CI Parity Guard: ensures every inlined ROLLING_LEDGER_CORE block in HTML/JS apps
 * byte-matches the canonical block in shared/rolling-ledger-core.js.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const CANONICAL_PATH = path.join(ROOT, 'shared', 'rolling-ledger-core.js');
const BEGIN_MARKER = '// BEGIN ROLLING_LEDGER_CORE';
const END_MARKER = '// END ROLLING_LEDGER_CORE';

const SKIP_DIRS = new Set(['node_modules', '.git', 'scripts', 'schema', 'tests', 'test-results', 'playwright-report']);
const CHECK_EXTS = new Set(['.html', '.htm', '.js', '.mjs', '.cjs']);

function normalizeLf(text) {
  return text.replace(/\r\n/g, '\n');
}

function extractMarkedBlocks(text, relPath) {
  const norm = normalizeLf(text);
  const blocks = [];
  let searchFrom = 0;

  while (true) {
    const startIdx = norm.indexOf(BEGIN_MARKER, searchFrom);
    const endIdx = norm.indexOf(END_MARKER, searchFrom);

    if (startIdx === -1 && endIdx === -1) break;
    if (startIdx === -1 && endIdx !== -1) {
      throw new Error(`${relPath}: found ${END_MARKER} without matching ${BEGIN_MARKER}`);
    }
    if (endIdx === -1 || endIdx < startIdx) {
      throw new Error(`${relPath}: found ${BEGIN_MARKER} without matching ${END_MARKER}`);
    }
    const nextStart = norm.indexOf(BEGIN_MARKER, startIdx + BEGIN_MARKER.length);
    if (nextStart !== -1 && nextStart < endIdx) {
      throw new Error(`${relPath}: nested or duplicate ${BEGIN_MARKER} before ${END_MARKER}`);
    }
    const blockEnd = endIdx + END_MARKER.length;
    blocks.push(norm.slice(startIdx, blockEnd));
    searchFrom = blockEnd;
  }
  return blocks;
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkFiles(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (CHECK_EXTS.has(ext)) {
        out.push(path.join(dir, entry.name));
      }
    }
  }
  return out;
}

if (!fs.existsSync(CANONICAL_PATH)) {
  console.error(`FAIL: Canonical module missing: ${path.relative(ROOT, CANONICAL_PATH)}`);
  process.exit(1);
}

const canonicalText = fs.readFileSync(CANONICAL_PATH, 'utf8');
const canonicalBlocks = extractMarkedBlocks(canonicalText, 'shared/rolling-ledger-core.js');
if (canonicalBlocks.length !== 1) {
  console.error(`FAIL: shared/rolling-ledger-core.js must contain exactly 1 ROLLING_LEDGER_CORE block (found ${canonicalBlocks.length})`);
  process.exit(1);
}
const canonicalBlock = canonicalBlocks[0];
if (canonicalBlock.trim().length <= (BEGIN_MARKER.length + END_MARKER.length)) {
  console.error('FAIL: Canonical ROLLING_LEDGER_CORE block is empty');
  process.exit(1);
}

const candidates = walkFiles(ROOT).filter((f) => path.resolve(f) !== path.resolve(CANONICAL_PATH));
const checked = [];
const failures = [];

for (const filePath of candidates) {
  const rel = path.relative(ROOT, filePath).replaceAll(path.sep, '/');
  const content = fs.readFileSync(filePath, 'utf8');
  if (!content.includes(BEGIN_MARKER) && !content.includes(END_MARKER)) continue;
  try {
    const blocks = extractMarkedBlocks(content, rel);
    for (let i = 0; i < blocks.length; i++) {
      checked.push(rel);
      if (blocks[i] !== canonicalBlock) {
        failures.push(`${rel} (block #${i + 1}): inlined ROLLING_LEDGER_CORE drifts from shared/rolling-ledger-core.js`);
      }
    }
  } catch (err) {
    failures.push(err && err.message ? err.message : String(err));
  }
}

if (failures.length > 0) {
  console.error(`RSL parity guard FAILED (${failures.length} drift error(s)):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log(`PASS: RSL parity guard ok — canonical block verified (${canonicalBlock.length} chars), ${checked.length} inlined app block(s) checked, 0 drift.`);
