#!/usr/bin/env node
/**
 * Rolling State Ledger Phase 0 — Red-First Smoke & Contract Suite (RSL0-T1..T6)
 * Runs key-free with zero live API calls.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const CORE_PATH = path.join(ROOT, 'shared', 'rolling-ledger-core.js');
const SCHEMA_PATH = path.join(ROOT, 'schema', 'story-core-2.0.json');
const PASS_FIXTURE_PATH = path.join(ROOT, 'schema', 'fixtures', 'story-core-2.0', 'rsl-envelope-pass.json');
const REJECT_FIXTURE_PATH = path.join(ROOT, 'schema', 'fixtures', 'story-core-2.0', 'rsl-secret-key-reject.json');

const results = [];
async function runTest(id, name, fn) {
  try {
    await fn();
    results.push({ id, name, ok: true, detail: '' });
  } catch (err) {
    results.push({ id, name, ok: false, detail: err && err.message ? err.message : String(err) });
  }
}

let core = null;
let coreLoadError = null;
try {
  if (!fs.existsSync(CORE_PATH)) {
    throw new Error(`Module missing: ${path.relative(ROOT, CORE_PATH)}`);
  }
  core = await import(pathToFileURL(CORE_PATH).href);
} catch (err) {
  coreLoadError = err;
}

function requireCore() {
  if (!core) throw coreLoadError || new Error('shared/rolling-ledger-core.js not loaded');
  return core;
}

const unitIdFn = (n) => `ch_${String(n).padStart(2, '0')}`;

// RSL0-T1: Default flag-off & absent-stays-absent export + runtime toggle (F2)
await runTest('RSL0-T1', 'Default flag-off, absent-stays-absent export, and runtime toggle', () => {
  const { rslCreateEnvelope, rslBuildDigest, rslExportExtension } = requireCore();
  const ledger = rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });

  assert.equal(ledger.version, '1.0');
  assert.equal(ledger.tool, 'novelWriter');
  assert.equal(ledger.enabled, false);
  assert.equal(ledger.mode, 'deterministic');
  assert.equal(ledger.cursor, null);
  assert.equal(ledger.staleAfter, null);
  assert.equal(ledger.charBudget, 2400);
  assert.deepEqual(ledger.lockedFacts, []);
  assert.deepEqual(ledger.snapshots, {});
  assert.deepEqual(ledger.state, {});

  assert.equal(rslBuildDigest(ledger), '');
  assert.equal(rslExportExtension(ledger), undefined);

  // Runtime toggle (Review note F2): must be toggleable, never hard-coded constant
  ledger.enabled = true;
  ledger.state = { chapterCount: 1 };
  const digest = rslBuildDigest(ledger);
  assert.ok(typeof digest === 'string' && digest.length > 0, 'enabled digest must be non-empty');
  const exported = rslExportExtension(ledger);
  assert.ok(exported && typeof exported === 'object', 'enabled export must be an object');
  assert.equal(exported.enabled, true);
  assert.equal(exported.state.chapterCount, 1);
  assert.notEqual(exported, ledger, 'export must be a clone');
});

// RSL0-T2: Rollback on Unit N rewrite & staleness of N+1..end
await runTest('RSL0-T2', 'Rollback on Unit N rewrite and staleness of N+1..end', () => {
  const { rslCreateEnvelope, rslHashUnit, rslLoadBaseSnapshot, rslApplyDeltaAndCommit } = requireCore();
  const ledger = rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });
  ledger.enabled = true;

  // Seed + Units 1, 2, 3
  ledger.snapshots.seed = {
    unitIndex: 0,
    unitHash: rslHashUnit('seed'),
    updatedAt: '2026-12-28T00:00:00Z',
    mode: 'import',
    state: { world: { season: 'winter' } }
  };

  const base1 = rslLoadBaseSnapshot(ledger, 1, unitIdFn);
  assert.deepEqual(base1, { world: { season: 'winter' } });
  base1.world.season = 'mutated';
  assert.equal(ledger.snapshots.seed.state.world.season, 'winter', 'rslLoadBaseSnapshot must deep-clone');

  rslApplyDeltaAndCommit(ledger, {
    unitIndex: 1,
    unitId: 'ch_01',
    unitText: 'Chapter 1 text.',
    detPatch: { events: ['arrived'], ch1Flag: true },
    unitIdFn
  });
  rslApplyDeltaAndCommit(ledger, {
    unitIndex: 2,
    unitId: 'ch_02',
    unitText: 'Chapter 2 original text.',
    detPatch: { events: ['old_ch2_event'], ch2Old: true },
    unitIdFn
  });
  rslApplyDeltaAndCommit(ledger, {
    unitIndex: 3,
    unitId: 'ch_03',
    unitText: 'Chapter 3 text.',
    detPatch: { events: ['ch3_event'], ch3Flag: true },
    unitIdFn
  });

  assert.equal(ledger.staleAfter, null);
  assert.equal(ledger.cursor, 'ch_03');
  const oldCh2Hash = ledger.snapshots.ch_02.unitHash;

  // Rewrite Unit 2: must load Snapshot 1 (never 2 or 3)
  const baseForRewrite2 = rslLoadBaseSnapshot(ledger, 2, unitIdFn);
  assert.equal(baseForRewrite2.ch1Flag, true);
  assert.equal(baseForRewrite2.ch2Old, undefined);
  assert.equal(baseForRewrite2.ch3Flag, undefined);

  const res2 = rslApplyDeltaAndCommit(ledger, {
    unitIndex: 2,
    unitId: 'ch_02',
    unitText: 'Chapter 2 rewritten text.',
    detPatch: { events: ['new_ch2_event'], ch2New: true },
    unitIdFn
  });

  assert.notEqual(res2.unitHash, oldCh2Hash, 'unitHash must reflect rewritten text');
  assert.equal(ledger.state.ch1Flag, true);
  assert.equal(ledger.state.ch2Old, undefined, 'old Unit 2 state must not leak');
  assert.equal(ledger.state.ch3Flag, undefined, 'Unit 3 state must not leak into Unit 2 rewrite');
  assert.equal(ledger.state.ch2New, true);
  assert.equal(ledger.staleAfter, 2, 'staleAfter must be set to 2');
  assert.equal(ledger.snapshots.ch_03.stale, true, 'Snapshot 3 must be marked stale');
  assert.equal(ledger.snapshots.ch_02.stale, false, 'Rewritten Snapshot 2 must not be stale');
});

// RSL0-T3: lockedFacts immutability + fail-closed llmDelta
await runTest('RSL0-T3', 'lockedFacts immutability and fail-closed llmDelta validation', () => {
  const { rslCreateEnvelope, rslApplyDeltaAndCommit } = requireCore();
  const ledger = rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });
  ledger.enabled = true;
  ledger.mode = 'hybrid';
  ledger.lockedFacts.push({
    id: 'lf_01',
    path: 'characterStates.char_01.physical',
    value: 'sprained left wrist (from Ch 2)',
    lockedAt: '2026-12-28T20:00:00Z',
    lockedBy: 'user'
  });

  // Attempt overwrite via detPatch AND llmDelta
  const commit1 = rslApplyDeltaAndCommit(ledger, {
    unitIndex: 1,
    unitId: 'ch_01',
    unitText: 'Chapter 1 with locked conflict.',
    detPatch: { characterStates: { char_01: { physical: 'healed completely' } } },
    llmDelta: {
      update: { 'characterStates.char_01.physical': 'uninjured' },
      delete: ['characterStates.char_01.physical']
    },
    unitIdFn
  });

  assert.equal(
    ledger.state.characterStates.char_01.physical,
    'sprained left wrist (from Ch 2)',
    'locked fact value must be retained'
  );
  assert.ok(
    commit1.warnings.some((w) => w && w.code === 'LOCKED_FACT_CONFLICT' && w.path === 'characterStates.char_01.physical'),
    'conflict warning must be emitted'
  );

  // Fail-closed malformed llmDelta: Stage A detPatch still commits, malformed llmDelta rejected with warning
  const commit2 = rslApplyDeltaAndCommit(ledger, {
    unitIndex: 2,
    unitId: 'ch_02',
    unitText: 'Chapter 2 with malformed llmDelta.',
    detPatch: { wordCount: 1500 },
    llmDelta: { unknownOp: { bad: true } },
    unitIdFn
  });

  assert.equal(ledger.state.wordCount, 1500, 'Stage A detPatch must still commit');
  assert.ok(
    commit2.warnings.some((w) => w && w.code === 'LLM_DELTA_REJECTED'),
    'malformed llmDelta must emit LLM_DELTA_REJECTED warning'
  );
});

// RSL0-T4: Char/item cap enforcement & priority eviction
await runTest('RSL0-T4', 'Char/item cap enforcement and priority eviction', () => {
  const { rslCreateEnvelope, rslApplyDeltaAndCommit, rslBuildDigest } = requireCore();
  const ledger = rslCreateEnvelope({ tool: 'novelWriter', charBudget: 120 });
  ledger.enabled = true;

  rslApplyDeltaAndCommit(ledger, {
    unitIndex: 1,
    unitId: 'ch_01',
    unitText: 'Chapter 1 caps test.',
    detPatch: {
      note: 'x'.repeat(200),
      threads: [
        { id: 't1', label: 'old resolved', resolved: true },
        { id: 't2', label: 'active one', resolved: false },
        { id: 't3', label: 'second resolved', status: 'resolved' },
        { id: 't4', label: 'locked item', resolved: true, locked: true },
        { id: 't5', label: 'active two', resolved: false }
      ]
    },
    caps: { maxItemsPerArray: 3, maxStringChars: 40 },
    unitIdFn
  });

  assert.equal(ledger.state.note.length, 40, 'per-string cap must be enforced');
  assert.equal(ledger.state.threads.length, 3, 'per-array cap must be enforced');
  const keptIds = ledger.state.threads.map((t) => t.id);
  assert.ok(keptIds.includes('t4'), 'locked item must be retained');
  assert.ok(keptIds.includes('t2') && keptIds.includes('t5'), 'active/unresolved items must be retained over resolved');
  assert.ok(!keptIds.includes('t1') && !keptIds.includes('t3'), 'resolved non-locked items must be evicted first');

  const digest = rslBuildDigest(ledger);
  assert.ok(digest.length <= ledger.charBudget, `digest length ${digest.length} exceeded charBudget ${ledger.charBudget}`);
  assert.ok(digest.endsWith(`[ledger truncated at ${ledger.charBudget} chars]`), 'deterministic truncation marker required');
});

// RSL0-T5: Redact-before-truncate straddle check (GMC-2 B1)
await runTest('RSL0-T5', 'Redact-before-truncate straddle check (GMC-2 B1)', () => {
  const { rslCreateEnvelope, rslBuildDigest } = requireCore();
  const budget = 100;
  const ledger = rslCreateEnvelope({ tool: 'novelWriter', charBudget: budget });
  ledger.enabled = true;

  // Build synthetic token and credentialed URL at runtime so source has no literal secret
  const fakeToken = ['xai', 'STRADDLE999888777666555444333'].join('-');
  const fakeUrl = ['https://', 'user', ':', 'PASSSTRADDLE1234', '@example.test/v1'].join('');
  ledger.state = {
    a_pad: 'P'.repeat(45),
    b_tok: fakeToken,
    c_url: fakeUrl
  };

  const digest = rslBuildDigest(ledger);
  assert.ok(digest.length <= budget, 'digest must respect charBudget');
  assert.ok(!digest.includes('STRADDLE'), 'zero partial secret leak allowed across truncation boundary');
  assert.ok(!digest.includes('PASSSTRADDLE'), 'zero partial URL credential leak allowed');
  assert.ok(digest.includes('[REDACTED]'), 'redaction marker must appear before truncation');
});

// RSL0-T6: Story Core 2.0 ext.<tool>.rollingLedger schema & denylist
await runTest('RSL0-T6', 'Story Core 2.0 ext.<tool>.rollingLedger schema and denylist', () => {
  const { rslCreateEnvelope, rslExportExtension } = requireCore();
  assert.ok(fs.existsSync(SCHEMA_PATH), 'schema/story-core-2.0.json missing');
  assert.ok(fs.existsSync(PASS_FIXTURE_PATH), 'Fixture missing: rsl-envelope-pass.json');
  assert.ok(fs.existsSync(REJECT_FIXTURE_PATH), 'Fixture missing: rsl-secret-key-reject.json');

  const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  const passDoc = JSON.parse(fs.readFileSync(PASS_FIXTURE_PATH, 'utf8'));
  const rejectDoc = JSON.parse(fs.readFileSync(REJECT_FIXTURE_PATH, 'utf8'));

  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(schema);

  const passOk = validate(passDoc);
  assert.equal(passOk, true, `rsl-envelope-pass.json failed schema: ${JSON.stringify(validate.errors)}`);

  const rejectOk = validate(rejectDoc);
  assert.equal(rejectOk, false, 'rsl-secret-key-reject.json must be rejected by Story Core 2.0 denylist');

  // Verify rslExportExtension strips secret keys and credentialed URLs so exported ledger passes schema
  const ledger = rslCreateEnvelope({ tool: 'novelWriter', charBudget: 2400 });
  ledger.enabled = true;
  ledger.state = {
    summary: 'clean',
    authToken: 'fixture-placeholder-not-a-secret',
    nested: { apiKey: 'fixture-placeholder', link: ['https://', 'u', ':', 'p', '@example.test/api'].join('') }
  };
  const exported = rslExportExtension(ledger);
  assert.equal(exported.state.authToken, undefined, 'authToken must be stripped on export');
  assert.equal(exported.state.nested.apiKey, undefined, 'apiKey must be stripped on export');
  assert.equal(exported.state.nested.link, undefined, 'credentialed URL must be stripped on export');

  const docCopy = structuredClone(passDoc);
  docCopy.ext.novelWriter.rollingLedger = exported;
  const exportOk = validate(docCopy);
  assert.equal(exportOk, true, `exported ledger failed Story Core 2.0 schema: ${JSON.stringify(validate.errors)}`);
});

const failed = results.filter((r) => !r.ok);
console.log(`RSL Phase 0 core smoke: ${results.length - failed.length} passed, ${failed.length} failed`);
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.id} ${r.name}${r.ok ? '' : ` :: ${r.detail}`}`);
}
if (failed.length > 0) process.exitCode = 1;
