'use strict';
// Configurable tri-state tooling policy (SlopTimize `st` & CrewGraph `crew-graph` Graph Navigation)
// for CloutChaser standalone and Crew-managed sessions (with CrewFlashMob ownership handoff).
// Modes: 'auto' (default) | 'enabled' | 'disabled'.
// Zero external dependencies, no network calls, no hardcoded local paths, Node >= 18.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  isPlainObject,
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  readRegularFileBounded: readRegularFileBoundedSafe,
  writeAtomicNoFollow,
} = require('../lib/fs-safe');

const VALID_TOOLING_MODES = new Set(['auto', 'enabled', 'disabled']);
const SAFE_BIN_NAME_RE = /^[A-Za-z0-9._-]+$/;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const SAFE_WIN_PATHEXT = new Set(['.exe', '.cmd', '.bat']);
const MAX_CONFIG_BYTES = 65536;
const MAX_REGISTRY_BYTES = 1024 * 1024;
const MAX_PROMPT_BYTES = 65536;
const MAX_OWNER_FILE_BYTES = 16 * 1024;
const MAX_GRAPH_READ_BYTES = 8 * 1024 * 1024;

const FLASHMOB_OWNER = 'crew-flashmob';
const PERSONA_GRAPH_OWNER = 'cloutchaser';
const CREW_GRAPH_BINARY = 'crew-graph';
const CREW_GRAPH_REPO = 'openasocket/crew-graph';
const CREW_GRAPH_REPO_URL = `https://github.com/${CREW_GRAPH_REPO}`;
const CREW_GRAPH_STORE_REL = '.crew/graph.json';
const LEGACY_PROPELLER_STORE_REL = '.propellerhead-graph/graph.json';
const LEGACY_RUSTY_STORE_REL = 'rustygraphify-out/graph.json';
const OWNER_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const GRAPH_STORE_CANDIDATES = Object.freeze([
  Object.freeze({ rel: CREW_GRAPH_STORE_REL, source: 'crew-graph', readOnlyFallback: false }),
  Object.freeze({ rel: LEGACY_PROPELLER_STORE_REL, source: 'propeller-graph', readOnlyFallback: true }),
  Object.freeze({ rel: LEGACY_RUSTY_STORE_REL, source: 'rustygraphify-legacy', readOnlyFallback: true }),
]);

function homeDir(env = process.env) {
  return (env && (env.HOME || env.USERPROFILE)) || os.homedir();
}

function configBase(env = process.env) {
  const explicit = String((env && env.XDG_CONFIG_HOME) || '').trim();
  return explicit || path.join(homeDir(env), '.config');
}

function crewConfigDir(env = process.env) {
  const explicit = String((env && env.CREW_CONFIG_DIR) || '').trim();
  return explicit || path.join(configBase(env), 'crew');
}

function cloutchaserConfigPath(env = process.env) {
  return path.join(configBase(env), 'cloutchaser', 'config.json');
}

function normalizeToolingMode(raw, flagName = 'tooling mode') {
  if (raw === undefined || raw === null || raw === '') return 'auto';
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'true' || normalized === 'on' || normalized === '1' || normalized === 'yes') {
    return 'enabled';
  }
  if (normalized === 'false' || normalized === 'off' || normalized === '0' || normalized === 'no') {
    return 'disabled';
  }
  if (!VALID_TOOLING_MODES.has(normalized)) {
    throw new Error(`Invalid ${flagName}: expected auto, enabled, or disabled`);
  }
  return normalized;
}

function normalizeToolingModeSafe(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  try {
    return normalizeToolingMode(raw);
  } catch {
    return null;
  }
}

function parseToolingFlagValue(raw, flagName) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(`Invalid ${flagName}: expected auto, enabled, or disabled`);
  }
  return normalizeToolingMode(raw, flagName);
}

function isStDisabledEnv(env = process.env) {
  const raw = String((env && env.ST_DISABLED) || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

function readRegularFileBounded(filePath, maxBytes, label = 'tooling file') {
  if (typeof filePath !== 'string' || !filePath.trim() || CONTROL_CHAR_RE.test(filePath)) {
    return null;
  }
  try {
    return readRegularFileBoundedSafe(filePath, maxBytes, label);
  } catch {
    return null;
  }
}

function resolveSafePromptPath(candidate) {
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return null;
  const resolved = path.resolve(trimmed);
  try {
    assertNoAncestorSymlinks(resolved, 'tooling prompt');
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_PROMPT_BYTES) {
      return null;
    }
    return fs.realpathSync(resolved);
  } catch {
    return null;
  }
}

function readPersistedToolingConfig(env = process.env) {
  const raw = readRegularFileBounded(cloutchaserConfigPath(env), MAX_CONFIG_BYTES, 'cloutchaser config.json');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const tooling = isPlainObject(parsed) && isPlainObject(parsed.tooling)
      ? parsed.tooling
      : null;
    if (!tooling) return null;
    const sloptimize = normalizeToolingModeSafe(tooling.sloptimize);
    const graphNavigation = normalizeToolingModeSafe(tooling.graphNavigation);
    return {
      sloptimize: sloptimize || null,
      graphNavigation: graphNavigation || null,
      sloptimizePromptPath: resolveSafePromptPath(tooling.sloptimizePromptPath),
      graphNavigationPromptPath: resolveSafePromptPath(tooling.graphNavigationPromptPath),
    };
  } catch {
    return null;
  }
}

function readCrewRegistryTooling(env = process.env) {
  const registryFile = path.join(crewConfigDir(env), 'registry.json');
  const raw = readRegularFileBounded(registryFile, MAX_REGISTRY_BYTES, 'Crew registry.json');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const exec = isPlainObject(parsed) && isPlainObject(parsed.executiveModel)
      ? parsed.executiveModel
      : null;
    if (!exec) return null;
    const ti = isPlainObject(exec.toolingIntegration)
      ? exec.toolingIntegration
      : {};
    return {
      sloptimize: normalizeToolingModeSafe(ti.sloptimize),
      graphNavigation: normalizeToolingModeSafe(ti.graphNavigation),
      sloptimizePromptPath: resolveSafePromptPath(ti.sloptimizePromptPath || exec.sloptimizePromptPath),
      graphNavigationPromptPath: resolveSafePromptPath(
        ti.graphNavigationPromptPath || exec.graphNavigationPromptPath
      ),
    };
  } catch {
    return null;
  }
}

/**
 * Resolves installer tooling integration options from explicit CLI/API overrides,
 * Crew-forwarded env vars (`CREW_SLOPTIMIZE_MODE`, `CREW_GRAPH_NAVIGATION_MODE`,
 * `CREW_SLOPTIMIZE_PROMPT`, `CREW_GRAPH_NAVIGATION_PROMPT`, `ST_DISABLED`),
 * or Crew registry defaults. Throws on invalid explicit mode values.
 */
function resolveInstallerToolingOptions(options = {}) {
  const env = options.env || process.env;
  const crewReg = readCrewRegistryTooling(env);

  const rawSlopt =
    options.sloptimizeMode !== undefined
      ? options.sloptimizeMode
      : env.CREW_SLOPTIMIZE_MODE !== undefined && env.CREW_SLOPTIMIZE_MODE !== ''
        ? env.CREW_SLOPTIMIZE_MODE
        : isStDisabledEnv(env)
          ? 'disabled'
          : 'auto';

  const rawGraph =
    options.graphNavigationMode !== undefined
      ? options.graphNavigationMode
      : env.CREW_GRAPH_NAVIGATION_MODE !== undefined && env.CREW_GRAPH_NAVIGATION_MODE !== ''
        ? env.CREW_GRAPH_NAVIGATION_MODE
        : 'auto';

  const sloptimize = normalizeToolingMode(rawSlopt, '--sloptimize');
  const graphNavigation = normalizeToolingMode(rawGraph, '--graph-nav');

  const sloptimizePromptPath =
    sloptimize === 'disabled'
      ? null
      : resolveSafePromptPath(options.sloptimizePromptPath || env.CREW_SLOPTIMIZE_PROMPT) ||
        (crewReg && crewReg.sloptimizePromptPath) ||
        null;

  const graphNavigationPromptPath =
    graphNavigation === 'disabled'
      ? null
      : resolveSafePromptPath(options.graphNavigationPromptPath || env.CREW_GRAPH_NAVIGATION_PROMPT) ||
        (crewReg && crewReg.graphNavigationPromptPath) ||
        null;

  return {
    sloptimize,
    graphNavigation,
    sloptimizePromptPath,
    graphNavigationPromptPath,
  };
}

/**
 * Persists standalone tooling policy atomically to `$XDG_CONFIG_HOME/cloutchaser/config.json`
 * (preserving existing keys such as `defaultLevel` and `persona`).
 * Writes nothing when `dryRun: true`.
 */
function writePersistedToolingConfig(tooling, options = {}) {
  const env = options.env || process.env;
  const dryRun = Boolean(options.dryRun);
  const configPath = cloutchaserConfigPath(env);
  const configDir = path.dirname(configPath);

  const normalized = {
    sloptimize: normalizeToolingMode(tooling && tooling.sloptimize, '--sloptimize'),
    graphNavigation: normalizeToolingMode(tooling && tooling.graphNavigation, '--graph-nav'),
    sloptimizePromptPath:
      tooling && tooling.sloptimize !== 'disabled'
        ? resolveSafePromptPath(tooling.sloptimizePromptPath)
        : null,
    graphNavigationPromptPath:
      tooling && tooling.graphNavigation !== 'disabled'
        ? resolveSafePromptPath(tooling.graphNavigationPromptPath)
        : null,
  };

  if (dryRun) {
    return {
      configPath,
      persisted: false,
      dryRun: true,
      tooling: normalized,
      action: `would persist sloptimize=${normalized.sloptimize}, graphNavigation=${normalized.graphNavigation} to ${configPath}`,
    };
  }

  assertNoAncestorSymlinks(configPath, 'cloutchaser config.json');
  assertNotSymlinkIfExists(configDir, 'cloutchaser config directory', 'dir');
  assertNotSymlinkIfExists(configPath, 'cloutchaser config.json', 'file');
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });

  let existing = {};
  let configStat = null;
  try {
    configStat = fs.lstatSync(configPath);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  if (configStat) {
    if (configStat.isSymbolicLink()) {
      throw new Error(`Refusing symlink at cloutchaser config.json: ${configPath}`);
    }
    if (!configStat.isFile()) {
      throw new Error(`Invalid cloutchaser config.json: expected regular file (${configPath})`);
    }
    const rawExisting = readRegularFileBoundedSafe(configPath, MAX_CONFIG_BYTES, 'cloutchaser config.json');
    let parsed;
    try {
      parsed = JSON.parse(rawExisting);
    } catch (err) {
      throw new Error(`Refusing to overwrite corrupt cloutchaser config.json (${configPath}): ${err.message}`);
    }
    if (!isPlainObject(parsed)) {
      throw new Error(`Refusing to overwrite non-object cloutchaser config.json (${configPath})`);
    }
    existing = parsed;
  }

  const nextTooling = {
    sloptimize: normalized.sloptimize,
    graphNavigation: normalized.graphNavigation,
  };
  if (normalized.sloptimizePromptPath) {
    nextTooling.sloptimizePromptPath = normalized.sloptimizePromptPath;
  }
  if (normalized.graphNavigationPromptPath) {
    nextTooling.graphNavigationPromptPath = normalized.graphNavigationPromptPath;
  }

  const nextConfig = {
    ...existing,
    tooling: nextTooling,
  };

  const payload = JSON.stringify(nextConfig, null, 2) + '\n';
  writeAtomicNoFollow(configPath, payload, 'cloutchaser config.json', 0o600);

  return {
    configPath,
    persisted: true,
    dryRun: false,
    tooling: normalized,
    action: `persisted sloptimize=${normalized.sloptimize}, graphNavigation=${normalized.graphNavigation} -> ${configPath}`,
  };
}

/**
 * Pure PATH executable probe equivalent to `command -v <binName>`.
 * Strictly honors `env.PATH` (no host PATH leak when `env.PATH` is empty or restricted).
 */
function findExecutableOnPath(binaryName, env = process.env) {
  if (typeof binaryName !== 'string' || !SAFE_BIN_NAME_RE.test(binaryName)) {
    return null;
  }
  const rawPath = env && typeof env.PATH === 'string' ? env.PATH : '';
  if (!rawPath) return null;

  const isWin = process.platform === 'win32';
  const pathSep = isWin ? ';' : ':';
  const dirs = rawPath.split(pathSep).filter(Boolean);

  let exts = [''];
  if (isWin) {
    const rawExts = env && env.PATHEXT ? env.PATHEXT.split(';').filter(Boolean) : ['.exe', '.cmd', '.bat'];
    exts = rawExts.map((e) => e.toLowerCase()).filter((e) => SAFE_WIN_PATHEXT.has(e));
    if (exts.length === 0) exts = ['.exe', '.cmd', '.bat'];
  }

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, isWin ? `${binaryName}${ext}` : binaryName);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        if (!isWin) {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

function isRegularExecutableNoSymlink(candidatePath, stopDir = null) {
  if (typeof candidatePath !== 'string' || !candidatePath.trim() || CONTROL_CHAR_RE.test(candidatePath)) {
    return false;
  }
  try {
    const resolved = path.resolve(candidatePath);
    assertNoAncestorSymlinks(resolved, 'crew-graph binary', stopDir);
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink() || !st.isFile()) return false;
    if (process.platform !== 'win32') {
      fs.accessSync(resolved, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function resolveStopDirForConfig(configDir, env = process.env) {
  const home = homeDir(env);
  if (!home) return path.dirname(configDir);
  const resolvedHome = path.resolve(home);
  const resolvedCfg = path.resolve(configDir);
  if (resolvedCfg === resolvedHome || resolvedCfg.startsWith(`${resolvedHome}${path.sep}`)) {
    return resolvedHome;
  }
  return path.dirname(resolvedCfg);
}

function isValidOwnerId(raw) {
  return typeof raw === 'string' && OWNER_ID_RE.test(raw.trim());
}

/**
 * Read `$CREW_CONFIG_DIR/graph-owner.json` fail-closed.
 * Throws on symlink tampering; returns `{ exists: false, ownedByFlashmob: false }` when absent.
 */
function readGraphOwner(env = process.env, options = {}) {
  const configDir = options.crewConfigDir
    ? path.resolve(options.crewConfigDir)
    : path.resolve(crewConfigDir(env));
  const ownerPath = path.join(configDir, 'graph-owner.json');
  const stopDir = resolveStopDirForConfig(configDir, env);

  assertNoAncestorSymlinks(ownerPath, 'graph-owner.json', stopDir);
  const st = assertNotSymlinkIfExists(ownerPath, 'graph-owner.json');
  if (!st || !st.isFile()) {
    return {
      exists: false,
      owner: null,
      ownedByFlashmob: false,
      version: null,
      binary: CREW_GRAPH_BINARY,
      storePath: CREW_GRAPH_STORE_REL,
      repoUrl: CREW_GRAPH_REPO_URL,
      updatedAt: null,
      ownerFile: '$CREW_CONFIG_DIR/graph-owner.json',
    };
  }

  const raw = readRegularFileBoundedSafe(ownerPath, MAX_OWNER_FILE_BYTES, 'graph-owner.json');
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      exists: true,
      owner: null,
      ownedByFlashmob: false,
      version: null,
      binary: CREW_GRAPH_BINARY,
      storePath: CREW_GRAPH_STORE_REL,
      repoUrl: CREW_GRAPH_REPO_URL,
      updatedAt: null,
      ownerFile: '$CREW_CONFIG_DIR/graph-owner.json',
      invalid: true,
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      exists: true,
      owner: null,
      ownedByFlashmob: false,
      version: null,
      binary: CREW_GRAPH_BINARY,
      storePath: CREW_GRAPH_STORE_REL,
      repoUrl: CREW_GRAPH_REPO_URL,
      updatedAt: null,
      ownerFile: '$CREW_CONFIG_DIR/graph-owner.json',
      invalid: true,
    };
  }

  const owner = isValidOwnerId(parsed.owner) ? parsed.owner.trim() : null;
  return {
    exists: true,
    owner,
    ownedByFlashmob: owner === FLASHMOB_OWNER,
    version: typeof parsed.version === 'string' ? parsed.version : null,
    binary: typeof parsed.binary === 'string' ? parsed.binary : CREW_GRAPH_BINARY,
    storePath: typeof parsed.storePath === 'string' ? parsed.storePath : CREW_GRAPH_STORE_REL,
    repoUrl: typeof parsed.repoUrl === 'string' ? parsed.repoUrl : CREW_GRAPH_REPO_URL,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    ownerFile: '$CREW_CONFIG_DIR/graph-owner.json',
  };
}

/**
 * Locate the `crew-graph` executable on PATH or standard user bin directories
 * (`$CREW_CONFIG_DIR/bin`, `~/.local/bin`, `~/.cargo/bin`) with fail-closed symlink checks.
 */
function findCrewGraphBinary(env = process.env) {
  const fromPath = findExecutableOnPath(CREW_GRAPH_BINARY, env);
  if (fromPath) return fromPath;

  const isWin = process.platform === 'win32';
  const binNames = isWin ? [`${CREW_GRAPH_BINARY}.exe`, CREW_GRAPH_BINARY] : [CREW_GRAPH_BINARY];
  const home = homeDir(env);
  const candidates = [];
  const cfgDir = crewConfigDir(env);
  if (cfgDir && !CONTROL_CHAR_RE.test(cfgDir)) {
    candidates.push({ dir: path.join(cfgDir, 'bin'), stopDir: resolveStopDirForConfig(cfgDir, env) });
  }
  if (home && !CONTROL_CHAR_RE.test(home)) {
    const resolvedHome = path.resolve(home);
    candidates.push({ dir: path.join(resolvedHome, '.local', 'bin'), stopDir: resolvedHome });
    candidates.push({ dir: path.join(resolvedHome, '.cargo', 'bin'), stopDir: resolvedHome });
  }

  for (const entry of candidates) {
    for (const binName of binNames) {
      const candidate = path.join(entry.dir, binName);
      if (isRegularExecutableNoSymlink(candidate, entry.stopDir)) {
        return path.resolve(candidate);
      }
    }
  }
  return null;
}

/**
 * Normalize parsed code-graph JSON supporting `crew.code-graph.v1`,
 * `propellerhead.code-graph.v1` (`nodes[].file`, `nodes[].id`, `edges[].from/to`),
 * and legacy `rustygraphify-out/graph.json` (`links` / `source`/`target`).
 */
function normalizeCodeGraphPayload(parsed) {
  if (!isPlainObject(parsed)) {
    return {
      owner: null,
      schema: null,
      nodes: [],
      edges: [],
      nodeCount: 0,
      edgeCount: 0,
      summary: null,
    };
  }

  const owner = isValidOwnerId(parsed.owner) ? parsed.owner.trim() : null;
  const schema = typeof parsed.schema === 'string' ? parsed.schema : null;
  const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
  const rawEdges = Array.isArray(parsed.edges)
    ? parsed.edges
    : Array.isArray(parsed.links)
      ? parsed.links
      : [];

  const nodes = [];
  for (const n of rawNodes) {
    if (!isPlainObject(n)) continue;
    const file = typeof n.file === 'string'
      ? n.file
      : typeof n.path === 'string'
        ? n.path
        : typeof n.id === 'string'
          ? n.id
          : null;
    const id = typeof n.id === 'string' ? n.id : file;
    if (!id && !file) continue;
    nodes.push({ id, file });
  }

  const edges = [];
  for (const e of rawEdges) {
    if (!isPlainObject(e)) continue;
    const from = typeof e.from === 'string'
      ? e.from
      : typeof e.source === 'string'
        ? e.source
        : null;
    const to = typeof e.to === 'string'
      ? e.to
      : typeof e.target === 'string'
        ? e.target
        : null;
    if (!from || !to) continue;
    edges.push({ from, to });
  }

  const statsObj = isPlainObject(parsed.stats)
    ? parsed.stats
    : isPlainObject(parsed.summary)
      ? parsed.summary
      : null;

  const nodeCount = statsObj && Number.isInteger(statsObj.nodeCount)
    ? statsObj.nodeCount
    : nodes.length;
  const edgeCount = statsObj && Number.isInteger(statsObj.edgeCount)
    ? statsObj.edgeCount
    : edges.length;

  return {
    owner,
    schema,
    nodes,
    edges,
    nodeCount,
    edgeCount,
    summary: isPlainObject(parsed.summary) ? parsed.summary : null,
  };
}

/**
 * Read-only code-graph discovery and loader honoring Option A precedence:
 *   1. `.crew/graph.json` (canonical `crew-graph` store)
 *   2. `.propellerhead-graph/graph.json` (read-only legacy fallback)
 *   3. `rustygraphify-out/graph.json` (read-only legacy fallback)
 * Fails closed on symlinks in any graph directory or target file.
 */
function readLocalCodeGraph(cwd = process.cwd(), options = {}) {
  const resolvedWorkspace = path.resolve(cwd || process.cwd());
  const throwOnSymlink = options.throwOnSymlink !== false;

  for (const cand of GRAPH_STORE_CANDIDATES) {
    const full = path.join(resolvedWorkspace, ...cand.rel.split('/'));
    let st = null;
    try {
      assertNoAncestorSymlinks(full, cand.rel, resolvedWorkspace);
      st = assertNotSymlinkIfExists(full, cand.rel);
    } catch (err) {
      if (throwOnSymlink) throw err;
      continue;
    }
    if (!st || !st.isFile()) continue;

    let normalized = {
      owner: null,
      schema: null,
      nodes: [],
      edges: [],
      nodeCount: 0,
      edgeCount: 0,
      summary: null,
    };
    let validJson = false;
    if (st.size > 0 && st.size <= MAX_GRAPH_READ_BYTES) {
      const raw = readRegularFileBounded(full, MAX_GRAPH_READ_BYTES, cand.rel);
      if (raw) {
        try {
          normalized = normalizeCodeGraphPayload(JSON.parse(raw));
          validJson = true;
        } catch {
          validJson = false;
        }
      }
    }

    return {
      present: true,
      path: full,
      relPath: cand.rel,
      source: cand.source,
      readOnlyFallback: cand.readOnlyFallback,
      validJson,
      ...normalized,
    };
  }

  return {
    present: false,
    path: null,
    relPath: CREW_GRAPH_STORE_REL,
    source: 'none',
    readOnlyFallback: false,
    validJson: false,
    owner: null,
    schema: null,
    nodes: [],
    edges: [],
    nodeCount: 0,
    edgeCount: 0,
    summary: null,
  };
}

/**
 * Resolve Option A graph ownership handoff between solo CloutChaser and CrewFlashMob.
 * When `$CREW_CONFIG_DIR/graph-owner.json` OR `.crew/graph.json` declares `owner: "crew-flashmob"`,
 * CloutChaser yields all writes and reads `.crew/graph.json` read-only.
 */
function resolveGraphOwnership(cwd = process.cwd(), env = process.env, options = {}) {
  const throwOnSymlink = options.throwOnSymlink !== false;
  let globalOwner;
  try {
    globalOwner = readGraphOwner(env, options);
  } catch (err) {
    if (throwOnSymlink) throw err;
    globalOwner = {
      exists: false,
      owner: null,
      ownedByFlashmob: false,
      symlinkRejected: true,
      ownerFile: '$CREW_CONFIG_DIR/graph-owner.json',
    };
  }

  const localGraph = readLocalCodeGraph(cwd, { throwOnSymlink });
  const repoOwnedByFlashmob = Boolean(
    localGraph.present &&
      localGraph.relPath === CREW_GRAPH_STORE_REL &&
      localGraph.owner === FLASHMOB_OWNER
  );
  const ownedByFlashmob = Boolean(globalOwner.ownedByFlashmob || repoOwnedByFlashmob);
  const owner = ownedByFlashmob
    ? FLASHMOB_OWNER
    : globalOwner.owner || localGraph.owner || PERSONA_GRAPH_OWNER;
  const canWriteGraph = !ownedByFlashmob;

  return {
    owner,
    ownedByFlashmob,
    canWriteGraph,
    buildArgs: canWriteGraph
      ? ['build', '--json', '--owner', PERSONA_GRAPH_OWNER, '--respect-owner']
      : null,
    refreshCommand: ownedByFlashmob
      ? 'crew-flashmob graph refresh'
      : `crew-graph build --json --owner ${PERSONA_GRAPH_OWNER} --respect-owner`,
    globalOwner,
    localGraph,
  };
}

function pathExists(targetPath) {
  try {
    fs.statSync(targetPath);
    return true;
  } catch {
    return false;
  }
}

function probeToolingEnvironment(cwd = process.cwd(), env = process.env) {
  const workspace = cwd || process.cwd();
  const stBin = findExecutableOnPath('st', env);
  const crewGraphBin = findCrewGraphBinary(env);
  const propellerGraphBin = findExecutableOnPath('propeller-graph', env);
  const rustygraphifyBin = findExecutableOnPath('rustygraphify', env);
  const ownership = resolveGraphOwnership(workspace, env, { throwOnSymlink: false });
  const localGraph = ownership.localGraph;
  const hasLocalGraph = Boolean(localGraph && localGraph.present);
  const hasSlopConfig =
    pathExists(path.join(workspace, '.sloptimize')) ||
    Boolean(String((env && env.SLOP_SERVER_URL) || '').trim());

  return {
    workspace,
    stBin,
    crewGraphBin,
    propellerGraphBin,
    rustygraphifyBin,
    localGraphPath: hasLocalGraph ? localGraph.path : null,
    localGraphRelPath: hasLocalGraph ? localGraph.relPath : null,
    localGraphSource: localGraph ? localGraph.source : 'none',
    localGraphOwner: localGraph ? localGraph.owner : null,
    localGraphSchema: localGraph ? localGraph.schema : null,
    hasLocalGraph,
    hasSlopConfig,
    ownedByFlashmob: ownership.ownedByFlashmob,
    graphOwnership: ownership,
  };
}

/**
 * Resolves effective runtime tooling state for standalone and Crew-managed sessions.
 * Precedence:
 *   1. `ST_DISABLED=1` (hard opt-out for SlopTimize)
 *   2. Explicit env vars (`CREW_SLOPTIMIZE_MODE` / `CREW_GRAPH_NAVIGATION_MODE`)
 *   3. Crew runtime flags (`CREW_SLOPTIMIZE_ENABLED` / `CREW_GRAPH_NAVIGATION_ENABLED`)
 *   4. Persisted persona config (`$XDG_CONFIG_HOME/cloutchaser/config.json`)
 *   5. Crew registry (`$CREW_CONFIG_DIR/registry.json` -> `executiveModel.toolingIntegration`)
 *   6. Default `'auto'`
 */
function resolveRuntimeTooling(cwd = process.cwd(), env = process.env) {
  const persisted = readPersistedToolingConfig(env);
  const crewReg = readCrewRegistryTooling(env);
  const stDisabledEnv = isStDisabledEnv(env);

  const envSloptMode = normalizeToolingModeSafe(env && env.CREW_SLOPTIMIZE_MODE);
  const envSloptEnabled =
    env && env.CREW_SLOPTIMIZE_ENABLED === '0'
      ? 'disabled'
      : env && env.CREW_SLOPTIMIZE_ENABLED === '1'
        ? 'enabled'
        : null;

  const sloptimizeMode = stDisabledEnv
    ? 'disabled'
    : envSloptMode ||
      envSloptEnabled ||
      (persisted && persisted.sloptimize) ||
      (crewReg && crewReg.sloptimize) ||
      'auto';

  const envGraphMode = normalizeToolingModeSafe(env && env.CREW_GRAPH_NAVIGATION_MODE);
  const envGraphEnabled =
    env && env.CREW_GRAPH_NAVIGATION_ENABLED === '0'
      ? 'disabled'
      : env && env.CREW_GRAPH_NAVIGATION_ENABLED === '1'
        ? 'enabled'
        : null;

  const graphNavigationMode =
    envGraphMode ||
    envGraphEnabled ||
    (persisted && persisted.graphNavigation) ||
    (crewReg && crewReg.graphNavigation) ||
    'auto';

  const probe = probeToolingEnvironment(cwd, env);

  const sloptimizeActive =
    !stDisabledEnv && sloptimizeMode !== 'disabled' && Boolean(probe.stBin);

  const hasGraphBin = Boolean(
    probe.crewGraphBin || probe.stBin || probe.propellerGraphBin || probe.rustygraphifyBin
  );

  const graphNavigationActive =
    graphNavigationMode !== 'disabled' &&
    Boolean(hasGraphBin && (probe.hasLocalGraph || (probe.stBin && probe.hasSlopConfig)));

  const sloptimizePromptPath = sloptimizeActive
    ? resolveSafePromptPath(env && env.CREW_SLOPTIMIZE_PROMPT) ||
      (persisted && persisted.sloptimizePromptPath) ||
      (crewReg && crewReg.sloptimizePromptPath) ||
      null
    : null;

  const graphNavigationPromptPath = graphNavigationActive
    ? resolveSafePromptPath(env && env.CREW_GRAPH_NAVIGATION_PROMPT) ||
      (persisted && persisted.graphNavigationPromptPath) ||
      (crewReg && crewReg.graphNavigationPromptPath) ||
      null
    : null;

  return {
    sloptimizeMode,
    graphNavigationMode,
    stDisabledEnv,
    sloptimizeActive,
    graphNavigationActive,
    sloptimizePromptPath,
    graphNavigationPromptPath,
    graphOwnership: probe.graphOwnership,
    probe,
  };
}

/**
 * Environment-validated on-demand prompt lazy-loader.
 * Validates environment readiness & opt-out gates BEFORE reading any prompt file.
 */
function loadLazyToolingPrompt(kind, cwd = process.cwd(), env = process.env) {
  const runtime = resolveRuntimeTooling(cwd, env);
  if (kind === 'sloptimize') {
    if (!runtime.sloptimizeActive) {
      const reason = runtime.stDisabledEnv
        ? 'disabled by ST_DISABLED=1'
        : runtime.sloptimizeMode === 'disabled'
          ? 'disabled by tooling mode'
          : 'st binary not verified on PATH';
      return { loaded: false, active: false, reason, path: null, content: null, runtime };
    }
    if (!runtime.sloptimizePromptPath) {
      return { loaded: false, active: true, reason: 'no verified sloptimize.md prompt path configured', path: null, content: null, runtime };
    }
    const content = readRegularFileBounded(runtime.sloptimizePromptPath, MAX_PROMPT_BYTES);
    if (!content) {
      return { loaded: false, active: true, reason: 'prompt file unreadable or unsafe', path: null, content: null, runtime };
    }
    return { loaded: true, active: true, reason: 'ok', path: runtime.sloptimizePromptPath, content, runtime };
  }

  if (kind === 'graph-navigation') {
    if (!runtime.graphNavigationActive) {
      const hasGraphBin = Boolean(
        runtime.probe.crewGraphBin ||
          runtime.probe.stBin ||
          runtime.probe.propellerGraphBin ||
          runtime.probe.rustygraphifyBin
      );
      const reason =
        runtime.graphNavigationMode === 'disabled'
          ? 'disabled by tooling mode'
          : !hasGraphBin
            ? 'neither crew-graph nor st verified on PATH'
            : 'no active repo graph artifact (.crew/graph.json, legacy fallback, or SLOP config)';
      return { loaded: false, active: false, reason, path: null, content: null, runtime };
    }
    if (!runtime.graphNavigationPromptPath) {
      return { loaded: false, active: true, reason: 'no verified graph-navigation.md prompt path configured', path: null, content: null, runtime };
    }
    const content = readRegularFileBounded(runtime.graphNavigationPromptPath, MAX_PROMPT_BYTES);
    if (!content) {
      return { loaded: false, active: true, reason: 'prompt file unreadable or unsafe', path: null, content: null, runtime };
    }
    return { loaded: true, active: true, reason: 'ok', path: runtime.graphNavigationPromptPath, content, runtime };
  }

  throw new Error(`Unknown tooling prompt kind: ${String(kind)}`);
}

/**
 * Applies the resolved SlopTimize policy to a shell command string:
 *   - Active (`auto` with `st` verified on PATH, or `enabled` with `st` verified) -> prefixes `st `
 *   - Disabled, `ST_DISABLED=1`, or `st` absent -> returns ordinary command with zero `st` prefixing.
 */
function wrapShellCommandForSloptimize(command, cwd = process.cwd(), env = process.env) {
  const raw = String(command || '').trim();
  if (!raw) return '';
  const runtime = resolveRuntimeTooling(cwd, env);
  if (!runtime.sloptimizeActive) {
    return raw;
  }
  if (/^(?:st\s+|ST_DISABLED=)/i.test(raw)) {
    return raw;
  }
  return `st ${raw}`;
}

/**
 * Formats a compact, zero-bloat runtime tooling status line for SessionStart / SubagentStart.
 * Emits empty string when default `auto` finds nothing active (zero bytes on unconfigured repos).
 */
function formatToolingContext(runtime) {
  if (!isPlainObject(runtime)) return '';
  const notes = [];
  if (runtime.sloptimizeActive) {
    notes.push(`st active [${runtime.sloptimizeMode}] (lazy-load $CREW_SLOPTIMIZE_PROMPT if needed).`);
  } else if (runtime.sloptimizeMode === 'disabled' || runtime.stDisabledEnv) {
    notes.push('st disabled (zero `st` prefixing).');
  }
  if (runtime.graphNavigationActive) {
    if (runtime.graphOwnership && runtime.graphOwnership.ownedByFlashmob) {
      notes.push(
        `graph-nav active [${runtime.graphNavigationMode}] (owner=crew-flashmob, read-only; refresh via crew-flashmob graph refresh; lazy-load $CREW_GRAPH_NAVIGATION_PROMPT).`
      );
    } else {
      notes.push(`graph-nav active [${runtime.graphNavigationMode}] (lazy-load $CREW_GRAPH_NAVIGATION_PROMPT).`);
    }
  } else if (runtime.graphNavigationMode === 'disabled') {
    notes.push('graph-nav disabled.');
  }
  return notes.length > 0 ? `Tooling: ${notes.join(' ')}` : '';
}

module.exports = {
  VALID_TOOLING_MODES,
  FLASHMOB_OWNER,
  PERSONA_GRAPH_OWNER,
  CREW_GRAPH_BINARY,
  CREW_GRAPH_REPO,
  CREW_GRAPH_REPO_URL,
  CREW_GRAPH_STORE_REL,
  LEGACY_PROPELLER_STORE_REL,
  LEGACY_RUSTY_STORE_REL,
  GRAPH_STORE_CANDIDATES,
  cloutchaserConfigPath,
  normalizeToolingMode,
  normalizeToolingModeSafe,
  parseToolingFlagValue,
  isStDisabledEnv,
  resolveSafePromptPath,
  readPersistedToolingConfig,
  readCrewRegistryTooling,
  resolveInstallerToolingOptions,
  writePersistedToolingConfig,
  findExecutableOnPath,
  findCrewGraphBinary,
  readGraphOwner,
  normalizeCodeGraphPayload,
  readLocalCodeGraph,
  resolveGraphOwnership,
  probeToolingEnvironment,
  resolveRuntimeTooling,
  loadLazyToolingPrompt,
  wrapShellCommandForSloptimize,
  formatToolingContext,
};
