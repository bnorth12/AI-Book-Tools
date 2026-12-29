// Slot B (PR #226 follow-up): C1 xai- key-shape guard must not match prose; C2/C3 Story Core 2.1
// must accept real NovelWriter 2.1 exports (no novelData.story; breakdown null or object).
//   node scripts/_smoke_nw_slotb_guard_schema.mjs
// Offline only: fake keys only, every http(s) request is aborted, callAI stubbed to throw.
// Red-first at nw/i183-gmc2 203356bc: the prose rows, the 1.0 prose import rows and the three
// NovelWriter export fixture rows fail there and pass after the fix.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

for (const k of Object.keys(process.env)) if (/KEY|TOKEN|SECRET|PASS|CREDENTIAL/.test(k) && !k.startsWith('GIT_CONFIG_')) delete process.env[k];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const rows = [];
const row = (name, ok, detail = '') => { rows.push({ name, ok: Boolean(ok) }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + String(detail).slice(0, 500) : ''}`); };

// ---------- C2 / C3: ajv 2020-12 against schema/story-core-2.1.json ----------
{
  const schema = readJson('schema/story-core-2.1.json');
  const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
  const errs = () => JSON.stringify((validate.errors || []).map((e) => e.instancePath + ' ' + e.message + ' ' + JSON.stringify(e.params)));
  const check = (label, file) => {
    const doc = readJson(file);
    const ok = validate(doc);
    row(`ajv: ${label} (${file}) validates against story-core-2.1`, ok, ok ? '' : errs());
    return doc;
  };
  check('hbf-core-only stays valid', 'schema/fixtures/story-core-2.0/hbf-core-only.json');
  const fresh = check('fresh NovelWriter export (no novelData.story)', 'schema/fixtures/story-core-2.1/nw-export-fresh.json');
  const legacy = check('1.0-legacy import re-exported by NovelWriter (no novelData.story)', 'schema/fixtures/story-core-2.1/nw-export-legacy-1.0.json');
  const imp = check('NovelWriter export with improvements (breakdown null and object)', 'schema/fixtures/story-core-2.1/nw-export-improvements-breakdown.json');
  row('fixture: fresh export is 2.1 fiction without novelData.story', fresh.schemaVersion === '2.1' && fresh.workType === 'fiction' && !('story' in fresh.novelData));
  row('fixture: legacy export is 2.1 fiction without novelData.story', legacy.schemaVersion === '2.1' && legacy.workType === 'fiction' && !('story' in legacy.novelData));
  const bd = (imp.novelData.bookImprovementsWithStatus || []).map((r) => r.breakdown);
  row('fixture: improvements export carries breakdown null and breakdown object', bd.some((b) => b === null) && bd.some((b) => b && typeof b === 'object'), JSON.stringify(bd));
  // C3 type coverage: a string breakdown (the originally declared type) must stay valid.
  {
    const doc = structuredClone(imp);
    doc.novelData.bookImprovementsWithStatus[0].breakdown = 'Legacy string breakdown.';
    const ok = validate(doc);
    row('ajv: string breakdown stays valid', ok, ok ? '' : errs());
  }
  // C3 must still reject unrelated types.
  for (const [lbl, v] of [['number', 7], ['array', []], ['boolean', true]]) {
    const doc = structuredClone(imp);
    doc.novelData.bookImprovementsWithStatus[0].breakdown = v;
    row(`ajv: ${lbl} breakdown is still rejected`, !validate(doc));
  }
  // C2: when story IS present it must still be validated against $defs/story.
  {
    const doc = structuredClone(fresh);
    doc.novelData.story = { book: {} };
    row('ajv: a present but malformed novelData.story is still rejected', !validate(doc));
  }
}

// ---------- C1: xai- guard, real exportSession / importSession in headless Chromium ----------
const { chromium } = await import('playwright');
const HTML_PATH = path.resolve(process.env.NW_HTML_PATH || path.join(ROOT, 'NovelWriter', 'NovelWriter.html'));
const browser = await chromium.launch({ headless: true });
const dialogs = [];
async function openPage() {
  const page = await browser.newPage();
  page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
  await page.route('**/*', (route) => (/^https?:/i.test(route.request().url()) ? route.abort('blockedbyclient') : route.continue()));
  await page.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => typeof importSession === 'function' && typeof exportSession === 'function', null, { timeout: 30000 });
  await page.evaluate(() => {
    window.callAI = async function () { throw new Error('slotB smoke: callAI must not run'); };
    window.__x = { last: null };
    const realCOU = URL.createObjectURL;
    URL.createObjectURL = function (b) { window.__x.last = b; return realCOU.call(URL, b); };
    HTMLAnchorElement.prototype.click = function () {};
    window.__nwImport = (text) => new Promise((resolve) => {
      const origLog = console.log, origErr = console.error;
      const done = (r) => { console.log = origLog; console.error = origErr; resolve(r); };
      console.log = function (...a) { origLog.apply(console, a); const m = String(a[0] || '').match(/^Imported session successfully \((.+)\)/); if (m) done({ ok: true, mode: m[1] }); };
      console.error = function (...a) { origErr.apply(console, a); if (String(a[0] || '').startsWith('Failed to import session')) done({ ok: false }); };
      importSession({ target: { files: [new File([text], 'in.json', { type: 'application/json' })], value: 'in.json' } });
      setTimeout(() => done({ ok: false, timeout: true }), 15000);
    });
    window.__nwExport = async () => {
      window.__x.last = null; let threw = null;
      try { exportSession(); } catch (e) { threw = String(e && e.message || e); }
      return { text: window.__x.last ? await window.__x.last.text() : null, threw };
    };
  });
  return page;
}

// Export of a fresh book whose chapter 1 holds text.
async function exportWith(text) {
  const p = await openPage();
  const r = await p.evaluate(async (t) => { novelData.chapters = [t]; novelData.numChapters = 1; return await window.__nwExport(); }, text);
  await p.close();
  return { wrote: !!r.text, rejected: /payload rejected: key-shaped text/.test(r.threw || ''), threw: r.threw };
}
// Import of a file whose chapter 1 holds text.
async function importWith(text, envelope = '1.0') {
  const p = await openPage();
  const d0 = dialogs.length;
  const doc = envelope === '1.0'
    ? { schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: { genre: 'scifi', title: 'SlotB import probe', numChapters: 1, chapters: [text] } }
    : { schemaVersion: '2.1', coreVersion: '2.1', sourceTool: 'NovelWriter', workType: 'fiction', novelData: { genre: 'scifi', title: 'SlotB import probe', numChapters: 1, chapters: [text] } };
  const r = await p.evaluate(async (t) => { const imp = await window.__nwImport(t); return { imp, title: novelData.title }; }, JSON.stringify(doc));
  await p.close();
  const dl = dialogs.slice(d0);
  return { ok: !!r.imp.ok, mode: r.imp.mode, loaded: r.title === 'SlotB import probe', refused: dl.some((m) => /Import refused: the file contains key-shaped text/.test(m)), dialogs: dl };
}
let shapePage = null;
const shapes = async (text) => {
  if (!shapePage) shapePage = await openPage();
  return shapePage.evaluate((s) => ({
    serialized: NW_SERIALIZED_KEY_SHAPE.test(nwFoldForRedaction(s)),
    name: NW_RL_NAME_KEY_SHAPE.test(nwFoldForRedaction(s)),
  }), text);
};

const PROSE = [
  ['P1', 'The xAI-powered drone hovered.'],
  ['P2', 'She asked xAI-assistant'],
  ['P3', 'an xai-endpoint call'],
  ['P4', 'xai-endpoint-v3 call'],
];
for (const [id, s] of PROSE) {
  const e = await exportWith(s);
  row(`C1 red-first ${id} prose export accepted: ${JSON.stringify(s)}`, e.wrote && !e.rejected, JSON.stringify({ wrote: e.wrote, threw: e.threw }));
  const i = await importWith(s, '1.0');
  row(`C1 red-first ${id} 1.0-format file with prose imports: ${JSON.stringify(s)}`, i.ok && i.loaded && !i.refused, JSON.stringify({ ok: i.ok, mode: i.mode, loaded: i.loaded, refused: i.refused }));
  const i21 = await importWith(s, '2.1');
  row(`C1 red-first ${id} 2.1 file with prose imports: ${JSON.stringify(s)}`, i21.ok && i21.loaded && !i21.refused, JSON.stringify({ ok: i21.ok, mode: i21.mode, loaded: i21.loaded, refused: i21.refused }));
  const sh = await shapes(s);
  row(`C1 red-first ${id} prose matches neither NW_SERIALIZED_KEY_SHAPE nor NW_RL_NAME_KEY_SHAPE`, !sh.serialized && !sh.name, JSON.stringify(sh));
}
{
  const s = 'the xAI-2 model';
  const e = await exportWith(s);
  row(`C1 must-pass prose export accepted: ${JSON.stringify(s)}`, e.wrote && !e.rejected, JSON.stringify({ wrote: e.wrote, threw: e.threw }));
  const i = await importWith(s, '1.0');
  row(`C1 must-pass prose 1.0 import accepted: ${JSON.stringify(s)}`, i.ok && i.loaded && !i.refused, JSON.stringify({ ok: i.ok, loaded: i.loaded, refused: i.refused }));
}

// Fake keys (never real). Bodies are synthetic.
const CANARY = 'xAi-Nw181CaNaRy\u200BqT7pZ' + 'k9Wd'; // #181 smoke canary (mixed case + U+200B)
const fw = (s) => [...s].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xFEE0)).join('');
const KEYS = [
  ['fake 32-hex', 'xai-' + 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6'],
  ['fake 20-char, one digit at end', 'xai-' + 'abcdefghijklmnopqrst9'],
  ['fake 20-char, digit right after xai-', 'xai-' + '7abcdefghijklmnopqrst'],
  ['fake 80-char mixed', 'xai-' + 'Q7z9'.repeat(20)],
  ['fake uppercase XAI- prefix', 'XAI-' + 'A1B2C3D4E5F6A7B8C9D0E1F2'],
  ['fake mixed-case body', 'xAi-' + 'AbCdEfGhIjKlMnOpQrS7'],
  ['off-list: prefixed name p+key', 'p' + 'xai-' + 'a1b2c3d4e5f6a7b8c9d0'],
  ['off-list: key glued after letters', 'note' + 'xai-' + 'fakegmc2key0000zz9q7'],
  ['off-list: full-width', fw('xai-' + 'a1b2c3d4e5f6a7b8c9d0')],
  ['off-list: ZWSP inside', 'xai-a1b2\u200Bc3d4e5f6a7b8c9d0e1f2'],
  ['#181 smoke canary', CANARY],
  ['gmc2 smoke fake key', 'xai-fakeKs1iSkey0000GmcTwoQ7z9'],
];
const fold = (s) => String(s || '').replace(/\p{Default_Ignorable_Code_Point}/gu, '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
for (const [lbl, k] of KEYS) {
  const tag = `${lbl} (...${JSON.stringify(k.slice(-4)).slice(1, -1)})`;
  const e = await exportWith('chapter text ' + k);
  row(`C1 guard ${tag}: export rejected, no file`, e.rejected && !e.wrote, JSON.stringify({ wrote: e.wrote, threw: e.threw }));
  const i = await importWith('chapter text ' + k, '1.0');
  row(`C1 guard ${tag}: 1.0 import refused`, !i.ok && !i.loaded && i.refused, JSON.stringify({ ok: i.ok, loaded: i.loaded, refused: i.refused }));
  const i21 = await importWith('chapter text ' + k, '2.1');
  row(`C1 guard ${tag}: 2.1 import refused`, !i21.ok && !i21.loaded && i21.refused, JSON.stringify({ ok: i21.ok, loaded: i21.loaded, refused: i21.refused }));
  const sh = await shapes(k);
  row(`C1 guard ${tag}: matches NW_SERIALIZED_KEY_SHAPE and NW_RL_NAME_KEY_SHAPE`, sh.serialized && sh.name, JSON.stringify(sh));
  // NW_RL_NAME_KEY_SHAPE path: the key used as a requestLog property NAME must be dropped on import and export.
  const p = await openPage();
  const doc = { schemaVersion: '2.1', coreVersion: '2.1', sourceTool: 'NovelWriter', workType: 'fiction', novelData: { genre: 'scifi', title: 'SlotB name probe', numChapters: 1, chapters: ['plain'], requestLog: { lastPrompt: 'p', status: 's', returnedInfo: 'r', [k]: 'name-probe', nest: { ['p' + k]: 'nested' } } } };
  const r = await p.evaluate(async (t) => { const imp = await window.__nwImport(t); const mem = JSON.stringify(requestLog); const ex = await window.__nwExport(); return { imp, mem, out: ex.text, threw: ex.threw }; }, JSON.stringify(doc));
  await p.close();
  const kf = fold(k);
  const present = (s) => fold(s).includes(kf);
  const inMem = present(r.mem), inOut = r.out ? present(r.out) : false;
  row(`C1 name-shape ${tag}: key used as requestLog name not in memory or export`, r.imp.ok && !inMem && !inOut, JSON.stringify({ imp: r.imp, threw: r.threw, inMem, inOut }));
}
if (shapePage) await shapePage.close();
await browser.close();
const failed = rows.filter((r) => !r.ok).length;
console.log(`slotB smoke: ${rows.length - failed}/${rows.length} pass`);
process.exit(failed ? 1 : 0);
