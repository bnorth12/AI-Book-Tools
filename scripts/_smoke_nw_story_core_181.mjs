// #181 (Story Core 2.1): legacy 1.x `novelData` fields are typed in schema/story-core-2.1.json (2.0 stays frozen),
// requestLog is object-or-array with key hygiene, and NovelWriter's REAL importSession/exportSession round-trip it.
//   node scripts/_smoke_nw_story_core_181.mjs                 -> all rows must pass
//   node scripts/_smoke_nw_story_core_181.mjs --mutation=R<n> -> weakens the 2.1 schema in memory; must FAIL
//   node scripts/_smoke_nw_story_core_181.mjs --self-test     -> runs every mutation and expects each to fail
//   NW_181_EXTRA_EXPORTS=a.json:b.json adds real 1.x exports (validated unedited as 2.1 novelData).
// Offline only: no network, no API key; the browser blocks every http(s) request.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

for (const k of ['XAI_API_KEY', 'GROK_API_KEY', 'NW_E2E_LIVE']) delete process.env[k];
const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), '..');
const readJson = (p) => JSON.parse(fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), 'utf8'));
const F21 = 'schema/fixtures/story-core-2.1';
const S20_SHA256 = '0c9b7b9406fcf9ff16a7fe1e3c08ad3fe867d875ac16901cf2fefea89aafe9d9'; // same pin as SC21-00
const MUTATIONS = {
  R1: 'drop every typed legacy novelData property (pre-#181 shape)',
  R2: 'untype novelData.title',
  R3: 'untype novelData.chapters',
  R4: 'make novelData.additionalProperties false (drops unknown fields)',
  R5: 'require novelData.title (legacy fields must stay optional)',
  R6: 'untype characters[].name',
  R7: 'requestLog object-only (rejects shipped BookEditor arrays)',
  R8: 'drop the requestLog entry propertyNames guard',
  R9: 'subplotPressure array-only (rejects six-beat string blueprints)'
};

const arg = process.argv.slice(2);
if (arg.includes('--self-test')) {
  let bad = 0;
  for (const [m, why] of Object.entries(MUTATIONS)) {
    const r = spawnSync(process.execPath, [SELF, `--mutation=${m}`, '--schema-only'], { encoding: 'utf8', timeout: 120_000 });
    const failed = r.status !== 0;
    console.log(`${failed ? 'PASS' : 'FAIL'} mutation ${m} (${why}) is caught: exit ${r.status}`);
    if (!failed) bad += 1;
  }
  console.log(`self-test: ${Object.keys(MUTATIONS).length - bad}/${Object.keys(MUTATIONS).length} mutations caught`);
  process.exit(bad ? 1 : 0);
}
const mutation = (arg.find((a) => a.startsWith('--mutation=')) || '').split('=')[1]?.toUpperCase();
if (mutation && !MUTATIONS[mutation]) throw new Error(`Unknown mutation: ${mutation}`);
const schemaOnly = arg.includes('--schema-only');

const rows = [];
const row = (name, ok, detail = '') => rows.push({ name, ok: Boolean(ok), detail });
const finish = () => {
  let failed = 0;
  for (const r of rows) {
    if (!r.ok) failed += 1;
    console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok || !r.detail ? '' : ` ${String(r.detail).slice(0, 600)}`}`);
  }
  console.log(`#181 smoke${mutation ? ` [mutation ${mutation}]` : ''}: ${rows.length - failed}/${rows.length} pass`);
  process.exit(failed ? 1 : 0);
};

const has21 = fs.existsSync(path.join(ROOT, 'schema/story-core-2.1.json'));
const schema = has21 ? readJson('schema/story-core-2.1.json') : {};
const legacy = readJson('schema/novel-schema-1.0.json');
const LEGACY_PROPS = legacy.properties.novelData.properties;
const nd = (schema.properties || {}).novelData || { properties: {} };
nd.properties = nd.properties || {};
if (mutation === 'R1') nd.properties = { story: nd.properties.story };
if (mutation === 'R2' && nd.properties.title) nd.properties.title = {};
if (mutation === 'R3' && nd.properties.chapters) nd.properties.chapters = {};
if (mutation === 'R4') nd.additionalProperties = false;
if (mutation === 'R5') nd.required = [...(nd.required || []), 'title'];
if (mutation === 'R6' && nd.properties.characters?.items?.properties) nd.properties.characters.items.properties.name = {};
if (mutation === 'R7' && nd.properties.requestLog?.oneOf) nd.properties.requestLog.oneOf = [nd.properties.requestLog.oneOf[0]];
if (mutation === 'R9' && nd.properties.chapterBlueprints?.items?.properties?.subplotPressure) nd.properties.chapterBlueprints.items.properties.subplotPressure = { type: 'array', items: { type: 'string' } };
if (mutation === 'R8' && nd.properties.requestLog?.oneOf) {
  delete nd.properties.requestLog.oneOf[0].propertyNames;
  delete nd.properties.requestLog.oneOf[1].items.propertyNames;
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validate = ajv.compile(schema);
const errs = () => JSON.stringify((validate.errors || []).slice(0, 3).map((e) => `${e.instancePath} ${e.keyword} ${e.message}`));

// 0. 2.0 is frozen: same pin as SC21-00; 2.1 is where #181 lands.
row('frozen: schema/story-core-2.0.json sha256 equals the SC21-00 pin', createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'schema/story-core-2.0.json'))).digest('hex') === S20_SHA256);
row('schema: story-core-2.1.json exists and is titled 2.1', schema.title === 'AI Book Tools Story Core 2.1');

// 1. Schema equality on 2.1: every 1.x novelData property carried over verbatim, except requestLog (object-or-array).
// Documented widening: chapterBlueprints[].subplotPressure is string-or-array (six-beat blueprints write a string,
// e.g. the 10/31 fncheck project.json); everything else in chapterBlueprints is verbatim.
const bpCmp = (def) => { const d = structuredClone(def); if (d?.items?.properties) delete d.items.properties.subplotPressure; return JSON.stringify(d); };
// Slot B (C3): documented widening: bookImprovementsWithStatus[].breakdown is string|null|object (NovelWriter writes
// null for a new improvement and {characters, subplots} after Break Down). Compared as the 1.x string type otherwise.
const SLOT_B_BREAKDOWN = { anyOf: [{ type: 'string' }, { type: 'null' }, { type: 'object' }] };
const biwsCmp = (def) => { const d = structuredClone(def); const b = d?.items?.properties?.breakdown; if (b && JSON.stringify(b) === JSON.stringify(SLOT_B_BREAKDOWN)) d.items.properties.breakdown = { type: 'string' }; return JSON.stringify(d); };
for (const [key, def] of Object.entries(LEGACY_PROPS)) {
  if (key === 'requestLog') continue;
  const got = nd.properties?.[key];
  const same = key === 'chapterBlueprints' ? bpCmp(got) === bpCmp(def) : key === 'bookImprovementsWithStatus' ? biwsCmp(got) === biwsCmp(def) : JSON.stringify(got) === JSON.stringify(def);
  row(`schema: 2.1 novelData.${key} equals 1.x definition${key === 'chapterBlueprints' ? ' (except subplotPressure)' : key === 'bookImprovementsWithStatus' ? ' (except breakdown widened to string|null|object, Slot B C3)' : ''}`, same);
}
const sp = nd.properties?.chapterBlueprints?.items?.properties?.subplotPressure;
row('schema: chapterBlueprints[].subplotPressure is oneOf [string, array of strings]', JSON.stringify(sp?.oneOf) === JSON.stringify([{ type: 'string' }, { type: 'array', items: { type: 'string' } }]));
const rl = nd.properties?.requestLog;
row('schema: 2.1 requestLog is oneOf [object, array]', rl && Array.isArray(rl.oneOf) && rl.oneOf.length === 2 && rl.oneOf[0].type === 'object' && rl.oneOf[1].type === 'array');
row('schema: novelData.story still $ref story', nd.properties?.story?.$ref === '#/$defs/story');
row('schema: novelData.additionalProperties stays true', nd.additionalProperties === true);
row('schema: no legacy field is required', !(nd.required || []).some((k) => k in LEGACY_PROPS));

// 2. Red rows: mistyped legacy fields must be rejected by 2.1.
const base = readJson(`${F21}/ext-novelwriter-roundtrip.json`);
const BAD = [
  ['numeric title', (d) => { d.title = 42; }],
  ['object chapters', (d) => { d.chapters = { 1: 'text' }; }],
  ['string numChapters', (d) => { d.numChapters = '3'; }],
  ['negative chapterLength', (d) => { d.chapterLength = -1; }],
  ['numeric character name', (d) => { d.characters = [{ name: 5 }]; }],
  ['non-string subplot', (d) => { d.subplots = [1]; }],
  ['blueprint chapter 0', (d) => { d.chapterBlueprints = [{ chapter: 0 }]; }],
  ['numeric blueprint subplotPressure', (d) => { d.chapterBlueprints = [{ chapter: 1, subplotPressure: 3 }]; }],
  ['blueprint subplotPressure array of numbers', (d) => { d.chapterBlueprints = [{ chapter: 1, subplotPressure: [3] }]; }],
  ['numeric editedChapters item', (d) => { d.editedChapters = [3]; }],
  ['string requestLog', (d) => { d.requestLog = 'log'; }],
  ['requestLog array of strings', (d) => { d.requestLog = ['x']; }]
];
for (const [name, mut] of BAD) {
  const doc = structuredClone(base);
  mut(doc.novelData);
  row(`red: ${name} is rejected by 2.1`, !validate(doc));
}
// requestLog entry key hygiene, both shapes (schema level; NovelWriter redaction is section 5).
for (const bad of ['authorization', 'Authorization', 'apiKey', 'APIKEY', 'api_key', 'Api-Key', 'headers', 'HEADERS']) {
  const o = readJson(`${F21}/requestlog-object.json`); o.novelData.requestLog[bad] = 'x';
  row(`red: object requestLog with "${bad}" is rejected`, !validate(o));
  const a = readJson(`${F21}/requestlog-array-bookeditor.json`); a.novelData.requestLog[1][bad] = 'x';
  row(`red: array requestLog entry with "${bad}" is rejected`, !validate(a));
}

{
  const doc = structuredClone(base); doc.novelData.chapterBlueprints = [{ chapter: 1, subplotPressure: 'The convoy deadline tightens.' }];
  row('pass: six-beat string subplotPressure validates under 2.1', validate(doc), errs());
}
// 3. Must-pass fixtures and real exports (novelData unedited).
for (const f of ['ext-novelwriter-roundtrip.json', 'requestlog-object.json', 'requestlog-array-bookeditor.json']) {
  row(`pass: fixture ${f} validates as 2.1`, validate(readJson(`${F21}/${f}`)), errs());
}
const REAL_1X = [
  'schema/samples/beyond-prepared-shared-schema.json',
  'schema/samples/beyond-prepared-decomposer-multi-agent-2026-04-17.json',
  'BookEditor/book_data.json',
  'BookEditor/bookdecomposer-output.json',
  'BookDecomposer/bookdecomposer-output.json',
  'NovelWriter/fixtures/nw-s1/session.json',
  ...(process.env.NW_181_EXTRA_EXPORTS || '').split(':').filter(Boolean)
];
// F1: optional rows say SKIP out loud instead of silently shrinking the count.
if (!process.env.NW_181_EXTRA_EXPORTS) console.log('SKIP optional: NW_181_EXTRA_EXPORTS not set; no extra real 1.x exports validated');
for (const f of (process.env.NW_181_EXTRA_EXPORTS || '').split(':').filter(Boolean)) if (!fs.existsSync(f)) console.log(`SKIP optional: NW_181_EXTRA_EXPORTS file missing: ${f}`);
for (const file of REAL_1X) {
  const raw = fs.readFileSync(path.isAbsolute(file) ? file : path.join(ROOT, file), 'utf8');
  const v1 = JSON.parse(raw);
  const novelDataText = JSON.stringify(v1.novelData);
  const wrapped = { schemaVersion: '2.1', coreVersion: '2.1', sourceTool: v1.sourceTool || 'fixture', sourceVersion: v1.sourceVersion || '1.0', exportedAt: '2026-10-31T00:00:00Z', workType: 'nonfiction', novelData: JSON.parse(novelDataText) };
  const label = path.isAbsolute(file) ? `extra:${path.basename(path.dirname(file))}/${path.basename(file)}` : file;
  const ok = validate(wrapped);
  row(`pass: 1.x export ${label} novelData validates unedited under 2.1`, ok, ok ? '' : errs());
  row(`pass: 1.x export ${label} novelData unchanged by validation`, JSON.stringify(wrapped.novelData) === novelDataText);
}
// 4. Every shipped 2.0 pass fixture still validates under 2.1 (SC21-07 owns the full verdict match).
for (const f of ['2.0-minimal.json', '2.0-full.json', 'hbf-core-only.json', 'unknown-ext-roundtrip.json', 'token-counts-pass.json', 'credential-url-pass.json']) {
  row(`pass: 2.0 fixture ${f} still validates under 2.1`, validate(readJson(`schema/fixtures/story-core-2.0/${f}`)), errs());
}
if (schemaOnly || mutation) finish();

// 5. NovelWriter REAL import/export (NovelWriter.html in headless Chromium, callAI stubbed to throw).
const { chromium } = await import('playwright');
const HTML_PATH = path.resolve(process.env.NW_HTML_PATH || path.join(ROOT, 'NovelWriter', 'NovelWriter.html'));
// Dummy canary: mixed case + U+200B inside. Never a real key. Reported by last 4 only.
const CANARY = 'xAi-Nw181CaNaRy\u200BqT7pZ' + 'k9Wd';
const LAST4 = CANARY.slice(-4);
// B2: the detector strips every Default_Ignorable code point (plus bidi/ALM explicitly), before and after NFKD.
const stripDI = (s) => String(s).replace(/\p{Default_Ignorable_Code_Point}/gu, '').replace(/[\u061C\u202A-\u202E\u2066-\u2069]/g, '');
const foldN = (s) => stripDI(stripDI(s).normalize('NFKD').replace(/\p{M}/gu, '')).toLowerCase();
const FORMS = { raw: (s) => s, stripped: stripDI, folded: foldN };
const leaks = (text) => Object.entries(FORMS).filter(([, f]) => f(text).includes(f(CANARY))).map(([n]) => n);

const consoleText = [];
const dialogs = [];
const browser = await chromium.launch({ headless: true });
async function openPage() {
  const page = await browser.newPage();
  page.on('console', (m) => consoleText.push(m.text()));
  page.on('pageerror', (e) => consoleText.push(String(e && e.message || e)));
  page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
  await page.route('**/*', (route) => (/^https?:/i.test(route.request().url()) ? route.abort('blockedbyclient') : route.continue()));
  await page.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => typeof importSession === 'function' && typeof exportSession === 'function', null, { timeout: 30000 });
  await page.evaluate(() => {
    window.callAI = async function () { throw new Error('#181 smoke: callAI must not run'); };
    window.__x = { last: null, notes: [] };
    const realCOU = URL.createObjectURL;
    URL.createObjectURL = function (b) { window.__x.last = b; return realCOU.call(URL, b); };
    HTMLAnchorElement.prototype.click = function () {};
    window.__nwImport = (text) => new Promise((resolve) => {
      const origLog = console.log, origErr = console.error;
      const done = (r) => { console.log = origLog; console.error = origErr; resolve(r); };
      console.log = function (...a) { origLog.apply(console, a); const s = String(a[0] || ''); const m = s.match(/^Imported session successfully \((.+)\)/); if (m) done({ ok: true, mode: m[1] }); };
      console.error = function (...a) { origErr.apply(console, a); if (String(a[0] || '').startsWith('Failed to import session')) done({ ok: false }); };
      const realNotify = typeof nwNotify === 'function' ? nwNotify : null;
      if (realNotify && !window.__wrapped) { window.__wrapped = true; window.nwNotify = nwNotify = function (msg, o) { window.__x.notes.push(String(msg)); return realNotify(msg, o); }; }
      importSession({ target: { files: [new File([text], 'in.json', { type: 'application/json' })], value: 'in.json' } });
      setTimeout(() => done({ ok: false, timeout: true }), 15000);
    });
    window.__nwExport = async () => { window.__x.last = null; exportSession(); return window.__x.last ? await window.__x.last.text() : null; };
  });
  return page;
}
const page = await openPage();
const roundTrip = async (doc) => page.evaluate(async (t) => {
  const imp = await window.__nwImport(t);
  const out = await window.__nwExport();
  return { imp, out, notes: window.__x.notes.slice(), rl: JSON.stringify(typeof requestLog === 'undefined' ? null : requestLog) };
}, JSON.stringify(doc));

// B1 export names 2.1 and validates against it.
{
  const r = await roundTrip(base);
  const env = r.out ? JSON.parse(r.out) : {};
  row('nw: real exportSession names schemaVersion 2.1 and coreVersion 2.1', env.schemaVersion === '2.1' && env.coreVersion === '2.1', `${env.schemaVersion}/${env.coreVersion}`);
  const ok = validate(env);
  row('nw: real exportSession output validates against story-core-2.1.json', ok, ok ? '' : errs());
  // B2: the 2.0 fixture (schemaVersion 2.0) loaded through real importSession as a schema envelope.
  row('nw: a 2.0 export loads through real importSession (strict-schema)', r.imp.ok && r.imp.mode === 'strict-schema', JSON.stringify(r.imp));
  const nd2 = env.novelData || {};
  row('nw: 2.0 import keeps title, characters (GMC keys) and pressurePoint', nd2.title === base.novelData.title && JSON.stringify(nd2.characters?.[0]?.goal) === JSON.stringify(base.novelData.characters[0].goal) && JSON.stringify(nd2.pressurePoint) === JSON.stringify(base.novelData.pressurePoint));
}
// B3: a bad 2.1 field is rejected by the contract and named on screen by the real import.
{
  const bad = structuredClone(base); bad.schemaVersion = '2.1'; bad.coreVersion = '2.1'; bad.novelData.numChapters = 'two';
  row('red: 2.1 contract rejects numChapters "two"', !validate(bad));
  const r = await roundTrip(bad);
  row('nw: real importSession names numChapters in the wrong-type notice', r.notes.some((n) => /wrong type/.test(n) && /numChapters/.test(n)), JSON.stringify(r.notes));
}
// B4/B5: requestLog object and BookEditor-array shapes round-trip through real import/export.
for (const f of ['requestlog-object.json', 'requestlog-array-bookeditor.json']) {
  const doc = readJson(`${F21}/${f}`);
  const r = await roundTrip(doc);
  const env = r.out ? JSON.parse(r.out) : {};
  const shapeOk = Array.isArray(doc.novelData.requestLog) ? Array.isArray(env.novelData?.requestLog) : (env.novelData?.requestLog && !Array.isArray(env.novelData.requestLog));
  row(`nw: ${f} imports via real importSession`, r.imp.ok, JSON.stringify(r.imp));
  row(`nw: ${f} requestLog keeps its shape after real export`, shapeOk);
  const want = Array.isArray(doc.novelData.requestLog) ? doc.novelData.requestLog : Object.fromEntries(Object.entries(doc.novelData.requestLog));
  const got = env.novelData?.requestLog;
  const sub = Array.isArray(want) ? JSON.stringify(got) === JSON.stringify(want) : Object.keys(want).every((k) => JSON.stringify(got?.[k]) === JSON.stringify(want[k]));
  row(`nw: ${f} requestLog entries survive the round trip`, sub, JSON.stringify(got).slice(0, 300));
  for (const k of ['title', 'numChapters', 'chapterLength', 'subplots']) row(`nw: ${f} novelData.${k} survives`, JSON.stringify(env.novelData?.[k]) === JSON.stringify(doc.novelData[k]));
  const ok = validate(env);
  row(`nw: ${f} re-export validates against 2.1`, ok, ok ? '' : errs());
}
// B6 canary (red-first): names AND values, both shapes, under case/NFKD/ZWSP/SHY/WJ/full-width/combining-accent variants.
const NAME_PROBES = ['authorization', 'Author\u200Bization', 'AUTHOR\u00ADIZATION', 'Authori\u2060zation', '\uFF21\uFF50\uFF49\uFF2B\uFF45\uFF59', 'a\u0301pi_key', 'ApI-KeY', 'HEADERS', 'he\u200Baders', 'x-api-key'];
const VALUE_PROBES = [`Bearer ${CANARY}`, `Authorization: Bearer ${CANARY}`, `api_key=${CANARY}`, `\uFF22earer ${CANARY}`, CANARY];
const inject = (entry) => {
  NAME_PROBES.forEach((n, i) => { entry[n] = i % 2 ? CANARY : { value: CANARY }; });
  VALUE_PROBES.forEach((v, i) => { entry[`note${i}`] = v; });
  return entry;
};
const canary = {};
for (const f of ['requestlog-object.json', 'requestlog-array-bookeditor.json']) {
  const doc = readJson(`${F21}/${f}`);
  if (Array.isArray(doc.novelData.requestLog)) inject(doc.novelData.requestLog[0]); else inject(doc.novelData.requestLog);
  const before = consoleText.length;
  const r = await roundTrip(doc);
  const storage = await page.evaluate(() => JSON.stringify(Object.assign({}, localStorage)) + JSON.stringify(Object.assign({}, sessionStorage)));
  const where = { export: leaks(r.out || ''), memory: leaks(r.rl || ''), console: leaks(consoleText.slice(before).join('\n')), storage: leaks(storage) };
  canary[f] = where;
  for (const [w, forms] of Object.entries(where)) row(`canary ...${LAST4}: ${f} not in ${w} (raw/stripped/folded)`, forms.length === 0, forms.join(','));
  const env = r.out ? JSON.parse(r.out) : {};
  const ent = Array.isArray(env.novelData?.requestLog) ? env.novelData.requestLog[0] : env.novelData?.requestLog;
  row(`canary: ${f} keeps ordinary entry fields after redaction`, ent && (ent.prompt || ent.lastPrompt));
}
// B1 (Reviewer NO-GO at c289d1cd): a key used as a requestLog property NAME (top-level, nested, array entry) must be
// dropped on import (memory) and on export.
{
  const o = readJson(`${F21}/requestlog-object.json`);
  o.novelData.requestLog[CANARY] = 'top';
  o.novelData.requestLog.nestHolder = { ['p' + CANARY]: 'nested' };
  const a = readJson(`${F21}/requestlog-array-bookeditor.json`);
  a.novelData.requestLog[0][CANARY] = 'array-entry';
  // Engineering: full-width and ZWSP-split names, both shapes. FW = every ASCII char of the canary in full-width form.
  const FW = [...CANARY].map((ch) => (ch >= '!' && ch <= '~') ? String.fromCharCode(ch.charCodeAt(0) + 0xFEE0) : ch).join('');
  const ZW = CANARY.replace('-', '-\u200B').replace('i', 'i\u200B');
  const of = readJson(`${F21}/requestlog-object.json`); of.novelData.requestLog[FW] = 'fw'; of.novelData.requestLog.nestHolder = { [ZW]: 'zw' };
  const af = readJson(`${F21}/requestlog-array-bookeditor.json`); af.novelData.requestLog[0][FW] = 'fw'; af.novelData.requestLog[0].nest = { [ZW]: 'zw' };
  for (const [label, doc] of [['top-level+nested name (object)', o], ['array-entry name (BookEditor array)', a], ['full-width top + ZWSP nested name (object)', of], ['full-width + ZWSP nested name (array)', af]]) {
    const r = await roundTrip(doc);
    const storage = await page.evaluate(() => JSON.stringify(Object.assign({}, localStorage)) + JSON.stringify(Object.assign({}, sessionStorage)));
    row(`B1 name ...${LAST4}: ${label} not in localStorage/autosave mirror`, leaks(storage).length === 0, leaks(storage).join(','));
    row(`B1 name ...${LAST4}: ${label} imports`, r.imp.ok, JSON.stringify(r.imp));
    row(`B1 name ...${LAST4}: ${label} not in memory after import`, leaks(r.rl || '').length === 0, leaks(r.rl || '').join(','));
    row(`B1 name ...${LAST4}: ${label} not in export`, r.out && leaks(r.out).length === 0, leaks(r.out || '').join(','));
  }
}
// Final fail-closed guard (modeled on M-STAB WP1): whole serialized export / import folded, key shape -> throw.
{
  const EXP = 'xAi-GuArD\u200BexP0rTq' + 'm3Qx';
  const IMP = 'XaI-GuArD\u200BiMp0rTq' + 'r8Lv';
  const fold = FORMS.folded || ((t) => t);
  const e = await page.evaluate((c) => {
    novelData.nwGuardProbe = 'note ' + c;
    window.__x.last = null;
    let threw = false; try { exportSession(); } catch (err) { threw = /payload rejected/.test(String(err && err.message)); }
    const wrote = !!window.__x.last;
    delete novelData.nwGuardProbe;
    return { threw, wrote };
  }, EXP);
  row(`guard export ...${EXP.slice(-4)}: exportSession throws and writes no file`, e.threw && !e.wrote, JSON.stringify(e));
  const doc = structuredClone(base); doc.novelData.nwGuardProbe = 'note ' + IMP;
  const r = await page.evaluate(async (t) => ({ imp: await window.__nwImport(t), nd: JSON.stringify(novelData) }), JSON.stringify(doc));
  row(`guard import ...${IMP.slice(-4)}: importSession fails closed`, !r.imp.ok, JSON.stringify(r.imp));
  row(`guard import ...${IMP.slice(-4)}: probe not applied to memory`, fold(r.nd).indexOf(fold(IMP)) < 0);
  // F4: the user sees a real refusal, not 'imported with minor issues'.
  const d0 = dialogs.length;
  await page.evaluate(async (t) => { await window.__nwImport(t); await new Promise((res) => setTimeout(res, 300)); }, JSON.stringify(doc));
  const msgs = dialogs.slice(d0).join(' | ');
  row(`guard import ...${IMP.slice(-4)}: F4 alert says import refused, nothing loaded (not 'minor issues')`, /refused/i.test(msgs) && /nothing was loaded/i.test(msgs) && !/minor issues/i.test(msgs), msgs);
}
// Fiction: the real 10/31 fncheck project.json (a 1.0 envelope) goes through real importSession unedited; its
// novelData validates against 2.1 with zero import warnings. The whole file is NOT a 2.1 document (see fix note).
{
  const FN = '/workspace/fncheck/2026-10-31/project.json';
  if (fs.existsSync(FN)) {
    const text = fs.readFileSync(FN, 'utf8');
    const r = await page.evaluate(async (t) => { const n0 = window.__x.notes.length; const imp = await window.__nwImport(t); return { imp, notes: window.__x.notes.slice(n0) }; }, text);
    const warn = r.notes.filter((n) => /wrong type|removed|warning|could not|invalid/i.test(n));
    row('fncheck 10/31 project.json imports unedited through real importSession', r.imp.ok, JSON.stringify(r.imp));
    row('fncheck 10/31 project.json import shows zero warnings', warn.length === 0, JSON.stringify(warn));
    const v1 = JSON.parse(text);
    const ok = validate({ schemaVersion: '2.1', coreVersion: '2.1', sourceTool: v1.sourceTool, sourceVersion: v1.sourceVersion, exportedAt: v1.exportedAt, workType: 'fiction', novelData: v1.novelData });
    row('fncheck 10/31 novelData validates against 2.1 unedited', ok, ok ? '' : errs());
    row('fncheck 10/31 whole file is NOT a 2.1 document (1.0 envelope; compatibility path)', !validate(v1));
  } else console.log(`SKIP optional: fncheck 10/31 fixture missing (${FN}); 4 fncheck rows not run`);
}
// B2 (Reviewer NO-GO at c8eca488): bidi isolates/overrides, ALM, U+3164, tag characters and EVERY other
// Default_Ignorable code point must fold away in the name check, the value check and the fail-closed guard.
{
  const B2 = (c) => `xAi-${c}B2bIdI${c}CaNaRyq` + 'h4Ns';
  const B2F = 'xai-b2bidicanaryqh4ns';
  const leakB2 = (t) => foldN(t || '').includes(B2F);
  const NAMED = [['LRI U+2066', '\u2066'], ['RLO U+202E', '\u202E'], ['ALM U+061C', '\u061C'], ['HANGUL FILLER U+3164', '\u3164'], ['TAG U+E0001', '\u{E0001}']];
  for (const [lbl, c] of NAMED) {
    const shapes = lbl.startsWith('LRI') || lbl.startsWith('RLO') || lbl.startsWith('ALM') ? ['object', 'array'] : ['object'];
    for (const shape of shapes) {
      const doc = readJson(`${F21}/${shape === 'object' ? 'requestlog-object.json' : 'requestlog-array-bookeditor.json'}`);
      const ent = shape === 'object' ? doc.novelData.requestLog : doc.novelData.requestLog[0];
      ent[B2(c)] = 'name';
      if (lbl.startsWith('HANGUL') || lbl.startsWith('TAG')) ent.b2note = B2(c);
      const r = await roundTrip(doc);
      row(`B2 ...h4Ns: ${lbl} ${shape}-name imports`, r.imp.ok, JSON.stringify(r.imp));
      row(`B2 ...h4Ns: ${lbl} ${shape}-name not in memory`, !leakB2(r.rl));
      row(`B2 ...h4Ns: ${lbl} ${shape}-name not in export`, r.out && !leakB2(r.out));
    }
  }
  { // value row (RLO inside a value), object shape
    const doc = readJson(`${F21}/requestlog-object.json`); doc.novelData.requestLog.b2value = 'note ' + B2('\u202E');
    const r = await roundTrip(doc);
    row('B2 ...h4Ns: RLO value not in memory', r.imp.ok && !leakB2(r.rl));
    row('B2 ...h4Ns: RLO value not in export', r.out && !leakB2(r.out));
  }
  // guard rows: the serialized guard must throw on export and fail closed on import for LRI/RLO/ALM.
  for (const [lbl, c] of NAMED.slice(0, 3)) {
    const e = await page.evaluate((k) => {
      novelData.nwGuardProbe = 'note ' + k; window.__x.last = null;
      let threw = false; try { exportSession(); } catch (err) { threw = /payload rejected/.test(String(err && err.message)); }
      const wrote = !!window.__x.last; delete novelData.nwGuardProbe; return { threw, wrote };
    }, B2(c));
    row(`B2 guard ...h4Ns: ${lbl} export throws, no file`, e.threw && !e.wrote, JSON.stringify(e));
    const doc = structuredClone(base); doc.novelData.nwGuardProbe = 'note ' + B2(c);
    const r = await page.evaluate(async (t) => ({ imp: await window.__nwImport(t), nd: JSON.stringify(novelData) }), JSON.stringify(doc));
    row(`B2 guard ...h4Ns: ${lbl} import fails closed, probe not in memory`, !r.imp.ok && !leakB2(r.nd), JSON.stringify(r.imp));
  }
  // F6: sk-proj- / sk-ant-api03- style values (dummy canaries, last 4 only) and a ReDoS timing row.
  for (const [lbl, key] of [['sk-proj-', 'sk-proj-' + 'Zq7wB2nVx9LmKp' + 'Pj4c'], ['sk-ant-api03-', 'sk-ant-api03-' + 'Rt5yU8iOp2AsDf' + 'Gh6n']]) {
    const doc = readJson(`${F21}/requestlog-object.json`); doc.novelData.requestLog.f6value = 'note ' + key; doc.novelData.requestLog[key] = 'name';
    const r = await roundTrip(doc);
    const lk = (t) => foldN(t || '').includes(foldN(key));
    row(`F6 ...${key.slice(-4)}: ${lbl} name+value not in memory`, r.imp.ok && !lk(r.rl));
    row(`F6 ...${key.slice(-4)}: ${lbl} name+value not in export`, r.out && !lk(r.out));
  }
  const tms = await page.evaluate(() => { const t0 = performance.now(); const evil = 'sk-' + 'a-'.repeat(50000) + '!'; NW_RL_SECRET_VALUE.test(evil); nwRequestLogNameIsSecret(evil); try { nwAssertNoKeyInSerialized(evil, 'export'); } catch (_) {} return performance.now() - t0; });
  row('F6: sk- regexes linear on a 100k-char hostile input (< 500 ms)', tms < 500, `${Math.round(tms)} ms`);
  // Exhaustive: code point list generated at runtime from the Unicode property (never hand-typed); only the count is logged.
  const DI = [];
  for (let cp = 0; cp <= 0x10FFFF; cp++) { if (cp >= 0xD800 && cp <= 0xDFFF) continue; if (/\p{Default_Ignorable_Code_Point}/u.test(String.fromCodePoint(cp))) DI.push(cp); }
  console.log(`B2 exhaustive: ${DI.length} Default_Ignorable code points generated from the Unicode property`);
  const unit = await page.evaluate((cps) => {
    const k = (c) => `xAi-${c}B2bIdI${c}CaNaRyq` + 'h4Ns';
    let name = 0, value = 0, guard = 0;
    for (const cp of cps) {
      const c = String.fromCodePoint(cp);
      if (nwRequestLogNameIsSecret(k(c))) name++;
      if (NW_RL_SECRET_VALUE.test(nwFoldForRedaction('note ' + k(c)))) value++;
      try { nwAssertNoKeyInSerialized(JSON.stringify({ requestLog: { n: 'note ' + k(c) } }), 'export'); } catch (_) { guard++; }
    }
    return { name, value, guard };
  }, DI);
  row(`B2 exhaustive ...h4Ns: name check drops all ${DI.length}`, unit.name === DI.length, `${unit.name}/${DI.length}`);
  row(`B2 exhaustive ...h4Ns: value check redacts all ${DI.length}`, unit.value === DI.length, `${unit.value}/${DI.length}`);
  row(`B2 exhaustive ...h4Ns: export guard throws on all ${DI.length}`, unit.guard === DI.length, `${unit.guard}/${DI.length}`);
  for (const shape of ['object', 'array']) {
    const doc = readJson(`${F21}/${shape === 'object' ? 'requestlog-object.json' : 'requestlog-array-bookeditor.json'}`);
    const ent = shape === 'object' ? doc.novelData.requestLog : doc.novelData.requestLog[0];
    DI.forEach((cp, i) => { const c = String.fromCodePoint(cp); ent[B2(c)] = 'n'; ent[`b2v${i}`] = 'note ' + B2(c); });
    const r = await roundTrip(doc);
    row(`B2 exhaustive ...h4Ns: ${shape} shape (${DI.length} names + values) imports`, r.imp.ok, JSON.stringify(r.imp));
    row(`B2 exhaustive ...h4Ns: ${shape} shape none in memory`, !leakB2(r.rl));
    row(`B2 exhaustive ...h4Ns: ${shape} shape none in export`, r.out && !leakB2(r.out));
  }
}
await browser.close();
finish();
