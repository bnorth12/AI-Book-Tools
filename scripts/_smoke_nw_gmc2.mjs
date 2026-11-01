/**
 * #183 GMC-2 smoke (PLAN-v3.0 §11.7 GMC-2 scope (a), §11.9 V2, A4/A5, F2/F4/F5/N6(N2), V-R1 widened).
 * Offline: file:// page, network aborted, callAI stubbed (captures messages). Fake keys only; logs print last 4 only.
 * Red-first: NW_HTML_PATH=<ce4917fa NovelWriter.html> node scripts/_smoke_nw_gmc2.mjs -> GMC-2 rows RED; head -> all GREEN.
 * [guard] rows are GREEN on both. NW_GMC2_PRINT=1 prints pin values and token measures.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const HTML_PATH = path.resolve(process.env.NW_HTML_PATH || path.join(REPO_ROOT, 'NovelWriter', 'NovelWriter.html'));
const FIX = path.join(REPO_ROOT, 'NovelWriter', 'fixtures');
const PRINT = process.env.NW_GMC2_PRINT === '1';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const rj = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const html = fs.readFileSync(HTML_PATH, 'utf8');

const PINS = {
  // captured on ce4917fa: style-blank book (no authorStyle, no styleGuide, no GMC) must stay byte-identical.
  styleBlank: 'a42592663f5e877b6296165cec1623b19f0a973d7974a9efd1e911a90e5e8964',
  // captured on GMC-2 head: genre '' book (F4, no "a  novel").
  noGenre: '19b7e744fcabe51694dc64b927cc8bd629282e8e0787dc9cd25bef55c20b635c',
  // fix-1 (5): captured on GMC-2 head: style-blank `update` step (ce4917fa bytes minus the two A4 default-author lines).
  styleBlankUpdate: 'feef96c9cb6258bac9f7d9c1e45f63faaeb66ec1c09f4c66264401596f56ae8d',
};
const checks = [];
const check = (id, name, ok, detail) => checks.push({ id, name, ok: !!ok, detail: ok ? '' : String(detail == null ? '' : detail).slice(0, 600) });
const row = async (id, name, fn) => { try { const r = await fn(); check(id, name, r === undefined || r === true, r); } catch (e) { check(id, name, false, e && e.message || e); } };
const pin = (id, name, key, v) => { if (PRINT) console.log(`PIN ${key} ${v}`); check(id, name, v === PINS[key], `got ${v} want ${PINS[key]}`); };

// Fake key (never a real credential). Contains k / s / i so Kelvin, long-s and dotted-I variants apply.
const KEY = 'xai-fakeKs1iSkey0000GmcTwoQ7z9';
const last4 = (s) => '…' + String(s).slice(-4);
const ins = (k, ch) => k.slice(0, 6) + ch + k.slice(6, 12) + ch + k.slice(12);
const VARIANTS = [
  ['plain', (k) => k], ['ZWSP', (k) => ins(k, '\u200B')], ['ZWNJ', (k) => ins(k, '\u200C')], ['ZWJ', (k) => ins(k, '\u200D')],
  ['LRI', (k) => ins(k, '\u2066')], ['RLI', (k) => ins(k, '\u2067')], ['FSI', (k) => ins(k, '\u2068')], ['PDI', (k) => ins(k, '\u2069')],
  ['LRE', (k) => ins(k, '\u202A')], ['RLE', (k) => ins(k, '\u202B')], ['PDF', (k) => ins(k, '\u202C')], ['LRO', (k) => ins(k, '\u202D')], ['RLO', (k) => ins(k, '\u202E')],
  ['ALM', (k) => ins(k, '\u061C')], ['U+3164', (k) => ins(k, '\u3164')], ['TAG', (k) => ins(k, '\u{E0041}')],
  ['VS1', (k) => ins(k, '\uFE00')], ['VS16', (k) => ins(k, '\uFE0F')], ['VS17', (k) => ins(k, '\u{E0100}')], ['SHY', (k) => ins(k, '\u00AD')], ['WJ', (k) => ins(k, '\u2060')],
  ['fullwidth', (k) => Array.from(k).map((c) => (c >= '!' && c <= '~') ? String.fromCodePoint(c.codePointAt(0) + 0xFEE0) : c).join('')],
  ['Kelvin', (k) => k.replace(/k/g, '\u212A')], ['long-s', (k) => k.replace(/s/g, '\u017F')], ['dotted-I', (k) => k.replace(/i/g, '\u0130')],
  ['combining', (k) => Array.from(k).map((c) => c + '\u0301').join('')], ['case', (k) => k.toUpperCase()],
  ['NFKD-math', (k) => k.replace(/[a-z]/g, (c) => String.fromCodePoint(0x1D41A + c.charCodeAt(0) - 97))],
  ['in-URL', (k) => 'see https://example.invalid/cb?token=' + k + '&x=1'], ['newline-split', (k) => k.slice(0, 12) + '\n' + k.slice(12)],
  ['BOM', (k) => ins(k, '\uFEFF')],
];

const browser = await chromium.launch();
const pageErrors = [];
async function openPage() {
  const page = await browser.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  await page.route(/^(?!file:)/, (r) => r.abort());
  await page.goto('file://' + HTML_PATH);
  await page.waitForFunction(() => typeof window.normalizeImportedSessionData === 'function' || typeof normalizeImportedSessionData === 'function');
  await page.evaluate(() => {
    window.__cap = [];
    window.callAI = async function (messages, tab, opts) { window.__cap.push({ op: opts && opts.operationName || '', messages: JSON.parse(JSON.stringify(messages || [])) }); throw new Error('GMC2 stub: no model'); };
    window.__apply = (nd, key) => {
      if (typeof nwSetOpaqueRng === 'function') nwSetOpaqueRng(nwSeededRng(0x183b0002));
      Object.keys(novelData).forEach((k) => { if (k !== 'authors') delete novelData[k]; });
      const n = normalizeImportedSessionData({ schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: JSON.parse(JSON.stringify(nd)) });
      Object.assign(novelData, nwMigrateSession(n.novelData)); novelData.kbEnabled = false;
      applySessionDataToUI();
      // Planted values are the book's stored fields, mirrored into the Tab 1 inputs (collectData reads them back).
      Object.keys(nd.__plant || {}).forEach((k) => { novelData[k] = nd.__plant[k]; });
      if (nd.__plant) { applySessionDataToUI(); Object.keys(nd.__plant).forEach((k) => { novelData[k] = nd.__plant[k]; }); }
      const el = document.getElementById('apiKey'); if (el) el.value = key || ''; novelData.apiKey = key || '';
      if (nd.__plant && typeof collectData === 'function') collectData();
    };
    const settle = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))));
    window.__run = async (nd, key, names) => {
      const out = [];
      const steps = {
        suggestCharacters: () => suggestCharacters(), enrichCharacters: () => enrichCharacters(), suggestSubplots: () => suggestSubplots(),
        enrichSubplots: () => enrichSubplots(), suggestStoryArc: () => suggestStoryArc(),
        outline: () => generateChapterOutline(1),
        update: () => {
          ['chapterContent1', 'chapterImprovement1'].forEach((id) => { if (!document.getElementById(id)) { const t = document.createElement('textarea'); t.id = id; t.style.display = 'none'; document.body.appendChild(t); } });
          document.getElementById('chapterContent1').value = 'Outline one.'; document.getElementById('chapterImprovement1').value = 'Tighten.';
          if (!Array.isArray(novelData.chapterImprovements)) novelData.chapterImprovements = [];
          return updateChapterOutline(1);
        },
        chapter: () => { const g = window.scoreGenerateChapterGate; window.scoreGenerateChapterGate = () => ({ passed: true, chapter: 1, failures: [], shown: [], more: 0, beat: { failures: [] }, message: '' });
          return Promise.resolve(generateChapter(1, {})).finally(() => { window.scoreGenerateChapterGate = g; }); },
        // fix-1 (b): every other producer that reads genre / title / styleGuide (enumerated in gmc2-note.md).
        generalPlot: () => suggestGeneralPlot(), setting: () => suggestSetting(), scrapeBookInfo: () => scrapeBookInfoForCharacters(),
        refineCharacters: () => refineCharacters(), novelOutlines: () => generateNovelOutlines(), blueprints: () => enrichChapterBlueprints(),
        audit: () => runChapterContinuityAudit(1, {}), bookImprovements: () => suggestBookImprovements(),
        breakdown: () => { novelData.bookImprovementsWithStatus = [{ text: 'Tighten chapter 1.', status: 'To Incorporate' }]; if (typeof renderBookImprovements === 'function') try { renderBookImprovements(); } catch (e) {} return breakdownImprovement(0); },
        incorporateOutlines: () => { const el = document.getElementById('outlineImprovements'); if (el) el.value = 'Name the clock in chapter 1.'; return incorporateOutlineSuggestions(); },
        integrate: () => { novelData.chapters = ['Chapter one text.']; novelData.bookImprovementsWithStatus = [{ text: 'Tighten chapter 1.', status: 'To Incorporate', breakdown: { chapters: { 'Chapter 1': 'Name the clock.' }, chapterOutlines: {}, novelOutlines: '' } }]; return integrateBreakdownSuggestions(); },
        updateChapter: () => { novelData.chapters = ['Chapter one text.']; ['chapterText1', 'chapterImprovementText1'].forEach((id) => { if (!document.getElementById(id)) { const t = document.createElement('textarea'); t.id = id; t.style.display = 'none'; document.body.appendChild(t); } }); return updateChapter(1, {}); },
        storyInfo: () => suggestStoryInfo(), fetchAuthors: () => fetchAuthors(),
      };
      for (const s of names) {
        window.__apply(nd, key); const before = window.__cap.length; let err = '';
        const stored = () => ({ styleGuide: novelData.styleGuide, genre: novelData.genre, authorStyle: novelData.authorStyle, title: novelData.title });
        const s0 = JSON.stringify(stored());
        try { await steps[s](); } catch (e) { err = String(e && e.message || e).slice(0, 80); }
        await settle();
        out.push({ step: s, err, calls: window.__cap.slice(before), storedBefore: s0, storedAfter: JSON.stringify(stored()) });
      }
      return out;
    };
  });
  return page;
}
const ALL = ['suggestStoryArc', 'suggestCharacters', 'enrichCharacters', 'suggestSubplots', 'enrichSubplots', 'outline', 'update', 'chapter'];
const EXTRA = ['generalPlot', 'setting', 'scrapeBookInfo', 'refineCharacters', 'novelOutlines', 'blueprints', 'audit', 'bookImprovements', 'breakdown', 'incorporateOutlines', 'integrate', 'updateChapter', 'storyInfo', 'fetchAuthors'];
const EVERY = ALL.concat(EXTRA);
const v0 = rj(path.join(FIX, 'nw-migration', 'v0-characters-rich.json')).input;
const richRaw = rj(path.join(FIX, 'rich-scifi-v1', 'novelData.seed.json')); const rich = richRaw.novelData || richRaw;
const clone = (x) => JSON.parse(JSON.stringify(x));
const stripGmc = (nd) => { const x = clone(nd); x.characters = (x.characters || []).map((c) => { const { goal, flaw, obstacle, stakes, ...rest } = c; return rest; }); delete x.pressurePoint; delete x.subplotsMeta; return x; };
const styleBlank = () => { const x = stripGmc(rich); x.authorStyle = ''; x.styleGuide = ''; delete x.styleProfile; return x; };
const promptText = (res) => JSON.stringify(res.map((r) => r.calls.map((c) => c.messages)));
const page = await openPage();
if (process.env.NW_GMC2_PROBE) { const r = await page.evaluate(({ nd, names }) => window.__run(nd, 'xai-fakeKs1iSkey0000GmcTwoQ7z9', names), { nd: rich, names: EXTRA }); for (const x of r) console.log('PROBE', x.step, 'calls=' + x.calls.length, x.err); await browser.close(); process.exit(0); }
const run = (nd, key, names = ALL) => page.evaluate(({ nd, key, names }) => window.__run(nd, key, names), { nd, key, names });

// ---- static rows ----
await row('V-R1-WIDE', 'A4: no `authorStyle || "nealstephenson"` and no `styleGuide || defaultAuthors["nealstephenson"].styleGuide` anywhere', () => {
  if (/novelData\.styleGuide\s*\|\|\s*defaultAuthors\["nealstephenson"\]\.styleGuide/.test(html)) return 'styleGuide fallback present';
  if (/authorStyle\s*\|\|\s*["']nealstephenson["']/.test(html)) return 'authorStyle fallback present';
});
// ---- style-blank fixture: byte-identical to ce4917fa (M1) ----
const blankRes = await run(styleBlank(), '');
await row('STYLE-BLANK-CAP', 'style-blank book: every step reaches callAI', () => { const n = blankRes.reduce((a, r) => a + r.calls.length, 0); if (n < ALL.length) return 'calls=' + n + ' ' + JSON.stringify(blankRes.map((r) => [r.step, r.calls.length, r.err])); });
if (process.env.NW_GMC2_DUMP) (await import("node:fs")).writeFileSync(process.env.NW_GMC2_DUMP, JSON.stringify(blankRes.map((r) => ({ step: r.step, calls: r.calls })), null, 1));
pin('STYLE-BLANK-PIN', '[pin] style-blank prompts byte-identical to ce4917fa (every step but update, whose only change is the A4 removal checked by V-R1-CAP)', 'styleBlank', sha(promptText(blankRes.filter((r) => r.step !== 'update'))));
pin('STYLE-BLANK-UPDATE-PIN', '[pin] style-blank update step head bytes (A4 removal only)', 'styleBlankUpdate', sha(promptText(blankRes.filter((r) => r.step === 'update'))));
// ---- V-R1 capture: updateChapterOutline with an empty style never injects the default author ----
await row('V-R1-CAP', 'updateChapterOutline (style blank): no Neal Stephenson name or default guide in the captured prompt', () => {
  const t = promptText(blankRes.filter((r) => r.step === 'update')); if (!/Update the outline/.test(t)) return 'update prompt not captured';
  if (/nealstephenson|Neal Stephenson|Stephenson/i.test(t)) return 'default author leaked';
});
// ---- F4: empty genre ----
const ng = styleBlank(); ng.genre = '';
const ngRes = await run(ng, '');
await row('F4-NOGENRE', 'genre "": no "a  novel" double space in any prompt', () => { const t = promptText(ngRes); if (/ a  novel|of a  novel|for a  novel/.test(t)) return 'double space present'; if (!/for a novel/.test(t)) return 'no "for a novel" seen'; });
pin('F4-NOGENRE-PIN', '[pin] no-genre prompt bytes', 'noGenre', sha(promptText(ngRes)));
// ---- §11.9 V2 trait-only + A5 ----
const richRes = await run(stripGmc(rich), '');
await row('V2-TRAIT', 'authorStyle set: no "in the style of" and no author id/name in any prompt', () => {
  const t = promptText(richRes); if (/in the style of/.test(t)) return '"in the style of" present';
  if (new RegExp(rich.authorStyle, 'i').test(t) || /Stephenson/.test(t)) return 'author name in prompt';
});
await row('A5-EXAMPLES', 'JSON example templates do not carry the raw styleGuide', () => {
  const sg = rich.styleGuide.slice(0, 40); const ex = []; richRes.forEach((r) => r.calls.forEach((c) => c.messages.forEach((m) => String(m.content).split('\n').forEach((l) => { if (/"(storyArc|generalPlot|setting|name)":\s*"/.test(l)) ex.push(l); }))));
  if (!ex.length) return 'no example lines captured'; const cnt = (l, re) => (l.match(re) || []).length; /* each guide copy must sit behind a sanctioned digest marker, not inside an example */ const esc = sg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const bad = ex.filter((l) => cnt(l, new RegExp(esc, 'g')) > cnt(l, /style guide digest|Style Guide \(digest\)/gi)); if (bad.length) return bad.length + ' example line(s) carry the guide';
});
await row('PASSTHROUGH', 'style text with no key passes through unchanged (digest present, no [redacted])', () => {
  const t = promptText(richRes); if (!t.includes(JSON.stringify(rich.styleGuide.slice(0, 60)).slice(1, -1))) return 'style guide digest missing'; if (/\[redacted\]/.test(t)) return 'spurious [redacted]';
});
// ---- GMC digest ----
const g = clone(rich); g.characters = g.characters.map((c, i) => ({ ...c, id: c.id || 'c_g' + i, goal: 'want ' + i, obstacle: 'obstacle ' + i, flaw: 'flaw ' + i, stakes: 'stakes ' + i }));
g.pressurePoint = { text: 'core tension', backstoryRoot: 'old wound', protagonistId: g.characters[0].id, source: 'user' };
g.subplotsMeta = (g.subplots || []).map((_, i) => (i === 0 ? { echoes: { part: 'obstacle', mode: 'complicates', characterIds: [g.characters[0].id], note: 'echo note' } } : {}));
const gRes = await run(g, '', ['outline']);
await row('GMC-DIGEST', 'outline prompt carries gmc (<=200), subplot echo and pressure point', () => {
  const t = gRes[0].calls.map((c) => c.messages.map((m) => m.content).join('\n')).join('\n');
  const m = t.match(/"gmc":"((?:[^"\\]|\\.)*)"/g) || []; if (!m.length) return 'no gmc key';
  if (m.some((x) => Array.from(JSON.parse(x.slice(6))).length > 200)) return 'gmc > 200';
  if (!/"echo":"complicates obstacle: echo note"/.test(t)) return 'no echo'; if (!/- Pressure Point: core tension/.test(t)) return 'no pressure point';
});
// ---- F2 live-key canary (31 variants) ----
const canaryLog = [];
const fold = (s) => s.replace(/[\p{Default_Ignorable_Code_Point}\u061C\u202A-\u202E\u2066-\u2069]/gu, '').normalize('NFKD').replace(/[\p{Default_Ignorable_Code_Point}]/gu, '').toLowerCase().replace(/\p{M}/gu, '');
const KF = fold(KEY).replace(/\s+/g, '');
let leaks = 0, storedBad = 0, nCalls = 0;
for (const [name, f] of VARIANTS) {
  const v = f(KEY); const nd = clone(g);
  nd.__plant = { styleGuide: 'Short clauses. ' + v, genre: 'scifi ' + v, authorStyle: 'typed ' + v, title: 'Negotiated ' + v };
  nd.characters[0].goal = 'win ' + v; nd.pressurePoint.text = 'tension ' + v; nd.subplotsMeta[0].echoes.note = 'echo ' + v;
  const res = await run(nd, KEY, EVERY);
  const t = promptText(res); const calls = res.reduce((a, r) => a + r.calls.length, 0); nCalls += calls;
  const leaked = fold(JSON.parse(JSON.stringify(t))).replace(/\\n|\\r|\s+/g, '').includes(KF) || fold(res.map((r) => r.calls.map((c) => c.messages.map((m) => m.content).join(''))).join('')).replace(/\s+/g, '').includes(KF);
  const sb = res.filter((r) => { const a = JSON.parse(r.storedAfter), b = JSON.parse(r.storedBefore); return a.styleGuide !== b.styleGuide || a.genre !== b.genre || a.authorStyle !== b.authorStyle || a.title !== b.title; }).map((r) => r.step);
  if (leaked && !canaryLog.some((l) => l.startsWith('CTX'))) { const raw = res.map((r) => r.calls.map((c) => c.messages.map((m) => m.content).join('\n')).join('\n')).join('\n');
    const fr = fold(raw); const fj = fr.replace(/\s+/g, ''); const at = fj.indexOf(KF);
    canaryLog.push('CTX ' + name + ' near: ' + JSON.stringify(fj.slice(Math.max(0, at - 160), at).replace(new RegExp(KF, 'g'), '<KEY ' + last4(KEY) + '>'))); }
  const storedCarry = res.length ? JSON.parse(res[0].storedBefore) : {};
  canaryLog.push(`     ${name} planted-in-store: ` + Object.keys(storedCarry).filter((k) => fold(String(storedCarry[k] || '')).replace(/\s+/g, '').includes(KF)).join(','));
  if (leaked) leaks++; if (sb.length) storedBad++;
  canaryLog.push(`${leaked ? 'LEAK' : 'ok  '} ${name.padEnd(14)} key ${last4(KEY)} calls=${calls} stored=${sb.length ? 'CHANGED(' + sb.join(',') + ')' : 'unchanged'}`);
}
console.log(canaryLog.join('\n'));
await row('F2-CANARY-31', `31-variant live-key canary in styleGuide/genre/authorStyle/title/digest inputs across all ${EVERY.length} producers: key never in a captured prompt (${nCalls} calls)`, () => { if (VARIANTS.length !== 31) return 'variants=' + VARIANTS.length; if (nCalls < 31 * EVERY.length) return 'too few calls ' + nCalls; if (leaks) return leaks + ' variant(s) leaked'; });
await row('F2-STORED', 'stored styleGuide/genre/authorStyle/title unchanged after a redacted prompt (vacuous on a base build that never redacts)', () => { if (storedBad) return storedBad + ' variant(s) changed stored values'; });
{
  const nd = clone(g); nd.__plant = { styleGuide: 'Short clauses. ' + KEY.slice(0, 12) + '\n' + KEY.slice(12) };
  const res = await run(nd, KEY, ['suggestCharacters']);
  await row('F2-NEWLINE', '[red-first] key split by a newline in styleGuide never reaches the prompt', () => { const t = res[0].calls.map((c) => c.messages.map((m) => m.content).join('')).join(''); if (!res[0].calls.length) return 'no call'; if (fold(t).replace(/\s+/g, '').includes(KF)) return 'split key rejoined in prompt ' + last4(KEY); });
}
// ---- fix-1 per-field red-first canaries across every producer ----
const leakSteps = (res) => res.filter((r) => fold(r.calls.map((c) => c.messages.map((m) => m.content).join('')).join('')).replace(/\s+/g, '').includes(KF)).map((r) => r.step);
const capSteps = (res) => res.filter((r) => !r.calls.length).map((r) => r.step);
const fieldCanary = async (id, desc, plantFn, steps, variants) => {
  let bad = [], miss = [], n = 0;
  for (const [name, f] of variants) { const nd = clone(g); plantFn(nd, f(KEY)); const res = await run(nd, KEY, steps); n += res.reduce((a, r) => a + r.calls.length, 0); miss = miss.concat(capSteps(res)); const l = leakSteps(res); if (l.length) { bad.push(name + ':' + l.join('/')); if (process.env.NW_GMC2_DEBUG && bad.length === 1) { const t = res.find((r) => r.step === l[0]).calls.map((c) => c.messages.map((m) => m.content).join('\n')).join('\n'); const i = fold(t).replace(/\s+/g, '').indexOf(KF); { const ft = fold(t).replace(/\s+/g, ''); console.log('DEBUG', JSON.stringify(ft.slice(Math.max(0, i - 200), i + 60))); } } } }
  console.log(`CANARY ${id}: variants=${variants.length} steps=${steps.length} calls=${n} leaks=${bad.length} key ${last4(KEY)}`);
  await row(id, desc + ` (${n} calls)`, () => { if (miss.length) return 'not captured: ' + [...new Set(miss)].join(','); if (bad.length) return bad.length + ' leak(s): ' + bad.slice(0, 6).join(' '); });
  return bad.length;
};
const TOTAL = { };
TOTAL.title = await fieldCanary('F2-TITLE', '[red-first] title plant (31 variants) never reaches any of the ' + EVERY.length + ' producer prompts', (nd, v) => { nd.__plant = { title: 'Negotiated ' + v }; }, EVERY, VARIANTS);
TOTAL.b2 = await fieldCanary('B2-GENRE-PRODUCERS', '[red-first] genre plant (31 variants) never reaches integrateBreakdown / enrichChapterBlueprints prompts', (nd, v) => { nd.__plant = { genre: 'scifi ' + v }; }, ['integrate', 'blueprints'], VARIANTS);
{
  const nd = styleBlank(); nd.genre = ''; const res = await run(nd, '', ['integrate', 'blueprints']);
  await row('F4-B2-NOGENRE', '[red-first] genre "": integrate has no "the  novel", blueprints has no "()"', () => { const t = promptText(res); if (capSteps(res).length) return 'not captured'; if (/the  novel/.test(t)) return '"the  novel" present'; if (/\(\)/.test(res.find((r) => r.step === 'blueprints').calls.map((c) => c.messages[1].content).join(''))) return '"()" present'; });
}
// backstory: pre-existing #181 surface (out of GMC-2 scope) — measured, logged, not gated.
{
  let bs = 0, n = 0; for (const [name, f] of VARIANTS) { const nd = clone(g); nd.characters[1].backstory = 'born ' + f(KEY); const res = await run(nd, KEY, EVERY); n += res.length; if (leakSteps(res).length) bs++; }
  TOTAL.backstory = bs; console.log(`CANARY BACKSTORY (info, pre-existing #181 surface, not gated): ${bs}/31 variants leak key ${last4(KEY)}`);
}
// ---- fix-1 B1 straddle: shared vector file, full offset sweep ----
{
  const VEC = rj(path.join(SCRIPT_DIR, '_nw_gmc2_probe_vectors.json'));
  if (VEC.key !== KEY) throw new Error('vector key mismatch');
  const kf = fold(VEC.key).replace(/\s+/g, ''); const subs = new Set(); for (let i = 0; i + VEC.minLeakChars <= kf.length; i++) subs.add(kf.slice(i, i + VEC.minLeakChars));
  const isLeak = (out) => { const o = fold(String(out)).replace(/\s+/g, ''); for (const x of subs) if (o.includes(x)) return true; return false; };
  const pad = (o) => { let t = ''; while (Array.from(t).length < o) t += VEC.padText; return Array.from(t).slice(0, o).join(''); };
  TOTAL.straddle = 0;
  for (const r of VEC.rows) {
    const max = r.cut + Array.from(VEC.key).length + VEC.slack;
    const values = []; for (let o = 0; o <= max; o++) values.push(pad(o) + VEC.key + r.suffix);
    const outs = await page.evaluate(({ r, values, key }) => { window.__apply({ title: 'S', genre: 'scifi' }, key); return values.map((v) => {
      switch (r.site) {
        case 'digestStyleGuide': return digestStyleGuide(v);
        case 'skillBindValue:styleGuideDigest': return skillBindValue('styleGuideDigest', { novelData: { styleGuide: v }, _maxChars: r.cut });
        case 'nwPressurePointLine': novelData.pressurePoint = { text: v }; return nwPressurePointLine();
        case 'digestCharacter:gmc': return JSON.stringify(digestCharacter({ name: 'A', goal: v }));
        case 'digestSubplots:echo': novelData.subplots = ['one']; novelData.subplotsMeta = [{ echoes: { part: 'obstacle', mode: 'complicates', characterIds: [], note: v } }]; return JSON.stringify(digestSubplots(novelData.subplots));
      } return 'UNKNOWN SITE'; }); }, { r, values, key: KEY });
    const bad = []; outs.forEach((o, i) => { if (o === 'UNKNOWN SITE' || isLeak(o)) bad.push(i); });
    TOTAL.straddle += bad.length;
    console.log(`STRADDLE ${r.id}: offsets 0..${max} (${values.length}) leaks=${bad.length}${bad.length ? ' first@' + bad[0] + ' last@' + bad[bad.length - 1] : ''} key ${last4(KEY)}`);
    await row(r.id, `[red-first] B1 ${r.site}: key planted at every offset 0..${max} (cut ${r.cut}) never leaks >= ${VEC.minLeakChars} chars`, () => { if (bad.length) return bad.length + ' offset(s) leak, first ' + bad[0]; });
  }
}
console.log(`CANARY TOTALS key ${last4(KEY)}: c31-all=${leaks} title=${TOTAL.title} b2=${TOTAL.b2} straddle-offsets=${TOTAL.straddle} backstory(info)=${TOTAL.backstory}`);
// ---- F5 / N6 (N2) import merge ----
await row('F5-IMPORT-STYLEGUIDE', 'import without styleGuide does not inherit the open book\'s styleGuide', () => page.evaluate(() => {
  novelData.styleGuide = 'OPEN-BOOK-GUIDE'; const n = normalizeImportedSessionData({ schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: { title: 'B', genre: 'x' } });
  return n.novelData.styleGuide === '' ? undefined : 'styleGuide=' + JSON.stringify(n.novelData.styleGuide);
}));
await row('N6-IMPORT-GENRE', 'import with a non-string genre (42, {}, []) loads genre as ""', () => page.evaluate(() => {
  for (const bad of [42, { a: 1 }, ['scifi'], true]) { const n = normalizeImportedSessionData({ schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: { title: 'B', genre: bad } }); if (n.novelData.genre !== '') return 'genre ' + JSON.stringify(bad) + ' -> ' + JSON.stringify(n.novelData.genre); }
}));
await row('G-IMPORT-GENRE-STR', '[guard] string genre imported verbatim', () => page.evaluate(() => { const n = normalizeImportedSessionData({ schemaVersion: '1.0', sourceTool: 'NovelWriter', novelData: { genre: ' Solarpunk ' } }); return n.novelData.genre === ' Solarpunk ' ? undefined : JSON.stringify(n.novelData.genre); }));
// ---- token re-measure (offline, chars/4 estimate) ----
{
  const est = (res) => res.map((r) => ({ step: r.step, chars: r.calls.reduce((a, c) => a + c.messages.reduce((b, m) => b + String(m.content).length, 0), 0) }));
  const m = { styleBlank: est(blankRes), rich: est(richRes), richGmc: est(await run(g, '', ALL)) };
  const line = (k) => `TOKENS ${k}: ` + m[k].map((x) => `${x.step}=${Math.round(x.chars / 4)}`).join(' ') + ` total=${Math.round(m[k].reduce((a, x) => a + x.chars, 0) / 4)}`;
  console.log([line('styleBlank'), line('rich'), line('richGmc')].join('\n'));
}
await page.close(); await browser.close();
check('PAGE', 'no page errors', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | '));
for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.id} ${c.name}${c.ok ? '' : ' :: ' + c.detail}`);
const f = checks.filter((c) => !c.ok).length; console.log(`\n${checks.length} checks: ${checks.length - f} pass, ${f} fail`);
process.exit(f ? 1 : 0);
