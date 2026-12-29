// Rolling State Ledger — Shared Core Envelope (Phase 1 Hardened)
// Canonical source for copy-per-tool parity checked by scripts/_ci_guard_rsl_parity.mjs.

// BEGIN ROLLING_LEDGER_CORE
function rslIsPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function rslDeepClone(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => rslDeepClone(item));
  const out = {};
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    out[key] = rslDeepClone(value[key]);
  }
  return out;
}

function rslDeepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!rslDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!rslDeepEqual(a[k], b[k])) return false;
  }
  return true;
}

function rslSplitPath(pathStr) {
  if (typeof pathStr !== 'string' || pathStr.length === 0) return null;
  const parts = pathStr.split('.');
  for (const p of parts) {
    if (!p || p === '__proto__' || p === 'constructor' || p === 'prototype') {
      return null;
    }
  }
  return parts;
}

function rslGetByPath(obj, pathStr) {
  const parts = rslSplitPath(pathStr);
  if (!parts) return { found: false, value: undefined };
  let cur = obj;
  for (const p of parts) {
    if (p === '__proto__' || p === 'constructor' || p === 'prototype') {
      return { found: false, value: undefined };
    }
    if (!rslIsPlainObject(cur) || !Object.prototype.hasOwnProperty.call(cur, p)) {
      return { found: false, value: undefined };
    }
    cur = cur[p];
  }
  return { found: true, value: cur };
}

function rslSetByPath(obj, pathStr, value) {
  const parts = rslSplitPath(pathStr);
  if (!parts || !rslIsPlainObject(obj)) return false;
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (p === '__proto__' || p === 'constructor' || p === 'prototype') return false;
    if (!Object.prototype.hasOwnProperty.call(cur, p) || !rslIsPlainObject(cur[p])) {
      Object.defineProperty(cur, p, {
        value: {},
        writable: true,
        enumerable: true,
        configurable: true
      });
    }
    cur = cur[p];
  }
  const last = parts[parts.length - 1];
  if (last === '__proto__' || last === 'constructor' || last === 'prototype') return false;
  Object.defineProperty(cur, last, {
    value,
    writable: true,
    enumerable: true,
    configurable: true
  });
  return true;
}

function rslDeleteByPath(obj, pathStr) {
  const parts = rslSplitPath(pathStr);
  if (!parts || !rslIsPlainObject(obj)) return false;
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (p === '__proto__' || p === 'constructor' || p === 'prototype') return false;
    if (!Object.prototype.hasOwnProperty.call(cur, p) || !rslIsPlainObject(cur[p])) return false;
    cur = cur[p];
  }
  const last = parts[parts.length - 1];
  if (last === '__proto__' || last === 'constructor' || last === 'prototype') return false;
  if (Object.prototype.hasOwnProperty.call(cur, last)) {
    delete cur[last];
    return true;
  }
  return false;
}

function rslMergeDeep(target, patch) {
  if (!rslIsPlainObject(target) || !rslIsPlainObject(patch)) return target;
  for (const key of Object.keys(patch)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const val = patch[key];
    if (
      rslIsPlainObject(val) &&
      Object.prototype.hasOwnProperty.call(target, key) &&
      rslIsPlainObject(target[key])
    ) {
      rslMergeDeep(target[key], val);
    } else {
      Object.defineProperty(target, key, {
        value: rslDeepClone(val),
        writable: true,
        enumerable: true,
        configurable: true
      });
    }
  }
  return target;
}

function rslSortKeysDeep(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => rslSortKeysDeep(item));
  const out = {};
  for (const key of Object.keys(value).sort()) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    out[key] = rslSortKeysDeep(value[key]);
  }
  return out;
}

function rslCreateEnvelope(opts) {
  const cfg = rslIsPlainObject(opts) ? opts : {};
  const budget = (typeof cfg.charBudget === 'number' && Number.isFinite(cfg.charBudget) && cfg.charBudget > 0)
    ? Math.floor(cfg.charBudget)
    : 2400;
  return {
    version: '1.0',
    tool: typeof cfg.tool === 'string' ? cfg.tool : '',
    enabled: false,
    mode: 'deterministic',
    cursor: null,
    staleAfter: null,
    charBudget: budget,
    lockedFacts: [],
    snapshots: {},
    state: {}
  };
}

function rslHashUnit(text) {
  const s = text == null ? '' : String(text);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i) & 0xffff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function rslInspectPredecessor(ledger, unitIndex, unitIdFn) {
  const n = typeof unitIndex === 'number' && Number.isFinite(unitIndex) ? Math.floor(unitIndex) : 1;
  const snapshots = (rslIsPlainObject(ledger) && rslIsPlainObject(ledger.snapshots)) ? ledger.snapshots : {};
  if (n <= 1) {
    if (snapshots.seed && rslIsPlainObject(snapshots.seed) && snapshots.seed.stale === true) {
      return { ok: false, reason: 'predecessor seed snapshot is stale', predecessorIndex: 0 };
    }
    return { ok: true, reason: '', predecessorIndex: 0 };
  }
  const prevIndex = n - 1;
  let predSnap = null;
  if (typeof unitIdFn === 'function') {
    const prevId = unitIdFn(prevIndex);
    if (Object.prototype.hasOwnProperty.call(snapshots, prevId) && rslIsPlainObject(snapshots[prevId])) {
      predSnap = snapshots[prevId];
    }
  } else {
    for (const snapId of Object.keys(snapshots)) {
      const snap = snapshots[snapId];
      if (rslIsPlainObject(snap) && typeof snap.unitIndex === 'number' && snap.unitIndex === prevIndex) {
        predSnap = snap;
        break;
      }
    }
  }
  if (!predSnap || !rslIsPlainObject(predSnap.state)) {
    return { ok: false, reason: 'predecessor snapshot ' + prevIndex + ' is missing', predecessorIndex: prevIndex };
  }
  if (predSnap.stale === true) {
    return { ok: false, reason: 'predecessor snapshot ' + prevIndex + ' is stale', predecessorIndex: prevIndex };
  }
  return { ok: true, reason: '', predecessorIndex: prevIndex };
}

function rslLoadBaseSnapshot(ledger, unitIndex, unitIdFn) {
  if (!rslIsPlainObject(ledger) || !rslIsPlainObject(ledger.snapshots)) {
    return {};
  }
  const snapshots = ledger.snapshots;
  const n = typeof unitIndex === 'number' && Number.isFinite(unitIndex) ? Math.floor(unitIndex) : 1;

  if (n > 1) {
    if (typeof unitIdFn === 'function') {
      for (let prev = n - 1; prev >= 1; prev--) {
        const prevId = unitIdFn(prev);
        if (
          Object.prototype.hasOwnProperty.call(snapshots, prevId) &&
          rslIsPlainObject(snapshots[prevId]) &&
          rslIsPlainObject(snapshots[prevId].state)
        ) {
          return rslDeepClone(snapshots[prevId].state);
        }
      }
    } else {
      let bestSnap = null;
      for (const snapId of Object.keys(snapshots)) {
        const snap = snapshots[snapId];
        if (
          rslIsPlainObject(snap) &&
          typeof snap.unitIndex === 'number' &&
          snap.unitIndex < n &&
          rslIsPlainObject(snap.state)
        ) {
          if (!bestSnap || snap.unitIndex > bestSnap.unitIndex) {
            bestSnap = snap;
          }
        }
      }
      if (bestSnap) {
        return rslDeepClone(bestSnap.state);
      }
    }
  }

  if (snapshots.seed && rslIsPlainObject(snapshots.seed.state)) {
    return rslDeepClone(snapshots.seed.state);
  }
  return {};
}

function rslValidateLlmDelta(llmDelta) {
  if (!rslIsPlainObject(llmDelta)) {
    return { ok: false, reason: 'llmDelta must be a plain object' };
  }
  const allowedKeys = new Set(['add', 'update', 'delete']);
  const keys = Object.keys(llmDelta);
  if (keys.length === 0) {
    return { ok: false, reason: 'llmDelta must specify at least one operation' };
  }
  for (const k of keys) {
    if (!allowedKeys.has(k)) {
      return { ok: false, reason: 'unknown llmDelta operation: ' + k };
    }
  }
  for (const mapOp of ['add', 'update']) {
    if (llmDelta[mapOp] !== undefined) {
      if (!rslIsPlainObject(llmDelta[mapOp])) {
        return { ok: false, reason: 'llmDelta.' + mapOp + ' must be a plain object' };
      }
      for (const p of Object.keys(llmDelta[mapOp])) {
        if (!rslSplitPath(p)) {
          return { ok: false, reason: 'invalid path in llmDelta.' + mapOp + ': ' + p };
        }
      }
    }
  }
  if (llmDelta.delete !== undefined) {
    if (!Array.isArray(llmDelta.delete)) {
      return { ok: false, reason: 'llmDelta.delete must be an array of paths' };
    }
    for (const p of llmDelta.delete) {
      if (!rslSplitPath(p)) {
        return { ok: false, reason: 'invalid path in llmDelta.delete: ' + String(p) };
      }
    }
  }
  return { ok: true, reason: '' };
}

function rslIsResolvedItem(item) {
  if (!rslIsPlainObject(item)) return false;
  return item.resolved === true || item.status === 'resolved' || item.status === 'closed';
}

function rslIsLockedItem(item) {
  return rslIsPlainObject(item) && item.locked === true;
}

function rslEnforceArrayCap(arr, maxItems) {
  if (!Array.isArray(arr) || typeof maxItems !== 'number' || maxItems < 0 || arr.length <= maxItems) {
    return arr;
  }
  const keep = new Array(arr.length).fill(true);
  let remaining = arr.length;

  // Pass 1: FIFO evict non-locked resolved items
  for (let i = 0; i < arr.length && remaining > maxItems; i++) {
    if (keep[i] && !rslIsLockedItem(arr[i]) && rslIsResolvedItem(arr[i])) {
      keep[i] = false;
      remaining--;
    }
  }
  // Pass 2: FIFO evict oldest non-locked active/other items
  for (let i = 0; i < arr.length && remaining > maxItems; i++) {
    if (keep[i] && !rslIsLockedItem(arr[i])) {
      keep[i] = false;
      remaining--;
    }
  }
  // Pass 3: only if locked items alone exceed cap, evict oldest locked items
  for (let i = 0; i < arr.length && remaining > maxItems; i++) {
    if (keep[i]) {
      keep[i] = false;
      remaining--;
    }
  }

  const out = [];
  for (let i = 0; i < arr.length; i++) {
    if (keep[i]) out.push(arr[i]);
  }
  return out;
}

function rslRedactDeep(value, redactFn) {
  if (typeof value === 'string') {
    const afterCustom = typeof redactFn === 'function' ? String(redactFn(value)) : value;
    return rslDefaultRedact(afterCustom);
  }
  if (Array.isArray(value)) {
    return value.map((item) => rslRedactDeep(item, redactFn));
  }
  if (rslIsPlainObject(value)) {
    const out = {};
    for (const k of Object.keys(value)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = rslRedactDeep(value[k], redactFn);
    }
    return out;
  }
  return value;
}

function rslEnforceCaps(value, caps, redactFn) {
  if (!rslIsPlainObject(caps)) return value;
  const maxItems = (typeof caps.maxItemsPerArray === 'number' && caps.maxItemsPerArray >= 0)
    ? Math.floor(caps.maxItemsPerArray)
    : null;
  const maxStr = (typeof caps.maxStringChars === 'number' && caps.maxStringChars >= 0)
    ? Math.floor(caps.maxStringChars)
    : null;

  function walk(node) {
    if (typeof node === 'string') {
      // Redact BEFORE truncating (GMC-2 B1 straddle-safe rule)
      const afterCustom = typeof redactFn === 'function' ? String(redactFn(node)) : node;
      const safe = rslDefaultRedact(afterCustom);
      if (maxStr !== null && safe.length > maxStr) {
        return safe.slice(0, maxStr);
      }
      return safe;
    }
    if (Array.isArray(node)) {
      const capped = maxItems !== null ? rslEnforceArrayCap(node, maxItems) : node;
      return capped.map((item) => walk(item));
    }
    if (rslIsPlainObject(node)) {
      const out = {};
      for (const k of Object.keys(node)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        out[k] = walk(node[k]);
      }
      return out;
    }
    return node;
  }

  return walk(value);
}

function rslApplyDeltaAndCommit(ledger, opts) {
  if (!rslIsPlainObject(ledger)) {
    throw new Error('rslApplyDeltaAndCommit requires a ledger object');
  }
  const cfg = rslIsPlainObject(opts) ? opts : {};
  const unitIndex = typeof cfg.unitIndex === 'number' && Number.isFinite(cfg.unitIndex)
    ? Math.floor(cfg.unitIndex)
    : 1;
  const unitId = typeof cfg.unitId === 'string' && cfg.unitId.length > 0
    ? cfg.unitId
    : ('unit_' + String(unitIndex));
  const unitText = cfg.unitText == null ? '' : String(cfg.unitText);
  const warnings = [];

  if (!rslIsPlainObject(ledger.snapshots)) ledger.snapshots = {};
  if (!Array.isArray(ledger.lockedFacts)) ledger.lockedFacts = [];

  // Inspect predecessor N-1 before loading base snapshot
  const predCheck = rslInspectPredecessor(ledger, unitIndex, cfg.unitIdFn);
  const committedStale = !predCheck.ok;
  if (committedStale) {
    warnings.push({
      code: 'STALE_PREDECESSOR',
      unitIndex,
      predecessorIndex: predCheck.predecessorIndex,
      message: 'Snapshot committed as stale: ' + predCheck.reason
    });
  }

  // Load clean base snapshot from N-1 (never N or later)
  let nextState = rslLoadBaseSnapshot(ledger, unitIndex, cfg.unitIdFn);

  // Stage A: deterministic patch
  if (rslIsPlainObject(cfg.detPatch)) {
    rslMergeDeep(nextState, cfg.detPatch);
  }

  // Track paths explicitly targeted by llmDelta for conflict reporting
  const llmTouchedPaths = new Set();

  // Stage B: optional fail-closed llmDelta
  if (cfg.llmDelta !== undefined && cfg.llmDelta !== null) {
    const check = rslValidateLlmDelta(cfg.llmDelta);
    if (!check.ok) {
      warnings.push({
        code: 'LLM_DELTA_REJECTED',
        message: check.reason
      });
    } else {
      if (cfg.llmDelta.add) {
        for (const p of Object.keys(cfg.llmDelta.add)) {
          llmTouchedPaths.add(p);
          rslSetByPath(nextState, p, rslDeepClone(cfg.llmDelta.add[p]));
        }
      }
      if (cfg.llmDelta.update) {
        for (const p of Object.keys(cfg.llmDelta.update)) {
          llmTouchedPaths.add(p);
          rslSetByPath(nextState, p, rslDeepClone(cfg.llmDelta.update[p]));
        }
      }
      if (cfg.llmDelta.delete) {
        for (const p of cfg.llmDelta.delete) {
          llmTouchedPaths.add(p);
          rslDeleteByPath(nextState, p);
        }
      }
    }
  }

  // Stage C: caps enforcement (redacts before truncating; FIFO eviction of resolved/oldest non-locked items)
  if (rslIsPlainObject(cfg.caps)) {
    nextState = rslEnforceCaps(nextState, cfg.caps, cfg.redactFn);
  }

  // Stage D: lockedFacts redaction (before cap/storage), immutability enforcement & conflict warning
  for (const lf of ledger.lockedFacts) {
    if (!rslIsPlainObject(lf) || typeof lf.path !== 'string' || !rslSplitPath(lf.path)) {
      continue;
    }
    let safeLockedValue = rslRedactDeep(rslDeepClone(lf.value), cfg.redactFn);
    if (rslIsPlainObject(cfg.caps)) {
      safeLockedValue = rslEnforceCaps(safeLockedValue, cfg.caps, cfg.redactFn);
    }
    lf.value = rslDeepClone(safeLockedValue);

    const cur = rslGetByPath(nextState, lf.path);
    const matchesLocked = cur.found && rslDeepEqual(cur.value, safeLockedValue);
    const touchedByLlm = llmTouchedPaths.has(lf.path);
    if (!matchesLocked || touchedByLlm) {
      if (!matchesLocked) {
        warnings.push({
          code: 'LOCKED_FACT_CONFLICT',
          id: lf.id || null,
          path: lf.path,
          message: 'Blocked modification of locked fact at ' + lf.path
        });
      }
      rslSetByPath(nextState, lf.path, rslDeepClone(safeLockedValue));
    }
  }

  // Stage E: commit snapshot, mark later snapshots stale, and recompute staleAfter
  const unitHash = rslHashUnit(unitText);
  const updatedAt = new Date().toISOString();
  ledger.snapshots[unitId] = {
    unitIndex,
    unitHash,
    updatedAt,
    mode: ledger.mode || 'deterministic',
    stale: committedStale,
    state: rslDeepClone(nextState)
  };
  ledger.state = rslDeepClone(nextState);
  ledger.cursor = unitId;

  for (const snapId of Object.keys(ledger.snapshots)) {
    const snap = ledger.snapshots[snapId];
    if (rslIsPlainObject(snap) && typeof snap.unitIndex === 'number' && snap.unitIndex > unitIndex) {
      snap.stale = true;
    }
  }

  let minStaleIndex = null;
  for (const snapId of Object.keys(ledger.snapshots)) {
    const snap = ledger.snapshots[snapId];
    if (rslIsPlainObject(snap) && typeof snap.unitIndex === 'number' && snap.stale === true) {
      if (minStaleIndex === null || snap.unitIndex < minStaleIndex) {
        minStaleIndex = snap.unitIndex;
      }
    }
  }
  ledger.staleAfter = minStaleIndex === null ? null : Math.max(0, minStaleIndex - 1);

  return {
    unitId,
    unitIndex,
    unitHash,
    staleAfter: ledger.staleAfter,
    warnings,
    state: ledger.state
  };
}

const RSL_FOLD_MAP = { '\u017F': 's', '\u0131': 'i', '\u0130': 'I', '\u212A': 'K', '\u0307': '-' };

function rslFoldCase(s) {
  return String(s).replace(/[\u017F\u0131\u0130\u212A\u0307]/g, (c) => RSL_FOLD_MAP[c]);
}

function rslNormalizeKeyName(k) {
  return rslFoldCase(k).toLowerCase().replace(/[-_\r\n\u2028\u2029]/g, '');
}

const RSL_SECRET_EXACT = new Set([
  'openaikey', 'xaikey', 'anthropickey', 'geminikey', 'githubkey', 'googlekey',
  'awskey', 'privatekey', 'secretkey', 'accesskey', 'authorization', 'passwd',
  'credential', 'credentials', 'pwd', 'pass', 'jwt', 'auth', 'sessionid'
]);

const RSL_KEY_STEMS = new Set([
  'openaikey', 'xaikey', 'anthropickey', 'geminikey', 'githubkey', 'googlekey',
  'awskey', 'privatekey', 'privkey', 'secretkey', 'accesskey'
]);

const RSL_STEM_MAX = 12;

const RSL_URL_PARAM_EXACT = new Set([
  'key', 'sig', 'signature', 'xamzsignature', 'xamzcredential', 'xamzsecuritytoken',
  'xgoogsignature', 'xgoogcredential', 'pwd', 'auth', 'idtokenhint', 'code'
]);

function rslKeyCharClass(c) {
  const x = c.charCodeAt(0);
  if (x >= 97 && x <= 122) return 'l';
  if (x >= 65 && x <= 90) return 'u';
  if (x >= 48 && x <= 57) return 'd';
  return (x < 128 || x === 0x2028 || x === 0x2029) ? 's' : 'l';
}

function rslNameWords(k) {
  const s = rslFoldCase(k);
  const words = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const t = rslKeyCharClass(s[i]);
    if (t === 's') {
      if (cur) words.push(cur.toLowerCase());
      cur = '';
      continue;
    }
    const prev = cur ? rslKeyCharClass(s[i - 1]) : 's';
    const next = i + 1 < s.length ? rslKeyCharClass(s[i + 1]) : 's';
    if (
      cur &&
      ((t === 'd') !== (prev === 'd') || (prev === 'l' && t === 'u') || (prev === 'u' && t === 'u' && next === 'l'))
    ) {
      words.push(cur.toLowerCase());
      cur = '';
    }
    cur += s[i];
  }
  if (cur) words.push(cur.toLowerCase());
  return words;
}

function rslHasProviderKeyWords(k) {
  const words = rslNameWords(k);
  for (let i = 0; i < words.length; i++) {
    let acc = '';
    for (let j = i; j < words.length; j++) {
      acc += words[j];
      if (acc.length > RSL_STEM_MAX) break;
      if (RSL_KEY_STEMS.has(acc)) return true;
    }
  }
  return false;
}

function rslIsSecretKey(key) {
  const norm = rslNormalizeKeyName(key);
  if (norm.endsWith('token')) return true;
  if (norm.includes('apikey') || norm.includes('secret') || norm.includes('password')) return true;
  if (norm.startsWith('bearer')) return true;
  if (RSL_SECRET_EXACT.has(norm)) return true;
  if (rslHasProviderKeyWords(key)) return true;
  if (norm.endsWith('cookie') || norm.endsWith('cookies')) return true;
  return false;
}

function rslDecodeParamName(raw) {
  let s = String(raw);
  if (!s.includes('%')) return s;
  for (let i = 0; i < 4; i++) {
    let d;
    try {
      d = decodeURIComponent(s);
    } catch (_) {
      return null;
    }
    if (d === s) return d;
    s = d;
  }
  return null;
}

function rslIsSecretUrlParamName(raw) {
  const decoded = rslDecodeParamName(raw);
  if (decoded === null) return true;
  if (!decoded) return false;
  const norm = rslNormalizeKeyName(decoded);
  if (!norm) return false;
  return rslIsSecretKey(decoded) || RSL_URL_PARAM_EXACT.has(norm);
}

function rslIsUrlTokenSensitive(tok) {
  const slashIdx = tok.indexOf('://');
  const authStart = slashIdx >= 0 ? slashIdx + 3 : (tok.startsWith('//') ? 2 : -1);
  if (authStart >= 0) {
    let authEnd = tok.length;
    for (let i = authStart; i < tok.length; i++) {
      const ch = tok[i];
      if (ch === '/' || ch === '?' || ch === '#') {
        authEnd = i;
        break;
      }
    }
    const auth = tok.slice(authStart, authEnd);
    if (auth.includes('@') && auth.indexOf('@') > 0) return true;
  }
  let qIdx = -1;
  for (let i = 0; i < tok.length; i++) {
    if (tok[i] === '?' || tok[i] === '#') {
      qIdx = i;
      break;
    }
  }
  if (qIdx < 0) return false;
  let j = qIdx;
  while (j < tok.length) {
    const sep = tok[j];
    if (sep !== '?' && sep !== '&' && sep !== '#' && sep !== ';') {
      j++;
      continue;
    }
    j++;
    const nameStart = j;
    while (j < tok.length && tok[j] !== '=' && tok[j] !== '?' && tok[j] !== '&' && tok[j] !== '#' && tok[j] !== ';') {
      j++;
    }
    const hasEq = j < tok.length && tok[j] === '=';
    const rawName = tok.slice(nameStart, j);
    const isPlainAnchor = sep === '#' && !hasEq && !(rawName.includes('%') && rslDecodeParamName(rawName) === null);
    if (rawName && !isPlainAnchor && rslIsSecretUrlParamName(rawName)) {
      return true;
    }
    while (j < tok.length && tok[j] !== '?' && tok[j] !== '&' && tok[j] !== '#' && tok[j] !== ';') {
      j++;
    }
  }
  return false;
}

const RSL_MULTILINE_USERINFO_RE = /[a-zA-Z][a-zA-Z0-9+.-]*:\/\/(?=[^/@])[\r\n\u2028\u2029]*[^/@\r\n\u2028\u2029][^/@\r\n\u2028\u2029:]*[\r\n\u2028\u2029]*:[\r\n\u2028\u2029]*(?:[^/@\r\n\u2028\u2029]+[\r\n\u2028\u2029]*)?@[^\s"'<>]*/g;
const RSL_URL_CANDIDATE_RE = /(?:[a-zA-Z][a-zA-Z0-9+.-]*:\/\/|\/\/|(?<![A-Za-z0-9._~%+/@-])(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?=[/?#]))[^\s<>"'\x60]*/g;

function rslRedactUrlsInText(str) {
  let s = str.replace(RSL_MULTILINE_USERINFO_RE, '[REDACTED]');
  s = s.replace(RSL_URL_CANDIDATE_RE, (match) => {
    let end = match.length;
    while (end > 0 && /[.,;:!?)\]}]/.test(match[end - 1])) end--;
    const coreTok = match.slice(0, end);
    const trail = match.slice(end);
    if (rslIsUrlTokenSensitive(coreTok)) {
      return '[REDACTED]' + trail;
    }
    return match;
  });
  return s;
}

function rslDefaultRedact(input) {
  let s = input == null ? '' : String(input);
  // Redact credentialed URLs (user:pass@host, TOKEN@host) and secret query/fragment URLs (scheme & bare-domain)
  s = rslRedactUrlsInText(s);
  // Redact common API key and token formats
  s = s.replace(/\bgithub_pat_[A-Za-z0-9_]{8,}\b/g, '[REDACTED]');
  s = s.replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED]');
  s = s.replace(/\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g, '[REDACTED]');
  s = s.replace(/\bxox[baprs]-[A-Za-z0-9-]{8,}\b/g, '[REDACTED]');
  s = s.replace(/\bya29\.[A-Za-z0-9._-]{8,}\b/g, '[REDACTED]');
  s = s.replace(/\bnpm_[A-Za-z0-9]{8,}\b/g, '[REDACTED]');
  s = s.replace(/\b(?:xai|sk|pk|rk)-[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]');
  s = s.replace(/\b(?:xai|sk|pk|rk|ghp|gho|ghu|ghs|ghr|glpat|hf)_[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]');
  s = s.replace(/\bAIza[A-Za-z0-9_-]{10,}\b/g, '[REDACTED]');
  s = s.replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}\b/gi, 'Bearer [REDACTED]');
  return s;
}

function rslBuildDigest(ledger, opts) {
  if (!rslIsPlainObject(ledger) || !ledger.enabled) {
    return '';
  }
  const cfg = rslIsPlainObject(opts) ? opts : {};
  let targetState = ledger.state || {};
  if (
    typeof cfg.unitId === 'string' &&
    rslIsPlainObject(ledger.snapshots) &&
    rslIsPlainObject(ledger.snapshots[cfg.unitId]) &&
    rslIsPlainObject(ledger.snapshots[cfg.unitId].state)
  ) {
    targetState = ledger.snapshots[cfg.unitId].state;
  }

  const raw = typeof cfg.serializer === 'function'
    ? String(cfg.serializer(rslSortKeysDeep(targetState), ledger))
    : JSON.stringify(rslSortKeysDeep(targetState));

  // Redact BEFORE truncation (GMC-2 B1 straddle-safe rule)
  let redacted = typeof cfg.redactFn === 'function' ? String(cfg.redactFn(raw)) : raw;
  redacted = rslDefaultRedact(redacted);

  const budget = (typeof ledger.charBudget === 'number' && Number.isFinite(ledger.charBudget) && ledger.charBudget > 0)
    ? Math.floor(ledger.charBudget)
    : 2400;

  if (redacted.length <= budget) {
    return redacted;
  }
  const marker = '[ledger truncated at ' + budget + ' chars]';
  if (budget <= marker.length) {
    return marker.slice(0, budget);
  }
  return redacted.slice(0, budget - marker.length) + marker;
}

function rslIsCredentialedUrl(value) {
  if (typeof value !== 'string') return false;
  return rslRedactUrlsInText(value) !== value;
}

function rslStripSecrets(value) {
  if (typeof value === 'string') return rslDefaultRedact(value);
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      if (typeof item === 'string' && rslIsCredentialedUrl(item)) continue;
      out.push(rslStripSecrets(item));
    }
    return out;
  }
  const out = {};
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (rslIsSecretKey(key)) continue;
    const v = value[key];
    if (typeof v === 'string' && rslIsCredentialedUrl(v)) continue;
    out[key] = rslStripSecrets(v);
  }
  return out;
}

function rslExportExtension(ledger, stripSecretsFn) {
  if (!rslIsPlainObject(ledger) || !ledger.enabled) {
    return undefined;
  }
  const cloned = rslDeepClone(ledger);
  let sanitized = rslStripSecrets(cloned);
  if (typeof stripSecretsFn === 'function') {
    sanitized = stripSecretsFn(sanitized);
  }
  return sanitized;
}
// END ROLLING_LEDGER_CORE

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    rslCreateEnvelope,
    rslHashUnit,
    rslLoadBaseSnapshot,
    rslApplyDeltaAndCommit,
    rslBuildDigest,
    rslExportExtension
  };
}
