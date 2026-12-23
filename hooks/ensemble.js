'use strict';
// Crew Universe Singleton vs. Multi-Peer Ensemble Coexistence Helper (`hooks/ensemble.js`)
// Supports Canon §4.5 Dynamic Self-Describing Persona Manifests & Drop-In Presence Registry:
//
// 1. Dynamic Registry Discovery:
//    - Reads all valid `*.json` descriptors from `$CREW_CONFIG_DIR/registry/personas/`
//      (merging with the built-in 13-persona fallback map: headhoncho:10 .. dealmaker:130).
//    - Enforces all §4.5 anti-hijack invariants on load: rejects symlinks (`lstatSync` +
//      `O_NOFOLLOW`), files > 32768 bytes, invalid JSON, secrets/URLs/local paths, invalid
//      `id` (`^[a-z][a-z0-9-]{1,47}$`), reserved IDs, and any `storeFile !== "." + id + ".json"`
//      (forbidding `.crew.json` or `.ai-audit` spoofing).
//    - Clamps any non-core/unsigned descriptor (`kind !== "universal"` or `id` outside official
//      13 core IDs) whose `pipelinePriority < 200` to `200`, and pins core IDs to at least their
//      canonical priority floor.
//    - Sorts all peers deterministically by `(pipelinePriority ASC, id ASC)`.
// 2. Singleton / Solo Persona (1 persona detected, or CREW_SOLO_PERSONA=cloutchaser):
//    - Emits the full solo CloutChaser ruleset and mandatory 3-line footer unchanged.
// 3. Multi-Peer Ensemble (2+ Crew personas installed or active in workspace):
//    - Elects a single deterministic Ensemble Leader across ANY N personas (`installedPeers`,
//      `peerOrder`, `leaderId`, `isEnsembleLeader`).
//    - Adapts "End every reply with ..." to domain-routed Ensemble mode so multiple
//      installed Crew plugins never stack competing reply footers at once.
//    - Gates the Crew Ensemble header and shared peer summary to `isEnsembleLeader === true`.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  isPlainObject,
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  readRegularFileBounded,
} = require('../lib/fs-safe');

const SUPPORTED_ENSEMBLE_HARNESSES = [
  'claude',
  'codex',
  'copilot',
  'grok',
  'antigravity',
  'gemini',
  'pi',
  'opencode',
  'cursor',
];

const HARNESS_ALIASES = Object.freeze({
  claude: 'claude',
  'claude-code': 'claude',
  claudecode: 'claude',
  codex: 'codex',
  'openai-codex': 'codex',
  grok: 'grok',
  'grok-cli': 'grok',
  antigravity: 'antigravity',
  agy: 'antigravity',
  'antigravity-cli': 'antigravity',
  cursor: 'cursor',
  'cursor-agent': 'cursor',
  copilot: 'copilot',
  'github-copilot': 'copilot',
  gemini: 'gemini',
  'gemini-cli': 'gemini',
  pi: 'pi',
  omp: 'pi',
  'oh-my-pi': 'pi',
  opencode: 'opencode',
  kilo: 'opencode',
  kilocode: 'opencode',
  crew: 'crew',
  'crew-app': 'crew',
});

/**
 * Layer 2 (<1 ms) runtime harness detection. Zero filesystem reads, zero child processes.
 * Precedence: CREW_HARNESS explicit override > active harness env vars > null.
 */
function detectHarness(env = process.env) {
  const safe = env || {};
  if (safe.CREW_HARNESS && String(safe.CREW_HARNESS).trim()) {
    const key = String(safe.CREW_HARNESS).trim().toLowerCase().replace(/[_\s]+/g, '-');
    return HARNESS_ALIASES[key] || key;
  }
  if (safe.CLAUDE_PLUGIN_ROOT || safe.CLAUDECODE || safe.CLAUDE_CODE_ENTRYPOINT) return 'claude';
  if (safe.CODEX_THREAD_ID || safe.CODEX_SANDBOX || safe.CODEX_CI) return 'codex';
  if (safe.GROK_SESSION_ID || safe.GROK_WORKSPACE_ROOT || safe.GROK_HOOK_EVENT) return 'grok';
  if (safe.ANTIGRAVITY_CLI || safe.ANTIGRAVITY_AGENT || safe.AGY_SESSION_ID) return 'antigravity';
  if (safe.CURSOR_PLUGIN_ROOT || safe.CURSOR_TRACE_ID) return 'cursor';
  if (safe.COPILOT_CLI || safe.GITHUB_COPILOT_CLI) return 'copilot';
  if (safe.GEMINI_CLI || safe.GEMINI_EXTENSION_ROOT) return 'gemini';
  if (safe.PI_CODING_AGENT_DIR || safe.OMP_SESSION_ID) return 'pi';
  if (safe.OPENCODE_SESSION_ID || safe.KILO_SESSION_ID) return 'opencode';
  if (safe.CREW_APP || safe.CREW_RUN_ID) return 'crew';
  return null;
}

function safeHasPrefixEntry(dir, prefix) {
  try {
    if (!fs.existsSync(dir)) return false;
    return fs.readdirSync(dir).some((entry) => {
      const lower = String(entry).toLowerCase();
      return lower === prefix || lower.startsWith(`${prefix}-`) || lower.startsWith(`${prefix}.`);
    });
  } catch {
    return false;
  }
}

const CREW_PIPELINE_ORDER = [
  'headhoncho',
  'rainmaker',
  'propellerhead',
  'neckbeard',
  'hipster',
  'edgelord',
  'infrasmith',
  'storyteller',
  'cloutchaser',
  'userchamp',
  'redline',
  'measureup',
  'dealmaker',
];

const CORE_PERSONA_PRIORITIES = {
  headhoncho: 10,
  rainmaker: 20,
  propellerhead: 30,
  neckbeard: 40,
  hipster: 50,
  edgelord: 60,
  infrasmith: 70,
  storyteller: 80,
  cloutchaser: 90,
  userchamp: 100,
  redline: 110,
  measureup: 120,
  dealmaker: 130,
};

const CORE_PERSONA_HANDLES = {
  headhoncho: 'HeadHoncho',
  rainmaker: 'RainMaker',
  propellerhead: 'PropellerHead',
  neckbeard: 'NeckBeard',
  hipster: 'Hipster',
  edgelord: 'EdgeLord',
  infrasmith: 'InfraSmith',
  storyteller: 'StoryTeller',
  cloutchaser: 'CloutChaser',
  userchamp: 'UserChamp',
  redline: 'RedLine',
  measureup: 'MeasureUp',
  dealmaker: 'DealMaker',
};

const CORE_PERSONA_IDS = new Set(CREW_PIPELINE_ORDER);

const CREW_STORE_FILES = {
  headhoncho: '.headhoncho.json',
  rainmaker: '.rainmaker.json',
  propellerhead: '.propellerhead.json',
  neckbeard: '.neckbeard.json',
  hipster: '.hipster.json',
  edgelord: '.edgelord.json',
  infrasmith: '.infrasmith.json',
  storyteller: '.storyteller.json',
  cloutchaser: '.cloutchaser.json',
  userchamp: '.userchamp.json',
  redline: '.redline.json',
  measureup: '.measureup.json',
  dealmaker: '.dealmaker.json',
};

const PERSONA_ID_RE = /^[a-z][a-z0-9-]{1,47}$/;
const MAX_DESCRIPTOR_BYTES = 32768;
const MAX_CLAUDE_SETTINGS_BYTES = 1024 * 1024;
const MIN_EXTERNAL_PRIORITY = 200;
const RESERVED_PERSONA_IDS = new Set(['crew', 'ai-audit', 'git', 'env', 'maestro']);

const DESCRIPTOR_FORBIDDEN_PATTERNS = [
  ['private-key', /-----BEGIN\s+[A-Z0-9 ]*PRIVATE KEY-----/],
  [
    'secret-token',
    new RegExp(
      [
        '\\b(?:AKIA|ASIA)[A-Z0-9]{16}\\b',
        '\\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\\b',
        '\\bxox[abprs]-[A-Za-z0-9-]{10,}\\b',
        '\\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\\b',
        '\\bAIza[0-9A-Za-z_-]{35}\\b',
        '\\bsk-ant-[A-Za-z0-9_-]{16,}\\b',
        '\\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\\b',
        '\\bnpm_[A-Za-z0-9]{20,}\\b',
        '\\bBearer\\s+[A-Za-z0-9._~+/=-]{20,}\\b',
      ].join('|')
    ),
  ],
  ['raw-url', /\b(?:https?|ftp|wss?|file):\/\/\S+/i],
  [
    'local-path',
    /(?:(?<![A-Za-z0-9.\-/])\/{1,3}(?:Users|home|private|var\/folders|root|Volumes|etc|tmp)\/[^\s"'`<>|]+|(?<![A-Za-z0-9.\-/])~\/[^\s"'`<>|]+|(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'`<>|]+)/,
  ],
];

function getHomeDir(env = process.env) {
  return (env && (env.HOME || env.USERPROFILE)) || os.homedir();
}

function resolveCrewConfigDir(env = process.env) {
  const explicit = String((env && env.CREW_CONFIG_DIR) || '').trim();
  if (explicit) return explicit;
  return path.join(getHomeDir(env), '.config', 'crew');
}

function personasRegistryDir(env = process.env) {
  return path.join(resolveCrewConfigDir(env), 'registry', 'personas');
}

function comparePersonaEntries(a, b) {
  if (a.pipelinePriority !== b.pipelinePriority) {
    return a.pipelinePriority - b.pipelinePriority;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const MAX_DESCRIPTOR_STRINGS = 2000;
const MAX_DESCRIPTOR_DEPTH = 16;
const MAX_REGISTRY_FILES = 256;

function collectStringValues(node, out = [], depth = 0, seen = new WeakSet()) {
  if (depth > MAX_DESCRIPTOR_DEPTH || out.length >= MAX_DESCRIPTOR_STRINGS) return out;
  if (typeof node === 'string') {
    out.push(node);
    return out;
  }
  if (!node || typeof node !== 'object') return out;
  if (seen.has(node)) return out;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) {
      if (out.length >= MAX_DESCRIPTOR_STRINGS) break;
      collectStringValues(item, out, depth + 1, seen);
    }
  } else {
    for (const val of Object.values(node)) {
      if (out.length >= MAX_DESCRIPTOR_STRINGS) break;
      collectStringValues(val, out, depth + 1, seen);
    }
  }
  return out;
}

function findForbiddenDescriptorContent(rawText, parsed) {
  const raw = String(rawText || '');
  if (raw.includes('\0')) return 'contains NUL byte';
  const candidates = [raw];
  if (parsed && typeof parsed === 'object') {
    for (const s of collectStringValues(parsed)) {
      if (s) candidates.push(s);
    }
  }
  for (const text of candidates) {
    const normalized = text.normalize('NFKC');
    for (const [label, re] of DESCRIPTOR_FORBIDDEN_PATTERNS) {
      if (re.test(text) || re.test(normalized)) {
        return `contains forbidden ${label}`;
      }
    }
  }
  return null;
}

const ALLOWED_TOOLING_KEYS = new Set([
  'engine',
  'toolInstaller',
  'datasets',
  'connectors',
  'foundryBuiltins',
]);
const SAFE_TOOLING_BUILTIN_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

function validateRelativeRepoToolPath(value, label) {
  if (typeof value !== 'string' || !value || value.trim() !== value) {
    return `${label} must be a non-empty relative path string`;
  }
  if (/[\0\r\n\\]/.test(value)) {
    return `${label} must use POSIX relative separators without control characters`;
  }
  if (path.isAbsolute(value) || /^[~/]|^[A-Za-z]:/.test(value)) {
    return `${label} must be a strictly relative repo-contained path`;
  }
  const segments = value.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return `${label} must not contain empty, ".", or ".." path segments`;
  }
  return null;
}

function validateOptionalToolingMetadata(tooling) {
  if (!isPlainObject(tooling)) {
    return 'tooling must be a plain JSON object when provided';
  }
  for (const key of Object.keys(tooling)) {
    if (!ALLOWED_TOOLING_KEYS.has(key)) {
      return `tooling contains unsupported key: ${key}`;
    }
  }
  for (const key of ['engine', 'toolInstaller', 'connectors']) {
    if (Object.prototype.hasOwnProperty.call(tooling, key)) {
      const err = validateRelativeRepoToolPath(tooling[key], `tooling.${key}`);
      if (err) return err;
    }
  }
  if (Object.prototype.hasOwnProperty.call(tooling, 'datasets')) {
    if (!Array.isArray(tooling.datasets) || tooling.datasets.length === 0) {
      return 'tooling.datasets must be a non-empty array of relative paths';
    }
    for (let i = 0; i < tooling.datasets.length; i += 1) {
      const err = validateRelativeRepoToolPath(tooling.datasets[i], `tooling.datasets[${i}]`);
      if (err) return err;
    }
  }
  if (Object.prototype.hasOwnProperty.call(tooling, 'foundryBuiltins')) {
    if (
      !Array.isArray(tooling.foundryBuiltins) ||
      tooling.foundryBuiltins.length === 0 ||
      !tooling.foundryBuiltins.every(
        (name) => typeof name === 'string' && SAFE_TOOLING_BUILTIN_RE.test(name)
      )
    ) {
      return 'tooling.foundryBuiltins must be a non-empty array of builtin identifiers';
    }
  }
  return null;
}

function validatePersonaDescriptor(parsed, rawText = '', options = {}) {
  const strictManifest = Boolean(options && options.strictManifest);

  if (rawText && Buffer.byteLength(String(rawText), 'utf8') > MAX_DESCRIPTOR_BYTES) {
    return { ok: false, reason: `descriptor exceeds ${MAX_DESCRIPTOR_BYTES}-byte limit` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'descriptor must be a JSON object' };
  }

  const forbidden = findForbiddenDescriptorContent(rawText, parsed);
  if (forbidden) {
    return { ok: false, reason: `descriptor ${forbidden}` };
  }

  if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== 1) {
    return { ok: false, reason: `unsupported schemaVersion: ${String(parsed.schemaVersion)}` };
  }
  if (strictManifest && parsed.schemaVersion !== 1) {
    return { ok: false, reason: 'schemaVersion must be 1' };
  }

  const id = parsed.id;
  if (typeof id !== 'string' || !PERSONA_ID_RE.test(id)) {
    return {
      ok: false,
      reason: `invalid id (${JSON.stringify(id)}): must match ${PERSONA_ID_RE.source}`,
    };
  }
  if (RESERVED_PERSONA_IDS.has(id)) {
    return { ok: false, reason: `reserved persona id rejected: ${id}` };
  }

  const expectedStore = `.${id}.json`;
  if (typeof parsed.storeFile !== 'string' || parsed.storeFile !== expectedStore) {
    return {
      ok: false,
      reason: `storeFile must equal "${expectedStore}", got ${JSON.stringify(parsed.storeFile)}`,
    };
  }

  if (parsed.kind !== undefined && (typeof parsed.kind !== 'string' || !parsed.kind.trim())) {
    return { ok: false, reason: 'kind must be a non-empty string when provided' };
  }
  const kind =
    typeof parsed.kind === 'string' && parsed.kind.trim()
      ? parsed.kind.trim()
      : CORE_PERSONA_IDS.has(id)
        ? 'universal'
        : 'domaincraft';

  const isOfficialCore = CORE_PERSONA_IDS.has(id) && kind === 'universal';
  const rawPriority = Number(parsed.pipelinePriority);
  const hasFinitePriority = Number.isFinite(rawPriority);
  let effectivePriority;
  let priorityClamped = false;

  if (isOfficialCore) {
    const coreFloor = CORE_PERSONA_PRIORITIES[id];
    const requested = hasFinitePriority ? Math.trunc(rawPriority) : coreFloor;
    if (requested < coreFloor) {
      effectivePriority = coreFloor;
      priorityClamped = true;
    } else {
      effectivePriority = requested;
    }
  } else {
    const requested = hasFinitePriority ? Math.trunc(rawPriority) : MIN_EXTERNAL_PRIORITY;
    if (!hasFinitePriority || requested < MIN_EXTERNAL_PRIORITY) {
      effectivePriority = MIN_EXTERNAL_PRIORITY;
      priorityClamped = true;
    } else {
      effectivePriority = requested;
    }
  }

  if (parsed.tooling !== undefined) {
    const toolingErr = validateOptionalToolingMetadata(parsed.tooling);
    if (toolingErr) {
      return { ok: false, reason: toolingErr };
    }
  }

  if (strictManifest) {
    if (typeof parsed.handle !== 'string' || !parsed.handle.trim()) {
      return { ok: false, reason: 'handle must be a non-empty string' };
    }
    if (typeof parsed.version !== 'string' || !parsed.version.trim()) {
      return { ok: false, reason: 'version must be a non-empty string' };
    }
    if (typeof parsed.squad !== 'string' || !parsed.squad.trim()) {
      return { ok: false, reason: 'squad must be a non-empty string' };
    }
    if (!Number.isInteger(parsed.pipelinePriority) || parsed.pipelinePriority < 1) {
      return { ok: false, reason: 'pipelinePriority must be a positive integer' };
    }
    if (typeof parsed.wireEnvelope !== 'string' || !/^\[[A-Z0-9-]+\]$/.test(parsed.wireEnvelope)) {
      return { ok: false, reason: 'wireEnvelope must match ^\\[[A-Z0-9-]+\\]$' };
    }
    if (
      !Array.isArray(parsed.alterEgos) ||
      parsed.alterEgos.length === 0 ||
      !parsed.alterEgos.every(
        (ae) =>
          ae &&
          typeof ae === 'object' &&
          typeof ae.id === 'string' &&
          ae.id.trim() &&
          typeof ae.name === 'string' &&
          ae.name.trim()
      )
    ) {
      return { ok: false, reason: 'alterEgos must be a non-empty array of { id, name }' };
    }
    if (typeof parsed.themePosture !== 'string' || !parsed.themePosture.trim()) {
      return { ok: false, reason: 'themePosture must be a non-empty string' };
    }
    if (
      !Array.isArray(parsed.gates) ||
      parsed.gates.length === 0 ||
      !parsed.gates.every((g) => typeof g === 'string' && g.trim())
    ) {
      return { ok: false, reason: 'gates must be a non-empty array of strings' };
    }
    if (typeof parsed.pushbackDomain !== 'string' || !parsed.pushbackDomain.trim()) {
      return { ok: false, reason: 'pushbackDomain must be a non-empty string' };
    }
    if (
      !Array.isArray(parsed.skills) ||
      parsed.skills.length === 0 ||
      !parsed.skills.every((s) => typeof s === 'string' && s.trim())
    ) {
      return { ok: false, reason: 'skills must be a non-empty array of strings' };
    }
    if (typeof parsed.memoryNamespace !== 'string' || parsed.memoryNamespace !== `memory/agents/${id}`) {
      return { ok: false, reason: `memoryNamespace must equal "memory/agents/${id}"` };
    }
    if (typeof parsed.enclaveAware !== 'boolean') {
      return { ok: false, reason: 'enclaveAware must be a boolean' };
    }
    if (typeof parsed.installerScript !== 'string' || !parsed.installerScript.trim()) {
      return { ok: false, reason: 'installerScript must be a non-empty string' };
    }
  }

  const descriptor = {
    schemaVersion: 1,
    id,
    handle:
      typeof parsed.handle === 'string' && parsed.handle.trim()
        ? parsed.handle.trim()
        : CORE_PERSONA_HANDLES[id] || id,
    version: typeof parsed.version === 'string' ? parsed.version.trim() : '',
    kind,
    squad: typeof parsed.squad === 'string' ? parsed.squad.trim() : '',
    pipelinePriority: effectivePriority,
    storeFile: expectedStore,
    wireEnvelope: typeof parsed.wireEnvelope === 'string' ? parsed.wireEnvelope.trim() : '',
    alterEgos: Array.isArray(parsed.alterEgos) ? parsed.alterEgos : [],
    themePosture: typeof parsed.themePosture === 'string' ? parsed.themePosture.trim() : '',
    gates: Array.isArray(parsed.gates) ? parsed.gates : [],
    pushbackDomain: typeof parsed.pushbackDomain === 'string' ? parsed.pushbackDomain.trim() : '',
    skills: Array.isArray(parsed.skills) ? parsed.skills : [],
    memoryNamespace:
      typeof parsed.memoryNamespace === 'string' && parsed.memoryNamespace.trim()
        ? parsed.memoryNamespace.trim()
        : `memory/agents/${id}`,
    enclaveAware: Boolean(parsed.enclaveAware),
    installerScript: typeof parsed.installerScript === 'string' ? parsed.installerScript.trim() : '',
    priorityClamped,
    isCore: CORE_PERSONA_IDS.has(id),
    source: 'registry',
  };

  return { ok: true, descriptor };
}

function readDescriptorFileSafe(filePath) {
  try {
    const rawText = readRegularFileBounded(filePath, MAX_DESCRIPTOR_BYTES, 'persona descriptor');
    return { ok: true, rawText };
  } catch (err) {
    if (err && (err.code === 'ELOOP' || err.code === 'EMLINK')) {
      return { ok: false, reason: 'symlink rejected (O_NOFOLLOW)' };
    }
    return {
      ok: false,
      reason: (err && err.message) || `open/read error: ${err && err.code ? err.code : 'unknown'}`,
    };
  }
}

function loadRegisteredPersonas(env = process.env) {
  const dir = personasRegistryDir(env);
  const registered = new Map();
  const rejected = [];

  if (!fs.existsSync(dir)) {
    return { dir, registered, rejected };
  }

  try {
    const dirStat = fs.lstatSync(dir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      rejected.push({ file: dir, reason: 'registry personas directory is a symlink or non-directory' });
      return { dir, registered, rejected };
    }
  } catch {
    return { dir, registered, rejected };
  }

  let entries;
  try {
    entries = fs.readdirSync(dir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  } catch {
    return { dir, registered, rejected };
  }

  for (const entry of entries.slice(0, MAX_REGISTRY_FILES)) {
    if (!entry.endsWith('.json') || entry.startsWith('.')) continue;
    const filePath = path.join(dir, entry);
    const readRes = readDescriptorFileSafe(filePath);
    if (!readRes.ok) {
      rejected.push({ file: entry, reason: readRes.reason });
      continue;
    }

    let parsed;
    try {
      parsed = JSON.parse(readRes.rawText);
    } catch {
      rejected.push({ file: entry, reason: 'invalid JSON' });
      continue;
    }

    const val = validatePersonaDescriptor(parsed, readRes.rawText, { strictManifest: false });
    if (!val.ok) {
      rejected.push({ file: entry, reason: val.reason });
      continue;
    }

    const desc = val.descriptor;
    const isCanonicalName = entry === `${desc.id}.json`;
    if (!registered.has(desc.id) || isCanonicalName) {
      registered.set(desc.id, desc);
    }
  }

  return { dir, registered, rejected };
}

function getMergedPersonaCatalog(env = process.env) {
  const catalog = new Map();

  for (const id of CREW_PIPELINE_ORDER) {
    catalog.set(id, {
      schemaVersion: 1,
      id,
      handle: CORE_PERSONA_HANDLES[id] || id,
      version: '',
      kind: 'universal',
      squad: '',
      pipelinePriority: CORE_PERSONA_PRIORITIES[id],
      storeFile: CREW_STORE_FILES[id],
      wireEnvelope: '',
      alterEgos: [],
      themePosture: '',
      gates: [],
      pushbackDomain: '',
      skills: [],
      memoryNamespace: `memory/agents/${id}`,
      enclaveAware: true,
      installerScript: 'scripts/install-all.js',
      priorityClamped: false,
      isCore: true,
      source: 'builtin',
    });
  }

  const { dir, registered, rejected } = loadRegisteredPersonas(env);
  for (const [id, desc] of registered.entries()) {
    catalog.set(id, desc);
  }

  const orderedEntries = Array.from(catalog.values()).sort(comparePersonaEntries);
  const peerOrder = orderedEntries.map((e) => e.id);
  const storeFiles = {};
  for (const entry of orderedEntries) {
    storeFiles[entry.id] = entry.storeFile;
  }

  return {
    registryDir: dir,
    catalog,
    orderedEntries,
    peerOrder,
    storeFiles,
    registeredIds: new Set(registered.keys()),
    rejected,
  };
}

function getDynamicSiblingStores(selfId = 'cloutchaser', env = process.env) {
  const normalizedSelf = String(selfId || '').toLowerCase().trim();
  const { orderedEntries } = getMergedPersonaCatalog(env);
  const stores = new Set();
  for (const entry of orderedEntries) {
    if (entry.id === normalizedSelf) continue;
    if (entry.storeFile && entry.storeFile.toLowerCase() !== `.${normalizedSelf}.json`) {
      stores.add(entry.storeFile.toLowerCase());
    }
  }
  return stores;
}

function readClaudeEnabledPluginsSafe(claudeRoot) {
  const claudeSettingsPath = path.join(claudeRoot, 'settings.json');
  try {
    const raw = readRegularFileBounded(claudeSettingsPath, MAX_CLAUDE_SETTINGS_BYTES, 'Claude settings.json');
    const s = JSON.parse(raw);
    if (isPlainObject(s) && isPlainObject(s.enabledPlugins)) {
      return s.enabledPlugins;
    }
  } catch { /* ignore missing, unsafe, or malformed settings */ }
  return null;
}

function hasSafeClaudePluginEntry(claudeRoot, subdir, id) {
  const target = path.join(claudeRoot, 'plugins', subdir, id);
  try {
    assertNoAncestorSymlinks(target, `Claude plugins/${subdir}/${id}`);
    const st = assertNotSymlinkIfExists(target, `Claude plugins/${subdir}/${id}`);
    return Boolean(st);
  } catch {
    return false;
  }
}

function detectCrewEnsemble(selfId, cwd = process.cwd(), env = process.env) {
  const normalizedSelf = String(selfId || '').toLowerCase().trim();
  const merged = getMergedPersonaCatalog(env);

  if (env && env.CREW_SOLO_PERSONA && String(env.CREW_SOLO_PERSONA).toLowerCase().trim() === normalizedSelf) {
    const selfEntry = merged.catalog.get(normalizedSelf) || null;
    return {
      selfId: normalizedSelf,
      installedPeers: [normalizedSelf],
      peerOrder: merged.peerOrder,
      peers: selfEntry ? { [normalizedSelf]: selfEntry } : {},
      isEnsemble: false,
      isEnsembleLeader: true,
      leaderId: normalizedSelf,
    };
  }

  const home = getHomeDir(env);
  const defaultClaudeRoot = path.resolve(path.join(home, '.claude'));
  const explicitClaudeDir = env && typeof env.CLAUDE_CONFIG_DIR === 'string' ? env.CLAUDE_CONFIG_DIR.trim() : '';
  const claudeRoot = explicitClaudeDir ? path.resolve(explicitClaudeDir) : defaultClaudeRoot;
  const claudeRoots = claudeRoot === defaultClaudeRoot ? [claudeRoot] : [claudeRoot, defaultClaudeRoot];
  const codexRoot = (env && env.CODEX_HOME) || path.join(home, '.codex');
  const copilotRoot = path.join(home, '.copilot');
  const grokRoot = path.join(home, '.grok');
  const xdgConfig = (env && env.XDG_CONFIG_HOME) || path.join(home, '.config');
  const cursorBase = (env && env.CURSOR_CONFIG_DIR)
    ? path.resolve(String(env.CURSOR_CONFIG_DIR))
    : path.join(home, '.cursor');
  const piExtDir = path.join(home, '.pi', 'agent', 'extensions');
  const piSkillsDir = path.join(home, '.pi', 'agent', 'skills');
  const ompExtDir = path.join(home, '.omp', 'agent', 'extensions');
  const openCodeConfigPlugins = path.join(home, '.config', 'opencode', 'plugins');
  const openCodeXdgPlugins = path.join(xdgConfig, 'opencode', 'plugins');
  const openCodeDotPlugins = path.join(home, '.opencode', 'plugins');
  const detected = new Set();

  if (merged.catalog.has(normalizedSelf)) {
    detected.add(normalizedSelf);
  }

  // All valid personas registered in $CREW_CONFIG_DIR/registry/personas/*.json are installed peers.
  for (const regId of merged.registeredIds) {
    detected.add(regId);
  }

  // Layer 2 (<1 ms) harness scoping: when running inside a known harness, scan ONLY that
  // harness's config/plugin dir (+ current workspace stores) instead of stat'ing all harnesses.
  // If CREW_HARNESS is not explicitly forced and the ambient harness root doesn't exist in this
  // HOME (e.g., running cross-harness tests from inside an Antigravity/Claude shell), fall back.
  const activeHarness = detectHarness(env);
  const explicitOverride = Boolean(env && env.CREW_HARNESS && String(env.CREW_HARNESS).trim());
  const harnessRootFor = {
    claude: claudeRoots.find((r) => fs.existsSync(r)) || claudeRoot,
    codex: codexRoot,
    copilot: copilotRoot,
    grok: grokRoot,
    antigravity: path.join(home, '.gemini', 'config', 'plugins'),
    gemini: path.join(home, '.gemini', 'extensions'),
    pi: path.join(home, '.pi'),
    opencode: fs.existsSync(openCodeConfigPlugins) ? openCodeConfigPlugins : openCodeXdgPlugins,
    cursor: cursorBase,
  };
  const scopedHarness =
    activeHarness &&
    SUPPORTED_ENSEMBLE_HARNESSES.includes(activeHarness) &&
    (explicitOverride || (harnessRootFor[activeHarness] && fs.existsSync(harnessRootFor[activeHarness])))
      ? activeHarness
      : null;
  const shouldScan = (h) => !scopedHarness || scopedHarness === h;

  let claudeEnabled = null;
  let claudeFallbackEnabled = null;
  if (shouldScan('claude')) {
    claudeEnabled = readClaudeEnabledPluginsSafe(claudeRoot);
    if (claudeRoot !== defaultClaudeRoot) {
      claudeFallbackEnabled = readClaudeEnabledPluginsSafe(defaultClaudeRoot);
    }
  }

  let grokEntries = null;
  if (shouldScan('grok')) {
    const grokInstalledDir = path.join(grokRoot, 'installed-plugins');
    if (fs.existsSync(grokInstalledDir)) {
      try {
        grokEntries = fs.readdirSync(grokInstalledDir).map((e) => e.toLowerCase());
      } catch { /* ignore unreadable dir */ }
    }
  }

  for (const entry of merged.orderedEntries) {
    const id = entry.id;
    if (detected.has(id)) continue;

    if (shouldScan('claude')) {
      const pluginKey = `${id}@${id}`;
      // Active profile explicit disable always wins over Claude fallback (without skipping other harnesses)
      if (!claudeEnabled || claudeEnabled[pluginKey] !== false) {
        if (claudeEnabled && claudeEnabled[pluginKey] === true) {
          detected.add(id);
          continue;
        }
        if (
          hasSafeClaudePluginEntry(claudeRoot, 'marketplaces', id) ||
          hasSafeClaudePluginEntry(claudeRoot, 'cache', id)
        ) {
          detected.add(id);
          continue;
        }
        // Safe read-only fallback to ~/.claude when CLAUDE_CONFIG_DIR points to a secondary profile
        if (claudeRoot !== defaultClaudeRoot) {
          if (claudeFallbackEnabled && claudeFallbackEnabled[pluginKey] === true) {
            detected.add(id);
            continue;
          }
          if (
            (hasSafeClaudePluginEntry(defaultClaudeRoot, 'marketplaces', id) ||
              hasSafeClaudePluginEntry(defaultClaudeRoot, 'cache', id)) &&
            (!claudeFallbackEnabled || claudeFallbackEnabled[pluginKey] !== false)
          ) {
            detected.add(id);
            continue;
          }
        }
      }
    }
    if (shouldScan('codex') && fs.existsSync(path.join(codexRoot, 'plugins', 'cache', id))) {
      detected.add(id);
      continue;
    }
    if (
      shouldScan('copilot') &&
      (fs.existsSync(path.join(copilotRoot, 'plugins', id)) ||
        fs.existsSync(path.join(copilotRoot, 'skills', id)) ||
        fs.existsSync(path.join(copilotRoot, 'agents', `${id}.md`)) ||
        fs.existsSync(path.join(copilotRoot, 'agents', `${id}.agent.md`)) ||
        safeHasPrefixEntry(path.join(copilotRoot, 'installed-plugins'), id))
    ) {
      detected.add(id);
      continue;
    }
    if (shouldScan('antigravity') && fs.existsSync(path.join(home, '.gemini', 'config', 'plugins', id))) {
      detected.add(id);
      continue;
    }
    if (shouldScan('gemini') && fs.existsSync(path.join(home, '.gemini', 'extensions', id))) {
      detected.add(id);
      continue;
    }
    if (
      shouldScan('pi') &&
      (fs.existsSync(path.join(piExtDir, id)) ||
        fs.existsSync(path.join(piExtDir, `${id}.ts`)) ||
        fs.existsSync(path.join(piExtDir, `${id}.js`)) ||
        fs.existsSync(path.join(piExtDir, `${id}.mjs`)) ||
        fs.existsSync(path.join(piSkillsDir, id)) ||
        fs.existsSync(path.join(ompExtDir, id)))
    ) {
      detected.add(id);
      continue;
    }
    if (
      shouldScan('opencode') &&
      (fs.existsSync(path.join(openCodeConfigPlugins, `${id}.mjs`)) ||
        fs.existsSync(path.join(openCodeConfigPlugins, `${id}.js`)) ||
        fs.existsSync(path.join(openCodeConfigPlugins, `${id}.ts`)) ||
        fs.existsSync(path.join(openCodeConfigPlugins, id)) ||
        fs.existsSync(path.join(openCodeXdgPlugins, `${id}.mjs`)) ||
        fs.existsSync(path.join(openCodeDotPlugins, `${id}.mjs`)) ||
        fs.existsSync(path.join(openCodeDotPlugins, `${id}.js`)) ||
        fs.existsSync(path.join(openCodeDotPlugins, `${id}.ts`)) ||
        fs.existsSync(path.join(openCodeDotPlugins, id)))
    ) {
      detected.add(id);
      continue;
    }
    if (
      shouldScan('grok') &&
      ((grokEntries && grokEntries.some((e) => e === id || e.startsWith(`${id}-`))) ||
        fs.existsSync(path.join(grokRoot, 'plugins', id)))
    ) {
      detected.add(id);
      continue;
    }
    // Cursor IDE / CLI (.cursor/plugins/<id> & .cursor/skills/<id>)
    if (
      shouldScan('cursor') &&
      (fs.existsSync(path.join(cursorBase, 'plugins', id)) || fs.existsSync(path.join(cursorBase, 'skills', id)))
    ) {
      detected.add(id);
      continue;
    }

    if (cwd && entry.storeFile && fs.existsSync(path.join(cwd, entry.storeFile))) {
      detected.add(id);
    }
  }

  const installedEntries = merged.orderedEntries.filter((entry) => detected.has(entry.id));
  const installedPeers = installedEntries.map((entry) => entry.id);
  const peers = {};
  for (const entry of installedEntries) {
    peers[entry.id] = entry;
  }

  const leaderId = installedPeers[0] || normalizedSelf;
  const isEnsemble = installedPeers.length >= 2;
  const isEnsembleLeader = leaderId === normalizedSelf;

  return {
    selfId: normalizedSelf,
    installedPeers,
    peerOrder: merged.peerOrder,
    peers,
    isEnsemble,
    isEnsembleLeader,
    leaderId,
  };
}

function formatEnsembleRules(rawRulesText, ensembleInfo, options = {}) {
  const text = String(rawRulesText || '');
  if (!ensembleInfo || !ensembleInfo.isEnsemble) {
    return text;
  }

  const adapted = text.replace(
    /End every reply with ([^.\n]+)\./i,
    'When acting as the lead specialist for this domain (or when invoked directly via its slash command / subagent), end your reply with $1.'
  );

  if (ensembleInfo.isEnsembleLeader) {
    const peerSummaryLine = options && options.peerSummary
      ? `\n${String(options.peerSummary).trim()}`
      : '';
    const peerCount =
      Array.isArray(ensembleInfo.peerOrder) && ensembleInfo.peerOrder.length > CREW_PIPELINE_ORDER.length
        ? ensembleInfo.peerOrder.length
        : CREW_PIPELINE_ORDER.length;
    const header =
      `[${peerCount}-Character Crew Ensemble Active: ${ensembleInfo.installedPeers.join(' -> ')}]\n` +
      'Multiple Crew Universe personas are active in unison on this harness. Route each domain to its specialist Gates ' +
      '(HeadHoncho governance, RainMaker scope/cutline/ROI, PropellerHead DAG/root-cause, NeckBeard Safe/Fast@Load/Done, ' +
      'Hipster <5s UX/DX & live-glass, EdgeLord red-team/chaos, InfraSmith CloudOps/SRE/FinOps, StoryTeller narrative/ICP, ' +
      'CloutChaser founder-voiced social/community/crisis, UserChamp support/churn, RedLine legal/privacy/policy, ' +
      'MeasureUp analytics/attribution, DealMaker sales/pipeline, plus any registered DomainCraft specialists). ' +
      'Use only the 3-line footer of the persona owning the primary task domain rather than stacking competing footers.' +
      `${peerSummaryLine}\n\n`;
    return header + adapted;
  }

  return adapted;
}

module.exports = {
  SUPPORTED_ENSEMBLE_HARNESSES,
  CREW_PIPELINE_ORDER,
  CORE_PERSONA_PRIORITIES,
  CORE_PERSONA_HANDLES,
  CORE_PERSONA_IDS,
  CREW_STORE_FILES,
  PERSONA_ID_RE,
  MAX_DESCRIPTOR_BYTES,
  MIN_EXTERNAL_PRIORITY,
  RESERVED_PERSONA_IDS,
  detectHarness,
  resolveCrewConfigDir,
  personasRegistryDir,
  validatePersonaDescriptor,
  loadRegisteredPersonas,
  getMergedPersonaCatalog,
  getDynamicSiblingStores,
  detectCrewEnsemble,
  formatEnsembleRules,
};
