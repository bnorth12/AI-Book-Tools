/**
 * #183 GMC-1b smoke: genreSpec + styleProfile storage, normalizers, NW_S1_KEYS, loader fixes (A8 genre, A13 authorStyle -> V-R4), Tab 1 combos.
 * PLAN-v3.0 §11.7 :347 (GMC-1b), §11.1 A8/A13, §11.2 shapes, §11.3 Tab 1, §11.5, §11.6a, V-R2..V-R4, V-T1..V-T8, :336-341, :358 (M1/N4), :360 (N1-N3).
 * Offline: no network, no API key, callAI is stubbed. Red-first:
 *   NW_HTML_PATH=<95522ff0 NovelWriter.html> node scripts/_smoke_nw_gmc1b.mjs   -> red-first rows RED, [guard] rows GREEN
 *   node scripts/_smoke_nw_gmc1b.mjs                                            -> all GREEN
 * V-R4 imports checkAuthorStyle from scripts/_nw_author_style_check.mjs (moved in-repo from plans/v23-tests); missing = FAIL (fail closed).
 * Prompt pins / export byte pins stay in scripts/_smoke_nw_gmc1.mjs (GMC-1b changes no prompt bytes).
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath, pathToFileURL } from 'url';
import { chromium } from 'playwright';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const HTML_PATH = path.resolve(process.env.NW_HTML_PATH || path.join(REPO_ROOT, 'NovelWriter', 'NovelWriter.html'));
const checks = [];
const check = (id, name, ok, detail) => checks.push({ id, name, ok: !!ok, detail: ok ? '' : String(detail == null ? '' : detail).slice(0, 900) });
const row = (id, name, fn) => { try { const r = fn(); check(id, name, r === undefined || r === true, r); } catch (e) { check(id, name, false, e && e.message || e); } };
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
const PLANNED = ['nwGenreSpecNormalize', 'nwAuthorRefNormalize', 'nwStyleProfileNormalize', 'nwStyleProfileDigest'];
// self-contained extraction (no defaultAuthors, no DOM) like the plan harness
function loadApi() {
  const ctx = vm.createContext({ console: { log() {}, warn() {}, error() {} }, JSON, Math, String, Array, Object, RegExp, novelData: {} });
  const code = []; PLANNED.forEach((f) => { const s = fnSrc(f); if (s) code.push(s); });
  vm.runInContext(code.join('\n\n'), ctx);
  const a = {}; PLANNED.forEach((n) => { a[n] = vm.runInContext(`typeof ${n}!=='undefined'?${n}:undefined`, ctx); }); return a;
}
const need = (a, f) => { if (typeof a[f] !== 'function') throw new Error(f + '() not implemented (PLAN §11.6a)'); return a[f]; };
const legacy = () => ({ title: 'Old', genre: 'scifi', authorStyle: 'ursulakleguin', styleGuide: 'Lyrical, mythic cadence.', characters: [], chapters: [] });
const deepEmpty = (v) => v === '' || v === null || v === false || v === undefined || (Array.isArray(v) ? v.every(deepEmpty)
  : (typeof v === 'object' ? Object.entries(v).every(([k, x]) => k === 'mode' || deepEmpty(x)) : false));
const NEW_KEYS = ['genreSpec', 'content', 'subGenre', 'bisac', 'code', 'label', 'facets', 'contentGenre', 'setting', 'time', 'tone', 'heat', 'age', 'tropes', 'id', 'text',
  'styleProfile', 'voice', 'dictionRegister', 'sentenceRhythm', 'dialogueStyle', 'figurativeDensity', 'pov', 'person', 'tense', 'distance', 'perScene',
  'metrics', 'sentenceLenMean', 'sentenceLenSd', 'dialogueRatio', 'descriptionDensity', 'fkGrade', 'profanity', 'tolerance', 'lexicon', 'banned', 'favored',
  'avoidList', 'doDont', 'do', 'dont', 'samplePassage', 'comparableAuthors', 'traits', 'emulateAuthor', 'mode', 'source', 'confirmedAt'];

// ---------------- static rows ----------------
row('V-R2', 'load no longer coerces a missing genre to "scifi" (A8)', () => { if (/getElementById\('genre'\)\.value\s*=\s*novelData\.genre\s*\|\|\s*'scifi'/.test(html)) return 'genre || scifi still on load'; });
row('V-R3', 'typed author input + datalist exist (A13)', () => { if (!/id="authorStyleText"/.test(html) || !/list="nwAuthorSuggest"/.test(html)) return 'no authorStyleText / nwAuthorSuggest'; });
let checkAuthorStyle = null; let v23err = '';
try { ({ checkAuthorStyle } = await import(pathToFileURL(path.join(SCRIPT_DIR, '_nw_author_style_check.mjs')).href)); } catch (e) { v23err = 'scripts/_nw_author_style_check.mjs not loadable: ' + e.message; }
row('V-R4', 'authorStyle round-trip at all 5 builders (scripts/_nw_author_style_check.mjs)', () => { if (!checkAuthorStyle) return v23err; checkAuthorStyle(html); });
row('M1-BUILDERS', 'all 5 option builders go through nwAuthorOptionValue (v2.6 M1)', () => {
  const n = (html.match(/option\.value\s*=\s*nwAuthorOptionValue\(/g) || []).length; if (n !== 5) return 'sites=' + n;
  if (/option\.value\s*=\s*author\.toLowerCase\(\)/.test(html)) return 'dotted builder left';
});
row('G-NOPROMPT', '[guard] nwStyleProfileDigest / genreSpec / styleProfile are not read by any prompt builder (no GMC-2 consumption)', () => {
  const calls = (html.match(/nwStyleProfileDigest\(/g) || []).length; if (calls > 1) return 'nwStyleProfileDigest called ' + (calls - 1) + 'x';
  if (/\$\{[^}]*(genreSpec|styleProfile)/.test(html)) return 'template literal reads genreSpec/styleProfile';
});

// ---------------- planned API rows (V-T1..V-T8, ported from plans/v23-tests) ----------------
row('V-T1', 'no genre: genreSpec all empty, id null, no "scifi"', () => { const g = need(loadApi(), 'nwGenreSpecNormalize')((() => { const n = legacy(); delete n.genre; return n; })());
  if (!(g && g.content.text === '' && g.content.id === null && g.subGenre.text === '' && g.bisac.length === 0 && g.tropes.length === 0)) return JSON.stringify(g); });
row('V-T2', 'off-list genre kept verbatim, id null', () => { const g = need(loadApi(), 'nwGenreSpecNormalize')({ ...legacy(), genre: 'Solarpunk cozy noir' }); if (!(g.content.text === 'Solarpunk cozy noir' && g.content.id === null)) return JSON.stringify(g.content); });
row('V-T3', 'off-list sub-genre under unknown genre: kept, ids null, no BISAC guessed', () => { const g = need(loadApi(), 'nwGenreSpecNormalize')({ ...legacy(), genreSpec: { content: { text: 'Mythpunk' }, subGenre: { text: 'tidal liturgy' } } });
  if (!(g.content.text === 'Mythpunk' && g.subGenre.text === 'tidal liturgy' && g.content.id === null && g.subGenre.id === null && g.bisac.length === 0)) return JSON.stringify(g); });
row('V-T4', 'legacy "scifi" -> id scifi, text kept', () => { const g = need(loadApi(), 'nwGenreSpecNormalize')(legacy()); if (!(g.content.id === 'scifi' && g.content.text === 'scifi' && g.subGenre.text === '')) return JSON.stringify(g); });
row('V-T5', 'empty guide: profile all empty; digest ""', () => { const a = loadApi(); const p = need(a, 'nwStyleProfileNormalize')({ ...legacy(), styleGuide: '', authorStyle: '' });
  if (!(p && p.pov && p.metrics && p.lexicon && p.doDont && deepEmpty(p))) return JSON.stringify(p);
  if (need(a, 'nwStyleProfileDigest')({ styleGuide: '', styleProfile: p }, 400) !== '') return 'digest not empty'; });
row('V-T6', 'legacy prose styleGuide not parsed into profile', () => { const p = need(loadApi(), 'nwStyleProfileNormalize')(legacy()); if (!(p.voice === '' && p.pov.person === '' && deepEmpty(p))) return JSON.stringify(p); });
row('V-T7', 'typed author kept, id null, mode attribute', () => { const r = need(loadApi(), 'nwAuthorRefNormalize')('  Mara Q. Ellison '); if (!(r.text === 'Mara Q. Ellison' && r.id === null && r.mode === 'attribute')) return JSON.stringify(r); });
row('V-T8', 'normalizers idempotent with off-list values', () => { const a = loadApi(); const G = need(a, 'nwGenreSpecNormalize'), P = need(a, 'nwStyleProfileNormalize');
  const nd = { ...legacy(), genreSpec: { content: { text: 'Mythpunk' }, subGenre: { text: 'x' }, tropes: ['found family'] }, styleProfile: { voice: 'dry', comparableAuthors: [{ text: 'Typed Name' }] } };
  const g1 = G(nd), p1 = P(nd);
  if (!(g1.content.text === 'Mythpunk' && g1.tropes[0] === 'found family' && p1.voice === 'dry' && p1.comparableAuthors[0].text === 'Typed Name')) return 'off-list lost';
  if (JSON.stringify(G({ ...nd, genreSpec: g1 })) !== JSON.stringify(g1)) return 'genreSpec not idempotent';
  if (JSON.stringify(P({ ...nd, styleProfile: p1 })) !== JSON.stringify(p1)) return 'styleProfile not idempotent'; });
row('N4-ID', 'id only on an exact defaultAuthors key; caps 1024/2000 code points', () => { const ctx = vm.createContext({ JSON, Math, String, Array, Object, RegExp });
  vm.runInContext([varSrcSafe('defaultAuthors'), fnSrc('nwAuthorRefNormalize'), fnSrc('nwStyleProfileNormalize')].join('\n'), ctx);
  const A = vm.runInContext('nwAuthorRefNormalize', ctx), P = vm.runInContext('nwStyleProfileNormalize', ctx);
  if (A('ursulakleguin').id !== 'ursulakleguin' || A('UrsulaKLeGuin').id !== null || A('Ursula K. Le Guin').id !== null) return 'id rule';
  const p = P({ styleProfile: { voice: 'v'.repeat(1100), samplePassage: 's'.repeat(2100) } }); if (p.voice.length !== 1024 || p.samplePassage.length !== 2000) return 'caps ' + p.voice.length + '/' + p.samplePassage.length; });
function varSrcSafe(name) { const m = new RegExp('(?:^|\\n)\\s*(?:var|const|let)\\s+' + name + '\\s*=').exec(html); if (!m) return ''; const s = m.index + m[0].search(/(var|const|let)/); const i = html.indexOf('{', s); return html.slice(s, scan(html, i) + 1) + ';'; }

// ---------------- browser rows ----------------
const browser = await chromium.launch();
const pageErrors = [];
const pageErrorLog = [];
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
const page = await openPage();
const ev = (fn, arg) => page.evaluate(fn, arg).catch((e) => ({ __err: e.message }));
// load a book through the real import path, apply it, then collect (what Save writes)
await page.evaluate(() => {
  window.__ld = async (book) => { const n = normalizeImportedSessionData(JSON.parse(JSON.stringify({ novelData: book }))); novelData = nwMigrateSession(n.novelData); applySessionDataToUI(); await window.__gmcSettle(); };
  window.__lc = async (book) => { await window.__ld(book); collectData(); return JSON.parse(JSON.stringify(novelData)); };
});
const bk = (extra) => ({ title: 'T', numChapters: 3, characters: [], ...extra });
const vrow = async (id, name, fn, arg) => { const r = await ev(fn, arg); check(id, name, r === true, r && r.__err ? 'threw: ' + r.__err : JSON.stringify(r)); };

await vrow('V-G1', '[guard] no planned key name trips isSecretField', (keys) => { const hit = keys.filter((k) => isSecretField(k)); return hit.length ? hit : true; }, NEW_KEYS);
await vrow('V-G2', '[guard] digestStyleGuide("") is ""', () => digestStyleGuide('') === '' || 'non-empty');
await vrow('G-NEWBOOK', '[guard] fresh page: genre field reads "scifi" (blank-book prompt bytes unchanged)', () => document.getElementById('genre').value === 'scifi' || document.getElementById('genre').value);
await vrow('R-A8-NOGENRE', 'A8: book without genre loads as "" and saves without inventing "scifi"', async (b) => { const o = await window.__lc(b); const v = document.getElementById('genre').value;
  return (v === '' && (o.genre === '' || o.genre === undefined)) || { field: v, saved: o.genre }; }, bk({}));
await vrow('R-A13-NOAUTHOR', 'A13: book without authorStyle does not inherit the open book\'s author', async (mk) => { await window.__ld({ ...mk, authorStyle: 'nealstephenson' }); const o = await window.__lc(mk); return o.authorStyle === '' || o.authorStyle; }, bk({}));
await vrow('R-FU-IMPORT-DEFAULT', 'follow-up: import without authorStyle defaults to "" in novelData before any collect (no inheritance)', async (mk) => {
  await window.__ld({ ...mk, authorStyle: 'nealstephenson' }); const n = normalizeImportedSessionData({ novelData: { ...mk, title: 'B' } });
  const at = n.novelData.authorStyle; await window.__ld({ ...mk, title: 'B' }); const inMem = novelData.authorStyle, pick = document.getElementById('authorStyle').value;
  return (at === '' && inMem === '' && pick === '') || { at, inMem, pick }; }, bk({}));
await vrow('R-FU-NONSTRING', 'follow-up: non-string authorStyle (number, boolean, array, object, null) -> "" on import, picker (incl. direct load bypassing import), text box and save', async (mk) => {
  const bad = []; const vals = [7, true, ['nealstephenson'], { name: 'nealstephenson' }, null];
  for (const v of vals) {
    const tag = JSON.stringify(v);
    const n = normalizeImportedSessionData(JSON.parse(JSON.stringify({ novelData: { ...mk, authorStyle: v } })));
    if (n.novelData.authorStyle !== '') bad.push(tag + ' import=' + JSON.stringify(n.novelData.authorStyle));
    const o = await window.__lc({ ...mk, authorStyle: v }); if (o.authorStyle !== '') bad.push(tag + ' save=' + JSON.stringify(o.authorStyle));
    novelData.authorStyle = JSON.parse(JSON.stringify(v)); applySessionDataToUI(); await window.__gmcSettle();
    const pick = document.getElementById('authorStyle').value, t = document.getElementById('authorStyleText'); const tv = t ? t.value : '<none>';
    if (pick !== '' || tv !== '') bad.push(tag + ' picker=' + JSON.stringify(pick) + ' text=' + JSON.stringify(tv));
    collectData(); if (novelData.authorStyle !== '') bad.push(tag + ' direct-save=' + JSON.stringify(novelData.authorStyle));
  }
  return bad.length ? bad : true; }, bk({}));
await vrow('R-A8-OFFLIST', 'A8: off-list genre "Solarpunk cozy noir" survives load -> save', async (b) => { const o = await window.__lc(b); return o.genre === 'Solarpunk cozy noir' || o.genre; }, bk({ genre: 'Solarpunk cozy noir' }));
await vrow('G-A8-KNOWN', '[guard] known genre "fantasy" survives load -> save', async (b) => { const o = await window.__lc(b); return o.genre === 'fantasy' || o.genre; }, bk({ genre: 'fantasy' }));
await vrow('R-A13-N2', 'A13 N2: authorStyle load -> save round trip (edgar, "", unicode, case, whitespace, all known ids, non-string)', async (mk) => {
  const bad = []; const ids = Object.keys(defaultAuthors);
  const cases = [['edgar', 'edgar'], ['', ''], ['Émile Zolà 李白', 'Émile Zolà 李白'], ['EdGar', 'EdGar'], ['  edgar  ', '  edgar  '], ...ids.map((k) => [k, k]), [42, '']];
  for (const [inp, want] of cases) { const o = await window.__lc({ ...mk, authorStyle: inp }); if (o.authorStyle !== want) bad.push(JSON.stringify(inp) + '->' + JSON.stringify(o.authorStyle)); }
  for (const k of ids) { await window.__ld({ ...mk, authorStyle: k }); if (document.getElementById('authorStyle').value !== k) bad.push('picker ' + k + '=' + document.getElementById('authorStyle').value); }
  return bad.length ? bad : true; }, bk({}));
await vrow('R-A13-SIXTH', 'A13 N2: synthetic 6th defaultAuthors entry gets a key-valued option and round-trips', async (mk) => {
  defaultAuthors.zzsynth = { name: 'Zed Q. Synth', styleGuide: 'Spare.' };
  try { const o = await window.__lc({ ...mk, authorStyle: 'zzsynth' }); const sel = document.getElementById('authorStyle');
    const has = [...sel.options].some((x) => x.value === 'zzsynth'); const dl = document.getElementById('nwAuthorSuggest');
    const inDl = !!dl && [...dl.options].some((x) => x.value === 'zzsynth');
    return (o.authorStyle === 'zzsynth' && has && sel.value === 'zzsynth' && inDl) || { saved: o.authorStyle, has, sel: sel.value, inDl }; }
  finally { delete defaultAuthors.zzsynth; } }, bk({}));
await vrow('R-A13-PICK', 'Tab 1 author combo: pick mirrors key into text; typed off-list text wins; typing a key selects it', async (mk) => {
  await window.__ld({ ...mk, authorStyle: '' }); const sel = document.getElementById('authorStyle'), t = document.getElementById('authorStyleText'); if (!t) return 'no authorStyleText';
  sel.value = 'ursulakleguin'; sel.dispatchEvent(new Event('change')); collectData(); const a = novelData.authorStyle, ta = t.value;
  t.value = 'Mara Q. Ellison'; t.dispatchEvent(new Event('input')); collectData(); const b = novelData.authorStyle;
  t.value = 'nealstephenson'; t.dispatchEvent(new Event('input')); collectData(); const c = novelData.authorStyle;
  return (a === 'ursulakleguin' && ta === 'ursulakleguin' && b === 'Mara Q. Ellison' && c === 'nealstephenson' && sel.value === 'nealstephenson') || { a, ta, b, c, sel: sel.value }; }, bk({}));
await vrow('R-COMBO', 'Tab 1 combos: genre input+datalist (9 ids + BISAC labels), sub-genre filtered by genre, empty for unknown genre', async (mk) => {
  const g = document.getElementById('genre'); if (!g || g.tagName !== 'INPUT' || g.getAttribute('list') !== 'nwGenreSuggest') return 'genre not a combo';
  const gv = [...document.getElementById('nwGenreSuggest').options].map((o) => o.value);
  const ids = ['scifi', 'fantasy', 'mystery', 'romance', 'historical', 'thriller', 'horror', 'western', 'literary']; if (!ids.every((i) => gv.includes(i)) || gv.length < 18) return gv;
  const sg = () => [...document.getElementById('nwSubGenreSuggest').options].map((o) => o.value);
  await window.__ld({ ...mk, genre: 'fantasy' }); const f = sg(); await window.__ld({ ...mk, genre: 'Mythpunk' }); const u = sg();
  return (f.length > 0 && u.length === 0 && document.getElementById('subGenre') !== null) || { f, u }; }, bk({}));
await vrow('R-SUBGENRE', 'sub-genre typed under off-list genre saves genreSpec (ids null, no BISAC), and reloads into the field', async (mk) => {
  await window.__ld({ ...mk, genre: 'Mythpunk' }); const s = document.getElementById('subGenre'); if (!s) return 'no subGenre';
  s.value = 'tidal liturgy'; s.dispatchEvent(new Event('change')); collectData(); const gs = JSON.parse(JSON.stringify(novelData.genreSpec || null));
  if (!(gs && gs.content.text === 'Mythpunk' && gs.content.id === null && gs.subGenre.text === 'tidal liturgy' && gs.subGenre.id === null && (!gs.bisac || !gs.bisac.length))) return gs;
  await window.__ld({ ...mk, genre: 'Mythpunk', genreSpec: gs }); return document.getElementById('subGenre').value === 'tidal liturgy' || document.getElementById('subGenre').value; }, bk({}));
await vrow('G-ABSENT', '[guard] legacy book load -> save writes no genreSpec/styleProfile (absent stays absent)', async (b) => { const o = await window.__lc(b); return (!('genreSpec' in o) && !('styleProfile' in o)) || Object.keys(o); }, bk({ genre: 'scifi', authorStyle: 'nealstephenson' }));
await vrow('R-CARRY', 'A10: importing book B does not inherit book A genreSpec/styleProfile (NW_S1_KEYS)', async (mk) => {
  await window.__ld({ ...mk, title: 'A', genre: 'fantasy', genreSpec: { content: { text: 'fantasy' }, subGenre: { text: 'Epic fantasy' } }, styleProfile: { voice: 'dry' } });
  const n = normalizeImportedSessionData({ novelData: { ...mk, title: 'B' } }); const m = Object.assign({}, novelData, n.novelData); nwApplyS1KeyPassthrough(m, n.novelData);
  return (!('genreSpec' in m) && !('styleProfile' in m) && NW_S1_KEYS.includes('genreSpec') && NW_S1_KEYS.includes('styleProfile')) || { keys: Object.keys(m), s1: NW_S1_KEYS }; }, bk({}));
await vrow('G-BYTES', '[guard] load -> save byte-stable for a book carrying un-normalized genreSpec/styleProfile (kept verbatim)', async (mk) => {
  const b = { ...mk, genre: 'fantasy', authorStyle: 'Mara Q. Ellison', genreSpec: { content: { text: 'fantasy', id: 'fantasy' }, subGenre: { text: ' Epic fantasy ' }, extra: [1, 2] }, styleProfile: { voice: '  dry  ', future: { x: 1 } } };
  const o1 = await window.__lc(b); const o2 = await window.__lc(o1);
  const same = JSON.stringify(o1.genreSpec) === JSON.stringify(b.genreSpec) && JSON.stringify(o1.styleProfile) === JSON.stringify(b.styleProfile) && JSON.stringify(o1) === JSON.stringify(o2);
  return same || { gs: o1.genreSpec, sp: o1.styleProfile, stable: JSON.stringify(o1) === JSON.stringify(o2) }; }, bk({}));
await vrow('G-RESET', '[guard] new book after loading one: genre back to "scifi", sub-genre/author text cleared', async (mk) => {
  await window.__ld({ ...mk, genre: 'Mythpunk', authorStyle: 'edgar', genreSpec: { subGenre: { text: 'x' } } }); const op = window.prompt; window.prompt = () => 'offline-stub-not-sent'; try { resetState(); } finally { window.prompt = op; document.getElementById('apiKey').value = ''; }
  const s = document.getElementById('subGenre'), t = document.getElementById('authorStyleText');
  return (document.getElementById('genre').value === 'scifi' && (!s || s.value === '') && (!t || t.value === '')) || [document.getElementById('genre').value, s && s.value, t && t.value]; }, bk({}));
await page.close();
await browser.close();
pageErrorLog.forEach((p) => p.errors.forEach((e) => pageErrors.push('page' + p.page + ': ' + e)));
check('PAGE', 'no page errors', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | '));
const fails = checks.filter((c) => !c.ok);
console.log(`NW GMC-1b smoke (${HTML_PATH})`);
checks.forEach((c) => console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.id} ${c.name}${c.ok ? '' : ' :: ' + c.detail}`));
console.log(`\n${checks.length} checks: ${checks.length - fails.length} pass, ${fails.length} fail`);
process.exit(fails.length ? 1 : 0);
