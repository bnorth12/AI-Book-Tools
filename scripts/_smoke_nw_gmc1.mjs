/**
 * #183 GMC-1a storage smoke (PLAN-v3.0 §2/§2a/§2b/§5a, §6 GMC-1 row, Engineering N3 obligations (a)-(c)).
 * Offline: no network, no API key, callAI is stubbed. Red-first: run with
 *   NW_HTML_PATH=<9429e53c NovelWriter.html> node scripts/_smoke_nw_gmc1.mjs   -> GMC rows RED
 *   node scripts/_smoke_nw_gmc1.mjs                                            -> all GREEN
 * Rows tagged [guard] must be GREEN on both; [pin] rows compare against sha256 values captured on 9429e53c.
 *   NW_GMC1_PRINT_PINS=1 prints the current pin values instead of only checking them.
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import crypto from 'crypto';
import { fileURLToPath, pathToFileURL } from 'url';
import { chromium } from 'playwright';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const HTML_PATH = path.resolve(process.env.NW_HTML_PATH || path.join(REPO_ROOT, 'NovelWriter', 'NovelWriter.html'));
const FIX = path.join(REPO_ROOT, 'NovelWriter', 'fixtures');
const PRINT = process.env.NW_GMC1_PRINT_PINS === '1';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const rj = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// Pins captured on 9429e53c (base of this stack). GMC-1a changes no prompt and no export bytes.
const PINS = {
  blankDigest: '6c5fda9e848a8d0f8d3d5d9da006089526fe580bb6fb51212cb7dd9d6c0bf4fb',
  export_v0rich: 'd1bff6d6ae755fb055abcea1bc902ae068f2766834d2263e66f97c5bd4541990',
  export_nws1: 'ee4c9f9062252ae8fffa08bbb5321311dfb7270effd4f14a2f8d296ec7d0d9bf',
  // GMC-2 CoS option 3 re-baseline (was 90006d83... on 9429e53c/ce4917fa). Every changed byte traced to the GMC digest,
  // trait-only authors or A5: /workspace/i183-work/gmc2/rebaseline/side-by-side.log.
  prompts_blank_off: '3c95f937175d6722f8d03e6b6cd0f985f8b0734e28124e536dd176c8499773dd',
  prompts_blank_on: '3c95f937175d6722f8d03e6b6cd0f985f8b0734e28124e536dd176c8499773dd',
  prompts_gmc_off: '0d623fdd1fb551521439f2ab86b8dab85c5eec0af4b77a4e324dc199a91f88b2',
  prompts_gmc_on: '0d623fdd1fb551521439f2ab86b8dab85c5eec0af4b77a4e324dc199a91f88b2',
};

const checks = [];
const check = (id, name, ok, detail) => checks.push({ id, name, ok: !!ok, detail: ok ? '' : String(detail == null ? '' : detail).slice(0, 900) });
const pinCheck = (id, name, key, value) => { if (PRINT) console.log(`PIN ${key} ${value}`); check(id, name, value === PINS[key], `got ${value} want ${PINS[key]}`); };

// ---------------- vm loader (functions/vars pulled out of the HTML) ----------------
const html = fs.readFileSync(HTML_PATH, 'utf8');
function scan(src, from) {
  let depth = 0, mode = null, started = false;
  for (let i = from; i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (mode === 'line') { if (c === '\n') mode = null; continue; }
    if (mode === 'block') { if (c === '*' && n === '/') { mode = null; i++; } continue; }
    if (mode) { if (c === '\\') { i++; continue; } if (c === mode) mode = null; continue; }
    if (c === '/' && n === '/') { mode = 'line'; i++; continue; }
    if (c === '/' && n === '*') { mode = 'block'; i++; continue; }
    if (c === '"' || c === "'" || c === '`') { mode = c; continue; }
    if ('{[('.includes(c)) { depth++; started = true; }
    else if ('}])'.includes(c)) { depth--; if (started && depth === 0) return i; }
    else if (c === ';' && depth === 0 && started) return i - 1;
  }
  throw new Error('unbalanced');
}
function fnSrc(name) {
  const m = new RegExp('(?:^|[^A-Za-z0-9_$.])function\\s+' + name + '\\s*\\(').exec(html);
  if (!m) return null;
  const start = m.index + m[0].indexOf('function');
  return html.slice(start, scan(html, html.indexOf('{', html.indexOf(')', start))) + 1);
}
function varSrc(name) {
  const m = new RegExp('(?:^|\\n)\\s*(?:var|const|let)\\s+' + name + '\\s*=').exec(html);
  if (!m) throw new Error('var not found ' + name);
  const start = m.index + m[0].search(/(var|const|let)/);
  let i = html.indexOf('=', start) + 1; while (/\s/.test(html[i])) i++;
  const end = (html[i] === '{' || html[i] === '[') ? scan(html, i) : html.indexOf(';', i) - 1;
  return html.slice(start, end + 1) + ';';
}
const FNS = ['pickAliased', 'nwHasOwn', 'normalizeCharacterItem', 'nwCollectCharactersFromDom', 'nwApplyS1KeyPassthrough', 'nwS1TypeOk', 'nwWarnWrongType',
  'nwComputeBuiltFrom', 'nwTextHash', 'nwApprovedSceneIds', 'digestText', 'digestCharacter', 'digestCharacters',
  'nwGmcClampField', 'nwCharacterGmcUpdate', 'nwPressurePointUpdate', 'nwSubplotEchoesUpdate', 'nwSubplotMetaRealign'];
const VARS = ['NW_FIELD_ALIASES', 'NW_S1_KEYS', 'NW_S1_KEY_TYPES', 'NW_S1_CHAR_KNOWN'];
function loadApp(nd = {}) {
  const ctx = vm.createContext({ console: { log() {}, error() {}, warn() {} }, JSON, Math, String, Number, Array, Object, Map, Set, Date, RegExp, Symbol });
  ctx.novelData = nd; ctx.__locked = false;
  ctx.nwBatchIsLocked = () => ctx.__locked;
  ctx.document = { getElementById: () => null };
  const code = VARS.map(varSrc);
  FNS.forEach((f) => { const s = fnSrc(f); if (s) code.push(s); });
  vm.runInContext(code.join('\n\n'), ctx, { filename: 'nw-gmc1-extract.js' });
  const get = (n) => vm.runInContext(`typeof ${n} !== 'undefined' ? ${n} : undefined`, ctx);
  const app = { ctx, get };
  [...FNS, ...VARS].forEach((n) => Object.defineProperty(app, n, { get: () => get(n) }));
  app.setDoc = (cards) => { ctx.document = { getElementById: (id) => id === 'characterList' ? { getElementsByClassName: () => cards } : null }; };
  return app;
}
const need = (app, fn) => { if (typeof app[fn] !== 'function') throw new Error(fn + '() not implemented'); return app[fn]; };
// Obligation (c): an id-carrying card() mock (data-char-id, as renderCharacters writes it).
const card = (v) => ({
  getAttribute: (a) => (a === 'data-char-id' && v.id != null ? String(v.id) : null),
  dataset: v.id != null ? { charId: String(v.id) } : {},
  querySelector: (s) => { const k = { '.charName': 'name', '.charBackstory': 'backstory', '.charArc': 'arc' }[s]; return k ? { value: v[k] || '' } : null; },
});
const row = (id, name, fn) => { try { const r = fn(); check(id, name, r === undefined || r === true, r); } catch (e) { check(id, name, false, e && e.message || e); } };

const base = () => ({ numChapters: 3, characters: [
  { id: 'c_e', name: 'Elena', goal: 'heal the land', obstacle: 'cannot stop working it', flaw: 'pride', stakes: 'the farm', backstory: 'b', arc: 'a' },
  { id: 'c_p', name: 'Priya', goal: 'g', backstory: 'b', arc: 'a' }, { id: 'c_m', name: 'Moss', backstory: 'b', arc: 'a' }],
  subplots: ['s1', 's2', 's3'], subplotsMeta: [{ id: 'A', echoes: { part: 'want', mode: 'echoes', characterIds: ['c_e'], note: 'n' } }, { id: 'B' }, { id: 'C' }] });

// ---------------- red-first rows ----------------
row('R-GMCONLY', 'character with only id + goal/obstacle is kept (normalizeCharacterItem)', () => {
  const r = loadApp().normalizeCharacterItem({ id: 'c_1', goal: 'save the land', obstacle: 'cannot stop working it' });
  if (!(r && r.obstacle === 'cannot stop working it' && r.goal === 'save the land')) return 'returned ' + JSON.stringify(r);
  if (loadApp().normalizeCharacterItem({ goal: 'no id' }) !== null) return 'id-less GMC-only item must still drop';
  if (loadApp().normalizeCharacterItem({ id: 'c_2', goal: '' }) !== null) return 'id + empty GMC must still drop';
});
row('R-CARRY', 'pressurePoint in NW_S1_KEYS/KEY_TYPES: book B import does not inherit book A pressurePoint', () => {
  const app = loadApp(); const merged = { title: 'A', pressurePoint: { text: 'A core' } }; const imported = { title: 'B' };
  Object.assign(merged, imported); app.nwApplyS1KeyPassthrough(merged, imported);
  if ('pressurePoint' in merged) return 'pressurePoint carried over';
  if (app.NW_S1_KEY_TYPES.pressurePoint !== 'object') return 'KEY_TYPES.pressurePoint missing';
  if (!app.NW_S1_KEYS.includes('pressurePoint')) return 'NW_S1_KEYS missing pressurePoint';
});
row('R-MIDCARD', 'delete middle card (id-carrying mock): hidden keys stay with their own character', () => {
  const nd = { characters: [{ name: 'Ana', id: 'c_a', goal: 'ga' }, { name: 'Ben', id: 'c_b', goal: 'gb' }, { name: 'Cy', id: 'c_c', goal: 'gc', obstacle: 'oc' }] };
  const app = loadApp(nd); app.setDoc([card({ id: 'c_a', name: 'Ana', backstory: 'x', arc: 'y' }), card({ id: 'c_c', name: 'Cy', backstory: 'x', arc: 'y' })]);
  const out = app.nwCollectCharactersFromDom(); const cy = out.find((c) => c.name === 'Cy');
  if (!(out.length === 2 && cy.id === 'c_c' && cy.goal === 'gc' && cy.obstacle === 'oc')) return `Cy id=${cy && cy.id} goal=${cy && cy.goal}`;
});
row('R-DUPNAME', 'two cards named Ana (id-carrying mock): survivor keeps its own id/goal', () => {
  const nd = { characters: [{ name: 'Ana', id: 'c_1', goal: 'first' }, { name: 'Ana', id: 'c_2', goal: 'second' }] };
  const app = loadApp(nd); app.setDoc([card({ id: 'c_2', name: 'Ana', backstory: 'B2', arc: 'a' })]);
  const out = app.nwCollectCharactersFromDom();
  if (!(out.length === 1 && out[0].id === 'c_2' && out[0].goal === 'second')) return `survivor ${JSON.stringify(out[0])}`;
});
row('R-NEWCARD', 'a new card without id next to id-carrying cards gets no other character\'s keys', () => {
  const nd = { characters: [{ name: 'Ana', id: 'c_a', goal: 'ga' }, { name: 'Ben', id: 'c_b', goal: 'gb' }] };
  const app = loadApp(nd); app.setDoc([card({ id: 'c_b', name: 'Ben', backstory: 'x', arc: 'y' }), card({ name: 'New', backstory: 'n', arc: 'n' })]);
  const out = app.nwCollectCharactersFromDom();
  if (!(out[0].id === 'c_b' && out[0].goal === 'gb' && out[1].id === undefined && out[1].goal === undefined)) return JSON.stringify(out);
});
row('T6', 'aliases want/Want/motivation -> goal, fear/flawOrFear -> flaw, Obstacle, Stakes; canonical wins; alias kept', () => {
  const app = loadApp();
  if (app.pickAliased({ want: 'w', fear: 'f' }, 'goal') !== 'w') return 'want not aliased';
  if (app.pickAliased({ goal: 'g', want: 'w' }, 'goal') !== 'g') return 'goal must win';
  const r = app.normalizeCharacterItem({ name: 'A', Want: ' W ', flawOrFear: 'F', Obstacle: 'O', Stakes: 'S' });
  if (!(r.goal === ' W ' && r.flaw === 'F' && r.obstacle === 'O' && r.stakes === 'S' && r.Want === ' W ')) return JSON.stringify(r);
  const r2 = app.normalizeCharacterItem({ name: 'A', goal: 'g', motivation: 'm' });
  if (r2.goal !== 'g' || r2.motivation !== 'm') return JSON.stringify(r2);
  const r3 = app.normalizeCharacterItem({ name: 'A', WANT: 'x' });
  if ('goal' in r3) return 'non-exact alias matched';
});
row('T8', 'nwCharacterGmcUpdate: clear stores "", set persists, never writes keys absent from the patch', () => {
  const nd = base(); const app = loadApp(nd); const up = need(app, 'nwCharacterGmcUpdate');
  const r = up('c_e', { goal: '' }, 'user', nd); if (!(r && r.ok)) return 'clear refused ' + JSON.stringify(r);
  if (nd.characters[0].goal !== '') return 'stale goal kept';
  up('c_m', { goal: 'x' }, 'user', nd);
  if (nd.characters[2].goal !== 'x') return 'set lost';
  if ('obstacle' in nd.characters[2] || 'stakes' in nd.characters[2] || 'flaw' in nd.characters[2]) return 'stub keys written';
  if (up('c_m', { name: 'zz' }, 'user', nd).ok) return 'non-GMC key accepted';
  if (up('nope', { goal: 'x' }, 'user', nd).reason !== 'missing-character') return 'missing id not reported';
});
row('T9', 'caps: 1023/1024 code points ok, 1025 refused; emoji = 1 code point; update refuses over-cap', () => {
  const app = loadApp(base()); const f = need(app, 'nwGmcClampField');
  if (!(f('x'.repeat(1023)).ok && f('x'.repeat(1024)).ok && !f('x'.repeat(1025)).ok)) return 'boundary';
  if (!f('x'.repeat(1023) + '\u{1F600}').ok || f('x'.repeat(1023) + '\u{1F600}').codePoints !== 1024) return 'emoji at 1024 refused';
  if (f('x'.repeat(1024) + '\u{1F600}').ok) return '1025 accepted';
  if (f('x'.repeat(1025)).value.length !== 1025) return 'value must not be truncated';
  const nd = app.ctx.novelData; const r = app.nwCharacterGmcUpdate('c_e', { stakes: 'y'.repeat(1025) }, 'user', nd);
  if (r.ok || nd.characters[0].stakes !== 'the farm') return 'over-cap write accepted';
  const pp = need(app, 'nwPressurePointUpdate');
  if (pp({ text: 'z'.repeat(1025) }, 'user', nd).ok || 'pressurePoint' in nd) return 'pressurePoint over-cap accepted';
  if (!pp({ text: 't', backstoryRoot: 'r' }, 'user', nd).ok || nd.pressurePoint.text !== 't' || nd.pressurePoint.source !== 'user') return 'pressurePoint set failed';
  const ech = need(app, 'nwSubplotEchoesUpdate');
  if (ech(1, { part: 'flaw', mode: 'complicates', characterIds: ['c_p'], note: 'q'.repeat(1025) }, 'user', nd).ok) return 'echoes note over-cap accepted';
  if (!ech(1, { part: 'flaw', mode: 'complicates', characterIds: ['c_p'], note: 'ok' }, 'user', nd).ok || nd.subplotsMeta[1].echoes.part !== 'flaw' || nd.subplotsMeta[1].id !== 'B') return 'echoes set failed';
  if (ech(1, { part: 'bogus' }, 'user', nd).ok) return 'bad part accepted';
});
row('T-SUBMETA', 'nwSubplotMetaRealign keeps subplotsMeta index-aligned on delete and reorder (echoes travel)', () => {
  const app = loadApp(); const f = need(app, 'nwSubplotMetaRealign');
  const nd = base(); f(nd, { op: 'delete', index: 1 });
  if (JSON.stringify(nd.subplotsMeta.map((m) => m.id)) !== '["A","C"]') return 'delete misaligned';
  const nd2 = base(); f(nd2, { op: 'reorder', order: [2, 0, 1] });
  if (JSON.stringify(nd2.subplotsMeta.map((m) => m.id)) !== '["C","A","B"]' || nd2.subplotsMeta[1].echoes.part !== 'want') return 'reorder misaligned';
  if (f(base(), { op: 'reorder', order: [0, 0, 1] }).ok) return 'duplicate order accepted';
});
row('T23', 'GMC writes refused while nwBatchIsLocked(): {ok:false, reason:"locked"}, data unchanged; allowed after unlock', () => {
  const nd = base(); const app = loadApp(nd); const up = need(app, 'nwCharacterGmcUpdate');
  app.ctx.__locked = true; const before = JSON.stringify(nd);
  const r = up('c_e', { goal: 'changed' }, 'user', nd);
  const r2 = app.nwPressurePointUpdate ? app.nwPressurePointUpdate({ text: 'x' }, 'user', nd) : {};
  const r3 = app.nwSubplotEchoesUpdate ? app.nwSubplotEchoesUpdate(0, { part: 'want' }, 'user', nd) : {};
  if (!(r.ok === false && r.reason === 'locked' && r2.reason === 'locked' && r3.reason === 'locked')) return JSON.stringify([r, r2, r3]);
  if (JSON.stringify(nd) !== before) return 'data changed while locked';
  app.ctx.__locked = false;
  if (!(up('c_e', { goal: 'changed' }, 'user', nd).ok && nd.characters[0].goal === 'changed')) return 'refused after unlock';
});
row('S-KNOWN', 'obstacle/stakes documented in NW_S1_CHAR_KNOWN', () => {
  const k = loadApp().NW_S1_CHAR_KNOWN; if (!(k.includes('obstacle') && k.includes('stakes'))) return JSON.stringify(k);
});

// ---------------- guards (GREEN on base and head) ----------------
row('G-T7', '[guard] goal/obstacle/flaw/stakes are never trimmed on import', () => {
  const r = loadApp().normalizeCharacterItem({ name: 'A', goal: '   ', obstacle: ' o ', flaw: ' \t', stakes: 's\n' });
  if (!(r.goal === '   ' && r.obstacle === ' o ' && r.flaw === ' \t' && r.stakes === 's\n')) return JSON.stringify(r);
});
row('G-T20', '[guard] nwComputeBuiltFrom ignores characters and pressurePoint', () => {
  const app = loadApp(); const f = app.nwComputeBuiltFrom; if (typeof f !== 'function') return 'nwComputeBuiltFrom missing';
  const a = { chapterBlueprints: [{ chapter: 1, role: 'x' }], characters: [{ name: 'A' }] };
  const b = JSON.parse(JSON.stringify(a)); b.characters[0].goal = 'g'; b.characters[0].obstacle = 'o'; b.pressurePoint = { text: 't' };
  app.ctx.novelData = a; const ha = JSON.stringify(f(1, a)); app.ctx.novelData = b; const hb = JSON.stringify(f(1, b));
  if (ha !== hb) return 'builtFrom changed';
});
row('G-INDEX', '[guard] id-less cards still merge by index (legacy books)', () => {
  const nd = { characters: [{ name: 'Ana', goal: 'ga' }, { name: 'Ben', goal: 'gb' }] };
  const app = loadApp(nd); app.setDoc([card({ name: 'Ana', backstory: 'x', arc: 'y' }), card({ name: 'Ben', backstory: 'x', arc: 'y' })]);
  const out = app.nwCollectCharactersFromDom(); if (!(out[0].goal === 'ga' && out[1].goal === 'gb')) return JSON.stringify(out);
});
{
  const chars = rj(path.join(FIX, 'nw-migration', 'v0-characters-rich.json')).input.characters.map((c) => { const { goal, flaw, ...rest } = c; return rest; });
  let v = 'ERR'; try { v = sha(JSON.stringify(loadApp().digestCharacters(chars))); } catch (e) { v = 'ERR ' + e.message; }
  pinCheck('G-BLANK-DIGEST', '[pin] digestCharacters on blank-GMC v0-characters-rich equals 9429e53c', 'blankDigest', v);
}

// ---------------- browser rows: obligations (a) and (b) ----------------
const browser = await chromium.launch();
const pageErrors = [];          // every page's errors, tagged by page
const pageErrorLog = [];        // [{ page, errors }] reset per page (F1)
let pageSeq = 0;
async function openPage() {
  const page = await browser.newPage();
  const mine = { page: ++pageSeq, errors: [] }; pageErrorLog.push(mine);
  page.on('pageerror', (e) => mine.errors.push(String(e && e.message || e) + ' @' + String(e && e.stack || '').split('\n').slice(1, 4).map((l) => l.trim().replace(/file:.*\//, '')).join(' / ')));
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  await page.route('**/*', (route) => (/^https?:/i.test(route.request().url()) ? route.abort('blockedbyclient') : route.continue()));
  await page.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => typeof normalizeImportedSessionData === 'function' && typeof exportSession === 'function' && typeof nwMigrateSession === 'function', null, { timeout: 30000 });
  await page.evaluate(() => {
    window.callAI = async function () { throw new Error('GMC1 smoke: callAI must not run here'); };
    // F1: let applySessionDataToUI's rAF tails (chapter panes read novelData.chapters[i]) finish before novelData is swapped.
    window.__gmcSettle = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))));
    window.confirm = () => true; window.alert = () => {}; window.prompt = () => null;
    const realCOU = URL.createObjectURL;
    window.__gmcExports = [];
    URL.createObjectURL = function (b) { window.__gmcExports.push(b); return realCOU.call(URL, b); };
    HTMLAnchorElement.prototype.click = function () {};
  });
  return page;
}

// bookId is minted (random UUID) on first load when the fixture has none; the pin masks only that.
const pinText = (t, env) => { try { const j = JSON.parse(t); if (!(env.novelData && env.novelData.bookId) && j.novelData && j.novelData.bookId) j.novelData.bookId = '<minted>'; return JSON.stringify(j); } catch (_) { return t; } };
// (a) load -> save byte-stability through the real import and export path, minus exportedAt, no generate step.
async function roundTrip(page, env) {
  return page.evaluate(async (envIn) => {
    const load = async (e) => {
      nwSetOpaqueRng(nwSeededRng(0x183a0001));
      const n = normalizeImportedSessionData(JSON.parse(JSON.stringify(e)));
      novelData = nwMigrateSession(n.novelData);
      applySessionDataToUI();
      await window.__gmcSettle();
      window.__gmcExports.length = 0;
      exportSession();
      const t = await window.__gmcExports[window.__gmcExports.length - 1].text();
      const j = JSON.parse(t); delete j.exportedAt; if (j.nwTiming && typeof j.nwTiming === 'object') delete j.nwTiming.exportedAt; return { text: JSON.stringify(j), env: JSON.parse(t) };
    };
    const one = await load(envIn); const two = await load(one.env);
    return { first: one.text, second: two.text };
  }, env);
}
{
  const page = await openPage();
  const v0 = rj(path.join(FIX, 'nw-migration', 'v0-characters-rich.json')).input;
  const s1 = rj(path.join(FIX, 'nw-s1', 'session.json'));
  for (const [key, label, env] of [['export_v0rich', 'v0-characters-rich', { schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: v0 }], ['export_nws1', 'nw-s1/session.json', s1]]) {
    let r; try { r = await roundTrip(page, env); } catch (e) { r = { first: 'ERR ' + e.message, second: '' }; }
    check('OBL-A:' + label, `(a) load -> save -> load -> save is byte-stable (minus exportedAt and nwTiming.exportedAt): ${label}`, r.first === r.second, `first ${sha(r.first).slice(0, 12)} second ${sha(r.second).slice(0, 12)}`);
    pinCheck('OBL-A-PIN:' + label, `(a) [pin] export bytes (minus exportedAt and nwTiming.exportedAt) equal 9429e53c: ${label}`, key, sha(pinText(r.first, env)));
    if (label === 'v0-characters-rich') {
      const out = JSON.parse(r.first).novelData.characters || [];
      check('OBL-A:v0-gmc-kept', '(a) goal/flaw survive load -> save unchanged, no stub obstacle/stakes', out[0] && out[0].goal === 'name it' && out[0].flaw === 'hesitates' && !out.some((c) => 'obstacle' in c || 'stakes' in c), JSON.stringify(out).slice(0, 400));
    }
  }
  // Real DOM: renderCharacters writes data-char-id; deleting the middle card keeps each character's own hidden keys.
  const dom = await page.evaluate(async () => {
    await window.__gmcSettle();
    Object.keys(novelData).forEach((k) => { if (k !== 'authors') delete novelData[k]; });
    novelData.characters = [{ id: 'c_a', name: 'Ana', backstory: 'b', arc: 'a', goal: 'ga' }, { id: 'c_b', name: 'Ben', backstory: 'b', arc: 'a', goal: 'gb' }, { id: 'c_c', name: 'Cy', backstory: 'b', arc: 'a', goal: 'gc', stakes: ' sc ' }];
    renderCharacters();
    const cards = document.querySelectorAll('#characterList .character');
    const ids = Array.from(cards).map((c) => c.getAttribute('data-char-id'));
    cards[1].remove();
    const out = nwCollectCharactersFromDom();
    return { ids, out: out.map((c) => ({ id: c.id, name: c.name, goal: c.goal, stakes: c.stakes })) };
  });
  check('R-DOM-E2E', 'real Tab 2 DOM: cards carry data-char-id; deleting the middle card keeps Cy\'s own id/goal/stakes', JSON.stringify(dom.ids) === '["c_a","c_b","c_c"]' && dom.out.length === 2 && dom.out[1].id === 'c_c' && dom.out[1].goal === 'gc' && dom.out[1].stakes === ' sc ', JSON.stringify(dom));
  await page.close();
}

// B1 (#183 review): mixed id / id-less cards through the real Tab 2 producers, then save and delete-middle.
async function mixedIdFlow() {
  const page = await openPage();
  const r = await page.evaluate(async () => {
    const words = (n, w) => Array.from({ length: n }, (_, i) => w + i).join(' ');
    window.alert = () => {};
    window.callAI = async function (messages) {
      const u = String((messages && messages[1] && messages[1].content) || '');
      if (/Enrich \(densify\)/.test(u)) {
        return { characters: novelData.characters.map((c) => ({ name: c.name, backstory: words(260, 'eb'), arc: words(210, 'ea') })) };
      }
      return { characters: [{ name: 'Dee', backstory: words(220, 'db'), arc: words(160, 'da') }] };
    };
    await window.__gmcSettle();
    nwSetOpaqueRng(nwSeededRng(0x183f0001));
    Object.keys(novelData).forEach((k) => { if (k !== 'authors') delete novelData[k]; });
    const n = normalizeImportedSessionData({ schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: { title: 'Mixed', genre: 'Fantasy', numChapters: 3, characters: [
      { id: 'c_a', name: 'Ana', backstory: 'ba', arc: 'aa', goal: 'ga', role: 'lead' },
      { id: 'c_b', name: 'Ben', backstory: 'bb', arc: 'ab', flaw: 'fb' },
      { id: 'c_c', name: 'Cy', backstory: 'bc', arc: 'ac', obstacle: 'oc', stakes: ' sc ' }] } });
    Object.assign(novelData, nwMigrateSession(n.novelData)); novelData.kbEnabled = false;
    applySessionDataToUI();
    await window.__gmcSettle();
    const log = [];
    try { addCharacter(); } catch (e) { log.push('add:' + e.message); }
    const cardsAfterAdd = Array.from(document.querySelectorAll('#characterList .character'));
    log.push('addId=' + (cardsAfterAdd[3] && cardsAfterAdd[3].getAttribute('data-char-id')));
    try { await suggestCharacters(); } catch (e) { log.push('suggest:' + String(e.message).slice(0, 60)); }
    const deeIdx = novelData.characters.findIndex((c) => c && c.name === 'Dee');
    const dee = novelData.characters[deeIdx];
    const upd = dee && dee.id && typeof nwCharacterGmcUpdate === 'function' ? nwCharacterGmcUpdate(dee.id, { goal: 'gd' }, 'test') : null;
    if (!upd || !upd.ok) { if (dee) dee.goal = 'gd'; log.push('gmcUpdate=' + JSON.stringify(upd)); }
    try { await enrichCharacters(); } catch (e) { log.push('enrich:' + String(e.message).slice(0, 60)); }
    collectData();
    const ex = []; const c0 = URL.createObjectURL; URL.createObjectURL = function (x) { ex.push(x); return c0.call(URL, x); };
    const clk = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () {};
    try { exportSession(); } finally { URL.createObjectURL = c0; HTMLAnchorElement.prototype.click = clk; }
    const saved = ex[0] ? JSON.parse(await ex[0].text()).novelData.characters : null;
    const cards = Array.from(document.querySelectorAll('#characterList .character'));
    const ben = cards.find((c) => c.querySelector('.charName').value === 'Ben');
    if (ben) ben.remove();
    collectData();
    const pick = (a) => (a || []).map((c) => ({ id: c.id, name: c.name, goal: c.goal, flaw: c.flaw, obstacle: c.obstacle, stakes: c.stakes, role: c.role }));
    await window.__gmcSettle();
    return { log, saved: pick(saved), after: pick(novelData.characters) };
  });
  await page.close();
  return r;
}

// Legacy card without data-char-id: position match only when the name also matches; never an empty record.
async function legacyPosFlow() {
  const page = await openPage();
  const r = await page.evaluate(async () => {
    await window.__gmcSettle();
    Object.keys(novelData).forEach((k) => { if (k !== 'authors') delete novelData[k]; });
    novelData.characters = [{ id: 'c_a', name: 'Ana', backstory: 'b', arc: 'a', goal: 'ga' }, { id: 'c_b', name: 'Ben', backstory: 'b', arc: 'a', flaw: 'fb' }, { id: 'c_c', name: 'Cy', backstory: 'b', arc: 'a', stakes: 'sc' }];
    renderCharacters();
    const cards = document.querySelectorAll('#characterList .character');
    cards[1].removeAttribute('data-char-id');               // legacy card, same name at same position
    cards[2].removeAttribute('data-char-id');               // legacy card, renamed
    cards[2].querySelector('.charName').value = 'Zed';
    const out = nwCollectCharactersFromDom();
    return out.map((c) => ({ id: c.id, name: c.name, goal: c.goal, flaw: c.flaw, stakes: c.stakes }));
  });
  await page.close();
  return r;
}

// (b) prompt capture with a stubbed callAI, scorer OFF and ON; blank and GMC-filled fixtures.
async function capturePrompts(books, scorer) {
  const page = await openPage();
  const out = await page.evaluate(async ({ books, scorer }) => {
    const calls = [];
    window.callAI = async function (messages, tab, opts) {
      calls.push({ op: opts && opts.operationName || '', tab: tab || '', messages: JSON.parse(JSON.stringify(messages || [])) });
      throw new Error('GMC1 stub: no model');
    };
    const apply = (nd) => {
      nwSetOpaqueRng(nwSeededRng(0x183b0001));
      Object.keys(novelData).forEach((k) => { if (k !== 'authors') delete novelData[k]; });
      const n = normalizeImportedSessionData({ schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: JSON.parse(JSON.stringify(nd)) });
      Object.assign(novelData, nwMigrateSession(n.novelData)); novelData.kbEnabled = false;
      applySessionDataToUI();
    };
    // F1: the step is awaited to completion, then two animation frames + a macrotask drain its rAF/timer tails
    // before the next apply() swaps novelData.
    const settle = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))));
    const steps = [];
    const run = async (book, name, fn) => { apply(book.nd); const before = calls.length; let err = ''; try { await fn(); } catch (e) { err = String(e && e.message || e).slice(0, 80); } await settle(); steps.push({ book: book.id, name, n: calls.length - before, err }); };
    for (const book of books) {
      // producers (Tab 2 / Tab 3) and consumers (outline, chapter, scorer)
      await run(book, 'suggestCharacters', () => suggestCharacters());
      await run(book, 'enrichCharacters', () => enrichCharacters());
      await run(book, 'suggestSubplots', () => suggestSubplots());
      await run(book, 'enrichSubplots', () => enrichSubplots());
      await run(book, 'generateChapterOutline(1)', () => generateChapterOutline(1));
      // Test-only: open the fail-closed stage gate so the chapter (consumer) prompt is reached; same stub on base and head.
      const realGate = window.scoreGenerateChapterGate;
      window.scoreGenerateChapterGate = function () { return { passed: true, chapter: 1, failures: [], shown: [], more: 0, beat: { failures: [] }, message: '' }; };
      await run(book, 'generateChapter(1)', () => generateChapter(1, {}));
      window.scoreGenerateChapterGate = realGate;
      if (scorer) await run(book, 'nwScoreGeneratedChapter(1)', () => nwScoreGeneratedChapter(1, {}));
    }
    return { calls, steps };
  }, { books, scorer });
  await page.close();
  return out;
}
{
  const v0 = rj(path.join(FIX, 'nw-migration', 'v0-characters-rich.json')).input;
  const richRaw = rj(path.join(FIX, 'rich-scifi-v1', 'novelData.seed.json')); const rich = richRaw.novelData || richRaw;
  const strip = (nd) => { const x = JSON.parse(JSON.stringify(nd)); x.characters = x.characters.map((c) => { const { goal, flaw, ...rest } = c; return rest; }); return x; };
  const fill = (nd, p) => { const x = JSON.parse(JSON.stringify(nd)); x.characters = x.characters.map((c, i) => ({ ...c, id: c.id || ('c_' + p + i), goal: 'want ' + i, obstacle: 'obstacle ' + i, flaw: 'flaw ' + i, stakes: 'stakes ' + i }));
    x.pressurePoint = { text: 'core tension', backstoryRoot: 'old wound', protagonistId: x.characters[0].id, source: 'user' };
    if (Array.isArray(x.subplots)) x.subplotsMeta = x.subplots.map((_, i) => (i === 0 ? { echoes: { part: 'obstacle', mode: 'complicates', characterIds: [x.characters[0].id], note: 'echo note' } } : {}));
    return x; };
  const sets = { blank: [{ id: 'v0', nd: strip(v0) }, { id: 'rich', nd: strip(rich) }], gmc: [{ id: 'v0', nd: fill(v0, 'v') }, { id: 'rich', nd: fill(rich, 'r') }] };
  for (const fx of ['blank', 'gmc']) {
    for (const scorer of [false, true]) {
      const tag = `${fx}_${scorer ? 'on' : 'off'}`;
      let r; try { r = await capturePrompts(sets[fx], scorer); } catch (e) { r = { calls: [], steps: [], err: e.message }; }
      const text = JSON.stringify(r.calls);
      if (process.env.NW_GMC1_DUMP_DIR) fs.writeFileSync(path.join(process.env.NW_GMC1_DUMP_DIR, `prompts_${tag}.json`), JSON.stringify(r.calls, null, 1));
      if (process.env.NW_GMC1_DEBUG) console.log(tag, JSON.stringify(r.steps));
      check(`OBL-B-CAP:${tag}`, `(b) prompts captured (${fx}, scorer ${scorer ? 'ON' : 'OFF'}): ${r.calls.length} calls`, r.calls.length >= 6, JSON.stringify(r.steps) + (r.err || ''));
      // GMC-2 option 3: inverted. The GMC digest key `gmc` is present and every value is <=200 code points.
      if (fx === 'gmc') { const vals = (text.match(/\\"gmc\\":\\"((?:[^\\]|\\\\[^"])*?)\\"/g) || []);
        const lens = vals.map((v) => Array.from(JSON.parse('"' + v.replace(/^\\"gmc\\":\\"/, '').replace(/\\"$/, '') + '"')).length);
        check(`OBL-B-NOGMC:${tag}`, `(b) GMC-2: prompts carry the gmc digest key, each value <=200 chars (${tag})`, vals.length > 0 && lens.every((l) => l <= 200), `gmc keys=${vals.length} lens=${lens.join(',')}`); }
      pinCheck(`OBL-B-PIN:${tag}`, `(b) [pin] captured prompts byte-identical to 9429e53c (${tag})`, 'prompts_' + tag, sha(text));
    }
  }
}
{
  let m; try { m = await mixedIdFlow(); } catch (e) { m = { log: ['ERR ' + e.message], saved: null, after: [] }; }
  const by = (a, nm) => (a || []).find((c) => c.name === nm) || {};
  const okRec = (a, withBen) => {
    const A = by(a, 'Ana'), B = by(a, 'Ben'), C = by(a, 'Cy'), D = by(a, 'Dee');
    return A.id === 'c_a' && A.goal === 'ga' && A.role === 'lead' && C.id === 'c_c' && C.obstacle === 'oc' && C.stakes === ' sc ' &&
      D.goal === 'gd' && typeof D.id === 'string' && D.id !== '' && !['c_a', 'c_b', 'c_c'].includes(D.id) &&
      !A.flaw && !C.goal && !D.flaw && !D.stakes &&
      (withBen ? (B.id === 'c_b' && B.flaw === 'fb' && !B.goal) : !(a || []).some((c) => c.name === 'Ben')) &&
      new Set((a || []).map((c) => c.id)).size === (a || []).length;
  };
  const ids = (a) => (a || []).map((c) => c.id + ':' + c.name).join(',');
  check('R-MIXED-ID', 'load -> addCharacter -> suggest -> enrich -> collect -> save: no hidden field lost, each record on its own character (id cards + new card)', m.saved && m.saved.length === 4 && okRec(m.saved, true), JSON.stringify(m).slice(0, 700));
  check('R-MIXED-ID-DEL', 'then delete the middle card (Ben) -> collect: Ben gone, Ana/Cy/Dee keep their own ids and hidden fields', m.after.length === 3 && okRec(m.after, false), ids(m.after) + ' ' + JSON.stringify(m.after).slice(0, 500));
  check('R-ADD-ID', 'addCharacter mints a data-char-id on the new card', m.log.some((l) => /^addId=\S+/.test(l) && l !== 'addId=null'), m.log.join(' | '));
  let L; try { L = await legacyPosFlow(); } catch (e) { L = [{ err: e.message }]; }
  check('R-LEGACY-POS', 'id-less card: same name at same position keeps its record; renamed id-less card gets a fresh record (no hidden keys, no empty write)',
    L.length === 3 && L[0].id === 'c_a' && L[0].goal === 'ga' && L[1].id === 'c_b' && L[1].flaw === 'fb' && L[2].name === 'Zed' && L[2].id && L[2].id !== 'c_c' && !L[2].stakes, JSON.stringify(L));
}
{
  // Engineering repro (/workspace/reviews/i183-gmc1a-eng-b1-repro.mjs), as a row.
  const page = await openPage();
  const r = await page.evaluate(async () => {
    await window.__gmcSettle();
    Object.keys(novelData).forEach((k) => { if (k !== 'authors') delete novelData[k]; });
    const n = normalizeImportedSessionData({ schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: { characters: [{ name: 'Ana', backstory: 'b', arc: 'a', goal: 'ga', flaw: 'fa' }, { name: 'Ben', backstory: 'b', arc: 'a', goal: 'gb' }] } });
    Object.assign(novelData, nwMigrateSession(n.novelData)); applySessionDataToUI(); renderCharacters();
    await window.__gmcSettle();
    addCharacter();
    const cards = document.querySelectorAll('#characterList .character');
    cards[cards.length - 1].querySelector('.charName').value = 'Cy';
    novelData.characters[2] = { name: 'Cy', backstory: '', arc: '', goal: 'gc', flaw: 'fc', stakes: 'sc' };
    return nwCollectCharactersFromDom().map((c) => c && ({ id: c.id, name: c.name, goal: c.goal, flaw: c.flaw, stakes: c.stakes }));
  });
  check('R-ENG-B1', 'Engineering repro: Ana/Ben (ids) + addCharacter Cy with goal/flaw/stakes stored at index 2 -> collect keeps gc/fc/sc', r.length === 3 && r[0].goal === 'ga' && r[0].flaw === 'fa' && r[1].goal === 'gb' && r[2].name === 'Cy' && r[2].goal === 'gc' && r[2].flaw === 'fc' && r[2].stakes === 'sc', JSON.stringify(r));
  // delete-middle + rename an id-less card: no field may cross between characters.
  const x = await page.evaluate(async () => {
    await window.__gmcSettle();
    Object.keys(novelData).forEach((k) => { if (k !== 'authors') delete novelData[k]; });
    novelData.characters = [{ id: 'c_a', name: 'Ana', backstory: 'b', arc: 'a', goal: 'ga' }, { id: 'c_b', name: 'Ben', backstory: 'b', arc: 'a', flaw: 'fb' }, { id: 'c_c', name: 'Cy', backstory: 'b', arc: 'a', stakes: 'sc' }, { id: 'c_d', name: 'Dee', backstory: 'b', arc: 'a', obstacle: 'od' }];
    renderCharacters();
    let cards = document.querySelectorAll('#characterList .character');
    cards[1].remove();                                       // delete middle (Ben)
    cards = document.querySelectorAll('#characterList .character');
    cards[1].removeAttribute('data-char-id');                // Cy's card is now id-less, at Ben's old index 1 ...
    cards[1].querySelector('.charName').value = 'Cyrus';     // ... and renamed
    return nwCollectCharactersFromDom().map((c) => ({ id: c.id, name: c.name, goal: c.goal, flaw: c.flaw, stakes: c.stakes, obstacle: c.obstacle }));
  });
  const own = { Ana: ['goal', 'ga'], Dee: ['obstacle', 'od'] };
  const crossed = x.some((c) => ['goal', 'flaw', 'stakes', 'obstacle'].some((k) => c[k] != null && !(own[c.name] && own[c.name][0] === k && own[c.name][1] === c[k])));
  check('R-NO-CROSS', 'delete middle card, rename an id-less card, collect: no hidden field crosses to another character', x.length === 3 && !crossed && x[0].goal === 'ga' && x[2].obstacle === 'od' && x[1].name === 'Cyrus' && !!x[1].id && !['c_a', 'c_b', 'c_d'].includes(x[1].id), JSON.stringify(x));
  // N1: duplicate ids on import.
  const d = await page.evaluate(async () => {
    await window.__gmcSettle();
    Object.keys(novelData).forEach((k) => { if (k !== 'authors') delete novelData[k]; });
    const n = normalizeImportedSessionData({ schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: { characters: [{ id: 'dup', name: 'Ana', backstory: 'b', arc: 'a', goal: 'ga' }, { id: 'dup', name: 'Ben', backstory: 'b', arc: 'a', flaw: 'fb' }] } });
    Object.assign(novelData, nwMigrateSession(n.novelData)); applySessionDataToUI();
    await window.__gmcSettle();
    const ids = novelData.characters.map((c) => c.id);
    collectData();
    await window.__gmcSettle();
    return { ids, out: novelData.characters.map((c) => ({ id: c.id, name: c.name, goal: c.goal, flaw: c.flaw })) };
  });
  check('R-DUP-ID', 'import with duplicate character ids: first keeps it, second gets a fresh id; collect keeps each record on its own character', d.ids.length === 2 && d.ids[0] === 'dup' && !!d.ids[1] && d.ids[1] !== 'dup' && d.out[0].goal === 'ga' && !d.out[0].flaw && d.out[1].flaw === 'fb' && !d.out[1].goal && d.out[1].name === 'Ben', JSON.stringify(d));
  await page.close();
}
{
  // #183 fix2 (Fiction ae95aaee): B1-R densify retry, F-b enrich name-only match, F-a ids at scrape/sync/reset.
  const page = await openPage();
  const loadBook = async (chars, extra) => page.evaluate(async ({ chars, extra }) => {
    await window.__gmcSettle();
    Object.keys(novelData).forEach((k) => { if (k !== 'authors') delete novelData[k]; });
    const n = normalizeImportedSessionData({ schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: Object.assign({ title: 'Fx2', genre: 'Fantasy', numChapters: 3, characters: chars }, extra || {}) });
    Object.assign(novelData, nwMigrateSession(n.novelData)); novelData.kbEnabled = false;
    applySessionDataToUI();
    await window.__gmcSettle();
  }, { chars, extra });
  const pick = 'c => ({ id: c.id, name: c.name, goal: c.goal, flaw: c.flaw, obstacle: c.obstacle, stakes: c.stakes, role: c.role, backstory: String(c.backstory || "").slice(0, 12) })';
  // B1-R: first enrich reply is thin (below floors) so the targeted retry runs; the retry reply is dense.
  await loadBook([{ id: 'c_a', name: 'Ana', backstory: 'ba', arc: 'aa', goal: 'ga', flaw: 'fa', role: 'lead' }, { id: 'c_b', name: 'Ben', backstory: 'bb', arc: 'ab', obstacle: 'ob', stakes: ' sb ' }]);
  const retryFlow = (reverse) => page.evaluate(async ({ pickSrc, reverse }) => {
    const pk = eval(pickSrc);
    const idsBefore = novelData.characters.map((c) => c.id);
    const words = (n, w) => Array.from({ length: n }, (_, i) => w + i).join(' ');
    const ops = [];
    window.callAI = async function (messages, tab, opts) {
      const op = (opts && opts.operationName) || ''; ops.push(op);
      if (op === 'enrichCharactersRetry') { const list = novelData.characters.map((c) => ({ name: c.name, backstory: words(300, 'rb' + c.name), arc: words(240, 'ra'), obligations: ['oath of ' + c.name] })); if (reverse) list.reverse(); return { characters: list }; }
      return { characters: novelData.characters.map((c) => ({ name: c.name, backstory: 'thin ' + c.name, arc: 'thin arc' })) };
    };
    let err = ''; try { await enrichCharacters(); } catch (e) { err = String(e.message).slice(0, 80); }
    await window.__gmcSettle();
    const afterEnrich = novelData.characters.map(pk);
    const cards = Array.from(document.querySelectorAll('#characterList .character'));
    const anaCard = cards.find((c) => c.querySelector('.charName').value === 'Ana');
    if (anaCard) anaCard.querySelector('.charName').value = 'Anna';
    collectData();
    await window.__gmcSettle();
    return { ops, err, idsBefore, afterEnrich, afterRename: novelData.characters.map(pk) };
  }, { pickSrc: pick, reverse });
  const rr = await retryFlow(false);
  const okR = (a, anaName) => { const A = a.find((c) => c.name === anaName) || {}; const B = a.find((c) => c.name === 'Ben') || {};
    return A.id === 'c_a' && A.goal === 'ga' && A.flaw === 'fa' && A.role === 'lead' && !A.obstacle && B.id === 'c_b' && B.obstacle === 'ob' && B.stakes === ' sb ' && !B.goal && /^rbAna0/.test(A.backstory) && /^rbBen0/.test(B.backstory); };
  const sameIds = (r, anaName) => JSON.stringify(r.idsBefore) === '["c_a","c_b"]' && (r.afterEnrich.find((c) => c.name === 'Ana') || {}).id === r.idsBefore[0] && (r.afterEnrich.find((c) => c.name === 'Ben') || {}).id === r.idsBefore[1];
  check('R-RETRY', 'enrich densify retry (forced by a thin first reply) keeps id/goal/flaw/obstacle/stakes/role on each character', rr.ops.includes('enrichCharactersRetry') && sameIds(rr) && okR(rr.afterEnrich, 'Ana'), JSON.stringify(rr).slice(0, 700));
  check('R-RETRY-RENAME', 'after the retry, renaming Ana -> Anna and collecting keeps Ana\'s id and hidden fields', rr.ops.includes('enrichCharactersRetry') && okR(rr.afterRename, 'Anna'), JSON.stringify(rr.afterRename).slice(0, 500));
  await loadBook([{ id: 'c_a', name: 'Ana', backstory: 'ba', arc: 'aa', goal: 'ga', flaw: 'fa', role: 'lead' }, { id: 'c_b', name: 'Ben', backstory: 'bb', arc: 'ab', obstacle: 'ob', stakes: ' sb ' }]);
  const ro = await retryFlow(true);
  check('R-RETRY-ORDER', 'retry reply lists characters in reverse card order: each keeps its own pre-retry id, hidden fields and its own retry text', ro.ops.includes('enrichCharactersRetry') && sameIds(ro) && okR(ro.afterEnrich, 'Ana') && okR(ro.afterRename, 'Anna'), JSON.stringify(ro).slice(0, 700));
  // F-b: an enrich reply with different names must not land on characters by position.
  await loadBook([{ id: 'c_a', name: 'Ana', backstory: 'ba', arc: 'aa', goal: 'ga' }, { id: 'c_b', name: 'Ben', backstory: 'bb', arc: 'ab' }]);
  const nb = await page.evaluate(async (pickSrc) => {
    const pk = eval(pickSrc);
    const words = (n, w) => Array.from({ length: n }, (_, i) => w + i).join(' ');
    window.callAI = async function () { return { characters: [{ name: 'Xavier', backstory: words(300, 'xb'), arc: words(240, 'xa') }, { name: 'Yara', backstory: words(300, 'yb'), arc: words(240, 'ya') }] }; };
    try { await enrichCharacters(); } catch (_) {}
    await window.__gmcSettle();
    return novelData.characters.map(pk);
  }, pick);
  check('R-ENRICH-NOPOS', 'enrich reply naming other characters (Xavier/Yara) is not applied by position: Ana/Ben keep names and text', nb.length === 2 && nb[0].name === 'Ana' && nb[0].backstory === 'ba' && nb[0].goal === 'ga' && nb[1].name === 'Ben' && nb[1].backstory === 'bb', JSON.stringify(nb));
  // F-a: new cards from scrape, count sync and reset carry data-char-id.
  await loadBook([{ id: 'c_a', name: 'Ana', backstory: 'ba', arc: 'aa' }], { storyArc: 'Ana meets Zoe' });
  const fa = await page.evaluate(async () => {
    window.callAI = async function () { return { characters: [{ name: 'Ana' }, { name: 'Zoe' }] }; };
    try { await scrapeBookInfoForCharacters(); } catch (_) {}
    const scrape = Array.from(document.querySelectorAll('#characterList .character')).map((c) => [c.querySelector('.charName').value, c.getAttribute('data-char-id')]);
    const num = document.getElementById('numCharacters'); num.value = String(scrape.length + 2);
    syncCharacterEntries();
    const sync = Array.from(document.querySelectorAll('#characterList .character')).map((c) => c.getAttribute('data-char-id'));
    window.prompt = () => 'offline-dummy';
    let rerr = ''; try { resetState(); } catch (e) { rerr = String(e.message).slice(0, 80); }
    await window.__gmcSettle();
    const reset = Array.from(document.querySelectorAll('#characterList .character')).map((c) => c.getAttribute('data-char-id'));
    return { scrape, sync, reset, rerr };
  });
  const allIds = (a) => a.length > 0 && a.every(Boolean) && new Set(a).size === a.length;
  check('R-SCRAPE-ID', 'scrapeBookInfoForCharacters: the new card (Zoe) carries a data-char-id', fa.scrape.length === 2 && fa.scrape[1][0] === 'Zoe' && !!fa.scrape[1][1] && fa.scrape[1][1] !== 'c_a', JSON.stringify(fa.scrape));
  check('R-SYNC-ID', 'syncCharacterEntries: every card (incl. the 2 added) carries a distinct data-char-id', fa.sync.length === fa.scrape.length + 2 && allIds(fa.sync), JSON.stringify(fa.sync));
  check('R-RESET-ID', 'resetState: the rebuilt blank card carries a data-char-id', !fa.rerr && fa.reset.length === 1 && allIds(fa.reset), JSON.stringify(fa));
  await page.close();
}
{
  // #183 fix2: enrich name matching (fold, token, exact-first, once) and the unmatched message.
  const page = await openPage();
  const runEnrich = (chars, replies) => page.evaluate(async ({ chars, replies }) => {
    await window.__gmcSettle();
    Object.keys(novelData).forEach((k) => { if (k !== 'authors') delete novelData[k]; });
    const n = normalizeImportedSessionData({ schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: { title: 'Names', genre: 'Fantasy', numChapters: 3, characters: chars } });
    Object.assign(novelData, nwMigrateSession(n.novelData)); novelData.kbEnabled = false;
    applySessionDataToUI();
    await window.__gmcSettle();
    window.__lastEnrichUnmatched = undefined;
    const words = (k, w) => Array.from({ length: k }, (_, i) => w + i).join(' ');
    window.callAI = async function () { return { characters: replies.map((r) => ({ name: r.name, backstory: words(300, r.tag), arc: words(240, r.tag + 'a') })) }; };
    let err = ''; try { await enrichCharacters(); } catch (e) { err = String(e.message).slice(0, 60); }
    await window.__gmcSettle();
    return { err, status: String(requestLog.status || ''), unmatched: window.__lastEnrichUnmatched || null,
      chars: novelData.characters.map((c) => ({ id: c.id, name: c.name, goal: c.goal, bs: String(c.backstory || '').slice(0, 8) })),
      domNames: Array.from(document.querySelectorAll('#characterList .charName')).map((e) => e.value) };
  }, { chars, replies });
  const C = (id, name, extra) => Object.assign({ id, name, backstory: 'old ' + id, arc: 'arc ' + id }, extra || {});
  const by = (r, id) => r.chars.find((c) => c.id === id) || {};
  // SKIPMSG
  const sk = await runEnrich([C('c_a', 'Ana'), C('c_b', 'Ben')], [{ name: 'Xavier', tag: 'xx' }, { name: 'Yara', tag: 'yy' }]);
  check('R-ENRICH-SKIPMSG', 'enrich reply entries that match no character are counted and shown: "2 characters not matched, enrich again"', /2 characters not matched, enrich again/.test(sk.status) && sk.unmatched && sk.unmatched.count === 2 && by(sk, 'c_a').bs === 'old c_a', JSON.stringify(sk).slice(0, 500));
  // FOLD: accent dropped, full name and first-name token
  const f1 = await runEnrich([C('c_e', 'Eléna Voss', { goal: 'ge' }), C('c_b', 'Ben')], [{ name: 'Elena Voss', tag: 'ev' }, { name: 'Ben', tag: 'bb' }]);
  const f2 = await runEnrich([C('c_e', 'Eléna Voss', { goal: 'ge' }), C('c_b', 'Ben')], [{ name: 'Elena', tag: 'el' }, { name: 'Ben', tag: 'bb' }]);
  check('R-NAME-FOLD', '"Elena Voss" and "Elena" (accent dropped) both land on the "Eléna Voss" card, with its id and goal', by(f1, 'c_e').bs.startsWith('ev0') && by(f1, 'c_e').goal === 'ge' && by(f1, 'c_b').bs.startsWith('bb0') && by(f2, 'c_e').bs.startsWith('el0') && by(f2, 'c_b').bs.startsWith('bb0') && !(f1.unmatched && f1.unmatched.count) && !(f2.unmatched && f2.unmatched.count), JSON.stringify([f1.chars, f2.chars, f1.unmatched, f2.unmatched]));
  // KEEP: folding is for matching only
  const kp = await runEnrich([C('c_e', 'Eléna Voss'), C('c_b', 'Ben')], [{ name: '  ELENA   voss ', tag: 'kp' }, { name: 'ben', tag: 'bb' }]);
  check('R-NAME-KEEP', 'stored and card names stay exactly as written ("Eléna Voss", "Ben") after a folded match', by(kp, 'c_e').name === 'Eléna Voss' && by(kp, 'c_b').name === 'Ben' && by(kp, 'c_e').bs.startsWith('kp0') && JSON.stringify(kp.domNames) === '["Eléna Voss","Ben"]', JSON.stringify(kp));
  // AMBIG: two cards named Ana
  const am = await runEnrich([C('c_1', 'Ana'), C('c_2', 'Ana'), C('c_b', 'Ben')], [{ name: 'Ana', tag: 'an' }, { name: 'Ben', tag: 'bb' }]);
  check('R-NAME-AMBIG', 'two cards both "Ana": a reply for "Ana" is skipped (neither card changed) and counted in the message; Ben applied', by(am, 'c_1').bs === 'old c_1' && by(am, 'c_2').bs === 'old c_2' && by(am, 'c_b').bs.startsWith('bb0') && am.unmatched && am.unmatched.count >= 1 && /not matched, enrich again/.test(am.status), JSON.stringify(am).slice(0, 500));
  // EXACT1ST: exact folded match beats a token match
  const ex = await runEnrich([C('c_a', 'Ana'), C('c_v', 'Ana Voss')], [{ name: 'Ana', tag: 'ex' }, { name: 'Ana Voss', tag: 'av' }]);
  check('R-NAME-EXACT1ST', 'cards "Ana" and "Ana Voss": the reply "Ana" lands on Ana (exact before token), "Ana Voss" on Ana Voss', by(ex, 'c_a').bs.startsWith('ex0') && by(ex, 'c_v').bs.startsWith('av0') && !(ex.unmatched && ex.unmatched.count), JSON.stringify(ex.chars));
  // ONCE: two replies resolving to the same card
  const on = await runEnrich([C('c_a', 'Ana'), C('c_b', 'Ben')], [{ name: 'Ana', tag: 'f1' }, { name: 'ANA', tag: 's2' }, { name: 'Ben', tag: 'bb' }]);
  check('R-NAME-ONCE', 'two reply entries resolving to Ana: the first is applied, the second skipped and counted (1 not matched)', by(on, 'c_a').bs.startsWith('f10') && by(on, 'c_b').bs.startsWith('bb0') && on.unmatched && on.unmatched.count === 1 && /1 character not matched, enrich again/.test(on.status), JSON.stringify(on).slice(0, 500));
  // #183 fix3 (I1): multi-word replies need an exact folded full name; exact beats token regardless of reply order.
  // Each row runs the first merge (dense reply) and the densify retry (thin exact first reply, then the probe reply).
  const runEnrichR = (chars, replies) => page.evaluate(async ({ chars, replies }) => {
    await window.__gmcSettle();
    Object.keys(novelData).forEach((k) => { if (k !== 'authors') delete novelData[k]; });
    const n = normalizeImportedSessionData({ schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: { title: 'Names', genre: 'Fantasy', numChapters: 3, characters: chars } });
    Object.assign(novelData, nwMigrateSession(n.novelData)); novelData.kbEnabled = false;
    applySessionDataToUI(); await window.__gmcSettle();
    window.__lastEnrichUnmatched = undefined;
    const words = (k, w) => Array.from({ length: k }, (_, i) => w + i).join(' ');
    const ops = [];
    window.callAI = async function (m, t, opts) { const op = (opts && opts.operationName) || ''; ops.push(op);
      if (op === 'enrichCharactersRetry') return { characters: replies.map((r) => ({ name: r.name, backstory: words(300, r.tag), arc: words(240, r.tag + 'a') })) };
      return { characters: chars.map((c) => ({ name: c.name, backstory: 'thin ' + c.id, arc: 'thin arc' })) }; };
    let err = ''; try { await enrichCharacters(); } catch (e) { err = String(e.message).slice(0, 60); }
    await window.__gmcSettle();
    return { err, ops, unmatched: window.__lastEnrichUnmatched || null, chars: novelData.characters.map((c) => ({ id: c.id, name: c.name, goal: c.goal, bs: String(c.backstory || '').slice(0, 8) })) };
  }, { chars, replies });
  const both = async (chars, replies) => ({ first: await runEnrich(chars, replies), retry: await runEnrichR(chars, replies) });
  const cnt = (r) => (r.unmatched && r.unmatched.count) || 0;
  const retried = (r) => r.ops.includes('enrichCharactersRetry');
  const AV = () => [C('c_v', 'Ana Voss', { goal: 'gv' }), C('c_b', 'Ben')];
  {
    const r = await both(AV(), [{ name: 'Ana Smith', tag: 'sm' }, { name: 'Ben', tag: 'bb' }]);
    const ok = (x) => !by(x, 'c_v').bs.startsWith('sm0') && by(x, 'c_v').goal === 'gv' && by(x, 'c_b').bs.startsWith('bb0') && cnt(x) === 1;
    check('R-I1-SMITH', '"Ana Smith" vs [Ana Voss, Ben]: skipped and counted, Ana Voss unchanged (first merge + retry)', ok(r.first) && by(r.first, 'c_v').bs === 'old c_v' && retried(r.retry) && ok(r.retry), JSON.stringify(r).slice(0, 700));
  }
  {
    const r = await both(AV(), [{ name: 'Mara Voss', tag: 'mv' }, { name: 'Ben', tag: 'bb' }]);
    const ok = (x) => !by(x, 'c_v').bs.startsWith('mv0') && by(x, 'c_v').goal === 'gv' && by(x, 'c_b').bs.startsWith('bb0') && cnt(x) === 1;
    check('R-I1-MARA', '"Mara Voss" vs [Ana Voss, Ben]: skipped and counted, Ana Voss unchanged (first merge + retry)', ok(r.first) && by(r.first, 'c_v').bs === 'old c_v' && retried(r.retry) && ok(r.retry), JSON.stringify(r).slice(0, 700));
  }
  {
    const r = await both(AV(), [{ name: 'Ana Voss', tag: 'av' }, { name: 'Ben', tag: 'bb' }]);
    const ok = (x) => by(x, 'c_v').bs.startsWith('av0') && by(x, 'c_v').goal === 'gv' && by(x, 'c_b').bs.startsWith('bb0') && cnt(x) === 0;
    check('R-I1-EXACT2', '"Ana Voss" vs [Ana Voss, Ben]: matches (first merge + retry)', ok(r.first) && retried(r.retry) && ok(r.retry), JSON.stringify(r).slice(0, 700));
  }
  {
    const r = await both([C('c_v', 'Ana Voss'), C('c_w', 'Cy Voss'), C('c_b', 'Ben')], [{ name: 'Voss', tag: 'vo' }, { name: 'Ben', tag: 'bb' }]);
    const ok = (x) => !by(x, 'c_v').bs.startsWith('vo0') && !by(x, 'c_w').bs.startsWith('vo0') && by(x, 'c_b').bs.startsWith('bb0') && cnt(x) === 1;
    check('R-I1-VOSS2', 'lone "Voss" with two Voss cards: skipped and counted (first merge + retry)', ok(r.first) && retried(r.retry) && ok(r.retry), JSON.stringify(r).slice(0, 700));
  }
  {
    const r = await both(AV(), [{ name: 'Voss', tag: 'vo' }, { name: 'Ana Voss', tag: 'av' }, { name: 'Ben', tag: 'bb' }]);
    const ok = (x) => by(x, 'c_v').bs.startsWith('av0') && by(x, 'c_b').bs.startsWith('bb0') && cnt(x) === 1;
    check('R-I1-ORDER', 'replies "Voss" then "Ana Voss": Ana Voss gets the exact reply, "Voss" skipped and counted (first merge + retry)', ok(r.first) && retried(r.retry) && ok(r.retry), JSON.stringify(r).slice(0, 700));
  }
  await page.close();
}
await browser.close();
pageErrorLog.forEach((p) => p.errors.forEach((e) => pageErrors.push('page' + p.page + ': ' + e)));
check('PAGE', 'no page errors (collected per page)', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | '));

const fails = checks.filter((c) => !c.ok);
console.log(`NW GMC-1a smoke (${HTML_PATH})`);
checks.forEach((c) => console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.id} ${c.name}${c.ok ? '' : ' :: ' + c.detail}`));
console.log(`\n${checks.length} checks: ${checks.length - fails.length} pass, ${fails.length} fail`);
process.exit(fails.length ? 1 : 0);
