'use strict';
// Configurable tri-state tooling policy (SlopTimize `st` & RustyGraphify Graph Navigation)
// for CloutChaser standalone and Crew-managed sessions.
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

function isRegularFile(targetPath) {
  try {
    const st = fs.statSync(targetPath);
    return st.isFile();
  } catch {
    return false;
  }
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
  const rustygraphifyBin = findExecutableOnPath('rustygraphify', env);
  const localGraphPath = path.join(workspace, 'rustygraphify-out', 'graph.json');
  const hasLocalGraph = isRegularFile(localGraphPath);
  const hasSlopConfig =
    pathExists(path.join(workspace, '.sloptimize')) ||
    Boolean(String((env && env.SLOP_SERVER_URL) || '').trim());

  return {
    workspace,
    stBin,
    rustygraphifyBin,
    localGraphPath: hasLocalGraph ? localGraphPath : null,
    hasLocalGraph,
    hasSlopConfig,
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

  const graphNavigationActive =
    graphNavigationMode !== 'disabled' &&
    Boolean((probe.stBin || probe.rustygraphifyBin) && (probe.hasLocalGraph || (probe.stBin && probe.hasSlopConfig)));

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
      const reason =
        runtime.graphNavigationMode === 'disabled'
          ? 'disabled by tooling mode'
          : !runtime.probe.stBin && !runtime.probe.rustygraphifyBin
            ? 'neither st nor rustygraphify verified on PATH'
            : 'no active repo graph artifact (rustygraphify-out/graph.json or SLOP config)';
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
    notes.push(`graph-nav active [${runtime.graphNavigationMode}] (lazy-load $CREW_GRAPH_NAVIGATION_PROMPT).`);
  } else if (runtime.graphNavigationMode === 'disabled') {
    notes.push('graph-nav disabled.');
  }
  return notes.length > 0 ? `Tooling: ${notes.join(' ')}` : '';
}

module.exports = {
  VALID_TOOLING_MODES,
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
  probeToolingEnvironment,
  resolveRuntimeTooling,
  loadLazyToolingPrompt,
  wrapShellCommandForSloptimize,
  formatToolingContext,
};
