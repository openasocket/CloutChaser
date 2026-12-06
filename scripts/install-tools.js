#!/usr/bin/env node
'use strict';
/**
 * CloutChaser Cross-Platform Local CLI Tool Installer (macOS / Linux / Windows).
 *
 * Explicit, user-invoked installer for CloutChaser's local JSON, SVG brand card,
 * and media verification utilities (`jq`, `svgo`, `resvg`, `ffmpeg`, `sharp`).
 * Never invoked automatically by hooks or engine runs.
 *
 * Security invariants (TinFoil model):
 *   - `shell: false` everywhere with strict argument arrays (zero shell pipes or remote shell scripts)
 *   - scrubbed child environment stripping dynamic-linker, Node, Git, and shell-startup injection keys
 *   - zero external npm dependencies; reuses `lib/fs-safe.js` `getHomeDir` and `engine/spec-loader.js` `boundJsonOutput`
 *   - compact bounded `--json` output (`<= 8192` UTF-8 bytes) with zero raw environment variable leakage
 *   - fail-closed exit code `2` on unknown flags, platforms, categories, or tool IDs
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { getHomeDir } = require('../lib/fs-safe');
const { boundJsonOutput, MAX_QUERY_OUTPUT_BYTES } = require('../engine/spec-loader');
const { findSecret } = require('../hooks/guard');

const REPO_ROOT = path.resolve(__dirname, '..');
const MAX_JSON_OUTPUT_BYTES = MAX_QUERY_OUTPUT_BYTES; // 8192 UTF-8 bytes

const VALID_CATEGORIES = Object.freeze(new Set(['json', 'svg', 'media', 'all']));

const SCRUBBED_ENV_KEYS = Object.freeze(new Set([
  'NODE_OPTIONS',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'GIT_SSH_COMMAND',
  'GIT_EXEC_PATH',
  'BASH_ENV',
  'ENV',
  'PROMPT_COMMAND',
  'NODE_REPL_EXTERNAL_MODULE',
  'IFS',
  'SHELLOPTS',
  'CDPATH',
  'ZDOTDIR',
  'PYTHONSTARTUP',
  'PYTHONPATH',
  'PERL5OPT',
  'RUBYOPT',
]));

const SCRUBBED_ENV_PREFIXES = Object.freeze(['LD_', 'DYLD_', 'BASH_FUNC_']);

const ALLOWED_WIN_PATHEXT = Object.freeze(['.exe', '.cmd', '.bat', '.com', '.ps1']);
const ALLOWED_WIN_PATHEXT_SET = new Set(ALLOWED_WIN_PATHEXT);

const TOOL_CATALOG = Object.freeze({
  jq: Object.freeze({
    id: 'jq',
    category: 'json',
    kind: 'cli',
    binaries: Object.freeze(['jq']),
    purpose: 'Compact JSON inspection and filtering',
  }),
  svgo: Object.freeze({
    id: 'svgo',
    category: 'svg',
    kind: 'cli',
    binaries: Object.freeze(['svgo']),
    purpose: 'SVG brand card optimization and verification',
  }),
  resvg: Object.freeze({
    id: 'resvg',
    category: 'svg',
    kind: 'cli',
    binaries: Object.freeze(['resvg']),
    purpose: 'Deterministic SVG-to-PNG local social card rasterization check',
  }),
  ffmpeg: Object.freeze({
    id: 'ffmpeg',
    category: 'media',
    kind: 'cli',
    binaries: Object.freeze(['ffmpeg', 'ffprobe']),
    purpose: 'Local video/clip aspect-ratio, duration, and codec probing (ffprobe/ffmpeg)',
  }),
  sharp: Object.freeze({
    id: 'sharp',
    category: 'media',
    kind: 'node-optional',
    moduleName: 'sharp',
    binaries: Object.freeze([]),
    purpose: 'Optional local Node image inspection probe (reports status without mutating package.json)',
  }),
});

// Each recipe strategy has:
//   manager: key in PACKAGE_MANAGER_BINARIES
//   args: strict argv array passed to the manager binary (shell: false)
//   needsRoot?: true when a Linux system package manager requires root/sudo
//   note?: optional platform guidance
const TOOL_INSTALL_RECIPES = Object.freeze({
  jq: Object.freeze({
    homepage: 'https://jqlang.org/download/',
    darwin: Object.freeze([
      Object.freeze({ manager: 'brew', args: Object.freeze(['install', 'jq']) }),
    ]),
    linux: Object.freeze([
      Object.freeze({ manager: 'brew', args: Object.freeze(['install', 'jq']) }),
      Object.freeze({ manager: 'apt', args: Object.freeze(['install', '-y', 'jq']), needsRoot: true }),
      Object.freeze({ manager: 'dnf', args: Object.freeze(['install', '-y', 'jq']), needsRoot: true }),
      Object.freeze({ manager: 'pacman', args: Object.freeze(['-S', '--noconfirm', 'jq']), needsRoot: true }),
    ]),
    win32: Object.freeze([
      Object.freeze({
        manager: 'winget',
        args: Object.freeze(['install', '--id', 'jqlang.jq', '-e', '--accept-package-agreements', '--accept-source-agreements']),
      }),
      Object.freeze({ manager: 'scoop', args: Object.freeze(['install', 'jq']) }),
      Object.freeze({ manager: 'choco', args: Object.freeze(['install', 'jq', '-y']) }),
    ]),
  }),
  svgo: Object.freeze({
    homepage: 'https://svgo.dev/',
    darwin: Object.freeze([
      Object.freeze({ manager: 'brew', args: Object.freeze(['install', 'svgo']) }),
      Object.freeze({ manager: 'npm', args: Object.freeze(['install', '-g', 'svgo']) }),
    ]),
    linux: Object.freeze([
      Object.freeze({ manager: 'npm', args: Object.freeze(['install', '-g', 'svgo']) }),
      Object.freeze({ manager: 'brew', args: Object.freeze(['install', 'svgo']) }),
    ]),
    win32: Object.freeze([
      Object.freeze({ manager: 'npm', args: Object.freeze(['install', '-g', 'svgo']) }),
      Object.freeze({ manager: 'scoop', args: Object.freeze(['install', 'svgo']) }),
      Object.freeze({ manager: 'choco', args: Object.freeze(['install', 'svgo', '-y']) }),
    ]),
  }),
  resvg: Object.freeze({
    homepage: 'https://github.com/linebender/resvg',
    darwin: Object.freeze([
      Object.freeze({ manager: 'brew', args: Object.freeze(['install', 'resvg']) }),
      Object.freeze({ manager: 'cargo', args: Object.freeze(['install', 'resvg']) }),
    ]),
    linux: Object.freeze([
      Object.freeze({ manager: 'brew', args: Object.freeze(['install', 'resvg']) }),
      Object.freeze({ manager: 'cargo', args: Object.freeze(['install', 'resvg']) }),
      Object.freeze({ manager: 'pacman', args: Object.freeze(['-S', '--noconfirm', 'resvg']), needsRoot: true }),
    ]),
    win32: Object.freeze([
      Object.freeze({ manager: 'scoop', args: Object.freeze(['install', 'resvg']) }),
      Object.freeze({ manager: 'cargo', args: Object.freeze(['install', 'resvg']) }),
      Object.freeze({
        manager: 'winget',
        args: Object.freeze(['install', '--id', 'Linebender.resvg', '-e', '--accept-package-agreements', '--accept-source-agreements']),
      }),
    ]),
  }),
  ffmpeg: Object.freeze({
    homepage: 'https://ffmpeg.org/download.html',
    darwin: Object.freeze([
      Object.freeze({ manager: 'brew', args: Object.freeze(['install', 'ffmpeg']) }),
    ]),
    linux: Object.freeze([
      Object.freeze({ manager: 'brew', args: Object.freeze(['install', 'ffmpeg']) }),
      Object.freeze({ manager: 'apt', args: Object.freeze(['install', '-y', 'ffmpeg']), needsRoot: true }),
      Object.freeze({ manager: 'dnf', args: Object.freeze(['install', '-y', 'ffmpeg']), needsRoot: true }),
      Object.freeze({ manager: 'pacman', args: Object.freeze(['-S', '--noconfirm', 'ffmpeg']), needsRoot: true }),
    ]),
    win32: Object.freeze([
      Object.freeze({
        manager: 'winget',
        args: Object.freeze(['install', '--id', 'Gyan.FFmpeg', '-e', '--accept-package-agreements', '--accept-source-agreements']),
      }),
      Object.freeze({ manager: 'scoop', args: Object.freeze(['install', 'ffmpeg']) }),
      Object.freeze({ manager: 'choco', args: Object.freeze(['install', 'ffmpeg', '-y']) }),
    ]),
  }),
  sharp: Object.freeze({
    homepage: 'https://sharp.pixelplumbing.com/install',
    darwin: Object.freeze([
      Object.freeze({
        manager: 'npm',
        args: Object.freeze(['install', '--no-save', 'sharp']),
        note: 'Optional local Node module installed with --no-save (does not mutate package.json).',
      }),
    ]),
    linux: Object.freeze([
      Object.freeze({
        manager: 'npm',
        args: Object.freeze(['install', '--no-save', 'sharp']),
        note: 'Optional local Node module installed with --no-save (does not mutate package.json).',
      }),
    ]),
    win32: Object.freeze([
      Object.freeze({
        manager: 'npm',
        args: Object.freeze(['install', '--no-save', 'sharp']),
        note: 'Optional local Node module installed with --no-save (does not mutate package.json).',
      }),
    ]),
  }),
});

const PACKAGE_MANAGER_BINARIES = Object.freeze({
  brew: Object.freeze(['brew']),
  npm: Object.freeze(['npm']),
  cargo: Object.freeze(['cargo']),
  apt: Object.freeze(['apt-get']),
  dnf: Object.freeze(['dnf']),
  pacman: Object.freeze(['pacman']),
  winget: Object.freeze(['winget']),
  scoop: Object.freeze(['scoop']),
  choco: Object.freeze(['choco']),
  sudo: Object.freeze(['sudo']),
});

function hasOwn(obj, key) {
  return obj !== null && obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
}

function getEnvValue(env, key, caseInsensitive = false) {
  if (!env || typeof env !== 'object') return undefined;
  if (hasOwn(env, key)) return env[key];
  if (!caseInsensitive) return undefined;
  const target = key.toLowerCase();
  for (const k of Object.keys(env)) {
    if (k.toLowerCase() === target) {
      return env[k];
    }
  }
  return undefined;
}

function makeUsageError(message) {
  const err = new Error(message);
  err.exitCode = 2;
  return err;
}

function filterWindowsPathext(pathextEnv) {
  if (typeof pathextEnv !== 'string' || pathextEnv.trim().length === 0) {
    return [...ALLOWED_WIN_PATHEXT];
  }
  const seen = new Set();
  const filtered = [];
  for (const raw of pathextEnv.split(';')) {
    const ext = raw.trim().toLowerCase();
    if (!ext || seen.has(ext)) continue;
    if (ALLOWED_WIN_PATHEXT_SET.has(ext)) {
      seen.add(ext);
      filtered.push(ext);
    }
  }
  return filtered.length > 0 ? filtered : [...ALLOWED_WIN_PATHEXT];
}

function scrubChildEnv(env = process.env) {
  const src = env && typeof env === 'object' ? env : {};
  const clean = {};
  for (const key of Object.keys(src)) {
    const upper = key.toUpperCase();
    if (
      SCRUBBED_ENV_KEYS.has(upper) ||
      SCRUBBED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))
    ) {
      continue;
    }
    const val = src[key];
    if (typeof val === 'string') {
      clean[key] = val;
    }
  }
  return clean;
}

function normalizePlatform(rawPlatform) {
  const p = String(rawPlatform || process.platform).trim().toLowerCase();
  if (p === 'macos' || p === 'mac' || p === 'osx' || p === 'darwin') return 'darwin';
  if (p === 'linux') return 'linux';
  if (p === 'windows' || p === 'win' || p === 'win32') return 'win32';
  throw makeUsageError(`Unsupported platform "${rawPlatform}". Expected darwin, linux, or win32.`);
}

function findExecutable(binName, env = process.env, options = {}) {
  if (typeof binName !== 'string' || !binName.trim()) return null;
  const platform = normalizePlatform(options.platform || process.platform);
  const isWin = platform === 'win32';
  const safeEnv = env && typeof env === 'object' ? env : {};
  const home = getHomeDir(safeEnv);
  const pathSep = isWin ? ';' : ':';
  const rawPath = getEnvValue(safeEnv, 'PATH', isWin);
  const rawDirs = String(rawPath || '').split(pathSep).filter(Boolean);
  const rawHomebrewPrefix = getEnvValue(safeEnv, 'HOMEBREW_PREFIX', isWin);
  const homebrewPrefix =
    typeof rawHomebrewPrefix === 'string' && rawHomebrewPrefix.trim()
      ? path.join(rawHomebrewPrefix.trim(), 'bin')
      : null;

  const extraDirs =
    options.includeDefaultDirs === false
      ? []
      : isWin
        ? [
          path.join(home, 'scoop', 'shims'),
          path.join(home, '.cargo', 'bin'),
          path.join(home, '.local', 'bin'),
          path.join(home, 'AppData', 'Roaming', 'npm'),
        ]
        : [
          '/opt/homebrew/bin',
          '/usr/local/bin',
          ...(homebrewPrefix ? [homebrewPrefix] : []),
          path.join(home, '.linuxbrew', 'bin'),
          path.join(home, '.cargo', 'bin'),
          path.join(home, '.local', 'bin'),
        ];

  const dirs = [...new Set([...rawDirs, ...extraDirs])];
  const exts = isWin ? filterWindowsPathext(getEnvValue(safeEnv, 'PATHEXT', true)) : [''];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, isWin ? `${binName}${ext}` : binName);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        if (!isWin) fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // Try next candidate
      }
    }
  }
  return null;
}

function detectPackageManagers(env = process.env, options = {}) {
  const platform = normalizePlatform(options.platform || process.platform);
  const detected = {};
  for (const [mgr, bins] of Object.entries(PACKAGE_MANAGER_BINARIES)) {
    for (const bin of bins) {
      const found = findExecutable(bin, env, {
        platform,
        includeDefaultDirs: options.includeDefaultDirs,
      });
      if (found) {
        detected[mgr] = found;
        break;
      }
    }
  }
  return detected;
}

function detectNodeModule(moduleName, env = process.env, options = {}) {
  if (typeof options.probeNodeModule === 'function') {
    return options.probeNodeModule(moduleName, options) || null;
  }
  const platform = normalizePlatform(options.platform || process.platform);
  if (platform !== process.platform) {
    return null;
  }
  const searchPaths = [];
  if (typeof options.cwd === 'string' && options.cwd.trim()) {
    searchPaths.push(path.resolve(options.cwd));
  }
  searchPaths.push(process.cwd(), REPO_ROOT);
  const safeEnv = env && typeof env === 'object' ? env : {};
  if (typeof safeEnv.NODE_PATH === 'string' && safeEnv.NODE_PATH.trim()) {
    const sep = platform === 'win32' ? ';' : ':';
    for (const entry of safeEnv.NODE_PATH.split(sep).filter(Boolean)) {
      searchPaths.push(entry);
    }
  }
  try {
    return require.resolve(moduleName, { paths: [...new Set(searchPaths)] });
  } catch {
    return null;
  }
}

function detectTool(toolId, env = process.env, options = {}) {
  const spec = hasOwn(TOOL_CATALOG, toolId) ? TOOL_CATALOG[toolId] : null;
  if (!spec) return null;
  if (spec.kind === 'node-optional' && spec.moduleName) {
    return detectNodeModule(spec.moduleName, env, options);
  }
  for (const bin of spec.binaries) {
    const found = findExecutable(bin, env, options);
    if (found) return found;
  }
  return null;
}

function selectTargetTools({ tools = [], categories = [] } = {}) {
  const allIds = Object.keys(TOOL_CATALOG);

  const normalizedCategories = [];
  for (const rawCat of categories) {
    const cat = String(rawCat || '').trim().toLowerCase();
    if (!VALID_CATEGORIES.has(cat)) {
      throw makeUsageError(
        `Unknown category "${rawCat}". Valid categories: ${[...VALID_CATEGORIES].join(', ')}`
      );
    }
    normalizedCategories.push(cat);
  }

  if (tools.length > 0) {
    const normalizedTools = tools.map((id) => String(id || '').trim().toLowerCase());
    const unknown = normalizedTools.filter((id) => !hasOwn(TOOL_CATALOG, id));
    if (unknown.length > 0) {
      throw makeUsageError(
        `Unknown tool ID(s): ${unknown.join(', ')}. Valid tool IDs: ${allIds.join(', ')}`
      );
    }
    const deduped = [...new Set(normalizedTools)];
    if (normalizedCategories.length === 0 || normalizedCategories.includes('all')) {
      return deduped;
    }
    const catSet = new Set(normalizedCategories);
    return deduped.filter((id) => catSet.has(TOOL_CATALOG[id].category));
  }

  if (normalizedCategories.length === 0 || normalizedCategories.includes('all')) {
    return allIds;
  }

  const wantedCats = new Set(normalizedCategories);
  return allIds.filter((id) => wantedCats.has(TOOL_CATALOG[id].category));
}

function resolveInstallCommand(toolId, {
  platform = process.platform,
  managers = {},
  noSudo = false,
  isRoot = typeof process.getuid === 'function' ? process.getuid() === 0 : false,
} = {}) {
  const plat = normalizePlatform(platform);
  const recipe = hasOwn(TOOL_INSTALL_RECIPES, toolId) ? TOOL_INSTALL_RECIPES[toolId] : null;
  if (!recipe) return null;
  const strategies = hasOwn(recipe, plat) ? recipe[plat] : [];

  for (const strat of strategies) {
    if (strat.needsRoot && plat === 'linux' && noSudo) {
      continue;
    }

    const mgrBin = hasOwn(managers, strat.manager) ? managers[strat.manager] : null;
    if (!mgrBin) continue;

    if (strat.needsRoot && plat === 'linux' && !isRoot) {
      const sudoBin = hasOwn(managers, 'sudo') ? managers.sudo : null;
      if (!sudoBin) continue;
      return {
        manager: strat.manager,
        binary: sudoBin,
        args: [mgrBin, ...strat.args],
        display: `sudo ${path.basename(mgrBin)} ${strat.args.join(' ')}`,
        note: strat.note || null,
        homepage: recipe.homepage,
        suggestedManagers: [],
      };
    }

    return {
      manager: strat.manager,
      binary: mgrBin,
      args: [...strat.args],
      display: `${path.basename(mgrBin)} ${strat.args.join(' ')}`,
      note: strat.note || null,
      homepage: recipe.homepage,
      suggestedManagers: [],
    };
  }

  const eligibleStrategies = strategies.filter(
    (s) => !(noSudo && plat === 'linux' && s.needsRoot)
  );
  const suggestedManagers = [...new Set(eligibleStrategies.map((s) => s.manager))];

  return {
    manager: null,
    binary: null,
    args: [],
    display: null,
    note: noSudo && plat === 'linux' && strategies.some((s) => s.needsRoot) && suggestedManagers.length === 0
      ? `Root package managers excluded by --no-sudo for ${toolId} on ${plat}. Install manually: ${recipe.homepage}`
      : `No supported package manager found on PATH for ${toolId} on ${plat}. Install manually: ${recipe.homepage}`,
    homepage: recipe.homepage,
    suggestedManagers,
  };
}

function buildInstallPlan(options = {}) {
  const env = options.env || process.env;
  const platform = normalizePlatform(options.platform || process.platform);
  const managers = options.managers || detectPackageManagers(env, {
    platform,
    includeDefaultDirs: options.includeDefaultDirs,
  });
  const selectedIds = selectTargetTools({
    tools: options.tools || [],
    categories: options.categories || [],
  });
  const noSudo = Boolean(options.noSudo);
  const isRoot = typeof options.isRoot === 'boolean'
    ? options.isRoot
    : (typeof process.getuid === 'function' ? process.getuid() === 0 : false);

  const items = selectedIds.map((id) => {
    const spec = TOOL_CATALOG[id];
    const installedPath = options.skipDetectInstalled
      ? null
      : detectTool(id, env, {
        platform,
        includeDefaultDirs: options.includeDefaultDirs,
        cwd: options.cwd,
        probeNodeModule: options.probeNodeModule,
      });
    const plan = resolveInstallCommand(id, { platform, managers, noSudo, isRoot });
    return {
      id,
      category: spec.category,
      kind: spec.kind,
      binaries: [...spec.binaries],
      purpose: spec.purpose,
      installed: Boolean(installedPath),
      installedPath: installedPath || null,
      action: installedPath
        ? 'already-installed'
        : (plan && plan.binary ? 'install' : 'manual-required'),
      manager: plan ? plan.manager : null,
      binary: plan ? plan.binary : null,
      args: plan ? plan.args : [],
      command: plan ? plan.display : null,
      note: plan ? plan.note : null,
      homepage: plan ? plan.homepage : null,
      suggestedManagers: (plan && plan.suggestedManagers) || [],
    };
  });

  return {
    platform,
    noSudo,
    managers: Object.keys(managers).sort(),
    totalSelected: items.length,
    alreadyInstalled: items.filter((i) => i.installed).length,
    toInstall: items.filter((i) => i.action === 'install').length,
    manualRequired: items.filter((i) => i.action === 'manual-required').length,
    items,
  };
}

function resolveWindowsSafeInvocation(binary, args, env = process.env, options = {}) {
  const platform = normalizePlatform(options.platform || process.platform);
  if (platform !== 'win32' || typeof binary !== 'string') {
    return { binary, args };
  }
  const lower = binary.toLowerCase();
  const resolvePwsh = () =>
    findExecutable('pwsh', env, { platform }) ||
    findExecutable('powershell', env, { platform }) ||
    'powershell.exe';

  // .ps1 scripts cannot be spawned directly with shell: false; invoke via pwsh/powershell -File
  if (lower.endsWith('.ps1')) {
    return {
      binary: resolvePwsh(),
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', binary, ...args],
    };
  }
  if (!lower.endsWith('.cmd') && !lower.endsWith('.bat')) {
    return { binary, args };
  }
  // Prefer sibling .ps1 executed directly by pwsh/powershell with shell: false
  const siblingPs1 = `${binary.slice(0, -4)}.ps1`;
  if (fs.existsSync(siblingPs1)) {
    return {
      binary: resolvePwsh(),
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', siblingPs1, ...args],
    };
  }
  return { binary, args };
}

function sanitizeErrorSnippet(raw) {
  const cleaned = String(raw || '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .trim();
  if (!cleaned) return '';
  if (findSecret(cleaned, 'full')) {
    return '[redacted-error-output]';
  }
  return cleaned.slice(0, 240);
}

function executeInstallPlan(plan, options = {}) {
  const checkOnly = Boolean(options.checkOnly);
  const dryRun = Boolean(options.dryRun) || checkOnly;
  const env = scrubChildEnv(options.env || process.env);
  const spawnFn = options.spawnFn || spawnSync;
  const failFast = Boolean(options.failFast);
  const timeoutMs = Math.max(10000, Number(options.timeoutMs) || 300000);
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  const results = [];
  for (const item of plan.items) {
    if (item.action === 'already-installed') {
      const rec = { ...item, status: 'skipped-installed', ok: true };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }
    if (item.action === 'manual-required' || !item.binary) {
      const rec = { ...item, status: 'manual-required', ok: false };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }
    if (dryRun) {
      const rec = { ...item, status: 'would-install', ok: true };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }

    const inv = resolveWindowsSafeInvocation(item.binary, item.args, env, {
      platform: plan.platform,
    });
    const spawnOpts = {
      env,
      encoding: 'utf8',
      timeout: timeoutMs,
      shell: false,
      stdio: options.inheritStdio ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    };
    if (typeof options.cwd === 'string' && options.cwd.trim()) {
      spawnOpts.cwd = options.cwd;
    }

    const res = spawnFn(inv.binary, inv.args, spawnOpts);
    const ok = Boolean(res && !res.error && res.status === 0);
    const rec = {
      ...item,
      status: ok ? 'installed' : 'failed',
      ok,
      exitCode: res && typeof res.status === 'number' ? res.status : -1,
      error: res && res.error
        ? sanitizeErrorSnippet(res.error.message)
        : (!ok ? sanitizeErrorSnippet((res && (res.stderr || res.stdout)) || '') || null : null),
    };
    results.push(rec);
    if (onProgress) onProgress(rec);
    if (!ok && failFast) break;
  }

  const installedCount = results.filter((r) => r.status === 'installed').length;
  const failedCount = results.filter((r) => r.status === 'failed').length;
  const manualCount = results.filter((r) => r.status === 'manual-required').length;
  return {
    platform: plan.platform,
    mode: checkOnly ? 'check' : (dryRun ? 'dry-run' : 'install'),
    checkOnly,
    dryRun,
    noSudo: Boolean(plan.noSudo),
    managers: plan.managers,
    summary: {
      total: plan.totalSelected,
      alreadyInstalled: plan.alreadyInstalled,
      installed: installedCount,
      wouldInstall: results.filter((r) => r.status === 'would-install').length,
      failed: failedCount,
      manualRequired: manualCount,
    },
    results,
  };
}

function readRequiredFlagValue(argv, index, flagName) {
  const next = argv[index + 1];
  if (typeof next !== 'string' || !next.trim() || next.startsWith('-')) {
    throw makeUsageError(`Missing value for option ${flagName}`);
  }
  return next.trim();
}

function splitCsvValues(raw, flagName) {
  const items = String(raw || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (items.length === 0) {
    throw makeUsageError(`Empty value for option ${flagName}`);
  }
  return items;
}

function parseCliArgs(argv = []) {
  const opts = {
    dryRun: false,
    checkOnly: false,
    json: false,
    noSudo: false,
    failFast: false,
    help: false,
    platform: null,
    categories: [],
    tools: [],
  };

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') {
      opts.dryRun = true;
    } else if (a === '--check' || a === '--list') {
      opts.checkOnly = true;
      opts.dryRun = true;
    } else if (a === '--json') {
      opts.json = true;
    } else if (a === '--no-sudo') {
      opts.noSudo = true;
    } else if (a === '--fail-fast') {
      opts.failFast = true;
    } else if (a === '-h' || a === '--help') {
      opts.help = true;
    } else if (a === '--platform') {
      opts.platform = readRequiredFlagValue(argv, i, '--platform');
      i += 1;
    } else if (a.startsWith('--platform=')) {
      const val = a.slice('--platform='.length).trim();
      if (!val) throw makeUsageError('Empty value for option --platform');
      opts.platform = val;
    } else if (a === '--category' || a === '--categories') {
      const val = readRequiredFlagValue(argv, i, a);
      i += 1;
      opts.categories.push(...splitCsvValues(val, a));
    } else if (a.startsWith('--category=') || a.startsWith('--categories=')) {
      const val = a.slice(a.indexOf('=') + 1);
      opts.categories.push(...splitCsvValues(val, a.slice(0, a.indexOf('='))));
    } else if (a === '--tool' || a === '--tools') {
      const val = readRequiredFlagValue(argv, i, a);
      i += 1;
      opts.tools.push(...splitCsvValues(val, a));
    } else if (a.startsWith('--tool=') || a.startsWith('--tools=')) {
      const val = a.slice(a.indexOf('=') + 1);
      opts.tools.push(...splitCsvValues(val, a.slice(0, a.indexOf('='))));
    } else {
      throw makeUsageError(`Unknown option: ${a}`);
    }
  }
  return opts;
}

function formatJsonReport(report, maxBytes = MAX_JSON_OUTPUT_BYTES) {
  // Reserve 1 byte so appending a trailing newline stays strictly <= maxBytes.
  const budget = Math.max(64, Math.min(maxBytes, MAX_JSON_OUTPUT_BYTES) - 1);
  return boundJsonOutput(report, budget);
}

function printUsage() {
  console.log([
    'CloutChaser Cross-Platform Local CLI Tool Installer (macOS / Linux / Windows)',
    '',
    'Usage: node scripts/install-tools.js [options]',
    '',
    'Options:',
    '  --check, --list                 Show installed vs. missing status without installing anything',
    '  --dry-run                       Preview exact install plan without executing commands',
    '  --category <list>               Filter by category: json,svg,media,all',
    '  --tools <id[,id...]>            Select specific tool IDs only (comma-separated)',
    '  --platform <darwin|linux|win32> Override OS target for --dry-run / --check inspection',
    '  --no-sudo                       Exclude Linux root package managers (apt/dnf/pacman)',
    '  --fail-fast                     Stop on first install failure (default: continue remaining tools)',
    '  --json                          Output compact bounded JSON summary (<= 8 KiB)',
    '  -h, --help                      Show this help text',
    '',
    `Supported tools (${Object.keys(TOOL_CATALOG).length}):`,
    `  ${Object.keys(TOOL_CATALOG).join(', ')}`,
    '',
    'Note: CloutChaser never auto-installs local tools during hooks or engine runs; this script is strictly opt-in.',
  ].join('\n'));
}

function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    console.error(`[cloutchaser-install-tools] ${err.message}`);
    process.exit(err && Number.isInteger(err.exitCode) ? err.exitCode : 2);
  }

  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  let plan;
  try {
    const hostPlatform = normalizePlatform(process.platform);
    const targetPlatform = opts.platform ? normalizePlatform(opts.platform) : hostPlatform;
    if (opts.platform && targetPlatform !== hostPlatform && !opts.dryRun && !opts.checkOnly) {
      throw makeUsageError(
        `Cross-OS --platform "${targetPlatform}" override (host is "${hostPlatform}") requires --dry-run or --check.`
      );
    }
    plan = buildInstallPlan({
      platform: targetPlatform,
      categories: opts.categories,
      tools: opts.tools,
      noSudo: opts.noSudo,
    });
  } catch (err) {
    console.error(`[cloutchaser-install-tools] ${err.message}`);
    process.exit(err && Number.isInteger(err.exitCode) ? err.exitCode : 2);
  }

  if (!opts.json) {
    console.log(
      `CloutChaser Local Tool Installer (${plan.platform}) — detected package managers: ${plan.managers.join(', ') || 'none'}`
    );
  }

  const report = executeInstallPlan(plan, {
    checkOnly: opts.checkOnly,
    dryRun: opts.dryRun,
    failFast: opts.failFast,
    inheritStdio: !opts.json && !opts.dryRun,
    onProgress: (rec) => {
      if (opts.json) return;
      if (rec.status === 'skipped-installed') {
        console.log(`  [ok]      ${rec.id.padEnd(8)} (${rec.category.padEnd(5)}) already installed at ${rec.installedPath}`);
      } else if (rec.status === 'would-install') {
        console.log(`  [plan]    ${rec.id.padEnd(8)} (${rec.category.padEnd(5)}) -> ${rec.command}`);
      } else if (rec.status === 'installed') {
        console.log(`  [added]   ${rec.id.padEnd(8)} (${rec.category.padEnd(5)}) installed via ${rec.manager}`);
      } else if (rec.status === 'manual-required') {
        console.log(`  [manual]  ${rec.id.padEnd(8)} (${rec.category.padEnd(5)}) ${rec.note}`);
      } else {
        console.log(`  [failed]  ${rec.id.padEnd(8)} (${rec.category.padEnd(5)}) ${rec.command} -> ${rec.error || `exit ${rec.exitCode}`}`);
      }
    },
  });

  if (opts.json) {
    process.stdout.write(`${formatJsonReport(report)}\n`);
  } else {
    const s = report.summary;
    console.log('');
    console.log(
      `Summary: total=${s.total} installed=${s.alreadyInstalled + s.installed} ` +
      (opts.dryRun ? `wouldInstall=${s.wouldInstall} ` : `newlyInstalled=${s.installed} failed=${s.failed} `) +
      `manualRequired=${s.manualRequired}`
    );
  }

  if (!opts.dryRun && report.summary.failed > 0) {
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  TOOL_CATALOG,
  TOOL_INSTALL_RECIPES,
  PACKAGE_MANAGER_BINARIES,
  VALID_CATEGORIES,
  SCRUBBED_ENV_KEYS,
  MAX_JSON_OUTPUT_BYTES,
  filterWindowsPathext,
  scrubChildEnv,
  findExecutable,
  detectPackageManagers,
  detectNodeModule,
  detectTool,
  normalizePlatform,
  selectTargetTools,
  resolveInstallCommand,
  resolveWindowsSafeInvocation,
  buildInstallPlan,
  executeInstallPlan,
  parseCliArgs,
  formatJsonReport,
  main,
};
