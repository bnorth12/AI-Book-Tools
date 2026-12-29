#!/usr/bin/env node
// Slot A smoke: CodeQL js/xss-through-dom alerts #4, #5, #6 in NovelWriter/NovelWriter.html
// (pre-existing since 468bc7af). Chapter text / chapter improvements rendered into
// <textarea> via innerHTML, and book improvement text rendered into <td> via innerHTML.
// Fully offline: headless Chromium, every http(s) request aborted, callAI stubbed to throw,
// no API keys. Run: node scripts/_smoke_nw_xss_sinks.mjs
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML_PATH = process.env.NW_HTML_PATH || path.join(ROOT, 'NovelWriter', 'NovelWriter.html');
const URL_ = pathToFileURL(HTML_PATH).href;

// Payloads: the </textarea> break-out used by Engineering's repro, plus literal markup for the td.
const TA_PAYLOAD = '</textarea><img src="x" onerror="window.__xss=(window.__xss||0)+1">Chapter tail & <b>literal</b>';
const IMP_PAYLOAD = '</textarea><img src="x" onerror="window.__xss=(window.__xss||0)+1">Improve tail & <i>literal</i>';
const TD_PAYLOAD = '<img src="y" onerror="window.__xss2=(window.__xss2||0)+1"><b id="injected-b">bold</b> & plain';

const results = [];
function check(id, ok, detail = '') {
  results.push({ id, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ' :: ' + String(detail).slice(0, 300) : ''}`);
}

const browser = await chromium.launch({ headless: true });
const pageErrors = [];
const blocked = [];
const page = await browser.newPage();
page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
page.on('dialog', (d) => { d.dismiss().catch(() => {}); });
await page.route('**/*', (route) => {
  const u = route.request().url();
  if (/^https?:/i.test(u)) { blocked.push(u); return route.abort('blockedbyclient'); }
  return route.continue();
});
await page.goto(URL_, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => typeof importSession === 'function' && typeof updateChapterSubpages === 'function' && typeof updateBookImprovementsTable === 'function', null, { timeout: 30000 });
await page.evaluate(() => {
  window.callAI = async function () { throw new Error('xss smoke: callAI must not run'); };
  window.__nwImport = (text) => new Promise((resolve) => {
    const origLog = console.log, origErr = console.error; const errs = [];
    const done = (r) => { console.log = origLog; console.error = origErr; resolve({ ...r, errs }); };
    console.log = function (...a) { origLog.apply(console, a); const m = String(a[0] || '').match(/^Imported session successfully \((.+)\)/); if (m) done({ ok: true, mode: m[1] }); };
    console.error = function (...a) { origErr.apply(console, a); errs.push(a.map(String).join(' ')); if (String(a[0] || '').startsWith('Failed to import session')) done({ ok: false }); };
    importSession({ target: { files: [new File([text], 'in.json', { type: 'application/json' })], value: 'in.json' } });
    setTimeout(() => done({ ok: false, timeout: true }), 15000);
  });
});

// Inspect the three sinks after the requestAnimationFrame .value pass has run.
async function inspect() {
  await page.waitForTimeout(400);
  return page.evaluate(() => {
    const g = (id) => document.getElementById(id);
    const gen = g('chapterGenContent1'), edit = g('chapterEditContent1'), imp = g('chapterEditImprovement1');
    const tbody = g('improvementsTableBody');
    const rows = tbody ? [...tbody.querySelectorAll(':scope > tr')] : [];
    const dataRow = rows[0] || null;
    const td = dataRow ? dataRow.children[1] : null;
    const sel = dataRow ? dataRow.querySelector('select') : null;
    return {
      gen_exists: !!gen, edit_exists: !!edit, imp_exists: !!imp,
      gen_value: gen ? gen.value : null, edit_value: edit ? edit.value : null, imp_value: imp ? imp.value : null,
      gen_readonly: gen ? gen.readOnly : null,
      gen_placeholder: gen ? gen.placeholder : null,
      edit_placeholder: edit ? edit.placeholder : null,
      imp_placeholder: imp ? imp.placeholder : null,
      edit_oninput: edit ? edit.getAttribute('oninput') : null,
      gen_imgs: document.querySelectorAll('#chapterGenContainer img, #chapterGenContainer script').length,
      edit_imgs: document.querySelectorAll('#chapterEditContainer img, #chapterEditContainer script').length,
      td_text: td ? td.textContent : null,
      td_children: td ? td.children.length : null,
      td_imgs: tbody ? tbody.querySelectorAll('img, script, #injected-b').length : null,
      row_cells: dataRow ? dataRow.children.length : null,
      select_onchange: sel ? sel.getAttribute('onchange') : null,
      select_value: sel ? sel.value : null,
      breakdown_ta: !!g('breakdown0'),
      buttons: dataRow ? [...dataRow.querySelectorAll('button')].map((b) => b.getAttribute('onclick')) : null,
      gen_buttons: [...document.querySelectorAll('#chapterGen1 button[onclick^="generateChapter"]')].map((b) => b.getAttribute('onclick')),
      edit_buttons: [...document.querySelectorAll('#chapterEdit1 button')].map((b) => b.getAttribute('onclick')),
      xss: window.__xss || 0, xss2: window.__xss2 || 0,
    };
  });
}

function assertSinks(prefix, s, wantChapter, wantImp, wantTd) {
  check(`${prefix}.Q1.gen-textarea-exists`, s.gen_exists);
  check(`${prefix}.Q1.gen-no-injected-nodes`, s.gen_imgs === 0, `injected=${s.gen_imgs}`);
  check(`${prefix}.Q1.gen-value-literal`, s.gen_value === wantChapter, JSON.stringify(s.gen_value));
  check(`${prefix}.Q2.edit-no-injected-nodes`, s.edit_imgs === 0, `injected=${s.edit_imgs}`);
  check(`${prefix}.Q2.edit-chapter-value-literal`, s.edit_value === wantChapter, JSON.stringify(s.edit_value));
  check(`${prefix}.Q2.edit-improvement-value-literal`, s.imp_value === wantImp, JSON.stringify(s.imp_value));
  check(`${prefix}.Q3.td-no-injected-nodes`, s.td_imgs === 0 && s.td_children === 0, `injected=${s.td_imgs} children=${s.td_children}`);
  check(`${prefix}.Q3.td-text-literal`, s.td_text === wantTd, JSON.stringify(s.td_text));
  check(`${prefix}.handlers-did-not-run`, s.xss === 0 && s.xss2 === 0, `xss=${s.xss} xss2=${s.xss2}`);
  // Behaviour preserved: ids, attributes and inline handlers.
  check(`${prefix}.attrs.gen-readonly-placeholder`, s.gen_readonly === true && s.gen_placeholder === 'Generated chapter content', `${s.gen_readonly} / ${s.gen_placeholder}`);
  check(`${prefix}.attrs.edit-placeholders`, s.edit_placeholder === 'Edit chapter content' && s.imp_placeholder === 'Enter improvements to incorporate into this chapter');
  check(`${prefix}.attrs.edit-oninput`, s.edit_oninput === "syncChapterContent(1, 'edit')", s.edit_oninput);
  check(`${prefix}.attrs.gen-button`, JSON.stringify(s.gen_buttons) === JSON.stringify(['generateChapter(1)']), JSON.stringify(s.gen_buttons));
  check(`${prefix}.attrs.edit-buttons`, JSON.stringify(s.edit_buttons) === JSON.stringify(["applyStagedChapterImprovements(1).catch(e=>console.error(e))", "checkSpellingAndGrammar(1, 'edit')"]), JSON.stringify(s.edit_buttons));
  check(`${prefix}.attrs.table-row`, s.row_cells === 3 && s.select_onchange === 'updateImprovementStatus(0, this.value)' && s.select_value === 'To Incorporate' && s.breakdown_ta === true, `cells=${s.row_cells} onchange=${s.select_onchange} sel=${s.select_value} breakdown=${s.breakdown_ta}`);
  check(`${prefix}.attrs.table-buttons`, JSON.stringify(s.buttons) === JSON.stringify(['breakdownImprovement(0)', "applyBookCritiqueItem(0).then(r=>alert('Applied to Ch.'+r.chapter)).catch(e=>alert(e.message||e))"]), JSON.stringify(s.buttons));
}

// ---- Path A: direct state + render (same entry points the app uses) ----
await page.evaluate(async ({ TA_PAYLOAD, IMP_PAYLOAD, TD_PAYLOAD }) => {
  window.__xss = 0; window.__xss2 = 0;
  document.getElementById('numChapters').value = '1';
  novelData.numChapters = 1;
  novelData.chapters = [TA_PAYLOAD];
  novelData.chapterImprovements = [IMP_PAYLOAD];
  await updateChapterSubpages({ internal: true });
  novelData.bookImprovementsWithStatus = [];
  updateBookImprovementsTable(TD_PAYLOAD);
}, { TA_PAYLOAD, IMP_PAYLOAD, TD_PAYLOAD });
assertSinks('direct', await inspect(), TA_PAYLOAD, IMP_PAYLOAD, TD_PAYLOAD);

// Edit-tab oninput still syncs typed text into the other chapter textarea (handler preserved).
const sync = await page.evaluate(() => {
  const edit = document.getElementById('chapterEditContent1');
  edit.value = 'typed </textarea> text';
  edit.dispatchEvent(new Event('input', { bubbles: true }));
  const gen = document.getElementById('chapterGenContent1');
  return { gen: gen ? gen.value : null, stored: novelData.chapters[0] };
});
check('direct.behaviour.edit-oninput-syncs', sync.gen === 'typed </textarea> text' || sync.stored === 'typed </textarea> text', JSON.stringify(sync));

// ---- Path B: real importSession of a 1.0 file carrying the payloads ----
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => typeof importSession === 'function' && typeof updateChapterSubpages === 'function', null, { timeout: 30000 });
await page.evaluate(() => {
  window.callAI = async function () { throw new Error('xss smoke: callAI must not run'); };
  window.__xss = 0; window.__xss2 = 0;
  window.__nwImport = (text) => new Promise((resolve) => {
    const origLog = console.log, origErr = console.error; const errs = [];
    const done = (r) => { console.log = origLog; console.error = origErr; resolve({ ...r, errs }); };
    console.log = function (...a) { origLog.apply(console, a); const m = String(a[0] || '').match(/^Imported session successfully \((.+)\)/); if (m) done({ ok: true, mode: m[1] }); };
    console.error = function (...a) { origErr.apply(console, a); errs.push(a.map(String).join(' ')); if (String(a[0] || '').startsWith('Failed to import session')) done({ ok: false }); };
    importSession({ target: { files: [new File([text], 'in.json', { type: 'application/json' })], value: 'in.json' } });
    setTimeout(() => done({ ok: false, timeout: true }), 15000);
  });
});
const doc = { schemaVersion: '1.0', novelData: { genre: 'scifi', title: 'xss sinks', numChapters: 1, chapters: [TA_PAYLOAD], chapterImprovements: [IMP_PAYLOAD], bookImprovements: [TD_PAYLOAD] } };
const imp = await page.evaluate((t) => window.__nwImport(t), JSON.stringify(doc));
check('import.1.0-file-imported', imp.ok === true, JSON.stringify(imp));
assertSinks('import', await inspect(), TA_PAYLOAD, IMP_PAYLOAD, TD_PAYLOAD);

// Stored data must be unchanged by rendering (no escaping leaks into novelData).
const stored = await page.evaluate(() => ({ c: novelData.chapters[0], ci: novelData.chapterImprovements[0], bi: novelData.bookImprovements[0] }));
check('import.stored-data-unchanged', stored.c === TA_PAYLOAD && stored.ci === IMP_PAYLOAD && stored.bi === TD_PAYLOAD, JSON.stringify(stored));

check('no-page-errors', pageErrors.length === 0, pageErrors.join(' | '));
await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\nXSS sinks smoke: ${results.length - failed.length}/${results.length} passed, ${failed.length} failed (network requests blocked: ${blocked.length})`);
process.exit(failed.length ? 1 : 0);
