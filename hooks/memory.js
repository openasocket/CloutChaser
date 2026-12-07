'use strict';
// Unified $CREW_CONFIG_DIR (~/.config/crew) 3-Tier Memory & Self-Improvement Engine
// for CloutChaser (Viral Vic):
//   - Canonical commercial & enclave storage paths (zero divergent memory roots)
//   - Unified < 4096-byte LF-only, guard-scrubbed JSONL record envelope
//   - Tier 1 bounded buckets (preferences <= 32, insights <= 64, learned-skills <= 16, dead-ends <= 64)
//     with pinned immunity, INV-15 failureHash deduplication, and anti-rut staleness decay
//   - Tier 2 team memory + Hard Compliance Compartment Wall (CMMC / FinSec / HIPAA isolation)
//   - Tier 3 deviation-driven turn injection (<= 2500 tok hard ceiling), Training-Free GRPO
//     passive scoring (grpo-signals.jsonl), Anti-Memory-Poisoning Gate (Memory Write Authority),
//     and full 5-verb Memory Inspector (inspect/list, pin, edit, forget, reset).
// Zero external dependencies, Node >= 18.

const fs = require('fs');
const path = require('path');
const { createHash, randomBytes } = require('crypto');
const {
  isPlainObject,
  assertNoAncestorSymlinks,
  readRegularFileBounded,
  writeAtomicNoFollow,
  appendFileNoFollow,
} = require('../lib/fs-safe');
const { crewConfigDir, estimateTokens } = require('./lib');
const {
  MAX_JSONL_BYTES,
  VALID_COMPLIANCE_POSTURES,
  checkSensitiveOrRegulated,
  sanitizeText,
  sanitizeStringList,
} = require('./ledger');

const PERSONA_ID = 'cloutchaser';
const SAFE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const REGULATED_CLASSIFICATIONS = new Set(['cmmc', 'finsec', 'hipaa']);

const BUCKET_CAPS = {
  preferences: 32,
  insights: 64,
  'learned-skills': 16,
  'dead-ends': 64,
};

const TIER1_BUCKETS = ['preferences', 'insights', 'learned-skills', 'dead-ends'];
const PROTECTED_BUCKETS = new Set(['preferences', 'learned-skills']);

const UNTRUSTED_SOURCES = new Set([
  'untrusted_external_human',
  'untrusted_event',
  'untrusted_cross_effort',
]);

const UNTRUSTED_BOUNDARY_TAG_RE = /<\/?untrusted_(?:external_human|event|cross_effort)_data\b/i;

const DEFAULT_INJECTION_TOKENS = 1800;
const MAX_INJECTION_TOKENS = 2500;
const MAX_MEMORY_JSONL_BYTES = 4 * 1024 * 1024;
const MAX_MEMORY_DOC_BYTES = 512 * 1024;

function validateSlugOrThrow(value, fieldName) {
  const s = String(value || '').trim();
  if (!SAFE_ID_RE.test(s)) {
    throw new Error(`Invalid ${fieldName} ("${s.slice(0, 32)}"): must match /^[a-z0-9][a-z0-9_-]{0,63}$/i`);
  }
  return s;
}

function normalizeClassification(raw, fallback = 'commercial') {
  const v = String(raw || '').trim().toLowerCase();
  if (!v) return fallback;
  if (!VALID_COMPLIANCE_POSTURES.includes(v)) {
    throw new Error(`Invalid classification "${v}": expected commercial, cmmc, finsec, or hipaa`);
  }
  return v;
}

function normalizeBucket(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'preferences' || v === 'preference' || v === 'prefs') return 'preferences';
  if (v === 'insights' || v === 'insight') return 'insights';
  if (v === 'learned-skills' || v === 'learned_skills' || v === 'learnedskills' || v === 'skills' || v === 'skill') {
    return 'learned-skills';
  }
  if (v === 'dead-ends' || v === 'dead_ends' || v === 'deadends') return 'dead-ends';
  if (v === 'causal-graph' || v === 'causal_graph') return 'causal-graph';
  if (v === 'grpo-signals' || v === 'grpo_signals' || v === 'grpo') return 'grpo-signals';
  return null;
}

// Canonical $CREW_CONFIG_DIR path resolution (commercial vs regulated enclave).
function resolveMemoryPaths(options = {}) {
  const env = options.env || process.env;
  const root = crewConfigDir(env);

  const hasExplicitEnclave = options.enclaveId !== undefined && options.enclaveId !== null && String(options.enclaveId).trim() !== '';
  const classification = normalizeClassification(options.classification, hasExplicitEnclave ? 'cmmc' : 'commercial');
  const teamSlug = options.teamSlug !== undefined && options.teamSlug !== null && String(options.teamSlug).trim() !== ''
    ? validateSlugOrThrow(options.teamSlug, 'teamSlug')
    : 'default';

  const isRegulated = REGULATED_CLASSIFICATIONS.has(classification) || hasExplicitEnclave;

  if (!isRegulated) {
    const memoryRoot = path.join(root, 'memory');
    const agentDir = path.join(memoryRoot, 'agents', PERSONA_ID);
    const teamDir = path.join(memoryRoot, 'teams', teamSlug);
    return {
      root,
      scope: 'commercial',
      isRegulated: false,
      classification: 'commercial',
      enclaveId: '',
      teamSlug,
      agentDir,
      preferencesFile: path.join(agentDir, 'preferences.jsonl'),
      insightsFile: path.join(agentDir, 'insights.jsonl'),
      learnedSkillsDir: path.join(agentDir, 'learned-skills'),
      deadEndsFile: path.join(agentDir, 'dead-ends.jsonl'),
      teamDir,
      canonTruthFile: path.join(teamDir, 'canon-truth.json'),
      causalGraphFile: path.join(teamDir, 'causal-graph.jsonl'),
      grpoSignalsFile: path.join(memoryRoot, 'grpo-signals.jsonl'),
    };
  }

  const enclaveId = hasExplicitEnclave
    ? validateSlugOrThrow(options.enclaveId, 'enclaveId')
    : validateSlugOrThrow(classification, 'enclaveId');

  const enclaveDir = path.join(root, 'enclaves', enclaveId);
  const agentDir = path.join(enclaveDir, 'memory', 'agents', PERSONA_ID);
  const teamDir = path.join(enclaveDir, 'team-memory');

  return {
    root,
    scope: `enclave:${enclaveId}`,
    isRegulated: true,
    classification,
    enclaveId,
    teamSlug,
    enclaveDir,
    agentDir,
    preferencesFile: path.join(agentDir, 'preferences.jsonl'),
    insightsFile: path.join(agentDir, 'insights.jsonl'),
    learnedSkillsDir: path.join(agentDir, 'learned-skills'),
    deadEndsFile: path.join(agentDir, 'dead-ends.jsonl'),
    teamDir,
    canonTruthFile: path.join(teamDir, 'canon-truth.json'),
    causalGraphFile: path.join(teamDir, 'causal-graph.jsonl'),
    grpoSignalsFile: path.join(enclaveDir, 'grpo-signals.jsonl'),
  };
}

function clampUnit(value, fallback = 0.85, min = 0.05, max = 1.0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return +Math.min(max, Math.max(min, n)).toFixed(4);
}

function sanitizeIso(raw, fallbackIso) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(s)) return s;
  return fallbackIso || new Date().toISOString();
}

function containsUntrustedBoundaryTag(value, depth = 0, state = null) {
  const ctx = state || { seen: new WeakSet(), nodes: 0 };
  if (depth > 8 || ctx.nodes >= 10000 || value === null || value === undefined) return false;
  ctx.nodes += 1;
  if (typeof value === 'string') return UNTRUSTED_BOUNDARY_TAG_RE.test(value);
  if (typeof value === 'object') {
    if (ctx.seen.has(value)) return false;
    ctx.seen.add(value);
  }
  if (Array.isArray(value)) return value.some((v) => containsUntrustedBoundaryTag(v, depth + 1, ctx));
  if (typeof value === 'object') {
    for (const v of Object.values(value)) {
      if (containsUntrustedBoundaryTag(v, depth + 1, ctx)) return true;
    }
  }
  return false;
}

function computeFailureHash(entry = {}) {
  const explicit = String(entry.failureHash || '').trim().toLowerCase();
  if (/^[a-f0-9]{8,64}$/.test(explicit)) return explicit.slice(0, 16);
  const basis = String(entry.failureSignature || entry.summary || entry.action || 'unknown')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return createHash('sha256').update(basis).digest('hex').slice(0, 16);
}

function defaultIdForBucket(bucket) {
  const prefix =
    bucket === 'preferences' ? 'PREF'
      : bucket === 'insights' ? 'INS'
        : bucket === 'learned-skills' ? 'SKL'
          : bucket === 'dead-ends' ? 'DEAD'
            : bucket === 'causal-graph' ? 'CAUS'
              : 'GRPO';
  const rand = createHash('sha256')
    .update(`${prefix}:${Date.now()}:${randomBytes(6).toString('hex')}`)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
  return `${prefix}-${rand}`;
}

function slugifySkillName(raw, fallbackId) {
  const base = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+/, '')
    .replace(/(?<!-)-+$/, '')
    .slice(0, 48);
  if (base && SAFE_ID_RE.test(base)) return base;
  return String(fallbackId || 'skill').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
}

// Anti-rut staleness decay: pinned entries are completely immune from decay and eviction.
function computeEffectiveConfidence(record = {}, nowMs = Date.now()) {
  const base = clampUnit(record.confidence, 0.85);
  if (record.pinned === true) return base;

  const refIso = record.lastUsedAt || record.lastConfirmedIso || record.createdAtIso;
  const refMs = Date.parse(refIso);
  if (!Number.isFinite(refMs)) return base;

  const ageDays = Math.max(0, (nowMs - refMs) / (24 * 60 * 60 * 1000));
  const halfLifeDays = record.bucket === 'preferences' ? 30 : 60;
  const decayed = base * Math.pow(0.5, ageDays / halfLifeDays);
  return +Math.max(0.1, Math.min(1.0, decayed)).toFixed(4);
}

// Builds a canonical unified JSONL record envelope and guarantees < 4096 UTF-8 bytes, LF-only, censored.
function buildUnifiedRecord(bucket, entry = {}, paths, writeContext = {}) {
  const nowIso = sanitizeIso(writeContext.nowIso, new Date().toISOString());
  const id = sanitizeText(String(entry.id || defaultIdForBucket(bucket)), 40) || defaultIdForBucket(bucket);
  const createdAtIso = sanitizeIso(entry.createdAtIso, nowIso);
  const lastConfirmedIso = sanitizeIso(entry.lastConfirmedIso, nowIso);
  const confidence = clampUnit(entry.confidence, 0.85);
  const grpoScore = clampUnit(entry.grpoScore !== undefined ? entry.grpoScore : confidence, confidence);
  const sourceTrust = String(writeContext.sourceTrust || entry.trustTier || 'verified-outcome')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-');
  const trustTier = sanitizeText(sourceTrust || 'verified-outcome', 32) || 'verified-outcome';

  const record = {
    id,
    personaId: PERSONA_ID,
    bucket,
    scope: paths.scope,
    trustTier,
    classification: paths.classification,
    confidence,
    grpoScore,
    supersedes: entry.supersedes ? sanitizeText(String(entry.supersedes), 40) : null,
    createdAtIso,
    lastConfirmedIso,
    summary: sanitizeText(String(entry.summary || entry.title || ''), 480),
    tags: sanitizeStringList(entry.tags, 16, 40).map((t) => t.toLowerCase()),
  };

  if (bucket === 'preferences') {
    record.pinned = Boolean(entry.pinned);
    record.lastUsedAt = sanitizeIso(entry.lastUsedAt, lastConfirmedIso);
  } else if (bucket === 'insights') {
    record.pinned = Boolean(entry.pinned);
    record.domain = sanitizeText(String(entry.domain || 'general'), 64).toLowerCase() || 'general';
    record.context = sanitizeText(String(entry.context || ''), 320);
    record.hypothesis = sanitizeText(String(entry.hypothesis || ''), 320);
    record.action = sanitizeText(String(entry.action || ''), 320);
    record.verifiedOutcome = sanitizeText(String(entry.verifiedOutcome || ''), 320);
  } else if (bucket === 'dead-ends') {
    record.pinned = Boolean(entry.pinned);
    record.failureHash = computeFailureHash(entry);
    record.occurrences = Math.max(1, Math.trunc(Number(entry.occurrences) || 1));
  } else if (bucket === 'learned-skills') {
    record.pinned = Boolean(entry.pinned);
    record.slug = slugifySkillName(entry.slug || entry.name || entry.summary, id);
  } else if (bucket === 'causal-graph') {
    record.from = sanitizeText(String(entry.from || PERSONA_ID).toLowerCase(), 32) || PERSONA_ID;
    record.to = sanitizeText(String(entry.to || 'storyteller').toLowerCase(), 64);
    record.domain = sanitizeText(String(entry.domain || 'launch'), 64);
    record.verifiedOutcome = sanitizeText(String(entry.verifiedOutcome || ''), 320);
  } else if (bucket === 'grpo-signals') {
    record.targetId = sanitizeText(String(entry.targetId || ''), 40);
    record.delta = Number.isFinite(Number(entry.delta)) ? +Number(entry.delta).toFixed(4) : 0;
    if (entry.signal && typeof entry.signal === 'object') {
      const cleanSignal = {};
      for (const [k, v] of Object.entries(entry.signal)) {
        const ck = sanitizeText(k, 32);
        if (!ck) continue;
        if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) {
          cleanSignal[ck] = v;
        } else if (typeof v === 'string') {
          cleanSignal[ck] = sanitizeText(v, 80);
        }
      }
      record.signal = cleanSignal;
    }
  }

  return record;
}

function serializeBoundedJsonlLine(record) {
  const clone = { ...record };
  const shrinkFields = ['verifiedOutcome', 'action', 'hypothesis', 'context', 'summary'];

  let line = JSON.stringify(clone).replace(/\r/g, '') + '\n';
  for (const field of shrinkFields) {
    while (Buffer.byteLength(line, 'utf8') >= MAX_JSONL_BYTES && typeof clone[field] === 'string' && clone[field].length > 24) {
      clone[field] = clone[field].slice(0, Math.floor(clone[field].length * 0.65));
      line = JSON.stringify(clone).replace(/\r/g, '') + '\n';
    }
  }
  if (Buffer.byteLength(line, 'utf8') >= MAX_JSONL_BYTES) {
    clone.tags = Array.isArray(clone.tags) ? clone.tags.slice(0, 4) : [];
    clone.summary = String(clone.summary || '').slice(0, 120);
    line = JSON.stringify(clone).replace(/\r/g, '') + '\n';
  }

  if (Buffer.byteLength(line, 'utf8') >= MAX_JSONL_BYTES) {
    return { ok: false, reason: `Serialized JSONL record exceeds strict < ${MAX_JSONL_BYTES}-byte limit` };
  }
  if (line.includes('\r')) {
    return { ok: false, reason: 'CRLF (\\r) detected in serialized memory JSONL line' };
  }
  const sensitiveErr = checkSensitiveOrRegulated(line);
  if (sensitiveErr) {
    return { ok: false, reason: `Censorship guard rejected memory record: ${sensitiveErr}` };
  }
  return { ok: true, line, record: clone };
}

function readJsonlRecords(filePath, filterCommercialOnly = false) {
  if (!filePath) return [];
  const records = [];
  try {
    const raw = readRegularFileBounded(filePath, MAX_MEMORY_JSONL_BYTES, 'memory JSONL');
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('{')) continue;
      try {
        const parsed = JSON.parse(t);
        if (!isPlainObject(parsed)) continue;
        if (filterCommercialOnly) {
          const cls = String(parsed.classification || 'commercial').toLowerCase();
          const sc = String(parsed.scope || 'commercial').toLowerCase();
          if (REGULATED_CLASSIFICATIONS.has(cls) || sc.startsWith('enclave:')) continue;
        }
        records.push(parsed);
      } catch { /* skip malformed line */ }
    }
  } catch { /* ignore unreadable, missing, or unsafe file */ }
  return records;
}

function writeJsonlRecordsAtomic(filePath, records) {
  assertNoAncestorSymlinks(filePath, 'memory JSONL');
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const lines = [];
  for (const rec of records) {
    const ser = serializeBoundedJsonlLine(rec);
    if (!ser.ok) {
      throw new Error(ser.reason);
    }
    lines.push(ser.line);
  }
  writeAtomicNoFollow(filePath, lines.join(''), 'memory JSONL', 0o600);
}

function unlinkRegularFileNoFollow(filePath, label = 'memory file') {
  assertNoAncestorSymlinks(filePath, label);
  let st;
  try {
    st = fs.lstatSync(filePath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return false;
    throw err;
  }
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing symlink at ${label}: ${filePath}`);
  }
  if (!st.isFile()) return false;
  fs.unlinkSync(filePath);
  return true;
}

// Learned skills are stored as human-editable Markdown files with YAML frontmatter under learned-skills/<slug>.md.
function serializeLearnedSkillMarkdown(record, bodyText = '') {
  const cleanBody = sanitizeText(String(bodyText || record.summary || ''), 2000);
  const frontmatter = [
    '---',
    `id: ${JSON.stringify(record.id)}`,
    `personaId: ${JSON.stringify(PERSONA_ID)}`,
    `bucket: "learned-skills"`,
    `slug: ${JSON.stringify(record.slug)}`,
    `scope: ${JSON.stringify(record.scope)}`,
    `trustTier: ${JSON.stringify(record.trustTier)}`,
    `classification: ${JSON.stringify(record.classification)}`,
    `confidence: ${record.confidence}`,
    `grpoScore: ${record.grpoScore}`,
    `pinned: ${record.pinned ? 'true' : 'false'}`,
    `supersedes: ${record.supersedes ? JSON.stringify(record.supersedes) : 'null'}`,
    `createdAtIso: ${JSON.stringify(record.createdAtIso)}`,
    `lastConfirmedIso: ${JSON.stringify(record.lastConfirmedIso)}`,
    `summary: ${JSON.stringify(record.summary)}`,
    `tags: ${JSON.stringify(record.tags || [])}`,
    '---',
    '',
    `# ${record.summary || record.slug}`,
    '',
    cleanBody,
    '',
  ].join('\n').replace(/\r/g, '');

  const sensitiveErr = checkSensitiveOrRegulated(frontmatter);
  if (sensitiveErr) {
    return { ok: false, reason: `Censorship guard rejected learned-skill markdown: ${sensitiveErr}` };
  }
  return { ok: true, markdown: frontmatter };
}

function parseLearnedSkillMarkdown(raw, filePath) {
  const text = String(raw || '').replace(/\r/g, '');
  const meta = {};
  let body = text.trim();
  if (text.startsWith('---\n')) {
    const closeIdx = text.indexOf('\n---', 4);
    if (closeIdx !== -1) {
      const afterClose = closeIdx + 4;
      const validClose = afterClose === text.length || text[afterClose] === '\n';
      if (validClose) {
        const fmBlock = text.slice(4, closeIdx);
        body = text.slice(afterClose === text.length ? afterClose : afterClose + 1).trim();
        for (const line of fmBlock.split('\n')) {
          const idx = line.indexOf(':');
          if (idx <= 0) continue;
          const k = line.slice(0, idx).trim();
          const rawVal = line.slice(idx + 1).trim();
          try {
            meta[k] = JSON.parse(rawVal);
          } catch {
            meta[k] = rawVal.replace(/^['"]|['"]$/g, '');
          }
        }
      }
    }
  }
  const slug = meta.slug || path.basename(filePath, '.md');
  return {
    id: String(meta.id || `SKL-${slug}`),
    personaId: PERSONA_ID,
    bucket: 'learned-skills',
    slug,
    scope: String(meta.scope || 'commercial'),
    trustTier: String(meta.trustTier || 'verified-outcome'),
    classification: String(meta.classification || 'commercial'),
    confidence: clampUnit(meta.confidence, 0.85),
    grpoScore: clampUnit(meta.grpoScore, 0.85),
    pinned: Boolean(meta.pinned),
    supersedes: meta.supersedes || null,
    createdAtIso: String(meta.createdAtIso || ''),
    lastConfirmedIso: String(meta.lastConfirmedIso || ''),
    summary: String(meta.summary || slug),
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    content: body,
    filePath,
  };
}

function readLearnedSkills(dirPath, filterCommercialOnly = false) {
  if (!dirPath) return [];
  const items = [];
  try {
    assertNoAncestorSymlinks(dirPath, 'learned-skills directory');
    const dirStat = fs.lstatSync(dirPath);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return [];
    const files = fs.readdirSync(dirPath).filter((f) => f.endsWith('.md')).sort().slice(0, 256);
    for (const f of files) {
      const fp = path.join(dirPath, f);
      try {
        const raw = readRegularFileBounded(fp, MAX_MEMORY_DOC_BYTES, 'learned-skill markdown');
        const rec = parseLearnedSkillMarkdown(raw, fp);
        if (filterCommercialOnly) {
          const cls = String(rec.classification || 'commercial').toLowerCase();
          const sc = String(rec.scope || 'commercial').toLowerCase();
          if (REGULATED_CLASSIFICATIONS.has(cls) || sc.startsWith('enclave:')) continue;
        }
        items.push(rec);
      } catch { /* skip malformed or unsafe skill file */ }
    }
  } catch { /* ignore */ }
  return items;
}

function evictToCap(records, cap, nowMs = Date.now()) {
  if (records.length <= cap) return records;
  const pinned = records.filter((r) => r.pinned === true);
  const unpinned = records.filter((r) => r.pinned !== true);
  unpinned.sort((a, b) => {
    const sa = computeEffectiveConfidence(a, nowMs) * 0.6 + clampUnit(a.grpoScore, 0.5) * 0.4;
    const sb = computeEffectiveConfidence(b, nowMs) * 0.6 + clampUnit(b.grpoScore, 0.5) * 0.4;
    if (sa !== sb) return sb - sa;
    return String(b.lastConfirmedIso || '').localeCompare(String(a.lastConfirmedIso || ''));
  });
  const keepUnpinnedCount = Math.max(0, cap - pinned.length);
  return [...pinned.slice(0, cap), ...unpinned.slice(0, keepUnpinnedCount)];
}

// Validates Hard Compliance Compartment Wall consistency between entry and writeContext.
function checkCompartmentWritePolicy(entry = {}, writeContext = {}) {
  const hasEntryCls = entry.classification !== undefined && entry.classification !== null && String(entry.classification).trim() !== '';
  const hasCtxCls = writeContext.classification !== undefined && writeContext.classification !== null && String(writeContext.classification).trim() !== '';
  const hasEnclave = Boolean(String(writeContext.enclaveId || entry.enclaveId || '').trim());

  const entryCls = hasEntryCls ? normalizeClassification(entry.classification) : null;
  const ctxCls = hasCtxCls ? normalizeClassification(writeContext.classification) : null;

  // Commercial writes cannot enter regulated enclaves.
  if (ctxCls === 'commercial' && hasEnclave) {
    return {
      ok: false,
      reason: 'Hard Compliance Compartment Wall: commercial writes cannot enter a regulated enclave',
    };
  }
  if (entryCls === 'commercial' && (hasEnclave || (ctxCls && REGULATED_CLASSIFICATIONS.has(ctxCls)))) {
    return {
      ok: false,
      reason: 'Hard Compliance Compartment Wall: commercial entry cannot be written into a regulated enclave',
    };
  }

  // Regulated writes cannot target commercial $CREW_CONFIG_DIR/memory/ paths.
  if (entryCls && REGULATED_CLASSIFICATIONS.has(entryCls) && (ctxCls === 'commercial' || writeContext.targetScope === 'commercial')) {
    return {
      ok: false,
      reason: 'Hard Compliance Compartment Wall: regulated entry cannot target commercial $CREW_CONFIG_DIR/memory/ paths',
    };
  }
  if (writeContext.targetScope === 'commercial' && (hasEnclave || (ctxCls && REGULATED_CLASSIFICATIONS.has(ctxCls)))) {
    return {
      ok: false,
      reason: 'Hard Compliance Compartment Wall: regulated writes cannot target commercial memory scope',
    };
  }

  const resolvedClassification = ctxCls || entryCls || (hasEnclave ? 'cmmc' : 'commercial');
  const resolvedEnclaveId = writeContext.enclaveId || entry.enclaveId || (REGULATED_CLASSIFICATIONS.has(resolvedClassification) ? resolvedClassification : '');

  const paths = resolveMemoryPaths({
    env: writeContext.env || process.env,
    classification: resolvedClassification,
    enclaveId: resolvedEnclaveId,
    teamSlug: writeContext.teamSlug || 'default',
  });

  // Final defense-in-depth path assertion.
  const isEnclavePath = paths.agentDir.includes(`${path.sep}enclaves${path.sep}`);
  if (REGULATED_CLASSIFICATIONS.has(resolvedClassification) && !isEnclavePath) {
    return {
      ok: false,
      reason: 'Hard Compliance Compartment Wall: regulated memory must resolve under enclaves/<enclave-id>/',
    };
  }
  if (resolvedClassification === 'commercial' && isEnclavePath) {
    return {
      ok: false,
      reason: 'Hard Compliance Compartment Wall: commercial memory must not resolve under enclaves/',
    };
  }

  return { ok: true, paths };
}

// Tier 1 writer with Anti-Memory-Poisoning Gate, Hard Compliance Compartment Wall, censorship, and bucket caps.
function writeMemoryEntry(bucketRaw, entry = {}, writeContext = {}) {
  const bucket = normalizeBucket(bucketRaw);
  if (!bucket || !TIER1_BUCKETS.includes(bucket)) {
    return { ok: false, blocked: true, reason: `Unsupported Tier 1 memory bucket: "${bucketRaw}"` };
  }

  // 1. Anti-Memory-Poisoning Gate (Memory Write Authority)
  const sourceTrust = String(writeContext.sourceTrust || '').trim().toLowerCase();
  if (PROTECTED_BUCKETS.has(bucket)) {
    if (UNTRUSTED_SOURCES.has(sourceTrust)) {
      return {
        ok: false,
        blocked: true,
        reason: `Anti-Memory-Poisoning Gate: sourceTrust="${sourceTrust}" is forbidden from mutating "${bucket}"`,
      };
    }
    if (containsUntrustedBoundaryTag(entry) || containsUntrustedBoundaryTag(writeContext.rawPayload)) {
      return {
        ok: false,
        blocked: true,
        reason: `Anti-Memory-Poisoning Gate: untrusted boundary data tag detected; direct mutation of "${bucket}" is blocked`,
      };
    }
  }

  // 2. Hard Compliance Compartment Wall & Canonical Path Resolution
  let wall;
  try {
    wall = checkCompartmentWritePolicy(entry, writeContext);
  } catch (err) {
    return { ok: false, blocked: true, reason: err.message };
  }
  if (!wall.ok) {
    return { ok: false, blocked: true, reason: wall.reason };
  }
  const { paths } = wall;

  // 3. Build unified censored record
  const record = buildUnifiedRecord(bucket, entry, paths, writeContext);
  if (!record.summary) {
    return { ok: false, blocked: true, reason: 'Memory entry summary is empty after sanitization' };
  }

  const nowMs = Number.isFinite(Date.parse(writeContext.nowIso)) ? Date.parse(writeContext.nowIso) : Date.now();

  // 4. Persist into canonical Tier 1 bucket
  if (bucket === 'learned-skills') {
    const targetFile = path.join(paths.learnedSkillsDir, `${record.slug}.md`);
    assertNoAncestorSymlinks(targetFile, 'learned-skill markdown');
    fs.mkdirSync(paths.learnedSkillsDir, { recursive: true, mode: 0o700 });
    const mdSer = serializeLearnedSkillMarkdown(record, entry.content || entry.body || record.summary);
    if (!mdSer.ok) return { ok: false, blocked: true, reason: mdSer.reason };

    writeAtomicNoFollow(targetFile, mdSer.markdown, 'learned-skill markdown', 0o600);

    // Enforce <= 16 learned-skills cap strictly (pinned immune when unpinned exist)
    const after = readLearnedSkills(paths.learnedSkillsDir, !paths.isRegulated);
    if (after.length > BUCKET_CAPS['learned-skills']) {
      const keep = evictToCap(after, BUCKET_CAPS['learned-skills'], nowMs);
      const keepSlugs = new Set(keep.map((k) => k.slug));
      for (const item of after) {
        if (!keepSlugs.has(item.slug) && item.filePath) {
          unlinkRegularFileNoFollow(item.filePath, 'learned-skill markdown');
        }
      }
    }

    return { ok: true, bucket, record, path: targetFile, scope: paths.scope };
  }

  const filePath =
    bucket === 'preferences' ? paths.preferencesFile
      : bucket === 'insights' ? paths.insightsFile
        : paths.deadEndsFile;

  const serCheck = serializeBoundedJsonlLine(record);
  if (!serCheck.ok) {
    return { ok: false, blocked: true, reason: serCheck.reason };
  }

  let existing = readJsonlRecords(filePath, !paths.isRegulated);
  let stored = serCheck.record;

  if (bucket === 'dead-ends') {
    // INV-15 failureHash deduplication
    const dupIdx = existing.findIndex((r) => r.failureHash && r.failureHash === stored.failureHash);
    if (dupIdx >= 0) {
      const prev = existing[dupIdx];
      stored = {
        ...prev,
        ...stored,
        id: prev.id,
        createdAtIso: prev.createdAtIso || stored.createdAtIso,
        occurrences: (Number(prev.occurrences) || 1) + 1,
        pinned: Boolean(prev.pinned || stored.pinned),
      };
      existing[dupIdx] = stored;
    } else {
      existing.push(stored);
    }
  } else {
    const idIdx = existing.findIndex((r) => r.id === stored.id);
    if (idIdx >= 0) {
      existing[idIdx] = stored;
    } else {
      existing.push(stored);
    }
  }

  const bounded = evictToCap(existing, BUCKET_CAPS[bucket], nowMs);
  writeJsonlRecordsAtomic(filePath, bounded);

  return { ok: true, bucket, record: stored, path: filePath, scope: paths.scope, count: bounded.length };
}

// Tier 2: Read team shared memory (canon-truth.json + causal-graph.jsonl) inside resolved compartment ONLY.
function readTeamMemory(options = {}) {
  const paths = resolveMemoryPaths(options);
  let canonTruth = null;
  try {
    const raw = readRegularFileBounded(paths.canonTruthFile, MAX_MEMORY_DOC_BYTES, 'team canon-truth.json');
    const parsed = JSON.parse(raw);
    if (isPlainObject(parsed)) {
      const cls = String(parsed.classification || 'commercial').toLowerCase();
      if (paths.isRegulated || !REGULATED_CLASSIFICATIONS.has(cls)) {
        canonTruth = parsed;
      }
    }
  } catch { /* ignore missing, unsafe, or malformed canon truth */ }
  const causalGraph = readJsonlRecords(paths.causalGraphFile, !paths.isRegulated);
  return {
    scope: paths.scope,
    classification: paths.classification,
    enclaveId: paths.enclaveId,
    teamSlug: paths.teamSlug,
    canonTruth,
    causalGraph,
  };
}

function writeTeamCanonTruth(canonObj = {}, options = {}) {
  const wall = checkCompartmentWritePolicy(canonObj, options);
  if (!wall.ok) return { ok: false, blocked: true, reason: wall.reason };
  const { paths } = wall;

  const clean = {
    scope: paths.scope,
    classification: paths.classification,
    teamSlug: paths.teamSlug,
    updatedAtIso: sanitizeIso(options.nowIso, new Date().toISOString()),
    positioning: sanitizeText(String(canonObj.positioning || ''), 280),
    voiceRules: sanitizeStringList(canonObj.voiceRules, 16, 160),
    proofPoints: sanitizeStringList(canonObj.proofPoints, 16, 180),
    policyBounds: sanitizeStringList(canonObj.policyBounds, 16, 180),
  };
  const payload = JSON.stringify(clean, null, 2) + '\n';
  const sensitiveErr = checkSensitiveOrRegulated(payload);
  if (sensitiveErr) return { ok: false, blocked: true, reason: sensitiveErr };

  assertNoAncestorSymlinks(paths.canonTruthFile, 'team canon-truth.json');
  fs.mkdirSync(path.dirname(paths.canonTruthFile), { recursive: true, mode: 0o700 });
  writeAtomicNoFollow(paths.canonTruthFile, payload, 'team canon-truth.json', 0o600);
  return { ok: true, path: paths.canonTruthFile, canonTruth: clean };
}

function appendCausalGraph(entry = {}, options = {}) {
  const wall = checkCompartmentWritePolicy(entry, options);
  if (!wall.ok) return { ok: false, blocked: true, reason: wall.reason };
  const { paths } = wall;

  const record = buildUnifiedRecord('causal-graph', entry, paths, options);
  if (!record.summary) return { ok: false, blocked: true, reason: 'Causal graph summary is empty after sanitization' };
  const ser = serializeBoundedJsonlLine(record);
  if (!ser.ok) return { ok: false, blocked: true, reason: ser.reason };

  assertNoAncestorSymlinks(paths.causalGraphFile, 'causal-graph.jsonl');
  fs.mkdirSync(path.dirname(paths.causalGraphFile), { recursive: true, mode: 0o700 });
  appendFileNoFollow(paths.causalGraphFile, ser.line, 'causal-graph.jsonl', 0o600);
  return { ok: true, record: ser.record, path: paths.causalGraphFile, scope: paths.scope };
}

// Reads all Tier 1, Tier 2, and Tier 3 data strictly inside ONE compliance compartment.
function readCompartmentMemories(options = {}) {
  const paths = resolveMemoryPaths(options);
  const filterCommercial = !paths.isRegulated;

  const preferences = readJsonlRecords(paths.preferencesFile, filterCommercial);
  const insights = readJsonlRecords(paths.insightsFile, filterCommercial);
  const learnedSkills = readLearnedSkills(paths.learnedSkillsDir, filterCommercial);
  const deadEnds = readJsonlRecords(paths.deadEndsFile, filterCommercial);
  const teamMemory = readTeamMemory(options);
  const grpoSignals = readJsonlRecords(paths.grpoSignalsFile, filterCommercial);

  return {
    scope: paths.scope,
    isRegulated: paths.isRegulated,
    classification: paths.classification,
    enclaveId: paths.enclaveId,
    teamSlug: paths.teamSlug,
    paths,
    preferences,
    insights,
    learnedSkills,
    deadEnds,
    teamMemory,
    grpoSignals,
  };
}

function scoreRecordRelevance(rec, query = {}, nowMs = Date.now()) {
  const effConf = computeEffectiveConfidence(rec, nowMs);
  const grpo = clampUnit(rec.grpoScore, effConf);
  let score = effConf * 0.5 + grpo * 0.5;
  if (rec.pinned === true) score += 1.0;

  const tags = Array.isArray(rec.tags) ? rec.tags.map((t) => String(t).toLowerCase()) : [];
  const haystack = `${rec.summary || ''} ${rec.domain || ''} ${rec.context || ''} ${rec.action || ''} ${tags.join(' ')}`.toLowerCase();

  const platform = String(query.platform || '').trim().toLowerCase();
  if (platform) {
    if (tags.includes(platform)) score += 3.0;
    else if (haystack.includes(platform)) score += 2.0;
  }

  const domain = String(query.domain || '').trim().toLowerCase();
  if (domain) {
    if (String(rec.domain || '').toLowerCase() === domain || tags.includes(domain)) score += 3.0;
    else if (haystack.includes(domain)) score += 2.0;
  }

  const failSig = String(query.failureSignature || '').trim().toLowerCase();
  if (failSig) {
    const sigHash = createHash('sha256').update(failSig.replace(/\s+/g, ' ')).digest('hex').slice(0, 16);
    if (rec.failureHash && (rec.failureHash === failSig || rec.failureHash === sigHash)) {
      score += 7.0;
    } else if (rec.bucket === 'dead-ends' && haystack.includes(failSig)) {
      score += 6.5;
    } else if (haystack.includes(failSig)) {
      score += 2.5;
    }
  }

  return +score.toFixed(4);
}

// Tier 3 Deviation-Driven Memory Selection strictly capped to <= 2500 tok/turn (default 1800 tok).
function selectMemoriesForTurn(options = {}) {
  const maxTokens = Math.min(
    MAX_INJECTION_TOKENS,
    Math.max(100, Math.trunc(Number(options.maxTokens) || DEFAULT_INJECTION_TOKENS))
  );
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const compartment = readCompartmentMemories(options);

  const candidates = [
    ...compartment.preferences,
    ...compartment.insights,
    ...compartment.learnedSkills,
    ...compartment.deadEnds,
    ...(compartment.teamMemory.causalGraph || []),
  ].map((rec) => ({
    ...rec,
    effectiveConfidence: computeEffectiveConfidence(rec, nowMs),
    relevanceScore: scoreRecordRelevance(rec, options, nowMs),
  }));

  candidates.sort((a, b) => {
    if (b.relevanceScore !== a.relevanceScore) return b.relevanceScore - a.relevanceScore;
    return String(b.lastConfirmedIso || '').localeCompare(String(a.lastConfirmedIso || ''));
  });

  const headerEstimate = 40;
  let usedTokens = headerEstimate;
  const selected = [];

  for (const item of candidates) {
    const linePreview = `- [${item.bucket}/${item.id} conf=${item.effectiveConfidence} grpo=${item.grpoScore}${item.pinned ? ' pinned' : ''}] ${item.summary}`;
    const cost = estimateTokens(linePreview + '\n');
    if (usedTokens + cost > maxTokens) continue;
    selected.push(item);
    usedTokens += cost;
  }

  return {
    scope: compartment.scope,
    classification: compartment.classification,
    enclaveId: compartment.enclaveId,
    teamSlug: compartment.teamSlug,
    selected,
    estimatedTokens: usedTokens,
    maxTokens,
    counts: {
      preferences: compartment.preferences.length,
      insights: compartment.insights.length,
      learnedSkills: compartment.learnedSkills.length,
      deadEnds: compartment.deadEnds.length,
      causalGraph: (compartment.teamMemory.causalGraph || []).length,
    },
  };
}

function formatMemoryContext(selectionOrOptions = {}) {
  const sel = Array.isArray(selectionOrOptions.selected)
    ? selectionOrOptions
    : selectMemoriesForTurn(selectionOrOptions);
  const maxTokens = Math.min(MAX_INJECTION_TOKENS, Math.max(100, Number(sel.maxTokens) || DEFAULT_INJECTION_TOKENS));
  const maxChars = maxTokens * 4;

  const header = `CloutChaser Memory Slice (scope=${sel.scope} · prefs=${sel.counts.preferences}/32 · insights=${sel.counts.insights}/64 · skills=${sel.counts.learnedSkills}/16 · dead-ends=${sel.counts.deadEnds}/64):`;
  if (!sel.selected.length) {
    return `${header}\n- (no matching memories yet in ${sel.scope})`.slice(0, maxChars);
  }

  const lines = [header];
  for (const item of sel.selected) {
    const line = `- [${item.bucket}/${item.id} conf=${item.effectiveConfidence} grpo=${item.grpoScore}${item.pinned ? ' pinned' : ''}] ${item.summary}`;
    const candidate = lines.join('\n') + '\n' + line;
    if (estimateTokens(candidate) > maxTokens) break;
    lines.push(line);
  }
  return lines.join('\n').slice(0, maxChars);
}

// Tier 3 Training-Free GRPO Passive Scoring (writes strictly to scope-matched grpo-signals.jsonl).
function computeGrpoDelta(signal = {}) {
  let delta = 0;
  if (signal.draftApproved === true) delta += 0.08;
  else if (signal.draftApproved === false) delta -= 0.08;

  if (typeof signal.founderEditRatio === 'number' && Number.isFinite(signal.founderEditRatio)) {
    const ratio = Math.min(1, Math.max(0, signal.founderEditRatio));
    delta += (0.35 - ratio) * 0.16;
  }

  if (typeof signal.attributionLift === 'number' && Number.isFinite(signal.attributionLift)) {
    delta += Math.min(0.15, Math.max(-0.15, signal.attributionLift * 0.25));
  }

  if (typeof signal.prismRiskDelta === 'number' && Number.isFinite(signal.prismRiskDelta)) {
    // Lower PRISM risk delta is positive; higher risk delta penalizes.
    delta += Math.min(0.15, Math.max(-0.15, -signal.prismRiskDelta * 0.2));
  }

  if (signal.injectionSurvived === true) delta += 0.06;
  else if (signal.injectionSurvived === false) delta -= 0.2;

  if (signal.crisisFalsePositive === true) delta -= 0.12;
  else if (signal.crisisFalsePositive === false) delta += 0.03;

  return +Math.min(0.35, Math.max(-0.35, delta)).toFixed(4);
}

function scoreMemoryPassive(options = {}) {
  const id = sanitizeText(String(options.id || ''), 40);
  if (!id) return { ok: false, reason: 'Missing memory id for passive GRPO scoring' };

  const wall = checkCompartmentWritePolicy(options, options);
  if (!wall.ok) return { ok: false, blocked: true, reason: wall.reason };
  const { paths } = wall;

  const signal = options.signal && typeof options.signal === 'object' ? options.signal : {};
  const delta = computeGrpoDelta(signal);
  const nowIso = sanitizeIso(options.nowIso, new Date().toISOString());

  let matchedBucket = null;
  let previousScore = null;
  let newScore = null;

  // Locate and update target memory inside active compartment ONLY.
  const jsonlTargets = [
    { bucket: 'preferences', file: paths.preferencesFile },
    { bucket: 'insights', file: paths.insightsFile },
    { bucket: 'dead-ends', file: paths.deadEndsFile },
  ];

  for (const t of jsonlTargets) {
    const rows = readJsonlRecords(t.file, !paths.isRegulated);
    const idx = rows.findIndex((r) => r.id === id);
    if (idx >= 0) {
      matchedBucket = t.bucket;
      previousScore = clampUnit(rows[idx].grpoScore, clampUnit(rows[idx].confidence, 0.85));
      newScore = clampUnit(previousScore + delta, previousScore);
      rows[idx] = {
        ...rows[idx],
        grpoScore: newScore,
        lastConfirmedIso: delta >= 0 ? nowIso : rows[idx].lastConfirmedIso,
      };
      writeJsonlRecordsAtomic(t.file, rows);
      break;
    }
  }

  if (!matchedBucket) {
    const skills = readLearnedSkills(paths.learnedSkillsDir, !paths.isRegulated);
    const found = skills.find((s) => s.id === id || s.slug === id);
    if (found) {
      matchedBucket = 'learned-skills';
      previousScore = clampUnit(found.grpoScore, clampUnit(found.confidence, 0.85));
      newScore = clampUnit(previousScore + delta, previousScore);
      const updated = {
        ...found,
        grpoScore: newScore,
        lastConfirmedIso: delta >= 0 ? nowIso : found.lastConfirmedIso,
      };
      const mdSer = serializeLearnedSkillMarkdown(updated, found.content);
      if (mdSer.ok) {
        writeAtomicNoFollow(found.filePath, mdSer.markdown, 'learned-skill markdown', 0o600);
      }
    }
  }

  const signalSummary = sanitizeText(
    `GRPO passive signal for ${id} (${matchedBucket || 'unmatched'}): delta=${delta >= 0 ? '+' : ''}${delta}`,
    240
  );
  const signalRecord = buildUnifiedRecord(
    'grpo-signals',
    {
      targetId: id,
      delta,
      grpoScore: newScore !== null ? newScore : clampUnit(0.5 + delta, 0.5),
      confidence: newScore !== null ? newScore : clampUnit(0.5 + delta, 0.5),
      summary: signalSummary,
      tags: ['grpo', matchedBucket || 'signal'],
      signal,
    },
    paths,
    { ...options, sourceTrust: 'verified-outcome', nowIso }
  );

  const ser = serializeBoundedJsonlLine(signalRecord);
  if (!ser.ok) return { ok: false, blocked: true, reason: ser.reason };

  assertNoAncestorSymlinks(paths.grpoSignalsFile, 'grpo-signals.jsonl');
  fs.mkdirSync(path.dirname(paths.grpoSignalsFile), { recursive: true, mode: 0o700 });
  appendFileNoFollow(paths.grpoSignalsFile, ser.line, 'grpo-signals.jsonl', 0o600);

  return {
    ok: true,
    id,
    bucket: matchedBucket,
    scope: paths.scope,
    delta,
    previousScore,
    newScore,
    signalRecord: ser.record,
    grpoSignalsFile: paths.grpoSignalsFile,
  };
}

// Memory Inspector API: 5 canonical verbs — inspect (alias list), pin, edit, forget, reset.
function inspectMemories(options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const comp = readCompartmentMemories(options);
  const enrich = (arr) =>
    arr.map((r) => ({ ...r, effectiveConfidence: computeEffectiveConfidence(r, nowMs) }));

  return {
    scope: comp.scope,
    isRegulated: comp.isRegulated,
    classification: comp.classification,
    enclaveId: comp.enclaveId,
    teamSlug: comp.teamSlug,
    paths: comp.paths,
    caps: { ...BUCKET_CAPS },
    counts: {
      preferences: comp.preferences.length,
      insights: comp.insights.length,
      learnedSkills: comp.learnedSkills.length,
      deadEnds: comp.deadEnds.length,
      causalGraph: (comp.teamMemory.causalGraph || []).length,
      grpoSignals: comp.grpoSignals.length,
    },
    buckets: {
      preferences: enrich(comp.preferences),
      insights: enrich(comp.insights),
      learnedSkills: enrich(comp.learnedSkills),
      deadEnds: enrich(comp.deadEnds),
    },
    teamMemory: comp.teamMemory,
    recentGrpoSignals: comp.grpoSignals.slice(-10),
  };
}

const listMemories = inspectMemories;

function pinMemory(id, options = {}) {
  const targetId = sanitizeText(String(id || ''), 40);
  if (!targetId) return { ok: false, reason: 'Missing memory id to pin' };

  const paths = resolveMemoryPaths(options);
  const pinnedValue = options.pinned !== false;
  const nowIso = sanitizeIso(options.nowIso, new Date().toISOString());

  const jsonlTargets = [
    { bucket: 'preferences', file: paths.preferencesFile },
    { bucket: 'insights', file: paths.insightsFile },
    { bucket: 'dead-ends', file: paths.deadEndsFile },
  ];
  for (const t of jsonlTargets) {
    const rows = readJsonlRecords(t.file, !paths.isRegulated);
    const idx = rows.findIndex((r) => r.id === targetId);
    if (idx >= 0) {
      rows[idx] = { ...rows[idx], pinned: pinnedValue, lastConfirmedIso: nowIso };
      writeJsonlRecordsAtomic(t.file, rows);
      return { ok: true, id: targetId, bucket: t.bucket, pinned: pinnedValue, record: rows[idx] };
    }
  }

  const skills = readLearnedSkills(paths.learnedSkillsDir, !paths.isRegulated);
  const found = skills.find((s) => s.id === targetId || s.slug === targetId);
  if (found) {
    const updated = { ...found, pinned: pinnedValue, lastConfirmedIso: nowIso };
    const mdSer = serializeLearnedSkillMarkdown(updated, found.content);
    if (!mdSer.ok) return { ok: false, reason: mdSer.reason };
    writeAtomicNoFollow(found.filePath, mdSer.markdown, 'learned-skill markdown', 0o600);
    return { ok: true, id: found.id, bucket: 'learned-skills', pinned: pinnedValue, record: updated };
  }

  return { ok: false, reason: `Memory entry "${targetId}" not found in ${paths.scope}` };
}

function editMemory(id, updates, options = {}) {
  const targetId = sanitizeText(String(id || ''), 40);
  if (!targetId) return { ok: false, reason: 'Missing memory id to edit' };

  const patch = typeof updates === 'string' ? { summary: updates } : (updates && typeof updates === 'object' ? updates : {});
  const sourceTrust = String(options.sourceTrust || 'verified_human').trim().toLowerCase();
  const paths = resolveMemoryPaths(options);
  const nowIso = sanitizeIso(options.nowIso, new Date().toISOString());

  const checkPoison = (bucket) => {
    if (!PROTECTED_BUCKETS.has(bucket)) return null;
    if (UNTRUSTED_SOURCES.has(sourceTrust)) {
      return `Anti-Memory-Poisoning Gate: sourceTrust="${sourceTrust}" is forbidden from editing "${bucket}"`;
    }
    if (containsUntrustedBoundaryTag(patch)) {
      return `Anti-Memory-Poisoning Gate: untrusted boundary data tag detected; editing "${bucket}" is blocked`;
    }
    return null;
  };

  const jsonlTargets = [
    { bucket: 'preferences', file: paths.preferencesFile },
    { bucket: 'insights', file: paths.insightsFile },
    { bucket: 'dead-ends', file: paths.deadEndsFile },
  ];
  for (const t of jsonlTargets) {
    const rows = readJsonlRecords(t.file, !paths.isRegulated);
    const idx = rows.findIndex((r) => r.id === targetId);
    if (idx >= 0) {
      const poisonErr = checkPoison(t.bucket);
      if (poisonErr) return { ok: false, blocked: true, reason: poisonErr };

      const merged = buildUnifiedRecord(
        t.bucket,
        { ...rows[idx], ...patch, id: rows[idx].id, createdAtIso: rows[idx].createdAtIso, lastConfirmedIso: nowIso },
        paths,
        { ...options, sourceTrust, nowIso }
      );
      if (!merged.summary) return { ok: false, reason: 'Edited summary is empty after sanitization' };
      const ser = serializeBoundedJsonlLine(merged);
      if (!ser.ok) return { ok: false, reason: ser.reason };
      rows[idx] = ser.record;
      writeJsonlRecordsAtomic(t.file, rows);
      return { ok: true, id: targetId, bucket: t.bucket, record: ser.record };
    }
  }

  const skills = readLearnedSkills(paths.learnedSkillsDir, !paths.isRegulated);
  const found = skills.find((s) => s.id === targetId || s.slug === targetId);
  if (found) {
    const poisonErr = checkPoison('learned-skills');
    if (poisonErr) return { ok: false, blocked: true, reason: poisonErr };

    const merged = buildUnifiedRecord(
      'learned-skills',
      { ...found, ...patch, id: found.id, slug: found.slug, createdAtIso: found.createdAtIso, lastConfirmedIso: nowIso },
      paths,
      { ...options, sourceTrust, nowIso }
    );
    const mdSer = serializeLearnedSkillMarkdown(merged, patch.content !== undefined ? patch.content : found.content);
    if (!mdSer.ok) return { ok: false, reason: mdSer.reason };
    writeAtomicNoFollow(found.filePath, mdSer.markdown, 'learned-skill markdown', 0o600);
    return { ok: true, id: found.id, bucket: 'learned-skills', record: merged };
  }

  return { ok: false, reason: `Memory entry "${targetId}" not found in ${paths.scope}` };
}

function forgetMemory(id, options = {}) {
  const targetId = sanitizeText(String(id || ''), 40);
  if (!targetId) return { ok: false, removed: false, reason: 'Missing memory id to forget' };

  const paths = resolveMemoryPaths(options);
  const jsonlTargets = [
    { bucket: 'preferences', file: paths.preferencesFile },
    { bucket: 'insights', file: paths.insightsFile },
    { bucket: 'dead-ends', file: paths.deadEndsFile },
  ];
  for (const t of jsonlTargets) {
    const rows = readJsonlRecords(t.file, !paths.isRegulated);
    const next = rows.filter((r) => r.id !== targetId);
    if (next.length !== rows.length) {
      writeJsonlRecordsAtomic(t.file, next);
      return { ok: true, id: targetId, bucket: t.bucket, removed: true };
    }
  }

  const skills = readLearnedSkills(paths.learnedSkillsDir, !paths.isRegulated);
  const found = skills.find((s) => s.id === targetId || s.slug === targetId);
  if (found && found.filePath) {
    unlinkRegularFileNoFollow(found.filePath, 'learned-skill markdown');
    return { ok: true, id: found.id, bucket: 'learned-skills', removed: true };
  }

  return { ok: false, removed: false, reason: `Memory entry "${targetId}" not found in ${paths.scope}` };
}

function resetMemory(bucketRaw = null, options = {}) {
  const opts = bucketRaw && typeof bucketRaw === 'object' ? bucketRaw : options;
  const bucketArg = bucketRaw && typeof bucketRaw === 'string' ? bucketRaw.trim() : '';
  const paths = resolveMemoryPaths(opts);

  const clearedBuckets = [];
  const wipeFile = (fp, name) => {
    unlinkRegularFileNoFollow(fp, `memory ${name}`);
    clearedBuckets.push(name);
  };
  const wipeSkillsDir = () => {
    assertNoAncestorSymlinks(paths.learnedSkillsDir, 'learned-skills directory');
    let dirStat;
    try {
      dirStat = fs.lstatSync(paths.learnedSkillsDir);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        clearedBuckets.push('learned-skills');
        return;
      }
      throw err;
    }
    if (dirStat.isSymbolicLink()) {
      throw new Error(`Refusing symlink at learned-skills directory: ${paths.learnedSkillsDir}`);
    }
    if (!dirStat.isDirectory()) {
      throw new Error(`Invalid learned-skills directory: expected directory (${paths.learnedSkillsDir})`);
    }
    for (const f of fs.readdirSync(paths.learnedSkillsDir)) {
      if (f.endsWith('.md')) {
        unlinkRegularFileNoFollow(path.join(paths.learnedSkillsDir, f), 'learned-skill markdown');
      }
    }
    clearedBuckets.push('learned-skills');
  };

  if (bucketArg && bucketArg.toLowerCase() !== 'all') {
    const bucket = normalizeBucket(bucketArg);
    if (!bucket) return { ok: false, reason: `Unknown memory bucket "${bucketArg}"` };
    if (bucket === 'preferences') wipeFile(paths.preferencesFile, 'preferences');
    else if (bucket === 'insights') wipeFile(paths.insightsFile, 'insights');
    else if (bucket === 'dead-ends') wipeFile(paths.deadEndsFile, 'dead-ends');
    else if (bucket === 'learned-skills') wipeSkillsDir();
    else if (bucket === 'causal-graph') wipeFile(paths.causalGraphFile, 'causal-graph');
    else if (bucket === 'grpo-signals') wipeFile(paths.grpoSignalsFile, 'grpo-signals');
    return { ok: true, scope: paths.scope, clearedBuckets };
  }

  // Full active-scope compartment reset (strictly scoped — never crosses Compartment Wall).
  wipeFile(paths.preferencesFile, 'preferences');
  wipeFile(paths.insightsFile, 'insights');
  wipeSkillsDir();
  wipeFile(paths.deadEndsFile, 'dead-ends');
  wipeFile(paths.grpoSignalsFile, 'grpo-signals');
  return { ok: true, scope: paths.scope, clearedBuckets };
}

module.exports = {
  PERSONA_ID,
  SAFE_ID_RE,
  BUCKET_CAPS,
  TIER1_BUCKETS,
  PROTECTED_BUCKETS,
  UNTRUSTED_SOURCES,
  UNTRUSTED_BOUNDARY_TAG_RE,
  DEFAULT_INJECTION_TOKENS,
  MAX_INJECTION_TOKENS,
  resolveMemoryPaths,
  computeEffectiveConfidence,
  computeFailureHash,
  computeGrpoDelta,
  writeMemoryEntry,
  readTeamMemory,
  writeTeamCanonTruth,
  appendCausalGraph,
  readCompartmentMemories,
  selectMemoriesForTurn,
  formatMemoryContext,
  scoreMemoryPassive,
  inspectMemories,
  listMemories,
  pinMemory,
  editMemory,
  forgetMemory,
  resetMemory,
};
