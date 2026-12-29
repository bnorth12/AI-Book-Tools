// Rolling State Ledger — Shared Core Envelope (Phase 0)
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
    if (!rslIsPlainObject(cur[p])) {
      cur[p] = {};
    }
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = value;
  return true;
}

function rslDeleteByPath(obj, pathStr) {
  const parts = rslSplitPath(pathStr);
  if (!parts || !rslIsPlainObject(obj)) return false;
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!rslIsPlainObject(cur[p])) return false;
    cur = cur[p];
  }
  const last = parts[parts.length - 1];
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
    if (rslIsPlainObject(val) && rslIsPlainObject(target[key])) {
      rslMergeDeep(target[key], val);
    } else {
      target[key] = rslDeepClone(val);
    }
  }
  return target;
}

function rslSortKeysDeep(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => rslSortKeysDeep(item));
  const out = {};
  for (const key of Object.keys(value).sort()) {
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
        if (snapshots[prevId] && rslIsPlainObject(snapshots[prevId].state)) {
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
      const safe = typeof redactFn === 'function' ? String(redactFn(node)) : node;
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

  // Stage C: caps enforcement (FIFO eviction of resolved/oldest non-locked items)
  if (rslIsPlainObject(cfg.caps)) {
    nextState = rslEnforceCaps(nextState, cfg.caps, cfg.redactFn);
  }

  // Stage D: lockedFacts immutability enforcement & conflict warning
  for (const lf of ledger.lockedFacts) {
    if (!rslIsPlainObject(lf) || typeof lf.path !== 'string' || !rslSplitPath(lf.path)) {
      continue;
    }
    const cur = rslGetByPath(nextState, lf.path);
    const matchesLocked = cur.found && rslDeepEqual(cur.value, lf.value);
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
      rslSetByPath(nextState, lf.path, rslDeepClone(lf.value));
    }
  }

  // Stage E: commit snapshot and mark later snapshots stale
  const unitHash = rslHashUnit(unitText);
  const updatedAt = new Date().toISOString();
  ledger.snapshots[unitId] = {
    unitIndex,
    unitHash,
    updatedAt,
    mode: ledger.mode || 'deterministic',
    stale: false,
    state: rslDeepClone(nextState)
  };
  ledger.state = rslDeepClone(nextState);
  ledger.cursor = unitId;

  let hasLaterSnapshot = false;
  for (const snapId of Object.keys(ledger.snapshots)) {
    const snap = ledger.snapshots[snapId];
    if (rslIsPlainObject(snap) && typeof snap.unitIndex === 'number' && snap.unitIndex > unitIndex) {
      snap.stale = true;
      hasLaterSnapshot = true;
    }
  }
  if (hasLaterSnapshot) {
    ledger.staleAfter = (ledger.staleAfter === null || ledger.staleAfter === undefined)
      ? unitIndex
      : Math.min(ledger.staleAfter, unitIndex);
  }

  return {
    unitId,
    unitIndex,
    unitHash,
    staleAfter: ledger.staleAfter,
    warnings,
    state: ledger.state
  };
}

function rslDefaultRedact(input) {
  let s = input == null ? '' : String(input);
  // Redact credentialed URLs (userinfo user:pass@host)
  s = s.replace(/[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/\s@"'<>]+:[^/\s@"'<>]*@[^\s"'<>]*/g, '[REDACTED]');
  // Redact URLs carrying secret query/fragment parameters
  s = s.replace(
    /[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s"'<>]*[?&#][^"'<>\s]*(?:api[_-]?key|secret|password|passwd|token|authorization|bearer)[^"'<>\s]*/gi,
    '[REDACTED]'
  );
  // Redact common API key and token formats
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

function rslIsSecretKey(key) {
  const norm = String(key)
    .replace(/[-_\r\n\u2028\u2029]/g, '')
    .replace(/\u212A/g, 'k')
    .toLowerCase();
  if (norm.endsWith('token')) return true;
  if (norm.includes('apikey') || norm.includes('secret') || norm.includes('password')) return true;
  if (norm === 'passwd' || norm === 'authorization' || norm === 'bearer') return true;
  if (/^(?:openai|xai|anthropic|gemini|github|google|aws|private|secret|access)key$/.test(norm)) return true;
  return false;
}

function rslIsCredentialedUrl(value) {
  if (typeof value !== 'string') return false;
  if (/:\/\/[^/@\r\n]+:[^/@\r\n]*@/.test(value)) return true;
  if (
    /(?:\/\/|[A-Za-z0-9-]+\.[A-Za-z]{2})[^\r\n]*[?&#][^?&=#\r\n]*(?:api[_-]?key|secret|password|passwd|token|authorization|bearer)[-_]*=/i.test(value)
  ) {
    return true;
  }
  return false;
}

function rslStripSecrets(value) {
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
