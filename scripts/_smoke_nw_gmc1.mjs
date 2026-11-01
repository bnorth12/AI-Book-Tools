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
  prompts_blank_off: '90006d83b41ab78c55433ea453d443f790089f0ab728026cd8073035857206e4',
  prompts_blank_on: '90006d83b41ab78c55433ea453d443f790089f0ab728026cd8073035857206e4',
  prompts_gmc_off: '90006d83b41ab78c55433ea453d443f790089f0ab728026cd8073035857206e4',
  prompts_gmc_on: '90006d83b41ab78c55433ea453d443f790089f0ab728026cd8073035857206e4',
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
const pageErrors = [];
async function openPage() {
  const page = await browser.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  await page.route('**/*', (route) => (/^https?:/i.test(route.request().url()) ? route.abort('blockedbyclient') : route.continue()));
  await page.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => typeof normalizeImportedSessionData === 'function' && typeof exportSession === 'function' && typeof nwMigrateSession === 'function', null, { timeout: 30000 });
  await page.evaluate(() => {
    window.callAI = async function () { throw new Error('GMC1 smoke: callAI must not run here'); };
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
  const dom = await page.evaluate(() => {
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
    const steps = [];
    const run = async (book, name, fn) => { apply(book.nd); const before = calls.length; let err = ''; try { await Promise.race([fn(), new Promise((r) => setTimeout(r, 4000))]); } catch (e) { err = String(e && e.message || e).slice(0, 80); } steps.push({ book: book.id, name, n: calls.length - before, err }); };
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
      if (process.env.NW_GMC1_DEBUG) console.log(tag, JSON.stringify(r.steps));
      check(`OBL-B-CAP:${tag}`, `(b) prompts captured (${fx}, scorer ${scorer ? 'ON' : 'OFF'}): ${r.calls.length} calls`, r.calls.length >= 6, JSON.stringify(r.steps) + (r.err || ''));
      if (fx === 'gmc') check(`OBL-B-NOGMC:${tag}`, `(b) GMC-1a adds no obstacle/stakes/pressurePoint/echoes text to any prompt (${tag})`, !/obstacle \d|stakes \d|core tension|old wound|echo note/.test(text), 'GMC text leaked into a prompt');
      pinCheck(`OBL-B-PIN:${tag}`, `(b) [pin] captured prompts byte-identical to 9429e53c (${tag})`, 'prompts_' + tag, sha(text));
    }
  }
}
await browser.close();
check('PAGE', 'no page errors', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | '));

const fails = checks.filter((c) => !c.ok);
console.log(`NW GMC-1a smoke (${HTML_PATH})`);
checks.forEach((c) => console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.id} ${c.name}${c.ok ? '' : ' :: ' + c.detail}`));
console.log(`\n${checks.length} checks: ${checks.length - fails.length} pass, ${fails.length} fail`);
process.exit(fails.length ? 1 : 0);
