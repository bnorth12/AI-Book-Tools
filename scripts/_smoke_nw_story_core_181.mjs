// #181 (Story Core 2.0, 0b): legacy 1.x `novelData` fields are typed in story-core-2.0.json.
//   node scripts/_smoke_nw_story_core_181.mjs                 -> all rows must pass
//   node scripts/_smoke_nw_story_core_181.mjs --mutation=R<n> -> weakens the schema in memory; must FAIL
//   node scripts/_smoke_nw_story_core_181.mjs --self-test     -> runs every mutation and expects each to fail
// Offline only: no network, no API key, no browser.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), '..');
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const MUTATIONS = {
  R1: 'drop every typed legacy novelData property (pre-#181 shape)',
  R2: 'untype novelData.title',
  R3: 'untype novelData.chapters',
  R4: 'make novelData.additionalProperties false (drops unknown fields)',
  R5: 'require novelData.title (legacy fields must stay optional)',
  R6: 'untype characters[].name'
};

const arg = process.argv.slice(2);
if (arg.includes('--self-test')) {
  let bad = 0;
  for (const [m, why] of Object.entries(MUTATIONS)) {
    const r = spawnSync(process.execPath, [SELF, `--mutation=${m}`], { encoding: 'utf8', timeout: 120_000 });
    const failed = r.status !== 0;
    console.log(`${failed ? 'PASS' : 'FAIL'} mutation ${m} (${why}) is caught: exit ${r.status}`);
    if (!failed) bad += 1;
  }
  console.log(`self-test: ${Object.keys(MUTATIONS).length - bad}/${Object.keys(MUTATIONS).length} mutations caught`);
  process.exit(bad ? 1 : 0);
}
const mutation = (arg.find((a) => a.startsWith('--mutation=')) || '').split('=')[1]?.toUpperCase();
if (mutation && !MUTATIONS[mutation]) throw new Error(`Unknown mutation: ${mutation}`);

const schema = readJson('schema/story-core-2.0.json');
const legacy = readJson('schema/novel-schema-1.0.json');
const LEGACY_PROPS = legacy.properties.novelData.properties;
const nd = schema.properties.novelData;
if (mutation === 'R1') nd.properties = { story: nd.properties.story };
if (mutation === 'R2' && nd.properties.title) nd.properties.title = {};
if (mutation === 'R3' && nd.properties.chapters) nd.properties.chapters = {};
if (mutation === 'R4') nd.additionalProperties = false;
if (mutation === 'R5') nd.required = [...(nd.required || []), 'title'];
if (mutation === 'R6' && nd.properties.characters?.items?.properties) nd.properties.characters.items.properties.name = {};

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validate = ajv.compile(schema);
const rows = [];
const row = (name, ok, detail = '') => rows.push({ name, ok: Boolean(ok), detail });
const errs = () => JSON.stringify((validate.errors || []).slice(0, 3).map((e) => `${e.instancePath} ${e.message}`));

// 1. Schema equality: every 1.x novelData property is carried over verbatim; `story` kept; still open, still optional.
// requestLog stays untyped on purpose: 1.0 says object, but shipped BookEditor 1.x exports write an
// array (BookEditor/book_data.json). Typing it would reject real exports; open question on #181.
const UNTYPED_ON_PURPOSE = new Set(['requestLog']);
for (const key of UNTYPED_ON_PURPOSE) row(`schema: novelData.${key} left untyped (BookEditor array vs 1.0 object)`, !(key in (nd.properties || {})));
for (const [key, def] of Object.entries(LEGACY_PROPS)) {
  if (UNTYPED_ON_PURPOSE.has(key)) continue;
  row(`schema: novelData.${key} equals 1.x definition`, JSON.stringify(nd.properties?.[key]) === JSON.stringify(def));
}
row('schema: novelData.story still $ref story', nd.properties?.story?.$ref === '#/$defs/story');
row('schema: novelData.additionalProperties stays true', nd.additionalProperties === true);
row('schema: no legacy field is required', !(nd.required || []).some((k) => k in LEGACY_PROPS));

// 2. Red rows: mistyped legacy fields must now be rejected.
const base = readJson('schema/fixtures/story-core-2.0/2.0-minimal.json');
const BAD = [
  ['numeric title', (d) => { d.title = 42; }],
  ['object chapters', (d) => { d.chapters = { 1: 'text' }; }],
  ['string numChapters', (d) => { d.numChapters = '3'; }],
  ['negative chapterLength', (d) => { d.chapterLength = -1; }],
  ['numeric character name', (d) => { d.characters = [{ name: 5 }]; }],
  ['non-string subplot', (d) => { d.subplots = [1]; }],
  ['blueprint chapter 0', (d) => { d.chapterBlueprints = [{ chapter: 0 }]; }],
  ['numeric editedChapters item', (d) => { d.editedChapters = [3]; }]
];
for (const [name, mut] of BAD) {
  const doc = structuredClone(base);
  mut(doc.novelData);
  row(`red: ${name} is rejected`, !validate(doc));
}

// 3. Must-pass: real 1.x exports wrapped as 2.0 validate and round-trip byte-for-byte.
const REAL_1X = [
  'schema/samples/beyond-prepared-shared-schema.json',
  'schema/samples/beyond-prepared-decomposer-multi-agent-2026-04-17.json',
  'BookEditor/book_data.json',
  'BookEditor/bookdecomposer-output.json',
  'BookDecomposer/bookdecomposer-output.json',
  'NovelWriter/fixtures/nw-s1/session.json'
];
for (const file of REAL_1X) {
  const raw = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const v1 = JSON.parse(raw);
  const novelDataText = JSON.stringify(v1.novelData);
  const wrapped = {
    schemaVersion: '2.0', coreVersion: '2.0', sourceTool: v1.sourceTool || 'fixture',
    sourceVersion: v1.sourceVersion || '1.0', exportedAt: '2026-10-31T00:00:00Z', workType: 'nonfiction',
    novelData: JSON.parse(novelDataText)
  };
  const ok = validate(wrapped);
  row(`pass: 1.x export ${file} validates as 2.0 novelData`, ok, ok ? '' : errs());
  const back = JSON.parse(JSON.stringify(wrapped)).novelData;
  row(`pass: 1.x export ${file} novelData round-trips byte-for-byte`, JSON.stringify(back) === novelDataText);
}

// 4. ext.novelWriter + GMC/N1-N4 round-trip fixture: unknown keys survive, legacy typing applies.
const extFile = 'schema/fixtures/story-core-2.0/ext-novelwriter-roundtrip.json';
const extRaw = fs.readFileSync(path.join(ROOT, extFile), 'utf8');
const ext = JSON.parse(extRaw);
row('pass: ext.novelWriter fixture validates', validate(ext), errs());
const extBack = JSON.parse(JSON.stringify(ext));
row('pass: ext.novelWriter fixture round-trips', JSON.stringify(extBack) === JSON.stringify(JSON.parse(extRaw)));
for (const k of ['blueprintCast', 'subplotPressure', 'builtFrom', 'auditedTextHash']) {
  row(`pass: ext.novelWriter.${k} preserved`, JSON.stringify(extBack.ext.novelWriter[k]) === JSON.stringify(ext.ext.novelWriter[k]) && k in extBack.ext.novelWriter);
}
for (const k of ['pressurePoint', 'genreSpec', 'styleProfile']) row(`pass: top-level novelData.${k} preserved`, k in extBack.novelData);
row('pass: GMC character keys (goal/motivation/conflict) preserved', ['goal', 'motivation', 'conflict'].every((k) => k in extBack.novelData.characters[0]));
const extBad = structuredClone(ext);
extBad.novelData.title = 7;
row('red: ext fixture with numeric title is rejected', !validate(extBad));

// 5. Every shipped 2.0 pass fixture still validates (sanity; the contract smoke owns the full list).
for (const f of ['2.0-minimal.json', '2.0-full.json', 'hbf-core-only.json', 'unknown-ext-roundtrip.json', 'token-counts-pass.json', 'credential-url-pass.json']) {
  const doc = readJson(`schema/fixtures/story-core-2.0/${f}`);
  row(`pass: existing fixture ${f} still validates`, validate(doc), errs());
}

let failed = 0;
for (const r of rows) {
  if (!r.ok) failed += 1;
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok || !r.detail ? '' : ` ${r.detail}`}`);
}
console.log(`#181 smoke${mutation ? ` [mutation ${mutation}]` : ''}: ${rows.length - failed}/${rows.length} pass`);
process.exit(failed ? 1 : 0);
