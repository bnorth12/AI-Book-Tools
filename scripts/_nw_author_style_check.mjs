// #183 GMC-1b follow-up: V-R4 authorStyle round-trip check (checkAuthorStyle), moved in-repo from
// plans/v23-tests/t_v23.mjs (+ extractFunction/extractVar from plans/gmc0-tests/lib.mjs), logic unchanged.
// Offline, no DOM, no network. Runs each builder's enclosing function in a fake DOM via a child worker (this file).
import fs from 'node:fs'; import vm from 'node:vm'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const assert = (c, m) => { if (!c) throw new Error(m); };
function scan(html, from) { // brace/bracket matcher skipping strings and comments; returns end index of balanced region start..
  let depth = 0, mode = null, started = false;
  for (let i = from; i < html.length; i++) {
    const c = html[i], n = html[i + 1];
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
function extractFunction(html, name) {
  const m = new RegExp('(?:^|[^A-Za-z0-9_$.])function\\s+' + name + '\\s*\\(').exec(html);
  if (!m) throw new Error('loader could not find function ' + name);
  const start = m.index + m[0].indexOf('function');
  const open = html.indexOf('{', html.indexOf(')', start));
  const end = scan(html, open);
  return html.slice(start, end + 1);
}
function extractVar(html, name) {
  const m = new RegExp('(?:^|\\n)\\s*(?:var|const|let)\\s+' + name + '\\s*=').exec(html);
  if (!m) throw new Error('loader could not find var ' + name);
  const start = m.index + m[0].search(/(var|const|let)/);
  const eq = html.indexOf('=', start);
  let i = eq + 1; while (/\s/.test(html[i])) i++;
  const end = (html[i] === '{' || html[i] === '[') ? scan(html, i) : html.indexOf(';', i) - 1;
  return html.slice(start, end + 1) + ';';
}
export function jsMask(src) { const code = src.split(''), bare = src.split(''), masked = new Uint8Array(src.length); let prev = '';
  const blank = (i, both) => { if (src[i] !== '\n') { bare[i] = ' '; if (both) code[i] = ' '; } masked[i] = 1; };
  for (let i = 0; i < src.length; i++) { const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') blank(i++, true); i--; continue; }
    if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2); const end = e < 0 ? src.length : e + 2; for (; i < end; i++) blank(i, true); i--; continue; }
    const isRe = c === '/' && (prev === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || /\b(return|typeof|case|in|of|delete|void)$/.test(src.slice(Math.max(0, i - 8), i).trimEnd()));
    if (c === '"' || c === "'" || c === '`' || isRe) { const q = c; let cls = false; i++;
      for (; i < src.length; i++) { const d = src[i]; if (d === '\\') { blank(i++, false); blank(i, false); continue; }
        if (q === '/' && d === '[') cls = true; else if (q === '/' && d === ']') cls = false; else if (d === q && !cls) break;
        if (q !== '`' && d === '\n') break; blank(i, false); }
      prev = q === '/' ? 'a' : ')'; continue; }
    if (!/\s/.test(c)) prev = c; }
  return { code: code.join(''), bare: bare.join(''), masked }; }
export const VR4_TARGET = 'authorSelect';
export const VR4_SITES = 5; // :4341 enableAuthorFetch, :4418/:4490/:4517 fetchAuthors, :11665 load (main 7d0b590c). A consolidation must update this count.
function braceEnd(src, open) { let d = 0, q = null; for (let i = open; i < src.length; i++) { const c = src[i];
  if (q) { if (c === '\\') { i++; continue; } if (c === q) q = null; continue; } if (c === '"' || c === "'" || c === '`') { q = c; continue; }
  if (c === '{') d++; else if (c === '}' && --d === 0) return i; } throw new Error('V-R4: unbalanced builder body at ' + open); }
const lineOf = (src, i) => src.slice(0, i).split('\n').length;
export function findAuthorBuilders(html) {
  const re = /Object\.(values|entries|keys)\(\s*defaultAuthors\s*\)\.forEach\(\s*(?:function\s*\(([^)]*)\)|(\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>)\s*\{/g; const out = [];
  for (let m; (m = re.exec(html));) { const open = m.index + m[0].length - 1, close = braceEnd(html, open), body = html.slice(open + 1, close);
    if (!/createElement\(\s*['"]option['"]\s*\)/.test(body)) continue;
    const after = html.slice(close + 1).match(/^\s*\)/); if (!after) throw new Error(`V-R4: builder at :${lineOf(html, open)} not a plain forEach(cb) call`);
    const vw = body.search(/value/); const line = lineOf(html, vw >= 0 ? open + 1 + vw : open);
    const containers = [...new Set([...body.matchAll(/([A-Za-z_$][\w$]*)\.appendChild\(/g)].map(x => x[1]))];
    const so = html.lastIndexOf('<script', m.index), st = so < 0 ? 0 : html.indexOf('>', so) + 1; const J = jsMask(html.slice(st, m.index));
    const decls = [...J.bare.matchAll(new RegExp(`(?<![\\w$.])(?:const|let|var)\\s+${VR4_TARGET}\\s*=`, 'g'))]; let binding = null, reassign = null, misuse = null;
    if (decls.length) { const d = decls[decls.length - 1], b0 = d.index + d[0].length, semi = J.bare.indexOf(';', b0), nl = J.bare.indexOf('\n', b0);
      const b1 = [semi, nl, J.bare.length].filter(x => x >= 0).reduce((a, b) => Math.min(a, b)); binding = J.code.slice(b0, b1).trim();
      const ra = J.bare.slice(b1).match(new RegExp(`(?<![\\w$.])${VR4_TARGET}\\s*=(?!=)`)); if (ra) reassign = lineOf(html, st + b1 + ra.index);
      const mu = [...J.bare.slice(b1).matchAll(new RegExp(`(?<![\\w$.])${VR4_TARGET}(?![\\w$])(?!\\s*(?:\\.|[=!]==?))`, 'g'))][0]; if (mu) misuse = lineOf(html, st + b1 + mu.index); }
    out.push({ line, idx: m.index, closeIdx: close, startLine: lineOf(html, m.index), endLine: lineOf(html, close), misuse, iter: m[1], stmt: html.slice(m.index, close + 1 + after[0].length) + ';', containers, binding, reassign }); }
  return out; }
// ---- V-R4 behaviour test (v3.0, Reviewer MF on v2.9 option (b); CoS ruling). Each of the VR4_SITES builders is EXECUTED as the real page source:
// the whole enclosing `function NAME(…){…}` is sliced byte-for-byte from the file (never a hand copy) and run in a vm under `with(__env)`, where
// unknown page globals resolve to an inert stub, `document` is a fake DOM whose getElementById('authorStyle') returns one uniquely tagged element
// and every other id returns its own distinct tagged decoy from one pool (never null), and createElement('option') records the page line it was
// created on (stack frame, lineOffset = file line). fetchAuthors runs three ways (no key -> :4418; key + callAI {authors:[]} -> :4490; callAI rejects
// -> :4517). GREEN only when, for every site: (1) it ran (>=1 option created on its lines, after >=1 getElementById('authorStyle') call);
// (2) no option created at any builder lands on any decoy (appendChild, append, add, insertBefore, options[i]=; moves are tracked) and no
// innerHTML/insertAdjacentHTML writes <option> markup anywhere (unmodelled -> RED); (3) at the end of the run the authorStyle element holds exactly
// Object.keys(defaultAuthors).length options from that site, in key order, each with .value, getAttribute('value') === key and textContent ===
// author.name (so post-forEach mutation, P14, is seen); (4) any throw is RED, never skipped. An option passed to an unknown global (inert stub) counts as
// landing off authorStyle. The text scan (findAuthorBuilders: containers, binding,
// reassignment, token allow-list) is TIGHTEN-ONLY: it can add RED, it never makes V-R4 GREEN. Runs in a child node (same binary) so the API stays sync.
const FAKE_DOM = `
var __log = [], __gid = [], __env;
var __siteLine = function(){ var st = String(new Error().stack).split('\\n'); for (var i = 0; i < st.length; i++) { var m = st[i].match(/nw-page:(\\d+):\\d+/); if (m) return +m[1]; } return -1; };
class NwFakeEl { constructor(tag, tagId){ this.tagName = String(tag).toUpperCase(); this.__tag = tagId || null; this._a = {}; this.textContent = ''; this.children = []; this.parentNode = null;
    this.style = {}; this.dataset = {}; this._ih = ''; this._v = ''; this.classList = { add(){}, remove(){}, toggle(){}, contains(){ return false; } }; }
  get innerHTML(){ return this._ih; } set innerHTML(v){ v = String(v); this.children.forEach(c => c.parentNode = null); this.children.length = 0; this._ih = v; if (/<option/i.test(v)) __log.push({ kind: 'html', target: this.__tag }); }
  insertAdjacentHTML(p, v){ if (/<option/i.test(String(v))) __log.push({ kind: 'html', target: this.__tag }); }
  _place(n, idx){ if (!(n instanceof NwFakeEl)) throw new TypeError('appendChild: parameter is not a Node');
    if (n.parentNode) { var a = n.parentNode.children, j = a.indexOf(n); if (j >= 0) a.splice(j, 1); }
    if (idx == null || idx < 0 || idx >= this.children.length) this.children.push(n); else this.children.splice(idx, 0, n);
    n.parentNode = this; __log.push({ kind: 'place', node: n, target: this.__tag }); return n; }
  appendChild(n){ return this._place(n); } append(...ns){ ns.forEach(n => this._place(n)); } prepend(...ns){ ns.reverse().forEach(n => this._place(n, 0)); }
  add(n, b){ var i = b == null ? null : (typeof b === 'number' ? b : this.children.indexOf(b)); return this._place(n, i); }
  insertBefore(n, r){ return this._place(n, r ? this.children.indexOf(r) : null); }
  removeChild(n){ var j = this.children.indexOf(n); if (j >= 0) { this.children.splice(j, 1); n.parentNode = null; } return n; } remove(){ if (this.parentNode) this.parentNode.removeChild(this); }
  get options(){ var self = this; return new Proxy(self.children, { set(t, k, v){ if (/^\\d+$/.test(String(k))) { var i = +k; if (t[i] && t[i] !== v) { t[i].parentNode = null; t.splice(i, 1); } self._place(v, i); return true; }
      if (k === 'length') { t.slice(+v).forEach(c => c.parentNode = null); t.length = +v; return true; } t[k] = v; return true; } }); }
  get value(){ return this._v; } set value(v){ this._v = String(v); }
  setAttribute(k, v){ this._a[String(k).toLowerCase()] = String(v); } getAttribute(k){ k = String(k).toLowerCase(); return k in this._a ? this._a[k] : null; } removeAttribute(k){ delete this._a[String(k).toLowerCase()]; }
  querySelector(){ return __pool('#q:' + this.__tag); } querySelectorAll(){ return []; } getElementsByTagName(){ return []; } addEventListener(){} removeEventListener(){} dispatchEvent(){ return true; } focus(){} blur(){} click(){} }
class NwFakeOption extends NwFakeEl { constructor(t){ super(t, null); this.__line = __siteLine(); } get value(){ return 'value' in this._a ? this._a.value : this.textContent; } set value(v){ this._a.value = String(v); } }
var __pm = new Map(); function __pool(id){ if (!__pm.has(id)) __pm.set(id, new NwFakeEl(id === 'authorStyle' ? 'select' : 'select', id === 'authorStyle' ? 'authorStyle' : 'decoy:' + id)); return __pm.get(id); }
var document = { getElementById(id){ __gid.push({ id: String(id), at: __log.length }); return __pool(String(id)); },
  createElement(t){ return String(t).toLowerCase() === 'option' ? new NwFakeOption(t) : new NwFakeEl(t, 'new:' + t); },
  querySelector(s){ return __pool('#qs:' + s); }, querySelectorAll(){ return []; }, body: new NwFakeEl('body', 'decoy:body'), addEventListener(){} };
var __stub = new Proxy(function(){}, { get(t, k){ if (k === Symbol.toPrimitive) return () => ''; if (k === Symbol.unscopables || k === 'then') return undefined; return __stub; },
  set(){ return true; }, apply(t, th, args){ args.forEach(a => { if (a instanceof NwFakeOption) __log.push({ kind: 'place', node: a, target: 'stub:unknown-global' }); }); return undefined; }, construct(){ return {}; } });
var __envStore = {}; __env = new Proxy(__envStore, { has(t, k){ return typeof k === 'string' && !(k in globalThis); },
  get(t, k){ if (k === Symbol.unscopables) return undefined; return k in t ? t[k] : __stub; }, set(t, k, v){ t[k] = v; return true; } });
var novelData = { authors: [], authorStyle: '' }, alert = function(){}, window = __stub; globalThis.NwFakeOption = NwFakeOption; globalThis.NwFakeEl = NwFakeEl;`;
const VR4_VARIANTS = [{ name: 'no-key', key: '', ai: 'none' }, { name: 'key+ok', key: 'k', ai: 'ok' }, { name: 'key+reject', key: 'k', ai: 'reject' }];
function enclosingFunction(html, idx, close) { // innermost named function around the builder; its end is the first `}` at which the slice parses (V8 decides, not a lexer)
  const re = /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g, heads = []; for (let m; (m = re.exec(html)) && m.index < idx;) heads.push(m);
  for (let h = heads.length - 1; h >= 0; h--) { const m = heads[h]; let end = -1;
    for (let k = html.indexOf('}', m.index), tries = 0; k >= 0 && tries < 4000; k = html.indexOf('}', k + 1), tries++) {
      try { new vm.Script('(' + html.slice(m.index, k + 1) + ')'); end = k; break; } catch (_) {} }
    if (end > close) return { name: m[1], start: m.index, end }; }
  throw new Error(`V-R4: builder at :${lineOf(html, idx)} is not inside a named function that parses (fail closed)`); }
async function vr4Behaviour(html, extra) {
  const sites = findAuthorBuilders(html), errs = []; let helper = ''; try { helper = extractFunction(html, 'nwAuthorOptionValue'); } catch (_) {}
  const fns = new Map(); for (const s of sites) { const f = enclosingFunction(html, s.idx, s.closeIdx); const k = f.start; if (!fns.has(k)) fns.set(k, { ...f, sites: [] }); fns.get(k).sites.push(s); }
  const ran = new Map(sites.map(s => [s.line, 0]));
  for (const f of fns.values()) for (const v of VR4_VARIANTS) {
    const ctx = vm.createContext({ Object, String, Array, Number, Boolean, RegExp, Error, TypeError, JSON, Math, Promise, Symbol, Set, Map, WeakMap, Proxy, Reflect, parseInt, parseFloat, isNaN,
      setTimeout: () => 0, clearTimeout(){}, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} } });
    vm.runInContext(FAKE_DOM + '\n' + extractVar(html, 'defaultAuthors') + '\n' + helper + '\n' + extra + '\nthis.__da = defaultAuthors; globalThis.defaultAuthors = defaultAuthors;', ctx, { filename: 'nw-harness' });
    ctx.__pool('apiKey').value = v.key;
    ctx.callAI = v.ai === 'ok' ? async () => ({ authors: [] }) : v.ai === 'reject' ? async () => { throw new Error('vr4 stub reject'); } : () => { throw new Error('vr4: callAI called without a key'); };
    const tag = `site fn ${f.name}() [${v.name}]`; const fl = lineOf(html, f.start);
    try { new vm.Script('with (__env) { __env.__fn = ' + html.slice(f.start, f.end + 1) + '\n}', { filename: 'nw-page', lineOffset: fl - 1 }).runInContext(ctx);
      const r = ctx.__envStore.__fn(); if (r && typeof r.then === 'function') await Promise.race([r, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))]); }
    catch (e) { errs.push(`${tag} threw: ${String(e && e.message || e).slice(0, 80)}`); continue; }
    const keys = Object.keys(ctx.__da), names = keys.map(k => ctx.__da[k].name), A = ctx.__pool('authorStyle');
    const inSite = o => sites.find(s => o.__line >= s.startLine && o.__line <= s.endLine);
    for (const L of ctx.__log) { if (L.kind === 'html') errs.push(`${tag}: <option> markup written via innerHTML/insertAdjacentHTML to ${L.target} (unmodelled, fail closed)`);
      else if (L.target !== 'authorStyle' && L.node instanceof ctx.NwFakeOption && inSite(L.node)) errs.push(`${tag}: option from builder :${inSite(L.node).line} landed on ${L.target}`); }
    for (const s of f.sites) { const created = ctx.__log.filter(L => L.kind === 'place' && L.node.__line >= s.startLine && L.node.__line <= s.endLine).length;
      const all = A.children.filter(o => o instanceof ctx.NwFakeOption && o.__line >= s.startLine && o.__line <= s.endLine);
      if (!created && !all.length) continue; ran.set(s.line, ran.get(s.line) + 1);
      const firstAt = ctx.__log.findIndex(L => L.kind === 'place' && L.node.__line >= s.startLine && L.node.__line <= s.endLine);
      if (!ctx.__gid.some(g => g.id === 'authorStyle' && g.at <= firstAt)) errs.push(`${tag}: builder :${s.line} ran with no prior getElementById('authorStyle')`);
      if (all.length !== keys.length) { errs.push(`${tag}: builder :${s.line} left ${all.length} options on #authorStyle, expected ${keys.length}`); continue; }
      keys.forEach((k, i) => { const o = all[i]; if (o.value !== k || o.getAttribute('value') !== k || o.textContent !== names[i]) errs.push(`${tag}: builder :${s.line} option ${i} value=${JSON.stringify(o.value)} attr=${JSON.stringify(o.getAttribute('value'))} text=${JSON.stringify(o.textContent)}, expected ${k}/${names[i]}`); }); } }
  for (const [l, n] of ran) if (!n) errs.push(`builder :${l} never ran (0 options on #authorStyle in every variant)`);
  return errs; }
export function checkAuthorStyle(html, extra = '') {
  const errs = [];
  const dropLoad = /<select[^>]*id="authorStyle"/.test(html) && /authorSelect\.value\s*=\s*novelData\.authorStyle/.test(html);
  const dropSave = /novelData\.authorStyle\s*=\s*document\.getElementById\('authorStyle'\)\.value\s*;/.test(html);
  if (dropLoad && dropSave) errs.push('off-list authorStyle lost on load->collect (:11681, :15724)');
  const sites = findAuthorBuilders(html);
  if (sites.length !== VR4_SITES) throw new Error(`V-R4: expected ${VR4_SITES} defaultAuthors option builders, found ${sites.length} at ${sites.map(s => ':' + s.line).join(',') || 'none'} (fail closed)`);
  // behaviour (decides GREEN): child process, same node binary
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vr4-')); fs.writeFileSync(path.join(dir, 'p.html'), html); fs.writeFileSync(path.join(dir, 'x.js'), extra);
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--vr4-worker', dir], { encoding: 'utf8', maxBuffer: 1 << 26 }); fs.rmSync(dir, { recursive: true, force: true });
  let beh; try { beh = JSON.parse(r.stdout.trim().split('\n').pop()); } catch (_) { throw new Error('V-R4: behaviour worker failed: ' + (r.stderr || r.stdout).slice(0, 200)); }
  const lost = new Set(); for (const e of beh) { const m = e.match(/builder :(\d+) option \d+ value="([^"]*)".*expected (\w+)\//); if (m && m[2] !== m[3]) lost.add(`${m[3]}@:${m[1]}=${JSON.stringify(m[2])}`); }
  if (lost.size) { const ids = [...new Set([...lost].map(x => x.split('@')[0]))].sort(); errs.push(`known ids lost (option value != defaultAuthors key): ${ids.join(',')} [${[...lost].slice(0, 6).join(' ')}${lost.size > 6 ? ' …' : ''}]`); }
  beh.filter(e => { const m = e.match(/builder :\d+ option \d+ value="([^"]*)".*expected (\w+)\//); return !m || m[1] === m[2]; }).forEach(e => errs.push('V-R4 behaviour: ' + e));
  // text scan (tighten-only: may add RED, never GREEN). VR4_NO_SCAN=1 is a diagnostic that shows the behaviour verdict alone.
  if (process.env.VR4_NO_SCAN !== '1') for (const s of sites) {
    if (s.containers.length !== 1 || s.containers[0] !== VR4_TARGET) errs.push(`V-R4: builder :${s.line} appends to [${s.containers.join(',')}], expected only ${VR4_TARGET} (fail closed)`);
    if (!/^document\.getElementById\(\s*['"]authorStyle['"]\s*\)$/.test(s.binding || '')) errs.push(`V-R4: builder :${s.line} ${VR4_TARGET} bound to ${JSON.stringify(s.binding)}, expected document.getElementById('authorStyle') (fail closed)`);
    if (s.reassign) errs.push(`V-R4: builder :${s.line} ${VR4_TARGET} reassigned at :${s.reassign} after its binding (fail closed)`);
    if (s.misuse) errs.push(`V-R4: builder :${s.line} ${VR4_TARGET} used other than as \`${VR4_TARGET}.\` or in a comparison at :${s.misuse} (scan, fail closed)`); }
  if (errs.length) throw new Error(errs.join('; ')); return sites; }
if (process.argv[2] === '--vr4-worker' && process.argv[1] === fileURLToPath(import.meta.url)) {
  const d = process.argv[3]; vr4Behaviour(fs.readFileSync(path.join(d, 'p.html'), 'utf8'), fs.readFileSync(path.join(d, 'x.js'), 'utf8'))
    .then(e => { process.stdout.write('\n' + JSON.stringify(e) + '\n'); process.exit(0); }, e => { process.stdout.write('\n' + JSON.stringify(['worker threw: ' + String(e && e.message || e).slice(0, 120)]) + '\n'); process.exit(0); }); }
