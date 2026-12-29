#!/usr/bin/env node
/**
 * Rolling State Ledger Phase 1 Step 1 — Core Hardening Red-First Suite (RSL1-T0, T2..T10)
 * Runs key-free with zero live API calls and synthetic fake tokens only.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const CORE_PATH = path.join(ROOT, 'shared', 'rolling-ledger-core.js');
const SCHEMA_PATH = path.join(ROOT, 'schema', 'story-core-2.0.json');
const PASS_FIXTURE_PATH = path.join(ROOT, 'schema', 'fixtures', 'story-core-2.0', 'rsl-envelope-pass.json');
const NW_HTML_PATH = path.join(ROOT, 'NovelWriter', 'NovelWriter.html');
const HBF_ROWS_PATH = path.join(ROOT, 'tests', 'sec', 'hbf', 'fixtures', 'hbf-rows.json');

const core = await import(pathToFileURL(CORE_PATH).href);
const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
const passDoc = JSON.parse(fs.readFileSync(PASS_FIXTURE_PATH, 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: true });
const validateSchema = ajv.compile(schema);

// Derive Story Core noSecrets patterns directly from schema/story-core-2.0.json at test time
const schemaKeyPatternStr = Object.keys(schema.$defs.noSecrets.allOf[0].then.patternProperties)[0];
const schemaKeyRe = new RegExp(schemaKeyPatternStr);
const schemaUrlPatternStr = schema.$defs.noSecrets.allOf[2].then.not.pattern;
const schemaUrlRe = new RegExp(schemaUrlPatternStr);

// Load NovelWriter's isSecretField read-only from NovelWriter/NovelWriter.html
function loadNwIsSecretField() {
  const html = fs.readFileSync(NW_HTML_PATH, 'utf8');
  const begin = '// SEC-SWEEP #180 shared copy: begin';
  const end = '// SEC-SWEEP #180 shared copy: end';
  const a = html.indexOf(begin);
  const b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a, 'SEC-SWEEP #180 block missing in NovelWriter.html');
  const block = html.slice(a + begin.length, b);
  const ctx = vm.createContext({ URL, URLSearchParams, console });
  vm.runInContext(block + '\n;globalThis.__isSecretField = isSecretField;', ctx);
  assert.equal(typeof ctx.__isSecretField, 'function', 'isSecretField not loaded from NovelWriter.html');
  return ctx.__isSecretField;
}
const nwIsSecretField = loadNwIsSecretField();
const hbfNameRows = JSON.parse(fs.readFileSync(HBF_ROWS_PATH, 'utf8')).rows
  .filter((r) => r.kind === 'name')
  .map((r) => r.input);

const results = [];
async function runTest(id, name, fn) {
  try {
    await fn();
    results.push({ id, name, ok: true, detail: '' });
  } catch (err) {
    results.push({ id, name, ok: false, detail: err && err.message ? err.message : String(err) });
  }
}

const unitIdFn = (n) => `ch_${String(n).padStart(2, '0')}`;

// RSL1-T0: Flag-off default leaves rollingLedger absent from export envelope
await runTest('RSL1-T0', 'Flag-off export omits rollingLedger', () => {
  const ledger = core.rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });
  assert.equal(ledger.enabled, false, 'default enabled must be false');
  const exported = core.rslExportExtension(ledger);
  assert.equal(exported, undefined, 'disabled export must return undefined');
  const ext = { novelWriter: {} };
  if (exported !== undefined) ext.novelWriter.rollingLedger = exported;
  assert.equal('rollingLedger' in ext.novelWriter, false, 'rollingLedger must be absent when disabled');
});

// RSL1-T2 (Item 2 — Reviewer FiT 1): rslExportExtension runs rslDefaultRedact over string values
await runTest('RSL1-T2', 'Item 2 (FiT 1): rslExportExtension redacts secrets inside string values', () => {
  const fakeXai = ['xai', 'FAKEEXPORT1234567890'].join('-');
  const fakeGhp = ['ghp', 'FAKEEXPORT0987654321'].join('_');
  const ledger = core.rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });
  ledger.enabled = true;
  ledger.state = {
    summary: 'Debug saw ' + fakeXai + ' in notes',
    nested: { lines: ['safe line', 'leak ' + fakeGhp + ' here'] }
  };
  const exported = core.rslExportExtension(ledger);
  const serialized = JSON.stringify(exported);
  assert.ok(!serialized.includes('FAKEEXPORT1234567890'), 'xai token inside string value must be redacted on export');
  assert.ok(!serialized.includes('FAKEEXPORT0987654321'), 'ghp token inside array string must be redacted on export');
  assert.ok(exported.state.summary.includes('[REDACTED]'), 'export summary must contain [REDACTED]');
  assert.ok(exported.state.nested.lines[1].includes('[REDACTED]'), 'export array string must contain [REDACTED]');
  assert.equal(exported.state.nested.lines[0], 'safe line', 'benign string must stay intact');
});

// RSL1-T3 (Item 3 — Engineering N3): rslDefaultRedact covers extended token & URL formats
await runTest('RSL1-T3', 'Item 3 (N3): default redactor covers github_pat_, AKIA, JWT, xoxb-, ya29., npm_, TOKEN@host, ?key/sig/X-Amz-Signature/auth', () => {
  const samples = [
    ['github_pat', ['github_pat', '11ABCDEFG0123456789_xyz'].join('_'), '11ABCDEFG'],
    ['AKIA', ['AKIA', 'IOSFODNN7EXAMPLE'].join(''), 'IOSFODNN7'],
    ['JWT', ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJmYWtlIn0', 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'].join('.'), 'eyJhbGci'],
    ['xoxb', ['xoxb', '1111111111', '2222222222', 'FAKEBOTTOKEN'].join('-'), 'FAKEBOTTOKEN'],
    ['ya29', ['ya29', 'a0AfH6SMFAKEGOOGLETOKEN12345'].join('.'), 'FAKEGOOGLETOKEN'],
    ['npm', ['npm', 'FAKE1234567890abcdef'].join('_'), 'FAKE1234567890'],
    ['token-at-host', ['https://', 'FAKETOKENUSER999', '@example.test/repo.git'].join(''), 'FAKETOKENUSER999'],
    ['q-key', ['https://example.test/v1?key=', 'FAKEKEYVAL999'].join(''), 'FAKEKEYVAL999'],
    ['q-sig', ['https://example.test/v1?sig=', 'FAKESIGVAL999'].join(''), 'FAKESIGVAL999'],
    ['q-amz-sig', ['https://example.test/v1?X-Amz-Signature=', 'FAKEAMZSIG999'].join(''), 'FAKEAMZSIG999'],
    ['q-auth', ['https://example.test/v1?auth=', 'FAKEAUTHVAL999'].join(''), 'FAKEAUTHVAL999'],
  ];

  const ledger = core.rslCreateEnvelope({ tool: 'novelWriter', charBudget: 8000 });
  ledger.enabled = true;
  ledger.state = { benignEmail: 'alice@example.test', prose: 'plain story note' };
  for (const [label, val] of samples) {
    ledger.state['s_' + label] = 'val ' + val;
  }

  const digest = core.rslBuildDigest(ledger);
  const exported = core.rslExportExtension(ledger);
  const expJson = JSON.stringify(exported);

  for (const [label, _val, needle] of samples) {
    assert.ok(!digest.includes(needle), `digest leaked ${label}`);
    assert.ok(!expJson.includes(needle), `export leaked ${label}`);
  }
  assert.ok(digest.includes('alice@example.test'), 'benign email must not be redacted in digest');
  assert.equal(exported.state.benignEmail, 'alice@example.test', 'benign email must survive export');
});

// RSL1-T4 (Item 4 — Engineering N4 + Copilot core:496 + schema/NW parity): export denylist
await runTest('RSL1-T4', 'Item 4 (N4 + core:496): export denylist covers cookie, credentials, pwd, pass, sessionId, accessKeyId, bearer*, schema noSecrets & NW isSecretField', () => {
  const explicitMustStrip = [
    'cookie', 'cookies', 'sessionCookie', 'credentials', 'credential',
    'pwd', 'pass', 'sessionId', 'accessKeyId',
    'bearer', 'bearerAuth', 'bearerHeader', 'bearer_value'
  ];
  const benignMustKeep = [
    'tokens', 'tokenCount', 'tokenizer', 'keyword', 'sortKey',
    'author', 'authorStyle', 'passage', 'compass', 'bookId', 'summary'
  ];

  // Combine explicit N4 keys with HBF/NW name rows, deriving expected verdicts from schema + NW isSecretField
  const allCandidates = [...new Set([...explicitMustStrip, ...benignMustKeep, ...hbfNameRows])];
  const ledger = core.rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });
  ledger.enabled = true;
  ledger.state = {};
  for (const k of allCandidates) {
    ledger.state[k] = 'placeholder';
  }

  const exported = core.rslExportExtension(ledger);
  const missed = [];
  for (const k of allCandidates) {
    const schemaFlags = schemaKeyRe.test(k);
    const nwFlags = !!nwIsSecretField(k);
    const mustStrip = explicitMustStrip.includes(k) || schemaFlags || nwFlags;
    const kept = Object.prototype.hasOwnProperty.call(exported.state, k);
    if (mustStrip && kept) {
      missed.push(`${k} (schema=${schemaFlags}, nw=${nwFlags})`);
    }
  }
  assert.equal(missed.length, 0, 'Export failed to strip secret keys: ' + missed.slice(0, 12).join(', '));

  for (const k of benignMustKeep) {
    assert.equal(exported.state[k], 'placeholder', `Benign key must survive export: ${k}`);
  }

  // Exported ledger must pass Story Core 2.0 schema validation
  const doc = structuredClone(passDoc);
  doc.ext.novelWriter.rollingLedger = exported;
  assert.equal(validateSchema(doc), true, 'Exported ledger failed Story Core 2.0 schema: ' + JSON.stringify(validateSchema.errors));
});

// RSL1-T5 (Item 5 — Engineering N5): lockedFacts redacted before storage & before truncation
await runTest('RSL1-T5', 'Item 5 (N5): lockedFacts values redacted before storage and before cap truncation', () => {
  const fakeTok = ['xai', 'LOCKEDSECRET99887766'].join('-');
  const ledger = core.rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });
  ledger.enabled = true;
  ledger.lockedFacts.push({
    id: 'lf_sec',
    path: 'notes.secretRef',
    value: 'key=' + fakeTok,
    lockedAt: '2026-12-28T20:00:00Z',
    lockedBy: 'user'
  });

  core.rslApplyDeltaAndCommit(ledger, {
    unitIndex: 1,
    unitId: 'ch_01',
    unitText: 'Chapter 1.',
    detPatch: { notes: { secretRef: 'other' } },
    caps: { maxStringChars: 10 },
    unitIdFn
  });

  const storedLf = String(ledger.lockedFacts[0].value);
  const storedState = String(ledger.state.notes.secretRef);
  const storedSnap = String(ledger.snapshots.ch_01.state.notes.secretRef);
  for (const [where, val] of [['lockedFacts', storedLf], ['state', storedState], ['snapshot', storedSnap]]) {
    assert.ok(!val.includes('xai-'), `${where} leaked xai- prefix: ${val}`);
    assert.ok(!val.includes('LOCKEDSECRET'), `${where} leaked secret body: ${val}`);
  }
});

// RSL1-T6 (Item 6 — CodeQL alert 28, core:75): prototype pollution guard at write site + probes
await runTest('RSL1-T6', 'Item 6 (CodeQL 28): own-property + forbidden-key guard in rslSetByPath and __proto__ probes via llmDelta & detPatch', () => {
  const coreSrc = fs.readFileSync(CORE_PATH, 'utf8');
  const fnMatch = coreSrc.match(/function rslSetByPath\([\s\S]*?\n\}/);
  assert.ok(fnMatch, 'rslSetByPath not found in shared/rolling-ledger-core.js');
  const fnBody = fnMatch[0];
  assert.ok(
    fnBody.includes('hasOwnProperty') || fnBody.includes('Object.create(null)'),
    'rslSetByPath must guard writes with hasOwnProperty or Object.create(null) for CodeQL alert 28'
  );
  assert.ok(
    fnBody.includes("'__proto__'") && fnBody.includes("'constructor'") && fnBody.includes("'prototype'"),
    'rslSetByPath must explicitly block __proto__, constructor, and prototype'
  );

  // Runtime probes through BOTH detPatch and llmDelta
  const ledger = core.rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });
  ledger.enabled = true;
  const evilPatch = JSON.parse('{"__proto__":{"rslPollutedDet":true},"constructor":{"prototype":{"rslPollutedCtor":true}},"ok":1}');
  const commit = core.rslApplyDeltaAndCommit(ledger, {
    unitIndex: 1,
    unitId: 'ch_01',
    unitText: 'Probe chapter.',
    detPatch: evilPatch,
    llmDelta: {
      add: { '__proto__.rslPollutedLlm': true },
      update: { 'constructor.prototype.rslPollutedLlm2': true },
      delete: ['prototype.toString']
    },
    unitIdFn
  });
  assert.equal(({}).rslPollutedDet, undefined, 'detPatch __proto__ must not pollute Object.prototype');
  assert.equal(({}).rslPollutedCtor, undefined, 'detPatch constructor.prototype must not pollute Object.prototype');
  assert.equal(({}).rslPollutedLlm, undefined, 'llmDelta add __proto__ must not pollute Object.prototype');
  assert.equal(({}).rslPollutedLlm2, undefined, 'llmDelta update constructor.prototype must not pollute Object.prototype');
  assert.equal(ledger.state.ok, 1, 'benign detPatch field must still commit');
  assert.ok(commit.warnings.some((w) => w.code === 'LLM_DELTA_REJECTED'), 'malicious llmDelta must be rejected');
});

// RSL1-T7 (Item 7 — Copilot core:165, 173-184): stale or missing predecessor never produces fresh snapshot
await runTest('RSL1-T7', 'Item 7 (core:165,173-184): stale or missing predecessor marks snapshot stale, never fresh', () => {
  // Case A: missing predecessor N-1 (commit ch_03 without ch_02)
  const lMissing = core.rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });
  lMissing.enabled = true;
  core.rslApplyDeltaAndCommit(lMissing, { unitIndex: 1, unitId: 'ch_01', unitText: 'Ch 1', detPatch: { a: 1 }, unitIdFn });
  const rMiss = core.rslApplyDeltaAndCommit(lMissing, { unitIndex: 3, unitId: 'ch_03', unitText: 'Ch 3', detPatch: { c: 3 }, unitIdFn });
  assert.equal(lMissing.snapshots.ch_03.stale, true, 'snapshot built with missing N-1 must be marked stale');
  assert.ok(rMiss.warnings.some((w) => w.code === 'STALE_PREDECESSOR'), 'missing predecessor must emit STALE_PREDECESSOR warning');

  // Case B: stale predecessor N-1 (with unitIdFn)
  const lStale = core.rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });
  lStale.enabled = true;
  core.rslApplyDeltaAndCommit(lStale, { unitIndex: 1, unitId: 'ch_01', unitText: 'Ch 1', detPatch: { a: 1 }, unitIdFn });
  core.rslApplyDeltaAndCommit(lStale, { unitIndex: 2, unitId: 'ch_02', unitText: 'Ch 2', detPatch: { b: 2 }, unitIdFn });
  core.rslApplyDeltaAndCommit(lStale, { unitIndex: 3, unitId: 'ch_03', unitText: 'Ch 3', detPatch: { c: 3 }, unitIdFn });
  // Rewrite ch_02 -> ch_03 becomes stale
  core.rslApplyDeltaAndCommit(lStale, { unitIndex: 2, unitId: 'ch_02', unitText: 'Ch 2 v2', detPatch: { b: 22 }, unitIdFn });
  assert.equal(lStale.snapshots.ch_03.stale, true);
  // Commit ch_04 while ch_03 is stale
  const rStale = core.rslApplyDeltaAndCommit(lStale, { unitIndex: 4, unitId: 'ch_04', unitText: 'Ch 4', detPatch: { d: 4 }, unitIdFn });
  assert.equal(lStale.snapshots.ch_04.stale, true, 'snapshot built on stale N-1 (with unitIdFn) must be marked stale');
  assert.ok(rStale.warnings.some((w) => w.code === 'STALE_PREDECESSOR'), 'stale predecessor must emit STALE_PREDECESSOR warning');

  // Case C: stale predecessor N-1 (without unitIdFn)
  const rStaleNoFn = core.rslApplyDeltaAndCommit(lStale, { unitIndex: 5, unitId: 'unit_5', unitText: 'Ch 5', detPatch: { e: 5 } });
  assert.equal(lStale.snapshots.unit_5.stale, true, 'snapshot built on stale N-1 (without unitIdFn) must be marked stale');
  assert.ok(rStaleNoFn.warnings.some((w) => w.code === 'STALE_PREDECESSOR'), 'stale predecessor (no unitIdFn) must emit STALE_PREDECESSOR warning');
});

// RSL1-T8 (Item 8 — Copilot core:290): redact before truncating in rslEnforceCaps
await runTest('RSL1-T8', 'Item 8 (core:290): rslEnforceCaps redacts before truncating even without custom redactFn', () => {
  const fakeTok = ['xai', 'ABCDEFGH1234'].join('-');
  const ledger = core.rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });
  ledger.enabled = true;
  core.rslApplyDeltaAndCommit(ledger, {
    unitIndex: 1,
    unitId: 'ch_01',
    unitText: 'Cap redaction test.',
    detPatch: {
      exact: fakeTok,
      straddle: 'note ' + fakeTok
    },
    caps: { maxStringChars: 7 },
    unitIdFn
  });
  assert.ok(!ledger.state.exact.includes('xai-'), 'exact token must be redacted before 7-char cap, got: ' + ledger.state.exact);
  assert.ok(!ledger.state.exact.includes('ABC'), 'truncated token prefix must not leak, got: ' + ledger.state.exact);
  assert.ok(!ledger.state.straddle.includes('xai'), 'straddling token must be redacted before cap, got: ' + ledger.state.straddle);
  assert.ok(ledger.state.exact.length <= 7 && ledger.state.straddle.length <= 7, 'maxStringChars cap must still hold');
});

// RSL1-T9 (Item 9 — Copilot core:441, 505): URL query secrets in export & digest, derived from schema:306
await runTest('RSL1-T9', 'Item 9 (core:441,505): URL query secrets (access_key, xaiKey, t_o_k_e_n, valueless ?token, bare-domain) redacted in digest & export', () => {
  const secretUrls = [
    'https://api.example.test/v1?access_key=FAKEVAL111',
    'https://api.example.test/v1?xaiKey=FAKEVAL222',
    'https://api.example.test/v1?t_o_k_e_n=FAKEVAL333',
    'https://api.example.test/v1?token',
    'https://api.example.test/v1?bearerAuth=FAKEVAL444',
    'api.example.test/v1?token=FAKEBARE555',
    'api.example.test/v1?t_o_k_e_n',
  ];
  const benignUrls = [
    'https://example.org/book?keyword=mystery&tokens=3&author=Jane',
    'example.org/docs?sortKey=asc&tokenCount=42',
  ];

  // Confirm schema/story-core-2.0.json:306 agrees on every test URL at test time
  for (const u of secretUrls) {
    assert.equal(schemaUrlRe.test(u), true, `Expected schema:306 to reject URL: ${u}`);
  }
  for (const u of benignUrls) {
    assert.equal(schemaUrlRe.test(u), false, `Expected schema:306 to allow benign URL: ${u}`);
  }

  const ledger = core.rslCreateEnvelope({ tool: 'novelWriter', charBudget: 8000 });
  ledger.enabled = true;
  ledger.state = { benign0: benignUrls[0], benign1: benignUrls[1] };
  secretUrls.forEach((u, i) => {
    ledger.state['sec_' + i] = u;
  });

  const digest = core.rslBuildDigest(ledger);
  const exported = core.rslExportExtension(ledger);

  secretUrls.forEach((u, i) => {
    assert.equal(exported.state['sec_' + i], undefined, `export must strip secret URL: ${u}`);
    assert.ok(!digest.includes(u), `digest must redact secret URL: ${u}`);
  });
  assert.ok(!digest.includes('FAKEBARE555'), 'digest must redact token in bare-domain URL');
  assert.equal(exported.state.benign0, benignUrls[0], 'benign full URL must survive export');
  assert.equal(exported.state.benign1, benignUrls[1], 'benign bare URL must survive export');
  assert.ok(digest.includes('keyword=mystery'), 'benign full URL must survive digest');
  assert.ok(digest.includes('sortKey=asc'), 'benign bare URL must survive digest');

  const doc = structuredClone(passDoc);
  doc.ext.novelWriter.rollingLedger = exported;
  assert.equal(validateSchema(doc), true, 'Exported ledger failed Story Core 2.0 schema: ' + JSON.stringify(validateSchema.errors));
});

// RSL1-T10 (Item 10 — Copilot core:423): staleAfter clears once no stale snapshots remain
await runTest('RSL1-T10', 'Item 10 (core:423): staleAfter advances and clears to null after recovery', () => {
  const ledger = core.rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });
  ledger.enabled = true;
  core.rslApplyDeltaAndCommit(ledger, { unitIndex: 1, unitId: 'ch_01', unitText: 'Ch 1', detPatch: { u: 1 }, unitIdFn });
  core.rslApplyDeltaAndCommit(ledger, { unitIndex: 2, unitId: 'ch_02', unitText: 'Ch 2', detPatch: { u: 2 }, unitIdFn });
  core.rslApplyDeltaAndCommit(ledger, { unitIndex: 3, unitId: 'ch_03', unitText: 'Ch 3', detPatch: { u: 3 }, unitIdFn });
  core.rslApplyDeltaAndCommit(ledger, { unitIndex: 4, unitId: 'ch_04', unitText: 'Ch 4', detPatch: { u: 4 }, unitIdFn });

  // Rewrite ch_02 -> ch_03 and ch_04 become stale, staleAfter = 2
  core.rslApplyDeltaAndCommit(ledger, { unitIndex: 2, unitId: 'ch_02', unitText: 'Ch 2 v2', detPatch: { u: 22 }, unitIdFn });
  assert.equal(ledger.staleAfter, 2);
  assert.equal(ledger.snapshots.ch_03.stale, true);
  assert.equal(ledger.snapshots.ch_04.stale, true);

  // Regenerate ch_03 -> ch_03 fresh, ch_04 still stale, staleAfter = 3
  core.rslApplyDeltaAndCommit(ledger, { unitIndex: 3, unitId: 'ch_03', unitText: 'Ch 3 v2', detPatch: { u: 33 }, unitIdFn });
  assert.equal(ledger.snapshots.ch_03.stale, false);
  assert.equal(ledger.snapshots.ch_04.stale, true);
  assert.equal(ledger.staleAfter, 3, 'staleAfter must advance to 3 while ch_04 is still stale');

  // Regenerate ch_04 -> no stale snapshots remain -> staleAfter clears to null
  core.rslApplyDeltaAndCommit(ledger, { unitIndex: 4, unitId: 'ch_04', unitText: 'Ch 4 v2', detPatch: { u: 44 }, unitIdFn });
  assert.equal(ledger.snapshots.ch_04.stale, false);
  assert.equal(ledger.staleAfter, null, 'staleAfter must clear to null once all stale snapshots are regenerated');
});

const failed = results.filter((r) => !r.ok);
console.log(`RSL Phase 1 core hardening smoke: ${results.length - failed.length} passed, ${failed.length} failed`);
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.id} ${r.name}${r.ok ? '' : ` :: ${r.detail}`}`);
}
if (failed.length > 0) process.exitCode = 1;
