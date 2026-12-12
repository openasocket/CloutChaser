#!/usr/bin/env node
'use strict';
/**
 * Zero-dependency, zero-token daily (24-hour) solo-mode auto-update checker &
 * CLI-harness updater for CloutChaser.
 *
 * Design & Safety Contract:
 * - Defers automatically to CrewFlashMob (`status: "deferred_to_flashmob"`) when
 *   `$CREW_CONFIG_DIR/registry/personas/flashmob.json` exists AND CrewFlashMob
 *   auto-update is enabled with persona updates on (`$CREW_CONFIG_DIR/auto-update.json`
 *   does not disable `enabled` or `updatePersonas`), avoiding duplicate checks/races.
 * - Persists solo state atomically (`0o600`, symlink fail-closed via `lstatSync`) in
 *   `$CREW_CONFIG_DIR/auto-update/cloutchaser.json` with an exclusive `wx` lockfile
 *   (`cloutchaser.lock`, 5-minute stale guard).
 * - Default cadence: `intervalHours = 24` (configurable `1..168h`; disableable via
 *   `CREW_AUTO_UPDATE=0`, `CLOUTCHASER_AUTO_UPDATE=0`, or persisted config).
 * - Triggered from lightweight SessionStart hooks with a `<1 ms` fast-path check;
 *   spawns a detached unref'd background updater ONLY when `>= intervalHours` elapsed,
 *   inside a CLI harness (never inside Crew Desktop `CREW_APP=1`), not in test context,
 *   and not under `CREW_ENCLAVE=1` / `CREW_NO_NETWORK=1`. Emits 0 extra stdout bytes.
 * - Queries `https://api.github.com/repos/openasocket/CloutChaser/releases/latest`
 *   (HTTPS-only, strict semver tag validation, 5s timeout, `<= 256 KiB` body).
 * - Never overwrites a dirty local git worktree (reports `update_available`).
 * - Standalone installs shallow-clone `v<latest>` into a private temp dir with
 *   hardened git flags (`core.hooksPath=/dev/null`, `core.symlinks=false`,
 *   `protocol.file.allow=never`, `shell: false`), verify manifest version matches tag,
 *   and sync installed harness copies via `scripts/install-all.js --no-pull`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const {
  isPlainObject,
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  readRegularFileBounded,
  writeAtomicNoFollow,
  resolveCrewConfigDir,
} = require('./fs-safe');
const { detectHarness } = require('../hooks/ensemble');

const ROOT = path.resolve(__dirname, '..');
const SELF_CLI_PATH = path.join(__dirname, 'auto-update.js');

const PERSONA_ID = 'cloutchaser';
const AUTO_UPDATE_SCHEMA_VERSION = 1;
const DEFAULT_INTERVAL_HOURS = 24;
const MIN_INTERVAL_HOURS = 1;
const MAX_INTERVAL_HOURS = 168;
const MAX_STATE_FILE_BYTES = 16 * 1024;
const MAX_GITHUB_RESPONSE_BYTES = 256 * 1024;
const DEFAULT_HTTP_TIMEOUT_MS = 5000;
const DEFAULT_GIT_TIMEOUT_MS = 20000;
const DEFAULT_INSTALL_TIMEOUT_MS = 45000;
const LOCK_STALE_MS = 5 * 60 * 1000;
const MAX_AUTO_UPDATE_CLI_BYTES = 8192;

const REPO_SLUG = 'openasocket/CloutChaser';
const REPO_GIT_URL = `https://github.com/${REPO_SLUG}.git`;
const GITHUB_LATEST_RELEASE_URL = `https://api.github.com/repos/${REPO_SLUG}/releases/latest`;

const CLI_HARNESS_IDS = Object.freeze(
  new Set([
    'claude',
    'codex',
    'antigravity',
    'grok',
    'gemini',
    'copilot',
    'pi',
    'opencode',
    'cursor',
  ])
);

const HARNESS_ENV_PROBES = Object.freeze([
  { host: 'claude', vars: ['CLAUDE_PLUGIN_ROOT', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'] },
  { host: 'codex', vars: ['CODEX_THREAD_ID', 'CODEX_SANDBOX', 'CODEX_CI'] },
  {
    host: 'antigravity',
    vars: [
      'ANTIGRAVITY_CLI',
      'AGY_SESSION_ID',
      'ANTIGRAVITY_SESSION_ID',
      'ANTIGRAVITY_CONVERSATION_ID',
      'ANTIGRAVITY_AGENT',
      'AGY_CONFIG_DIR',
    ],
  },
  { host: 'grok', vars: ['GROK_SESSION_ID', 'GROK_HOOK_EVENT', 'GROK_WORKSPACE_ROOT', 'GROK_LEADER_SOCKET'] },
  { host: 'cursor', vars: ['CURSOR_PLUGIN_ROOT', 'CURSOR_AGENT', 'CURSOR_TRACE_ID'] },
  { host: 'gemini', vars: ['GEMINI_CLI', 'GEMINI_EXTENSION_ROOT', 'GEMINI_EXTENSION_DIR'] },
  { host: 'copilot', vars: ['COPILOT_CLI', 'GITHUB_COPILOT_CLI'] },
  { host: 'pi', vars: ['PI_CODING_AGENT', 'PI_CODING_AGENT_DIR', 'OMP_SESSION_ID'] },
  { host: 'opencode', vars: ['OPENCODE', 'OPENCODE_SESSION_ID', 'KILO_SESSION_ID'] },
]);

const HARDENED_GIT_FLAGS = Object.freeze([
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.fsmonitor=false',
  '-c', 'core.symlinks=false',
  '-c', 'protocol.file.allow=never',
]);

const DANGEROUS_CHILD_ENV_VARS = Object.freeze([
  'NODE_OPTIONS',
  'NODE_EXTRA_CA_CERTS',
  'NODE_PATH',
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'ELECTRON_RUN_AS_NODE',
  'GIT_SSH_COMMAND',
  'GIT_SSH',
  'GIT_CONFIG',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_EXEC_PATH',
  'GIT_EXTERNAL_DIFF',
  'GIT_ASKPASS',
  'SSH_ASKPASS',
  'BASH_ENV',
  'ENV',
  'ZDOTDIR',
]);

const VALID_SEMVER_RE = /^v?(\d{1,5})\.(\d{1,5})\.(\d{1,5})(?:-([0-9A-Za-z.-]{1,32}))?$/;

function sanitizeShortText(raw, maxLen = 160) {
  if (raw === undefined || raw === null) return null;
  const cleaned = String(raw).replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length <= maxLen ? cleaned : `${cleaned.slice(0, maxLen - 1)}…`;
}

function normalizeSemver(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = VALID_SEMVER_RE.exec(trimmed);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  const pre = match[4] ? `-${match[4]}` : '';
  return `${major}.${minor}.${patch}${pre}`;
}

function parseSemverParts(raw) {
  const norm = normalizeSemver(raw);
  if (!norm) return null;
  const match = VALID_SEMVER_RE.exec(norm);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || '',
  };
}

/**
 * Compare two semver strings (`a` vs `b`).
 * Returns 1 if a > b, -1 if a < b, 0 if equal, or null if either is invalid.
 */
function compareSemver(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (pa.prerelease === pb.prerelease) return 0;
  return pa.prerelease > pb.prerelease ? 1 : -1;
}

function readManifestVersionSafe(filePath, stopDir) {
  try {
    assertNoAncestorSymlinks(filePath, 'manifest', stopDir);
    const st = assertNotSymlinkIfExists(filePath, 'manifest');
    if (!st || !st.isFile() || st.size <= 0 || st.size > 65536) return null;
    const raw = readRegularFileBounded(filePath, 65536, 'manifest', stopDir);
    const parsed = JSON.parse(raw);
    return normalizeSemver(parsed && parsed.version);
  } catch {
    return null;
  }
}

function readInstalledVersion(rootDir = ROOT) {
  const resolved = path.resolve(rootDir);
  return (
    readManifestVersionSafe(path.join(resolved, 'package.json'), resolved) ||
    readManifestVersionSafe(path.join(resolved, 'crew-persona.json'), resolved) ||
    readManifestVersionSafe(path.join(resolved, 'plugin.json'), resolved) ||
    '0.0.0'
  );
}

function parseIntervalHours(raw, fallback = DEFAULT_INTERVAL_HOURS) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < MIN_INTERVAL_HOURS || n > MAX_INTERVAL_HOURS) {
    throw new Error(
      `Invalid auto-update interval "${raw}": expected integer hours between ${MIN_INTERVAL_HOURS} and ${MAX_INTERVAL_HOURS}`
    );
  }
  return n;
}

function parseEnvBool(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim().toLowerCase();
  if (s === '1' || s === 'true' || s === 'yes' || s === 'on') return true;
  if (s === '0' || s === 'false' || s === 'no' || s === 'off') return false;
  return null;
}

function isEnclaveOrNoNetwork(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;
  return (
    parseEnvBool(safeEnv.CREW_ENCLAVE) === true ||
    parseEnvBool(safeEnv.CREW_NO_NETWORK) === true
  );
}

function scrubChildEnv(env = process.env) {
  const clean = { ...(env && typeof env === 'object' ? env : process.env) };
  for (const key of DANGEROUS_CHILD_ENV_VARS) {
    delete clean[key];
  }
  return clean;
}

function normalizeHarnessName(raw) {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (!key || key === 'auto') return null;
  if (key === 'claude-code') return 'claude';
  if (key === 'agy' || key === 'antigravity-cli') return 'antigravity';
  if (key === 'github-copilot' || key === 'gh-copilot') return 'copilot';
  if (key === 'gemini-cli') return 'gemini';
  if (key === 'cursor-agent' || key === 'cursor-ide') return 'cursor';
  if (key === 'omp' || key === 'oh-my-pi') return 'pi';
  if (key === 'kilo' || key === 'kilocode') return 'opencode';
  if (key === 'crew-app' || key === 'crew-desktop') return 'crew';
  return key;
}

function isRunningInCliHarness(env = process.env, explicitHarness = null) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;
  const explicit = normalizeHarnessName(explicitHarness);

  // Crew Desktop explicitly sets CREW_APP (or CREW_RUN_ID) — never auto-update there
  const hasCrewApp =
    safeEnv.CREW_APP !== undefined &&
    String(safeEnv.CREW_APP).trim() !== '' &&
    parseEnvBool(safeEnv.CREW_APP) !== false;
  const hasCrewRunId =
    safeEnv.CREW_RUN_ID !== undefined &&
    String(safeEnv.CREW_RUN_ID).trim() !== '' &&
    parseEnvBool(safeEnv.CREW_RUN_ID) !== false;
  if (hasCrewApp || hasCrewRunId) {
    const source = hasCrewApp ? 'env:CREW_APP' : 'env:CREW_RUN_ID';
    return { isCliHarness: false, harness: 'crew', source };
  }

  if (explicit) {
    return {
      isCliHarness: CLI_HARNESS_IDS.has(explicit),
      harness: explicit,
      source: 'explicit',
    };
  }

  // Reuse Layer 2 harness detector from hooks/ensemble.js first
  const ensembleHost = normalizeHarnessName(detectHarness(safeEnv));
  if (ensembleHost) {
    return {
      isCliHarness: CLI_HARNESS_IDS.has(ensembleHost),
      harness: ensembleHost,
      source: safeEnv.CREW_HARNESS ? 'env:CREW_HARNESS' : 'ensemble',
    };
  }

  // Extended env probes for parity with CrewFlashMob runtime harness detection
  for (const probe of HARNESS_ENV_PROBES) {
    for (const varName of probe.vars) {
      if (safeEnv[varName] !== undefined && String(safeEnv[varName]).trim() !== '') {
        return {
          isCliHarness: CLI_HARNESS_IDS.has(probe.host),
          harness: probe.host,
          source: `env:${varName}`,
        };
      }
    }
  }

  return { isCliHarness: false, harness: 'unknown', source: 'none' };
}

function resolveAutoUpdatePaths(env = process.env) {
  const cfgDir = resolveCrewConfigDir(env);
  const autoUpdateDir = path.join(cfgDir, 'auto-update');
  return {
    cfgDir,
    autoUpdateDir,
    statePath: path.join(autoUpdateDir, `${PERSONA_ID}.json`),
    lockPath: path.join(autoUpdateDir, `${PERSONA_ID}.lock`),
    flashmobRegistryPath: path.join(cfgDir, 'registry', 'personas', 'flashmob.json'),
    flashmobConfigPath: path.join(cfgDir, 'auto-update.json'),
  };
}

/**
 * Check whether CrewFlashMob is installed and actively managing installed persona
 * auto-updates. Fail-closed on symlinks: a symlinked `flashmob.json` is never
 * trusted as a valid CrewFlashMob registration.
 */
function detectFlashMobDeferral(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;
  const { cfgDir, flashmobRegistryPath, flashmobConfigPath } = resolveAutoUpdatePaths(safeEnv);

  // 1. Check `$CREW_CONFIG_DIR/registry/personas/flashmob.json` (fail-closed on symlinks)
  let flashmobInstalled = false;
  try {
    assertNoAncestorSymlinks(flashmobRegistryPath, 'flashmob registry', cfgDir);
    const st = assertNotSymlinkIfExists(flashmobRegistryPath, 'flashmob registry');
    if (st && st.isFile()) {
      flashmobInstalled = true;
    }
  } catch {
    return {
      deferred: false,
      flashmobInstalled: false,
      reason: 'flashmob_registry_unsafe',
    };
  }

  if (!flashmobInstalled) {
    return {
      deferred: false,
      flashmobInstalled: false,
      reason: 'flashmob_not_installed',
    };
  }

  // 2. Check env overrides that disable CrewFlashMob auto-update or persona updates
  if (parseEnvBool(safeEnv.CREW_AUTO_UPDATE) === false) {
    return {
      deferred: false,
      flashmobInstalled: true,
      reason: 'flashmob_disabled_by_env',
    };
  }
  if (parseEnvBool(safeEnv.CREW_AUTO_UPDATE_PERSONAS) === false) {
    return {
      deferred: false,
      flashmobInstalled: true,
      reason: 'flashmob_personas_disabled_by_env',
    };
  }

  // 3. Inspect `$CREW_CONFIG_DIR/auto-update.json` if present (defaults: enabled=true, updatePersonas=true)
  let flashmobEnabled = true;
  let flashmobUpdatePersonas = true;
  try {
    assertNoAncestorSymlinks(flashmobConfigPath, 'flashmob auto-update config', cfgDir);
    const st = assertNotSymlinkIfExists(flashmobConfigPath, 'flashmob auto-update config');
    if (st && st.isFile() && st.size > 0 && st.size <= MAX_STATE_FILE_BYTES) {
      const raw = readRegularFileBounded(
        flashmobConfigPath,
        MAX_STATE_FILE_BYTES,
        'flashmob auto-update config',
        cfgDir
      );
      const parsed = JSON.parse(raw);
      if (isPlainObject(parsed)) {
        if (typeof parsed.enabled === 'boolean') {
          flashmobEnabled = parsed.enabled;
        }
        if (typeof parsed.updatePersonas === 'boolean') {
          flashmobUpdatePersonas = parsed.updatePersonas;
        }
      }
    }
  } catch {
    // Unreadable or symlinked config falls back to CrewFlashMob defaults (enabled=true, updatePersonas=true)
  }

  if (!flashmobEnabled) {
    return {
      deferred: false,
      flashmobInstalled: true,
      reason: 'flashmob_disabled',
    };
  }
  if (!flashmobUpdatePersonas) {
    return {
      deferred: false,
      flashmobInstalled: true,
      reason: 'flashmob_personas_disabled',
    };
  }

  return {
    deferred: true,
    flashmobInstalled: true,
    reason: 'deferred_to_flashmob',
  };
}

function defaultAutoUpdateState(rootDir = ROOT) {
  return {
    schemaVersion: AUTO_UPDATE_SCHEMA_VERSION,
    persona: PERSONA_ID,
    enabled: true,
    intervalHours: DEFAULT_INTERVAL_HOURS,
    installedVersion: readInstalledVersion(rootDir),
    latestVersion: null,
    lastCheckedAt: null,
    lastCheckStatus: 'idle',
    lastUpdatedAt: null,
    lastUpdatedFrom: null,
    lastHarness: null,
    lastError: null,
    sourceRepo: REPO_SLUG,
  };
}

function readAutoUpdateState(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const rootDir = opts.rootDir || ROOT;
  const defaults = defaultAutoUpdateState(rootDir);
  const { cfgDir, statePath } = resolveAutoUpdatePaths(env);

  let merged = { ...defaults };
  try {
    assertNoAncestorSymlinks(statePath, 'cloutchaser auto-update config', cfgDir);
    const st = assertNotSymlinkIfExists(statePath, 'cloutchaser auto-update config');
    if (st && st.isFile() && st.size > 0 && st.size <= MAX_STATE_FILE_BYTES) {
      const raw = readRegularFileBounded(
        statePath,
        MAX_STATE_FILE_BYTES,
        'cloutchaser auto-update config',
        cfgDir
      );
      const parsed = JSON.parse(raw);
      if (isPlainObject(parsed)) {
        const intervalHours =
          Number.isInteger(parsed.intervalHours) &&
          parsed.intervalHours >= MIN_INTERVAL_HOURS &&
          parsed.intervalHours <= MAX_INTERVAL_HOURS
            ? parsed.intervalHours
            : DEFAULT_INTERVAL_HOURS;
        merged = {
          ...defaults,
          enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : defaults.enabled,
          intervalHours,
          installedVersion: defaults.installedVersion,
          latestVersion: normalizeSemver(parsed.latestVersion),
          lastCheckedAt:
            typeof parsed.lastCheckedAt === 'string' && parsed.lastCheckedAt.trim()
              ? parsed.lastCheckedAt.trim()
              : null,
          lastCheckStatus:
            typeof parsed.lastCheckStatus === 'string' && parsed.lastCheckStatus.trim()
              ? sanitizeShortText(parsed.lastCheckStatus, 40)
              : 'idle',
          lastUpdatedAt:
            typeof parsed.lastUpdatedAt === 'string' && parsed.lastUpdatedAt.trim()
              ? parsed.lastUpdatedAt.trim()
              : null,
          lastUpdatedFrom: normalizeSemver(parsed.lastUpdatedFrom),
          lastHarness:
            typeof parsed.lastHarness === 'string' && parsed.lastHarness.trim()
              ? sanitizeShortText(parsed.lastHarness, 32)
              : null,
          lastError: sanitizeShortText(parsed.lastError, 160),
        };
      }
    }
  } catch {
    // Fail open to safe defaults if config is absent or unreadable
  }

  // Env kill-switches always override persisted enabled=true
  if (
    parseEnvBool(env.CREW_AUTO_UPDATE) === false ||
    parseEnvBool(env.CLOUTCHASER_AUTO_UPDATE) === false
  ) {
    merged.enabled = false;
  }

  return merged;
}

function writeAutoUpdateState(nextState, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const rootDir = opts.rootDir || ROOT;
  const { cfgDir, autoUpdateDir, statePath } = resolveAutoUpdatePaths(env);

  assertNoAncestorSymlinks(autoUpdateDir, 'auto-update directory', cfgDir);
  fs.mkdirSync(autoUpdateDir, { recursive: true, mode: 0o700 });
  assertNoAncestorSymlinks(statePath, 'cloutchaser auto-update config', cfgDir);
  assertNotSymlinkIfExists(statePath, 'cloutchaser auto-update config');

  const defaults = defaultAutoUpdateState(rootDir);
  const src = isPlainObject(nextState) ? nextState : {};
  const payload = {
    schemaVersion: AUTO_UPDATE_SCHEMA_VERSION,
    persona: PERSONA_ID,
    enabled: typeof src.enabled === 'boolean' ? src.enabled : defaults.enabled,
    intervalHours: parseIntervalHours(src.intervalHours, defaults.intervalHours),
    installedVersion: normalizeSemver(src.installedVersion) || defaults.installedVersion,
    latestVersion: normalizeSemver(src.latestVersion),
    lastCheckedAt:
      typeof src.lastCheckedAt === 'string' && src.lastCheckedAt.trim()
        ? src.lastCheckedAt.trim()
        : null,
    lastCheckStatus: sanitizeShortText(src.lastCheckStatus, 40) || 'idle',
    lastUpdatedAt:
      typeof src.lastUpdatedAt === 'string' && src.lastUpdatedAt.trim()
        ? src.lastUpdatedAt.trim()
        : null,
    lastUpdatedFrom: normalizeSemver(src.lastUpdatedFrom),
    lastHarness: sanitizeShortText(src.lastHarness, 32),
    lastError: sanitizeShortText(src.lastError, 160),
    sourceRepo: REPO_SLUG,
  };

  writeAtomicNoFollow(
    statePath,
    `${JSON.stringify(payload, null, 2)}\n`,
    'cloutchaser auto-update config',
    0o600,
    cfgDir
  );
  return payload;
}

function updateAutoUpdateConfig(patch = {}, options = {}) {
  const current = readAutoUpdateState(options);
  const next = { ...current };
  if (patch.toggle === true) {
    next.enabled = !current.enabled;
  } else if (typeof patch.enabled === 'boolean') {
    next.enabled = patch.enabled;
  }
  if (patch.intervalHours !== undefined) {
    next.intervalHours = parseIntervalHours(patch.intervalHours, current.intervalHours);
  }
  return writeAutoUpdateState(next, options);
}

function isUpdateCheckDue(state, nowMs = Date.now()) {
  const s = isPlainObject(state) ? state : defaultAutoUpdateState();
  const intervalHours =
    Number.isInteger(s.intervalHours) &&
    s.intervalHours >= MIN_INTERVAL_HOURS &&
    s.intervalHours <= MAX_INTERVAL_HOURS
      ? s.intervalHours
      : DEFAULT_INTERVAL_HOURS;
  const intervalMs = intervalHours * 60 * 60 * 1000;

  if (!s.enabled) {
    return { due: false, reason: 'disabled', intervalMs, nextCheckAt: null };
  }
  if (!s.lastCheckedAt) {
    return {
      due: true,
      reason: 'never_checked',
      intervalMs,
      nextCheckAt: new Date(nowMs).toISOString(),
    };
  }
  const lastMs = Date.parse(s.lastCheckedAt);
  if (!Number.isFinite(lastMs)) {
    return {
      due: true,
      reason: 'invalid_timestamp',
      intervalMs,
      nextCheckAt: new Date(nowMs).toISOString(),
    };
  }
  const nextMs = lastMs + intervalMs;
  if (nowMs >= nextMs) {
    return {
      due: true,
      reason: 'interval_elapsed',
      intervalMs,
      nextCheckAt: new Date(nextMs).toISOString(),
    };
  }
  return {
    due: false,
    reason: 'not_due',
    intervalMs,
    nextCheckAt: new Date(nextMs).toISOString(),
  };
}

function tryAcquireUpdateLock(lockPath, cfgDir, nowMs = Date.now()) {
  try {
    const lockDir = path.dirname(lockPath);
    assertNoAncestorSymlinks(lockDir, 'auto-update directory', cfgDir);
    fs.mkdirSync(lockDir, { recursive: true, mode: 0o700 });
    assertNoAncestorSymlinks(lockPath, 'cloutchaser auto-update lock', cfgDir);
    const existing = assertNotSymlinkIfExists(lockPath, 'cloutchaser auto-update lock');
    if (existing && existing.isFile()) {
      const ageMs = nowMs - existing.mtimeMs;
      if (ageMs < LOCK_STALE_MS) {
        return null;
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        return null;
      }
    }
    const fd = fs.openSync(lockPath, 'wx', 0o600);
    try {
      fs.writeSync(
        fd,
        JSON.stringify({ pid: process.pid, startedAt: new Date(nowMs).toISOString() })
      );
    } finally {
      fs.closeSync(fd);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // ignore cleanup races
      }
    };
  } catch {
    return null;
  }
}

function fetchJsonHttps(
  urlString,
  { timeoutMs = DEFAULT_HTTP_TIMEOUT_MS, userAgent = PERSONA_ID } = {},
  redirectsLeft = 3
) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(urlString);
    } catch (err) {
      reject(new Error(`Invalid URL: ${err.message}`));
      return;
    }
    if (parsedUrl.protocol !== 'https:') {
      reject(new Error('Refusing non-HTTPS update check URL'));
      return;
    }

    const req = https.get(
      parsedUrl,
      {
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/vnd.github+json',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (
          (status === 301 || status === 302 || status === 307 || status === 308) &&
          res.headers.location &&
          redirectsLeft > 0
        ) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsedUrl).toString();
          fetchJsonHttps(nextUrl, { timeoutMs, userAgent }, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          reject(new Error(`HTTP ${status} from release check`));
          return;
        }
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > MAX_GITHUB_RESPONSE_BYTES) {
            req.destroy(new Error('Release metadata exceeded 256 KiB cap'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            const text = Buffer.concat(chunks, total).toString('utf8');
            resolve(JSON.parse(text));
          } catch (err) {
            reject(new Error(`Invalid release JSON: ${err.message}`));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Release check timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
  });
}

function runGitSync(args, { cwd, env, timeoutMs = DEFAULT_GIT_TIMEOUT_MS, spawnSyncFn = spawnSync } = {}) {
  const res = spawnSyncFn('git', [...HARDENED_GIT_FLAGS, ...args], {
    cwd,
    env: scrubChildEnv(env),
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 512 * 1024,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    ok: Boolean(res && !res.error && res.status === 0),
    status: res && typeof res.status === 'number' ? res.status : 1,
    stdout: res && typeof res.stdout === 'string' ? res.stdout : '',
    stderr:
      res && typeof res.stderr === 'string'
        ? res.stderr
        : res && res.error
          ? res.error.message
          : '',
  };
}

function fetchLatestVersionViaGitTags({
  env = process.env,
  timeoutMs = DEFAULT_GIT_TIMEOUT_MS,
  spawnSyncFn = spawnSync,
} = {}) {
  const res = runGitSync(['ls-remote', '--tags', '--refs', REPO_GIT_URL, 'v*'], {
    env,
    timeoutMs,
    spawnSyncFn,
  });
  if (!res.ok || typeof res.stdout !== 'string') {
    return null;
  }
  let best = null;
  for (const line of res.stdout.split(/\r?\n/)) {
    const idx = line.indexOf('refs/tags/');
    if (idx < 0) continue;
    const tag = line.slice(idx + 'refs/tags/'.length).trim();
    const ver = normalizeSemver(tag);
    if (!ver || ver.includes('-')) continue;
    if (!best || compareSemver(ver, best) > 0) {
      best = ver;
    }
  }
  return best;
}

async function fetchLatestReleaseVersion(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const installedVersion = opts.installedVersion || readInstalledVersion(opts.rootDir || ROOT);
  const timeoutMs =
    Number.isInteger(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : DEFAULT_HTTP_TIMEOUT_MS;
  const fetchJson = typeof opts.fetchJson === 'function' ? opts.fetchJson : fetchJsonHttps;

  try {
    const body = await fetchJson(GITHUB_LATEST_RELEASE_URL, {
      timeoutMs,
      userAgent: `${PERSONA_ID}/${installedVersion}`,
    });
    const ver = normalizeSemver(body && (body.tag_name || body.name));
    if (ver) {
      return { ok: true, version: ver, source: 'github-releases' };
    }
    return { ok: false, version: null, error: 'Latest release did not contain a valid semver tag' };
  } catch (httpErr) {
    if (!opts.noGitFallback) {
      const gitVer = fetchLatestVersionViaGitTags({
        env: opts.env || process.env,
        timeoutMs: Math.max(timeoutMs, 10000),
        spawnSyncFn: opts.spawnSyncFn,
      });
      if (gitVer) {
        return { ok: true, version: gitVer, source: 'git-tags' };
      }
    }
    return {
      ok: false,
      version: null,
      error: sanitizeShortText(httpErr && httpErr.message ? httpErr.message : String(httpErr), 140),
    };
  }
}

function runInstallAllScript(
  installScriptPath,
  { cwd, env, timeoutMs = DEFAULT_INSTALL_TIMEOUT_MS, spawnSyncFn = spawnSync } = {}
) {
  const res = spawnSyncFn(process.execPath, [installScriptPath, '--no-pull'], {
    cwd,
    env: scrubChildEnv(env),
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    ok: Boolean(res && !res.error && res.status === 0),
    status: res && typeof res.status === 'number' ? res.status : 1,
    stdout: res && typeof res.stdout === 'string' ? res.stdout : '',
    stderr:
      res && typeof res.stderr === 'string'
        ? res.stderr
        : res && res.error
          ? res.error.message
          : '',
  };
}

function verifyClonedManifestMatchesTag(cloneDir, expectedVersion) {
  const resolved = path.resolve(cloneDir);
  const pkgVer = readManifestVersionSafe(path.join(resolved, 'package.json'), resolved);
  if (pkgVer !== expectedVersion) {
    return {
      ok: false,
      version: pkgVer || '0.0.0',
      error: `Cloned tag v${expectedVersion} package.json version mismatch (${pkgVer || 'missing'})`,
    };
  }
  const personaPath = path.join(resolved, 'crew-persona.json');
  if (fs.existsSync(personaPath)) {
    const personaVer = readManifestVersionSafe(personaPath, resolved);
    if (personaVer !== expectedVersion) {
      return {
        ok: false,
        version: personaVer || '0.0.0',
        error: `Cloned tag v${expectedVersion} crew-persona.json version mismatch (${personaVer || 'missing'})`,
      };
    }
  }
  return { ok: true, version: pkgVer };
}

function applyCloutChaserUpdate({
  latestVersion,
  rootDir = ROOT,
  env = process.env,
  repoGitUrl = REPO_GIT_URL,
  runGit = runGitSync,
  runInstall = runInstallAllScript,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const hasGitDir = fs.existsSync(path.join(resolvedRoot, '.git'));

  // Strategy 1: Local git checkout — NEVER overwrite dirty worktree; ff-only on clean `main`
  if (hasGitDir) {
    const statusRes = runGit(['status', '--porcelain'], {
      cwd: resolvedRoot,
      env,
      timeoutMs: 3000,
    });
    if (!statusRes.ok || statusRes.stdout.trim() !== '') {
      return {
        ok: false,
        skippedDirtyWorktree: true,
        error: 'Local git checkout has uncommitted changes; skipping automatic git pull',
      };
    }

    const branchRes = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: resolvedRoot,
      env,
      timeoutMs: 3000,
    });
    const remotesRes = runGit(['remote'], { cwd: resolvedRoot, env, timeoutMs: 3000 });
    const remotes = remotesRes.ok
      ? remotesRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      : [];

    if (branchRes.ok && branchRes.stdout.trim() === 'main' && remotes.includes('origin')) {
      const pullRes = runGit(['pull', '--ff-only', 'origin', 'main', '--tags'], {
        cwd: resolvedRoot,
        env,
        timeoutMs: DEFAULT_GIT_TIMEOUT_MS,
      });
      if (!pullRes.ok) {
        return {
          ok: false,
          error: sanitizeShortText(pullRes.stderr || 'git pull --ff-only failed', 140),
        };
      }
      const installScript = path.join(resolvedRoot, 'scripts', 'install-all.js');
      try {
        assertNoAncestorSymlinks(installScript, 'install-all.js', resolvedRoot);
        const st = assertNotSymlinkIfExists(installScript, 'install-all.js');
        if (!st || !st.isFile()) {
          return { ok: false, error: 'scripts/install-all.js missing after git pull' };
        }
      } catch (err) {
        return { ok: false, error: sanitizeShortText(err.message, 140) };
      }
      const syncRes = runInstall(installScript, { cwd: resolvedRoot, env });
      if (!syncRes.ok) {
        return {
          ok: false,
          error: sanitizeShortText(syncRes.stderr || 'install-all sync failed', 140),
        };
      }
      return {
        ok: true,
        method: 'git-ff-install',
        installedVersion: readInstalledVersion(resolvedRoot),
      };
    }
  }

  // Strategy 2: Standalone/cached harness install — shallow-clone release tag into private temp dir
  const safeVer = normalizeSemver(latestVersion);
  if (!safeVer) {
    return { ok: false, error: 'Invalid target version for standalone update' };
  }
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `cloutchaser-auto-update-${crypto.randomBytes(4).toString('hex')}-`)
  );
  try {
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(tmpDir, 0o700);
      } catch {
        // best-effort
      }
    }
    const cloneDir = path.join(tmpDir, 'repo');
    const cloneRes = runGit(
      ['clone', '--depth', '1', '--branch', `v${safeVer}`, repoGitUrl, cloneDir],
      { cwd: tmpDir, env, timeoutMs: DEFAULT_GIT_TIMEOUT_MS }
    );
    if (!cloneRes.ok) {
      return {
        ok: false,
        error: sanitizeShortText(cloneRes.stderr || `git clone v${safeVer} failed`, 140),
      };
    }

    const verified = verifyClonedManifestMatchesTag(cloneDir, safeVer);
    if (!verified.ok) {
      return { ok: false, error: verified.error };
    }

    const installScript = path.join(cloneDir, 'scripts', 'install-all.js');
    try {
      assertNoAncestorSymlinks(installScript, 'install-all.js', cloneDir);
      const st = assertNotSymlinkIfExists(installScript, 'install-all.js');
      if (!st || !st.isFile()) {
        return { ok: false, error: 'scripts/install-all.js missing in cloned release' };
      }
    } catch (err) {
      return { ok: false, error: sanitizeShortText(err.message, 140) };
    }

    const syncRes = runInstall(installScript, { cwd: cloneDir, env });
    if (!syncRes.ok) {
      return {
        ok: false,
        error: sanitizeShortText(syncRes.stderr || 'install-all sync failed', 140),
      };
    }
    return {
      ok: true,
      method: 'release-clone-install',
      installedVersion: verified.version,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Check for CloutChaser updates (every `intervalHours`, default 24h) and apply
 * automatically in solo CLI harness mode when CrewFlashMob is not managing updates.
 */
async function checkAndMaybeAutoUpdate(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const rootDir = opts.rootDir || ROOT;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const force = Boolean(opts.force);
  const checkOnly = Boolean(opts.checkOnly);
  const fetchLatest = typeof opts.fetchLatest === 'function' ? opts.fetchLatest : fetchLatestReleaseVersion;
  const applyUpdate = typeof opts.applyUpdate === 'function' ? opts.applyUpdate : applyCloutChaserUpdate;

  const state = readAutoUpdateState({ env, rootDir });
  const installedVersion = readInstalledVersion(rootDir);
  const harnessInfo = isRunningInCliHarness(env, opts.harness || null);

  if (isEnclaveOrNoNetwork(env)) {
    const nextState = writeAutoUpdateState(
      {
        ...state,
        installedVersion,
        lastCheckStatus: 'skipped_enclave',
        lastHarness: harnessInfo.harness,
        lastError: null,
      },
      { env, rootDir }
    );
    return {
      ok: true,
      checked: false,
      updated: false,
      status: 'skipped_enclave',
      installedVersion,
      latestVersion: nextState.latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: harnessInfo.isCliHarness,
      state: nextState,
    };
  }

  if (!force && !state.enabled) {
    return {
      ok: true,
      checked: false,
      updated: false,
      status: 'skipped_disabled',
      installedVersion,
      latestVersion: state.latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: harnessInfo.isCliHarness,
      state,
    };
  }

  // Defer cleanly to CrewFlashMob when installed with persona auto-updates enabled
  if (!opts.ignoreFlashMobDeferral) {
    const deferral = detectFlashMobDeferral(env);
    if (deferral.deferred) {
      return {
        ok: true,
        checked: false,
        updated: false,
        status: 'deferred_to_flashmob',
        deferredTo: 'crew-flashmob',
        reason: deferral.reason,
        installedVersion,
        latestVersion: state.latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: harnessInfo.isCliHarness,
        state,
      };
    }
  }

  const dueInfo = isUpdateCheckDue(state, nowMs);
  if (!force && !dueInfo.due) {
    return {
      ok: true,
      checked: false,
      updated: false,
      status: state.lastCheckStatus || 'not_due',
      reason: dueInfo.reason,
      nextCheckAt: dueInfo.nextCheckAt,
      installedVersion,
      latestVersion: state.latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: harnessInfo.isCliHarness,
      state,
    };
  }

  const { cfgDir, lockPath } = resolveAutoUpdatePaths(env);
  const releaseLock = tryAcquireUpdateLock(lockPath, cfgDir, nowMs);
  if (!releaseLock) {
    return {
      ok: true,
      checked: false,
      updated: false,
      status: 'locked',
      installedVersion,
      latestVersion: state.latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: harnessInfo.isCliHarness,
      state,
    };
  }

  try {
    const latestRes = await fetchLatest({
      installedVersion,
      env,
      rootDir,
      timeoutMs: opts.timeoutMs,
    });
    if (!latestRes || !latestRes.ok || !normalizeSemver(latestRes.version)) {
      const errMsg = sanitizeShortText(
        (latestRes && latestRes.error) || 'Failed to resolve latest release version',
        160
      );
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'error',
          lastHarness: harnessInfo.harness,
          lastError: errMsg,
        },
        { env, rootDir }
      );
      return {
        ok: false,
        checked: true,
        updated: false,
        status: 'error',
        error: errMsg,
        installedVersion,
        latestVersion: nextState.latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: harnessInfo.isCliHarness,
        state: nextState,
      };
    }

    const latestVersion = normalizeSemver(latestRes.version);
    const cmp = compareSemver(latestVersion, installedVersion);

    if (cmp === null || cmp <= 0) {
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          latestVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'up_to_date',
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: true,
        updated: false,
        status: 'up_to_date',
        installedVersion,
        latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: harnessInfo.isCliHarness,
        state: nextState,
      };
    }

    // Newer release available
    if (checkOnly) {
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          latestVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'update_available',
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: true,
        updated: false,
        updateAvailable: true,
        status: 'update_available',
        installedVersion,
        latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: harnessInfo.isCliHarness,
        state: nextState,
      };
    }

    if (!harnessInfo.isCliHarness && !opts.allowNonCli) {
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          latestVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'skipped_non_cli',
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: true,
        updated: false,
        updateAvailable: true,
        status: 'skipped_non_cli',
        installedVersion,
        latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: false,
        state: nextState,
      };
    }

    // Running in a CLI harness -> apply update automatically
    const applyRes = await applyUpdate({
      installedVersion,
      latestVersion,
      rootDir,
      env,
      harness: harnessInfo.harness,
    });

    if (applyRes && applyRes.ok) {
      const updatedVersion = normalizeSemver(applyRes.installedVersion) || latestVersion;
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion: updatedVersion,
          latestVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'updated',
          lastUpdatedAt: nowIso,
          lastUpdatedFrom: installedVersion,
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: true,
        updated: true,
        status: 'updated',
        method: applyRes.method || 'auto',
        previousVersion: installedVersion,
        installedVersion: updatedVersion,
        latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: true,
        state: nextState,
      };
    }

    const applyErr = sanitizeShortText(
      (applyRes && applyRes.error) || 'Failed to apply CloutChaser update',
      160
    );
    const nextStatus = applyRes && applyRes.skippedDirtyWorktree ? 'update_available' : 'error';
    const nextState = writeAutoUpdateState(
      {
        ...state,
        installedVersion,
        latestVersion,
        lastCheckedAt: nowIso,
        lastCheckStatus: nextStatus,
        lastHarness: harnessInfo.harness,
        lastError: applyErr,
      },
      { env, rootDir }
    );
    return {
      ok: nextStatus === 'update_available',
      checked: true,
      updated: false,
      updateAvailable: true,
      status: nextStatus,
      error: applyErr,
      installedVersion,
      latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: true,
      state: nextState,
    };
  } finally {
    releaseLock();
  }
}

/**
 * Fast (< 1 ms) non-blocking trigger called from SessionStart hooks.
 * Spawns a detached, unref'd background updater ONLY when:
 *   1. Not in `NODE_TEST_CONTEXT` (unless explicitly allowed)
 *   2. Not in enclave / no-network mode (`CREW_ENCLAVE=1` / `CREW_NO_NETWORK=1`)
 *   3. Running inside a supported CLI harness (never Crew Desktop `CREW_APP=1`)
 *   4. Solo auto-update is enabled (not disabled in config or env)
 *   5. Not deferred to CrewFlashMob (`flashmob.json` + enabled persona updates)
 *   6. At least `intervalHours` (default 24h) have elapsed since `lastCheckedAt`
 *   7. No fresh lockfile exists
 * Emits 0 bytes to stdout/stderr.
 */
function maybeSpawnBackgroundUpdateCheck(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const spawnFn = typeof opts.spawn === 'function' ? opts.spawn : spawn;

  if (
    env.NODE_TEST_CONTEXT &&
    !opts.allowInTest &&
    parseEnvBool(env.CREW_AUTO_UPDATE_ALLOW_IN_TEST) !== true
  ) {
    return { spawned: false, reason: 'test_context' };
  }
  if (isEnclaveOrNoNetwork(env)) {
    return { spawned: false, reason: 'enclave' };
  }

  const harnessInfo = isRunningInCliHarness(env, opts.harness || null);
  if (!harnessInfo.isCliHarness) {
    return { spawned: false, reason: 'non_cli_harness', harness: harnessInfo.harness };
  }

  const state = readAutoUpdateState({ env, rootDir: opts.rootDir || ROOT });
  if (!state.enabled) {
    return { spawned: false, reason: 'disabled' };
  }

  if (!opts.ignoreFlashMobDeferral) {
    const deferral = detectFlashMobDeferral(env);
    if (deferral.deferred) {
      return { spawned: false, reason: 'deferred_to_flashmob', deferredTo: 'crew-flashmob' };
    }
  }

  const due = isUpdateCheckDue(state, nowMs);
  if (!due.due) {
    return { spawned: false, reason: due.reason, nextCheckAt: due.nextCheckAt };
  }

  const { cfgDir, lockPath } = resolveAutoUpdatePaths(env);
  try {
    assertNoAncestorSymlinks(lockPath, 'cloutchaser auto-update lock', cfgDir);
    const lockSt = assertNotSymlinkIfExists(lockPath, 'cloutchaser auto-update lock');
    if (lockSt && lockSt.isFile() && nowMs - lockSt.mtimeMs < LOCK_STALE_MS) {
      return { spawned: false, reason: 'locked' };
    }
  } catch {
    return { spawned: false, reason: 'lock_error' };
  }

  const cliPath = opts.cliPath || SELF_CLI_PATH;
  const child = spawnFn(
    process.execPath,
    [cliPath, 'check', '--background', '--harness', harnessInfo.harness],
    {
      detached: true,
      stdio: 'ignore',
      env,
      shell: false,
      windowsHide: true,
    }
  );
  if (child && typeof child.unref === 'function') {
    child.unref();
  }
  return { spawned: true, reason: due.reason, harness: harnessInfo.harness };
}

function getAutoUpdateStatusSummary(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const state = readAutoUpdateState({ env, rootDir: opts.rootDir || ROOT });
  const due = isUpdateCheckDue(state, nowMs);
  const harnessInfo = isRunningInCliHarness(env, opts.harness || null);
  const deferral = detectFlashMobDeferral(env);
  const effectiveStatus = deferral.deferred ? 'deferred_to_flashmob' : state.lastCheckStatus;
  return {
    schemaVersion: AUTO_UPDATE_SCHEMA_VERSION,
    persona: PERSONA_ID,
    enabled: state.enabled,
    intervalHours: state.intervalHours,
    installedVersion: state.installedVersion,
    latestVersion: state.latestVersion,
    lastCheckedAt: state.lastCheckedAt,
    nextCheckAt: deferral.deferred ? null : due.nextCheckAt,
    checkDue: !deferral.deferred && due.due,
    status: effectiveStatus,
    deferredToFlashMob: deferral.deferred,
    deferralReason: deferral.reason,
    lastUpdatedAt: state.lastUpdatedAt,
    lastUpdatedFrom: state.lastUpdatedFrom,
    lastError: state.lastError,
    harness: harnessInfo.harness,
    isCliHarness: harnessInfo.isCliHarness,
    enclaveBlocked: isEnclaveOrNoNetwork(env),
  };
}

function formatAutoUpdateHelp() {
  return [
    'CloutChaser Solo-Mode Daily Auto-Update CLI',
    '',
    'Usage:',
    '  node scripts/auto-update.js status [--json] [--harness <id>]',
    '  node scripts/auto-update.js config [--enable|--disable|--toggle] [--interval-hours <1..168>] [--json]',
    '  node scripts/auto-update.js check [--force] [--check-only] [--background] [--harness <id>] [--json]',
    '',
    'Notes:',
    '  - Defers automatically to CrewFlashMob (status: deferred_to_flashmob) when CrewFlashMob',
    '    is installed with persona auto-updates enabled.',
    '  - State stored atomically (0o600) in $CREW_CONFIG_DIR/auto-update/cloutchaser.json.',
    '  - Kill-switches: CREW_AUTO_UPDATE=0, CLOUTCHASER_AUTO_UPDATE=0, CREW_ENCLAVE=1, CREW_NO_NETWORK=1.',
  ].join('\n');
}

function parseAutoUpdateCliArgs(argv) {
  const args = Array.isArray(argv) ? [...argv] : [];
  if (args.length === 0 || args[0] === '--help' || args[0] === '-h' || args[0] === 'help') {
    return { sub: 'help', flags: {} };
  }
  const sub = String(args.shift() || '').trim().toLowerCase();
  if (sub !== 'status' && sub !== 'config' && sub !== 'check') {
    throw new Error(`Unknown auto-update subcommand "${sub}" (expected: status, config, check)`);
  }

  const flags = {
    json: false,
    enable: false,
    disable: false,
    toggle: false,
    force: false,
    checkOnly: false,
    background: false,
    ignoreFlashMob: false,
    harness: null,
    intervalHours: undefined,
  };

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--help' || token === '-h') {
      return { sub: 'help', flags };
    }
    if (token === '--json') {
      flags.json = true;
    } else if (token === '--enable' && sub === 'config') {
      flags.enable = true;
    } else if (token === '--disable' && sub === 'config') {
      flags.disable = true;
    } else if (token === '--toggle' && sub === 'config') {
      flags.toggle = true;
    } else if (token === '--force' && sub === 'check') {
      flags.force = true;
    } else if (token === '--check-only' && sub === 'check') {
      flags.checkOnly = true;
    } else if (token === '--background' && sub === 'check') {
      flags.background = true;
    } else if (token === '--ignore-flashmob' && sub === 'check') {
      flags.ignoreFlashMob = true;
    } else if (token === '--harness' && (sub === 'status' || sub === 'check')) {
      const val = args[i + 1];
      if (!val || val.startsWith('--')) {
        throw new Error('Missing value for --harness');
      }
      flags.harness = val;
      i += 1;
    } else if (token.startsWith('--harness=') && (sub === 'status' || sub === 'check')) {
      flags.harness = token.slice('--harness='.length);
    } else if (token === '--interval-hours' && sub === 'config') {
      const val = args[i + 1];
      if (val === undefined || val.startsWith('--')) {
        throw new Error('Missing value for --interval-hours');
      }
      flags.intervalHours = parseIntervalHours(val);
      i += 1;
    } else if (token.startsWith('--interval-hours=') && sub === 'config') {
      flags.intervalHours = parseIntervalHours(token.slice('--interval-hours='.length));
    } else {
      throw new Error(`Unknown flag "${token}" for auto-update ${sub}`);
    }
  }

  if (sub === 'config') {
    const modeCount = [flags.enable, flags.disable, flags.toggle].filter(Boolean).length;
    if (modeCount > 1) {
      throw new Error('Specify at most one of --enable, --disable, or --toggle');
    }
  }

  return { sub, flags };
}

async function runAutoUpdateCli(argv = process.argv.slice(2), options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const rootDir = opts.rootDir || ROOT;
  const parsed = parseAutoUpdateCliArgs(argv);

  if (parsed.sub === 'help') {
    return { ok: true, exitCode: 0, stdout: `${formatAutoUpdateHelp()}\n` };
  }

  if (parsed.sub === 'status') {
    const summary = getAutoUpdateStatusSummary({
      env,
      rootDir,
      harness: parsed.flags.harness,
      nowMs: opts.nowMs,
    });
    if (parsed.flags.json) {
      return { ok: true, exitCode: 0, stdout: `${JSON.stringify(summary)}\n`, data: summary };
    }
    const lines = [
      `CloutChaser Solo Auto-Update: ${summary.enabled ? 'ENABLED' : 'DISABLED'} (every ${summary.intervalHours}h${summary.deferredToFlashMob ? ' · deferred to CrewFlashMob' : ''})`,
      `  Installed Version : v${summary.installedVersion}`,
      `  Latest Known      : ${summary.latestVersion ? `v${summary.latestVersion}` : '(not checked yet)'}`,
      `  Status            : ${summary.status}${summary.enclaveBlocked ? ' (enclave/no-network)' : ''}`,
      `  CLI Harness       : ${summary.harness} (${summary.isCliHarness ? 'eligible for auto-update' : 'non-CLI; check-only'})`,
      `  Last Checked      : ${summary.lastCheckedAt || 'never'}`,
      `  Next Check        : ${summary.nextCheckAt || (summary.deferredToFlashMob ? 'managed by CrewFlashMob (8h)' : 'disabled')}`,
      ...(summary.lastUpdatedAt
        ? [`  Last Updated      : ${summary.lastUpdatedAt} (from v${summary.lastUpdatedFrom || '?'})`]
        : []),
      ...(summary.lastError ? [`  Last Error        : ${summary.lastError}`] : []),
    ];
    return { ok: true, exitCode: 0, stdout: `${lines.join('\n')}\n`, data: summary };
  }

  if (parsed.sub === 'config') {
    const patch = {};
    if (parsed.flags.enable) patch.enabled = true;
    if (parsed.flags.disable) patch.enabled = false;
    if (parsed.flags.toggle) patch.toggle = true;
    if (parsed.flags.intervalHours !== undefined) patch.intervalHours = parsed.flags.intervalHours;
    const saved = updateAutoUpdateConfig(patch, { env, rootDir });
    const summary = getAutoUpdateStatusSummary({ env, rootDir, nowMs: opts.nowMs });
    return {
      ok: true,
      exitCode: 0,
      stdout: parsed.flags.json
        ? `${JSON.stringify(summary)}\n`
        : `CloutChaser solo auto-update -> ${saved.enabled ? 'ENABLED' : 'DISABLED'} (interval: ${saved.intervalHours}h)\n`,
      data: summary,
    };
  }

  // sub === 'check'
  const res = await checkAndMaybeAutoUpdate({
    env,
    rootDir,
    harness: parsed.flags.harness,
    force: parsed.flags.force,
    checkOnly: parsed.flags.checkOnly,
    ignoreFlashMobDeferral: parsed.flags.ignoreFlashMob,
    nowMs: opts.nowMs,
    ...(typeof opts.fetchLatest === 'function' ? { fetchLatest: opts.fetchLatest } : {}),
    ...(typeof opts.applyUpdate === 'function' ? { applyUpdate: opts.applyUpdate } : {}),
  });

  if (parsed.flags.background) {
    return { ok: true, exitCode: 0, stdout: '', data: res };
  }
  if (parsed.flags.json) {
    return {
      ok: res.ok !== false,
      exitCode: res.ok === false ? 1 : 0,
      stdout: `${JSON.stringify(res)}\n`,
      data: res,
    };
  }

  const msg =
    res.status === 'deferred_to_flashmob'
      ? 'CloutChaser solo auto-update deferred to CrewFlashMob (8h updater owns installed personas)'
      : res.updated
        ? `Updated CloutChaser v${res.previousVersion} -> v${res.installedVersion} (${res.harness})`
        : res.status === 'up_to_date'
          ? `CloutChaser v${res.installedVersion} is up to date`
          : res.status === 'update_available'
            ? `CloutChaser update available: v${res.installedVersion} -> v${res.latestVersion}${res.error ? ` (${res.error})` : ''}`
            : res.status === 'skipped_non_cli'
              ? `CloutChaser update available: v${res.installedVersion} -> v${res.latestVersion} (skipped auto-update outside CLI harness: ${res.harness})`
              : res.status === 'skipped_disabled'
                ? 'CloutChaser solo auto-update is disabled (run `node scripts/auto-update.js config --enable` or use `--force`)'
                : res.status === 'skipped_enclave'
                  ? 'CloutChaser solo auto-update skipped (enclave/no-network mode)'
                  : res.status === 'error'
                    ? `CloutChaser update check failed: ${res.error || 'unknown error'}`
                    : `CloutChaser solo auto-update status: ${res.status}${res.nextCheckAt ? ` (next check ${res.nextCheckAt})` : ''}`;

  return {
    ok: res.ok !== false,
    exitCode: res.ok === false ? 1 : 0,
    stdout: `${msg}\n`,
    data: res,
  };
}

module.exports = {
  PERSONA_ID,
  AUTO_UPDATE_SCHEMA_VERSION,
  DEFAULT_INTERVAL_HOURS,
  MIN_INTERVAL_HOURS,
  MAX_INTERVAL_HOURS,
  MAX_STATE_FILE_BYTES,
  MAX_GITHUB_RESPONSE_BYTES,
  DEFAULT_HTTP_TIMEOUT_MS,
  LOCK_STALE_MS,
  MAX_AUTO_UPDATE_CLI_BYTES,
  CLI_HARNESS_IDS,
  HARDENED_GIT_FLAGS,
  REPO_SLUG,
  REPO_GIT_URL,
  GITHUB_LATEST_RELEASE_URL,
  readInstalledVersion,
  normalizeSemver,
  compareSemver,
  parseIntervalHours,
  parseEnvBool,
  isEnclaveOrNoNetwork,
  isRunningInCliHarness,
  resolveAutoUpdatePaths,
  detectFlashMobDeferral,
  defaultAutoUpdateState,
  readAutoUpdateState,
  writeAutoUpdateState,
  updateAutoUpdateConfig,
  isUpdateCheckDue,
  tryAcquireUpdateLock,
  fetchJsonHttps,
  fetchLatestVersionViaGitTags,
  fetchLatestReleaseVersion,
  verifyClonedManifestMatchesTag,
  applyCloutChaserUpdate,
  checkAndMaybeAutoUpdate,
  maybeSpawnBackgroundUpdateCheck,
  getAutoUpdateStatusSummary,
  parseAutoUpdateCliArgs,
  runAutoUpdateCli,
};

if (require.main === module) {
  runAutoUpdateCli(process.argv.slice(2))
    .then((res) => {
      if (res && res.stdout) {
        process.stdout.write(res.stdout);
      }
      process.exitCode = res && typeof res.exitCode === 'number' ? res.exitCode : 0;
    })
    .catch((err) => {
      if (!process.argv.includes('--background')) {
        process.stderr.write(`Error: ${err && err.message ? err.message : String(err)}\n`);
      }
      process.exitCode = 1;
    });
}
