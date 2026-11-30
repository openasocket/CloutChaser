#!/usr/bin/env node
'use strict';

const { migrateCodexConfig } = require('./codex-config');
// Cross-platform (Windows, macOS, Linux) hardened, hermetic auto-discovery installer & updater
// for CloutChaser (Viral Vic — Victoria <-> Victor).
//
// Discovers and updates all 8 compatible AI coding agent harnesses with multi-plugin Crew
// coexistence safety, zero shell interpolation (`shell: false` always, RT-GATE-10 `.cmd` shim
// resolution), hardened Grok TOML merging (`^[a-z0-9-]+$`), and superseded cache-version pruning:
//   1. Claude Code (`claude`)
//   2. OpenAI Codex (`codex`)
//   3. Grok CLI (`grok`)
//   4. Antigravity CLI (`agy`)
//   5. Gemini CLI (`gemini`)
//   6. GitHub Copilot CLI (`copilot`)
//   7. Pi / Oh My Pi (`pi` / `omp`)
//   8. OpenCode / Kilo Code (`opencode` / `kilo`)

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { syncCursorHarness, mergeCursorHooksJson } = require('./cursor-sync');
const {
  normalizeAntigravityMode,
  resolveAntigravityMode,
  applyAntigravityPluginMode,
  syncAntigravityGlobalRule,
} = require('./antigravity-mode');
const {
  resolveCrewConfigDir,
  validatePersonaDescriptor,
  MAX_DESCRIPTOR_BYTES,
} = require('../hooks/ensemble');
const {
  normalizeToolingMode,
  parseToolingFlagValue,
  resolveInstallerToolingOptions,
  writePersistedToolingConfig,
} = require('../hooks/tooling');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_ID = 'cloutchaser';
const PERSONA_MANIFEST_FILE = 'crew-persona.json';
const MAX_PRESENCE_LINE_BYTES = 4096;
const REPO_SLUG = 'openasocket/CloutChaser';
const REPO_URL = 'https://github.com/openasocket/CloutChaser';
const REPO_GIT_URL = 'https://github.com/openasocket/CloutChaser.git';

const SYNC_ITEMS = [
  'AGENTS.md',
  'README.md',
  'SPEC.md',
  'CREW_PROTOCOL.md',
  'LICENSE',
  'crew-persona.json',
  'package.json',
  'plugin.json',
  'gemini-extension.json',
  '.claude-plugin',
  '.cursor-plugin',
  'rules',
  '.codex-plugin',
  '.crew',
  '.github',
  '.grok-plugin',
  '.opencode',
  'pi-extension',
  'agents',
  'skills',
  'hooks',
  'assets',
  'favicon.ico',
];

const SAFE_PERSONA_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const SAFE_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;
const SHELL_METACHAR_RE = /[&|;<>^%!`$\r\n\0"'()\t]/;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const CMD_BATCH_EXT_RE = /\.(?:cmd|bat)[\s.]*$/i;
const SAFE_WIN_PATHEXT = new Set(['.exe', '.cmd', '.bat']);

const DANGEROUS_CHILD_ENV_VARS = new Set([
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

function assertSafePersonaId(value, label = 'pluginId') {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 64 ||
    !SAFE_PERSONA_ID_RE.test(value)
  ) {
    throw new Error(
      `Invalid ${label}: must match ^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$ (1-64 chars), got ${JSON.stringify(String(value).slice(0, 64))}`
    );
  }
  return value;
}

function assertSafeVersion(value, fallback = '0.1.0') {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || !SAFE_VERSION_RE.test(raw) || raw.includes('..') || raw.includes('/') || raw.includes('\\')) {
    return fallback;
  }
  return raw;
}

function readCurrentVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    return assertSafeVersion(pkg.version, '0.1.0');
  } catch {
    return '0.1.0';
  }
}

function getHomeDir(env = process.env) {
  return (env && (env.HOME || env.USERPROFILE)) || os.homedir();
}

function scrubChildEnv(env = process.env) {
  const clean = {};
  for (const [key, val] of Object.entries(env || {})) {
    const upper = key.toUpperCase();
    if (DANGEROUS_CHILD_ENV_VARS.has(upper) || upper.startsWith('DYLD_') || upper.startsWith('LD_')) {
      continue;
    }
    clean[key] = val;
  }
  clean.GIT_CONFIG_NOSYSTEM = '1';
  return clean;
}

function hardenedGitArgs(subArgs) {
  const nullDev = process.platform === 'win32' ? 'NUL' : '/dev/null';
  return [
    '-c',
    `core.hooksPath=${nullDev}`,
    '-c',
    'core.symlinks=false',
    '-c',
    'core.fsmonitor=false',
    '-c',
    'protocol.file.allow=never',
    '-c',
    'submodule.recurse=false',
    ...subArgs,
  ];
}

function containsShellMetacharacters(value) {
  return typeof value !== 'string' || SHELL_METACHAR_RE.test(value);
}

/**
 * Resolves a Windows npm `.cmd` shim (`"%dp0%\...\cli.js"` or `"%~dp0\...\cli.js"`)
 * into a verified, directory-contained Node.js entrypoint so it executes directly via
 * `process.execPath` with `shell: false` (RT-GATE-10, eliminating BatBadBut injection).
 */
function resolveCmdShim(cmdPath) {
  if (typeof cmdPath !== 'string' || !CMD_BATCH_EXT_RE.test(cmdPath)) {
    return null;
  }
  if (/[\s.]$/.test(cmdPath)) {
    return null;
  }
  try {
    const stat = fs.lstatSync(cmdPath);
    if (!stat.isFile() || stat.size > 16384) return null;

    const content = fs.readFileSync(cmdPath, 'utf8');
    const match = content.match(/"(?:%dp0%|%~dp0)[\\/]([^"\r\n]+\.(?:c?js|mjs))"/i);
    if (!match) return null;

    const relScript = match[1].replace(/\\/g, '/');
    if (relScript.startsWith('/') || relScript.includes('\0') || relScript.split('/').includes('..')) {
      return null;
    }

    const baseDir = fs.realpathSync(path.dirname(cmdPath));
    const candidate = path.resolve(baseDir, relScript);
    const resolvedScript = fs.realpathSync(candidate);

    const relCheck = path.relative(baseDir, resolvedScript);
    if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      return null;
    }
    if (!/\.(?:c?js|mjs)$/i.test(resolvedScript)) {
      return null;
    }
    if (!fs.statSync(resolvedScript).isFile()) {
      return null;
    }

    return {
      command: process.execPath,
      scriptPath: resolvedScript,
    };
  } catch {
    return null;
  }
}

/**
 * Builds a shell-free spawn specification (`shell: false` unconditionally, RT-GATE-10).
 * Rejects NUL/CR/LF in paths/args, rejects trailing dots/spaces and shell metacharacters
 * on `.cmd`/`.bat` shims, and refuses unresolvable `.cmd`/`.bat` shims fail-closed.
 */
function buildSafeSpawnSpec(binPath, args) {
  if (typeof binPath !== 'string' || !binPath || !Array.isArray(args)) {
    return { ok: false, error: 'invalid command arguments' };
  }
  if (CONTROL_CHAR_RE.test(binPath)) {
    return { ok: false, error: 'control characters rejected in executable path' };
  }
  for (const arg of args) {
    if (typeof arg !== 'string' || CONTROL_CHAR_RE.test(arg)) {
      return { ok: false, error: 'control characters rejected in command argument' };
    }
  }

  if (CMD_BATCH_EXT_RE.test(binPath)) {
    if (/[\s.]$/.test(binPath)) {
      return { ok: false, error: 'trailing dot/space rejected on .cmd/.bat path (RT-GATE-10)' };
    }
    if (containsShellMetacharacters(binPath)) {
      return { ok: false, error: 'shell metacharacters rejected in .cmd/.bat path (RT-GATE-10)' };
    }
    for (const arg of args) {
      if (containsShellMetacharacters(arg)) {
        return { ok: false, error: 'shell metacharacters rejected in .cmd/.bat arguments (RT-GATE-10)' };
      }
    }
    const resolved = resolveCmdShim(binPath);
    if (!resolved) {
      return {
        ok: false,
        error: 'refused to execute unresolvable .cmd/.bat shim without verified Node entrypoint (RT-GATE-10)',
      };
    }
    return {
      ok: true,
      command: resolved.command,
      args: [resolved.scriptPath, ...args],
      shell: false,
      resolvedFromShim: true,
    };
  }

  return {
    ok: true,
    command: binPath,
    args: [...args],
    shell: false,
    resolvedFromShim: false,
  };
}

function findBinaryOnPath(binaryName, env = process.env) {
  if (typeof binaryName !== 'string' || !/^[A-Za-z0-9._-]+$/.test(binaryName)) {
    return null;
  }
  if (env && Object.prototype.hasOwnProperty.call(env, 'PATH') && env.PATH === '') {
    return null;
  }
  const isWin = process.platform === 'win32';
  const home = getHomeDir(env);
  const pathSep = isWin ? ';' : ':';
  const rawDirs = ((env && env.PATH) || '').split(pathSep).filter(Boolean);
  const extraDirs = isWin
    ? [
        path.join(home, '.grok', 'bin'),
        path.join(home, 'AppData', 'Roaming', 'npm'),
        path.join(home, 'AppData', 'Local', 'Programs'),
      ]
    : [
        path.join(home, '.grok', 'bin'),
        path.join(home, '.local', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
      ];
  const searchDirs = [...new Set([...rawDirs, ...extraDirs])];

  let exts = [''];
  if (isWin) {
    const rawExts = env && env.PATHEXT ? env.PATHEXT.split(';').filter(Boolean) : ['.exe', '.cmd', '.bat'];
    exts = rawExts.map((e) => e.toLowerCase()).filter((e) => SAFE_WIN_PATHEXT.has(e));
    if (exts.length === 0) exts = ['.exe', '.cmd', '.bat'];
  }

  for (const dir of searchDirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, isWin ? `${binaryName}${ext}` : binaryName);
      try {
        const st = fs.statSync(candidate);
        if (st.isFile()) return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

function runCliSafe(binPath, args, env = process.env, timeoutMs = 25000) {
  const spec = buildSafeSpawnSpec(binPath, args);
  if (!spec.ok) {
    return { ok: false, status: -1, stdout: '', stderr: spec.error };
  }
  const res = spawnSync(spec.command, spec.args, {
    cwd: ROOT,
    env: scrubChildEnv(env),
    encoding: 'utf8',
    timeout: timeoutMs,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    ok: res.status === 0,
    status: res.status ?? -1,
    stdout: String(res.stdout || '').trim(),
    stderr: String(res.stderr || '').trim(),
  };
}

function copyTreeFiltered(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const item of SYNC_ITEMS) {
    const srcPath = path.join(srcDir, item);
    if (!fs.existsSync(srcPath)) continue;
    const destPath = path.join(destDir, item);
    fs.cpSync(srcPath, destPath, { recursive: true, force: true });
  }
}

function getLatestCommitSha(env = process.env) {
  const gitBin = findBinaryOnPath('git', env);
  if (!gitBin) return '';
  const res = runCliSafe(gitBin, hardenedGitArgs(['rev-parse', 'HEAD']), env, 5000);
  return res.ok && /^[0-9a-fA-F]{7,40}$/.test(res.stdout) ? res.stdout.slice(0, 40) : '';
}

// ---------------------------------------------------------------------------
// Hardened Grok TOML Merger (SAFE_PERSONA_ID_RE + comment & multi-line safe)
// ---------------------------------------------------------------------------

function stripTomlCommentOutsideQuotes(line) {
  let inQuote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuote) {
      if (inQuote === '"' && ch === '\\' && i + 1 < line.length) {
        i += 1;
        continue;
      }
      if (ch === inQuote) {
        inQuote = null;
      }
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

function extractTomlStringElements(block) {
  const bracketStart = block.indexOf('[');
  const bracketEnd = block.lastIndexOf(']');
  if (bracketStart === -1 || bracketEnd <= bracketStart) return [];
  const inner = block.slice(bracketStart + 1, bracketEnd);
  const items = [];
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i];
    if (ch === '#') {
      while (i < inner.length && inner[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let val = '';
      let closed = false;
      while (i < inner.length) {
        const c = inner[i];
        if (quote === '"' && c === '\\' && i + 1 < inner.length) {
          val += '\\' + inner[i + 1];
          i += 2;
          continue;
        }
        if (c === quote) {
          closed = true;
          i += 1;
          break;
        }
        val += c;
        i += 1;
      }
      if (closed) items.push(val);
    } else {
      i += 1;
    }
  }
  return items;
}

function countBracketDeltaOutsideQuotes(text) {
  let delta = 0;
  let inQuote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuote) {
      if (inQuote === '"' && ch === '\\' && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === inQuote) inQuote = null;
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === '#') {
      break;
    } else if (ch === '[') {
      delta += 1;
    } else if (ch === ']') {
      delta -= 1;
    }
  }
  return delta;
}

/**
 * Safely merges a validated plugin ID (`SAFE_PERSONA_ID_RE`) into Grok's `[plugins]` section's
 * `enabled = [...]` array. Handles inline `#` comments outside quotes, single-line & multi-line
 * arrays, duplicate `enabled = [...]` entries, and preserves only sibling IDs matching
 * `SAFE_PERSONA_ID_RE`.
 */
function mergeGrokEnabledPluginsToml(tomlContent, pluginId = PLUGIN_ID) {
  const safePluginId = assertSafePersonaId(pluginId, 'pluginId');
  const text = String(tomlContent || '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');

  const hasRealPluginsHeader = lines.some(
    (line) => stripTomlCommentOutsideQuotes(line).trim() === '[plugins]'
  );
  if (!hasRealPluginsHeader) {
    const prefix = text.trimEnd();
    return (prefix ? `${prefix}\n\n` : '') + `[plugins]\nenabled = ["${safePluginId}"]\n`;
  }

  const collected = new Set();
  const collectBlock = (block) => {
    for (const rawItem of extractTomlStringElements(block)) {
      const clean = rawItem.trim();
      if (clean && SAFE_PERSONA_ID_RE.test(clean) && clean.length <= 64) {
        collected.add(clean);
      }
    }
  };

  // Pass 1: collect all valid plugin IDs across single-line & multi-line enabled arrays inside [plugins]
  let scanInPlugins = false;
  let collectingBlock = false;
  let bracketDepth = 0;
  let blockBuf = '';

  for (const line of lines) {
    const code = stripTomlCommentOutsideQuotes(line);
    const trimmed = code.trim();
    if (!collectingBlock && /^\[.+\]$/.test(trimmed)) {
      scanInPlugins = trimmed === '[plugins]';
      continue;
    }
    if (scanInPlugins && !collectingBlock && /^enabled\s*=\s*\[/.test(trimmed)) {
      collectingBlock = true;
      blockBuf = code;
      bracketDepth = countBracketDeltaOutsideQuotes(code);
      if (bracketDepth <= 0) {
        collectBlock(blockBuf);
        collectingBlock = false;
        blockBuf = '';
      }
      continue;
    }
    if (collectingBlock) {
      blockBuf += '\n' + code;
      bracketDepth += countBracketDeltaOutsideQuotes(code);
      if (bracketDepth <= 0) {
        collectBlock(blockBuf);
        collectingBlock = false;
        blockBuf = '';
      }
    }
  }
  if (collectingBlock && blockBuf) {
    collectBlock(blockBuf);
  }

  collected.add(safePluginId);
  const formattedArray = `enabled = [${[...collected].map((p) => `"${p}"`).join(', ')}]`;

  // Pass 2: rewrite [plugins] collapsing single/multi-line/duplicate enabled arrays into one canonical line
  const out = [];
  let inPlugins = false;
  let skippingBlock = false;
  let skipDepth = 0;
  let insertedEnabledLine = false;

  for (const line of lines) {
    const code = stripTomlCommentOutsideQuotes(line);
    const trimmed = code.trim();

    if (skippingBlock) {
      skipDepth += countBracketDeltaOutsideQuotes(code);
      if (skipDepth <= 0) {
        skippingBlock = false;
        skipDepth = 0;
      }
      continue;
    }

    if (/^\[.+\]$/.test(trimmed)) {
      if (inPlugins && !insertedEnabledLine) {
        out.push(formattedArray);
        insertedEnabledLine = true;
      }
      inPlugins = trimmed === '[plugins]';
      out.push(line);
      continue;
    }

    if (inPlugins && /^enabled\s*=\s*\[/.test(trimmed)) {
      if (!insertedEnabledLine) {
        out.push(formattedArray);
        insertedEnabledLine = true;
      }
      const depth = countBracketDeltaOutsideQuotes(code);
      if (depth > 0) {
        skippingBlock = true;
        skipDepth = depth;
      }
      continue;
    }

    out.push(line);
  }

  if (inPlugins && !insertedEnabledLine) {
    out.push(formattedArray);
  }

  return out.join('\n').replace(/\n+$/, '\n');
}

// ---------------------------------------------------------------------------
// Superseded Cache-Version Pruning (Claude Code, OpenAI Codex, Grok CLI)
// ---------------------------------------------------------------------------

/**
 * Prunes superseded cached versions and stale temporary/duplicate directories across:
 *   - Claude Code: `$CLAUDE_CONFIG_DIR/plugins/cache/<id>/<id>/` (keeps `<version>`)
 *   - OpenAI Codex: `$CODEX_HOME/plugins/cache/<id>/<id>/` (keeps `<version>`) + removes `plugin-install-*`
 *   - Grok CLI: `~/.grok/installed-plugins/` (keeps canonical `<id>-*`, removes duplicates & stale registry keys)
 *
 * Also supports direct single-directory pruning: `pruneSupersededVersions(cacheParentDir, keepVersion)`.
 */
function pruneSupersededVersions(arg1 = {}, arg2, arg3) {
  // Direct single-directory form: pruneSupersededVersions(cacheParentDir, keepVersion)
  if (typeof arg1 === 'string' && typeof arg2 === 'string') {
    const looksLikeHome =
      fs.existsSync(path.join(arg1, '.claude')) ||
      fs.existsSync(path.join(arg1, '.codex')) ||
      fs.existsSync(path.join(arg1, '.grok'));
    const directKeep = path.join(arg1, arg2);
    if (!looksLikeHome && fs.existsSync(directKeep)) {
      const keepVersion = assertSafeVersion(arg2, '0.1.0');
      const removed = [];
      try {
        for (const entry of fs.readdirSync(arg1)) {
          if (entry === keepVersion) continue;
          fs.rmSync(path.join(arg1, entry), { recursive: true, force: true });
          removed.push(entry);
        }
      } catch {
        // Best-effort direct prune
      }
      return { removed, claude: [], codex: [], grok: [], totalPruned: removed.length };
    }
  }

  let opts;
  if (typeof arg1 === 'string') {
    opts = { home: arg1, version: arg2, env: arg3 };
  } else {
    opts = arg1 && typeof arg1 === 'object' ? arg1 : {};
  }

  const env = opts.env || process.env;
  const home = opts.home || getHomeDir(env);
  const version = assertSafeVersion(opts.version || readCurrentVersion(), '0.1.0');
  const id = assertSafePersonaId(opts.pluginId || PLUGIN_ID, 'pluginId');
  const preferredGrokFolder = opts.grokCanonicalFolder || null;

  const pruned = { claude: [], codex: [], grok: [], totalPruned: 0 };

  // 1. Claude Code superseded version pruning
  const claudeRoot = (env && env.CLAUDE_CONFIG_DIR) || path.join(home, '.claude');
  const claudeCacheParent = path.join(claudeRoot, 'plugins', 'cache', id, id);
  const claudeActiveDir = path.join(claudeCacheParent, version);
  if (fs.existsSync(claudeActiveDir) && fs.existsSync(claudeCacheParent)) {
    try {
      for (const entry of fs.readdirSync(claudeCacheParent)) {
        if (entry === version) continue;
        fs.rmSync(path.join(claudeCacheParent, entry), { recursive: true, force: true });
        pruned.claude.push(entry);
      }
    } catch {
      // Best-effort Claude cache pruning
    }
  }

  // 2. OpenAI Codex superseded version & `plugin-install-*` temp sibling pruning
  const codexRoot = (env && env.CODEX_HOME) || path.join(home, '.codex');
  const codexPersonaRoot = path.join(codexRoot, 'plugins', 'cache', id);
  const codexCacheParent = path.join(codexPersonaRoot, id);
  const codexActiveDir = path.join(codexCacheParent, version);
  if (fs.existsSync(codexActiveDir) && fs.existsSync(codexCacheParent)) {
    try {
      for (const entry of fs.readdirSync(codexCacheParent)) {
        if (entry === version) continue;
        fs.rmSync(path.join(codexCacheParent, entry), { recursive: true, force: true });
        pruned.codex.push(entry);
      }
    } catch {
      // Best-effort Codex version pruning
    }
  }
  if (fs.existsSync(codexPersonaRoot)) {
    try {
      for (const sibling of fs.readdirSync(codexPersonaRoot)) {
        if (sibling.startsWith('plugin-install-')) {
          fs.rmSync(path.join(codexPersonaRoot, sibling), { recursive: true, force: true });
          pruned.codex.push(sibling);
        }
      }
    } catch {
      // Best-effort Codex temp dir pruning
    }
  }

  // 3. Grok CLI stale duplicate `cloutchaser-*` pruning + stale registry.json key cleanup
  const grokInstalledDir = path.join(home, '.grok', 'installed-plugins');
  if (fs.existsSync(grokInstalledDir)) {
    try {
      const regFile = path.join(grokInstalledDir, 'registry.json');
      let reg = null;
      if (fs.existsSync(regFile)) {
        try {
          reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
        } catch {
          reg = null;
        }
      }

      const matchingDirs = fs
        .readdirSync(grokInstalledDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && (d.name === id || d.name.startsWith(`${id}-`)))
        .map((d) => {
          const full = path.join(grokInstalledDir, d.name);
          let mtimeMs = 0;
          let hasActiveVersion = false;
          try {
            mtimeMs = fs.statSync(full).mtimeMs;
          } catch {
            // ignore
          }
          try {
            const pkg = JSON.parse(fs.readFileSync(path.join(full, 'package.json'), 'utf8'));
            hasActiveVersion = pkg && pkg.version === version;
          } catch {
            // ignore
          }
          const isStaleNamed = /(?:^|[-_])(stale|old|tmp|bak|backup)(?:$|[-_])/i.test(d.name);
          const isPreferred = Boolean(preferredGrokFolder && d.name === preferredGrokFolder);
          const isRegistered = Boolean(
            reg && reg.repos && Object.prototype.hasOwnProperty.call(reg.repos, d.name)
          );
          const isLocalFallback = d.name === `${id}-local`;
          return {
            name: d.name,
            full,
            mtimeMs,
            hasActiveVersion,
            isStaleNamed,
            isPreferred,
            isRegistered,
            isLocalFallback,
          };
        })
        .sort((a, b) => {
          if (a.isPreferred !== b.isPreferred) return a.isPreferred ? -1 : 1;
          if (a.isStaleNamed !== b.isStaleNamed) return a.isStaleNamed ? 1 : -1;
          if (a.hasActiveVersion !== b.hasActiveVersion) return a.hasActiveVersion ? -1 : 1;
          if (a.isRegistered !== b.isRegistered) return a.isRegistered ? -1 : 1;
          if (a.isLocalFallback !== b.isLocalFallback) return a.isLocalFallback ? -1 : 1;
          return b.mtimeMs - a.mtimeMs;
        });

      const canonical = matchingDirs[0] || null;
      const canonicalName = canonical ? canonical.name : null;

      for (const stale of matchingDirs.slice(1)) {
        try {
          fs.rmSync(stale.full, { recursive: true, force: true });
          pruned.grok.push(stale.name);
        } catch {
          // ignore
        }
      }

      if (reg && reg.repos && typeof reg.repos === 'object') {
        let regDirty = false;
        for (const regKey of Object.keys(reg.repos)) {
          const matchesId = regKey === id || regKey.startsWith(`${id}-`);
          if (!matchesId) continue;
          const existsOnDisk = fs.existsSync(path.join(grokInstalledDir, regKey));
          if ((canonicalName && regKey !== canonicalName) || !existsOnDisk) {
            delete reg.repos[regKey];
            regDirty = true;
            if (!pruned.grok.includes(regKey)) {
              pruned.grok.push(`registry:${regKey}`);
            }
          }
        }
        if (regDirty) {
          fs.writeFileSync(regFile, JSON.stringify(reg, null, 2) + '\n', 'utf8');
        }
      }
    } catch {
      // Best-effort Grok pruning
    }
  }

  pruned.totalPruned = pruned.claude.length + pruned.codex.length + pruned.grok.length;
  return pruned;
}

// ---------------------------------------------------------------------------
// Per-Harness Sync Drivers (All 8 Compatible AI Coding Harnesses)
// ---------------------------------------------------------------------------

function syncClaudeCode(binPath, home, version, commitSha, opts) {
  const claudeRoot = (opts.env && opts.env.CLAUDE_CONFIG_DIR) || path.join(home, '.claude');
  const pluginsRoot = path.join(claudeRoot, 'plugins');
  const hasDir = fs.existsSync(claudeRoot);
  if (!binPath && !hasDir) {
    return { harness: 'Claude Code', detected: false, action: 'skipped (not installed)' };
  }
  if (opts.dryRun) {
    return {
      harness: 'Claude Code',
      detected: true,
      binary: binPath || claudeRoot,
      action: `would update to v${version} and prune superseded cache versions`,
    };
  }

  const actions = [];
  if (binPath) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    runCliSafe(binPath, ['plugin', 'marketplace', 'update', PLUGIN_ID], opts.env);
    const up = runCliSafe(binPath, ['plugin', 'update', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    if (!up.ok) {
      runCliSafe(binPath, ['plugin', 'install', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    }
    actions.push('CLI updated');
  }

  if (fs.existsSync(claudeRoot)) {
    fs.mkdirSync(pluginsRoot, { recursive: true });
    const nowIso = new Date().toISOString();
    const mpDir = path.join(pluginsRoot, 'marketplaces', PLUGIN_ID);
    copyTreeFiltered(ROOT, mpDir);

    const cacheParent = path.join(pluginsRoot, 'cache', PLUGIN_ID, PLUGIN_ID);
    const targetCacheDir = path.join(cacheParent, version);
    copyTreeFiltered(ROOT, targetCacheDir);
    const pruned = pruneSupersededVersions({ home, version, env: opts.env, pluginId: PLUGIN_ID });

    const knownMpFile = path.join(pluginsRoot, 'known_marketplaces.json');
    try {
      const known = fs.existsSync(knownMpFile)
        ? JSON.parse(fs.readFileSync(knownMpFile, 'utf8'))
        : {};
      known[PLUGIN_ID] = {
        source: { source: 'github', repo: REPO_SLUG },
        installLocation: mpDir,
        lastUpdated: nowIso,
      };
      fs.writeFileSync(knownMpFile, JSON.stringify(known, null, 2) + '\n', 'utf8');
    } catch {
      // Best-effort known_marketplaces.json sync
    }

    const installedFile = path.join(pluginsRoot, 'installed_plugins.json');
    try {
      const data = fs.existsSync(installedFile)
        ? JSON.parse(fs.readFileSync(installedFile, 'utf8'))
        : { version: 2, plugins: {} };
      data.plugins = data.plugins || {};
      const key = `${PLUGIN_ID}@${PLUGIN_ID}`;
      const prevEntry = Array.isArray(data.plugins[key]) && data.plugins[key][0];
      data.plugins[key] = [
        {
          scope: (prevEntry && prevEntry.scope) || 'user',
          installPath: targetCacheDir,
          version,
          installedAt: (prevEntry && prevEntry.installedAt) || nowIso,
          lastUpdated: nowIso,
          ...(commitSha ? { gitCommitSha: commitSha } : {}),
        },
      ];
      fs.writeFileSync(installedFile, JSON.stringify(data, null, 2) + '\n', 'utf8');
    } catch {
      // Best-effort installed_plugins.json sync
    }

    const settingsFile = path.join(claudeRoot, 'settings.json');
    try {
      const s = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')) : {};
      s.enabledPlugins = s.enabledPlugins || {};
      s.enabledPlugins[`${PLUGIN_ID}@${PLUGIN_ID}`] = true;
      s.extraKnownMarketplaces = s.extraKnownMarketplaces || {};
      s.extraKnownMarketplaces[PLUGIN_ID] = {
        source: { source: 'github', repo: REPO_SLUG },
      };
      fs.writeFileSync(settingsFile, JSON.stringify(s, null, 2) + '\n', 'utf8');
    } catch {
      // Best-effort settings.json sync
    }

    actions.push(
      `cache & marketplace synced -> v${version}${pruned.claude.length > 0 ? ` (pruned ${pruned.claude.length} old)` : ''}`
    );
  }

  return {
    harness: 'Claude Code',
    detected: true,
    binary: binPath || claudeRoot,
    action: actions.join(' · '),
  };
}

function syncCodex(binPath, home, version, opts) {
  migrateCodexConfig({ home, env: opts.env, binary: binPath, dryRun: opts.dryRun });
  const codexRoot = (opts.env && opts.env.CODEX_HOME) || path.join(home, '.codex');
  const hasDir = fs.existsSync(codexRoot);
  if (!binPath && !hasDir) {
    return { harness: 'OpenAI Codex', detected: false, action: 'skipped (not installed)' };
  }
  if (opts.dryRun) {
    return {
      harness: 'OpenAI Codex',
      detected: true,
      binary: binPath || codexRoot,
      action: `would update to v${version} and prune superseded caches`,
    };
  }

  const actions = [];
  if (binPath) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    runCliSafe(binPath, ['plugin', 'add', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    actions.push('CLI updated');
  }

  if (fs.existsSync(codexRoot)) {
    const cacheParent = path.join(codexRoot, 'plugins', 'cache', PLUGIN_ID, PLUGIN_ID);
    const targetCacheDir = path.join(cacheParent, version);
    copyTreeFiltered(ROOT, targetCacheDir);
    const pruned = pruneSupersededVersions({ home, version, env: opts.env, pluginId: PLUGIN_ID });

    const configToml = path.join(codexRoot, 'config.toml');
    try {
      let toml = fs.existsSync(configToml) ? fs.readFileSync(configToml, 'utf8') : '';
      let changed = false;
      if (!toml.includes(`[marketplaces.${PLUGIN_ID}]`)) {
        toml =
          (toml.trimEnd() ? `${toml.trimEnd()}\n\n` : '') +
          `[marketplaces.${PLUGIN_ID}]\nsource_type = "git"\nsource = "${REPO_GIT_URL}"\n`;
        changed = true;
      }
      if (!toml.includes(`[plugins."${PLUGIN_ID}@${PLUGIN_ID}"]`)) {
        toml =
          (toml.trimEnd() ? `${toml.trimEnd()}\n\n` : '') +
          `[plugins."${PLUGIN_ID}@${PLUGIN_ID}"]\nenabled = true\n`;
        changed = true;
      } else {
        const updated = toml.replace(
          /(\[plugins\."cloutchaser@cloutchaser"\]\s*\n\s*enabled\s*=\s*)false/g,
          '$1true'
        );
        if (updated !== toml) {
          toml = updated;
          changed = true;
        }
      }
      if (changed) fs.writeFileSync(configToml, toml, 'utf8');
    } catch {
      // Best-effort Codex config.toml sync
    }

    actions.push(
      `cache & config synced -> v${version}${pruned.codex.length > 0 ? ` (pruned ${pruned.codex.length} stale)` : ''}`
    );
  }

  return {
    harness: 'OpenAI Codex',
    detected: true,
    binary: binPath || codexRoot,
    action: actions.join(' · ') || `updated to v${version}`,
  };
}

function syncGrok(binPath, home, version, commitSha, opts) {
  const grokRoot = path.join(home, '.grok');
  const hasDir = fs.existsSync(grokRoot);
  if (!binPath && !hasDir) {
    return { harness: 'Grok CLI', detected: false, action: 'skipped (not installed)' };
  }
  if (opts.dryRun) {
    return {
      harness: 'Grok CLI',
      detected: true,
      binary: binPath || grokRoot,
      action: `would update to v${version} and prune duplicate installs`,
    };
  }

  const actions = [];
  if (binPath) {
    runCliSafe(binPath, ['plugin', 'install', REPO_SLUG, '--trust'], opts.env);
    actions.push('CLI updated');
  }

  if (fs.existsSync(grokRoot)) {
    const nowIso = new Date().toISOString();
    const installedDir = path.join(grokRoot, 'installed-plugins');
    fs.mkdirSync(installedDir, { recursive: true });
    const entries = fs
      .readdirSync(installedDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && (d.name === PLUGIN_ID || d.name.startsWith(`${PLUGIN_ID}-`)))
      .map((d) => d.name)
      .filter((name) => !/(?:^|[-_])(stale|old|tmp|bak|backup)(?:$|[-_])/i.test(name));
    const targetFolder = entries.find((n) => n !== `${PLUGIN_ID}-local`) || entries[0] || `${PLUGIN_ID}-local`;
    const targetPath = path.join(installedDir, targetFolder);
    copyTreeFiltered(ROOT, targetPath);

    const regFile = path.join(installedDir, 'registry.json');
    try {
      const reg = fs.existsSync(regFile)
        ? JSON.parse(fs.readFileSync(regFile, 'utf8'))
        : { version: 1, repos: {} };
      reg.version = reg.version || 1;
      reg.repos = reg.repos || {};
      const existing = reg.repos[targetFolder];
      reg.repos[targetFolder] = {
        kind: {
          type: 'Git',
          url: REPO_URL,
          commit: commitSha || (existing && existing.kind && existing.kind.commit) || 'HEAD',
        },
        installed_at: (existing && existing.installed_at) || nowIso,
        updated_at: nowIso,
        path: targetPath,
        plugins: { [PLUGIN_ID]: {} },
      };
      fs.writeFileSync(regFile, JSON.stringify(reg, null, 2) + '\n', 'utf8');
    } catch {
      // Best-effort registry.json update
    }

    const pruned = pruneSupersededVersions({
      home,
      version,
      env: opts.env,
      pluginId: PLUGIN_ID,
      grokCanonicalFolder: targetFolder,
    });
    actions.push(
      `synced ${targetFolder} -> v${version}${pruned.grok.length > 0 ? ` (pruned ${pruned.grok.length} stale)` : ''}`
    );

    const cfgFile = path.join(grokRoot, 'config.toml');
    try {
      const raw = fs.existsSync(cfgFile) ? fs.readFileSync(cfgFile, 'utf8') : '';
      const merged = mergeGrokEnabledPluginsToml(raw, PLUGIN_ID);
      if (merged !== raw) {
        fs.writeFileSync(cfgFile, merged, 'utf8');
        actions.push('enabled in config.toml');
      }
    } catch {
      // Best-effort Grok config.toml merge
    }
  }

  return {
    harness: 'Grok CLI',
    detected: true,
    binary: binPath || grokRoot,
    action: actions.join(' · ') || `updated to v${version}`,
  };
}

function syncAntigravity(binPath, home, version, opts = {}) {
  const agyPluginsRoot = path.join(home, '.gemini', 'config', 'plugins');
  const agyPluginDir = path.join(agyPluginsRoot, PLUGIN_ID);
  const hasDir = fs.existsSync(agyPluginsRoot);
  const antigravityMode = resolveAntigravityMode(opts, opts && opts.env);
  if (!binPath && !hasDir) {
    return { harness: 'Antigravity CLI', detected: false, action: 'skipped (not installed)' };
  }
  if (opts.dryRun) {
    return {
      harness: 'Antigravity CLI',
      detected: true,
      binary: binPath || agyPluginDir,
      antigravityMode,
      action: `would update to v${version} (mode=${antigravityMode})`,
    };
  }

  if (binPath) {
    runCliSafe(binPath, ['plugin', 'install', REPO_URL], opts.env);
  }
  const syncedPlugin = hasDir || fs.existsSync(agyPluginDir);
  if (syncedPlugin) {
    assertNotSymlinkIfExists(agyPluginsRoot, 'Antigravity plugins directory');
    assertNotSymlinkIfExists(agyPluginDir, 'Antigravity plugin directory');
    copyTreeFiltered(ROOT, agyPluginDir);
    applyAntigravityPluginMode(agyPluginDir, antigravityMode);
    syncAntigravityGlobalRule(home, antigravityMode);
  }
  return {
    harness: 'Antigravity CLI',
    detected: true,
    binary: binPath || agyPluginDir,
    antigravityMode,
    action: `synced ~/.gemini/config/plugins/${PLUGIN_ID} -> v${version} (mode=${antigravityMode})`,
  };
}

function syncGeminiCli(binPath, home, version, opts) {
  const geminiRoot = path.join(home, '.gemini');
  const geminiExtRoot = path.join(geminiRoot, 'extensions');
  const hasDir = fs.existsSync(geminiExtRoot);
  if (!binPath && !hasDir) {
    return { harness: 'Gemini CLI', detected: false, action: 'skipped (not installed)' };
  }
  if (opts.dryRun) {
    return {
      harness: 'Gemini CLI',
      detected: true,
      binary: binPath || geminiExtRoot,
      action: `would update to v${version}`,
    };
  }

  const extDir = path.join(geminiExtRoot, PLUGIN_ID);
  if (fs.existsSync(geminiRoot)) {
    copyTreeFiltered(ROOT, extDir);
  }
  return {
    harness: 'Gemini CLI',
    detected: true,
    binary: binPath || extDir,
    action: `synced ~/.gemini/extensions/${PLUGIN_ID} -> v${version}`,
  };
}

function syncCopilotCli(binPath, home, version, opts) {
  const copilotRoot = path.join(home, '.copilot');
  const copilotPluginsRoot = path.join(copilotRoot, 'plugins');
  const hasDir = fs.existsSync(copilotRoot) || fs.existsSync(copilotPluginsRoot);
  if (!binPath && !hasDir) {
    return { harness: 'GitHub Copilot CLI', detected: false, action: 'skipped (not installed)' };
  }
  if (opts.dryRun) {
    return {
      harness: 'GitHub Copilot CLI',
      detected: true,
      binary: binPath || copilotPluginsRoot,
      action: `would update to v${version}`,
    };
  }

  const actions = [];
  if (binPath) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    const up = runCliSafe(binPath, ['plugin', 'update', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    if (!up.ok) {
      runCliSafe(binPath, ['plugin', 'install', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    }
    actions.push('CLI updated');
  }
  if (hasDir) {
    copyTreeFiltered(ROOT, path.join(copilotPluginsRoot, PLUGIN_ID));
    actions.push(`synced ~/.copilot/plugins/${PLUGIN_ID}`);
  }
  return {
    harness: 'GitHub Copilot CLI',
    detected: true,
    binary: binPath || copilotPluginsRoot,
    action: `${actions.join(' · ') || 'updated'} -> v${version}`,
  };
}

function syncPiAndOpenCode(bins, home, version, opts) {
  const results = [];
  const piBin = bins.pi || bins.omp;
  const piDir = path.join(home, '.pi', 'agent', 'extensions');
  if (piBin || fs.existsSync(piDir)) {
    if (opts.dryRun) {
      results.push({
        harness: 'Pi / Oh My Pi',
        detected: true,
        binary: piBin || piDir,
        action: `would sync pi-extension -> v${version}`,
      });
    } else {
      if (piBin) runCliSafe(piBin, ['install', ROOT], opts.env);
      if (fs.existsSync(piDir)) {
        copyTreeFiltered(ROOT, path.join(piDir, PLUGIN_ID));
      }
      results.push({
        harness: 'Pi / Oh My Pi',
        detected: true,
        binary: piBin || piDir,
        action: `synced pi-extension -> v${version}`,
      });
    }
  } else {
    results.push({ harness: 'Pi / Oh My Pi', detected: false, action: 'skipped (not installed)' });
  }

  const ocBin = bins.opencode || bins.kilo;
  const ocRoot =
    opts.env && opts.env.XDG_CONFIG_HOME
      ? path.join(opts.env.XDG_CONFIG_HOME, 'opencode')
      : path.join(home, '.config', 'opencode');
  const ocDir = path.join(ocRoot, 'plugins');
  if (ocBin || fs.existsSync(ocRoot)) {
    if (opts.dryRun) {
      results.push({
        harness: 'OpenCode / Kilo Code',
        detected: true,
        binary: ocBin || ocDir,
        action: `would sync ${PLUGIN_ID}.mjs -> v${version}`,
      });
    } else {
      fs.mkdirSync(ocDir, { recursive: true });
      fs.copyFileSync(
        path.join(ROOT, '.opencode', 'plugins', `${PLUGIN_ID}.mjs`),
        path.join(ocDir, `${PLUGIN_ID}.mjs`)
      );
      results.push({
        harness: 'OpenCode / Kilo Code',
        detected: true,
        binary: ocBin || ocDir,
        action: `synced ${PLUGIN_ID}.mjs -> v${version}`,
      });
    }
  } else {
    results.push({
      harness: 'OpenCode / Kilo Code',
      detected: false,
      action: 'skipped (not installed)',
    });
  }

  return results;
}

// ---------------------------------------------------------------------------
// Canon §4.5 Atomic Drop-In Presence Registry ($CREW_CONFIG_DIR/registry/)
// ---------------------------------------------------------------------------

function assertNotSymlinkIfExists(targetPath, label) {
  try {
    const st = fs.lstatSync(targetPath);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing to operate on symlinked ${label}: ${targetPath}`);
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }
}

function readAndValidateOwnPersonaManifest(manifestPath = path.join(ROOT, PERSONA_MANIFEST_FILE)) {
  const st = fs.lstatSync(manifestPath);
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing symlinked persona manifest: ${manifestPath}`);
  }
  if (!st.isFile()) {
    throw new Error(`Persona manifest is not a regular file: ${manifestPath}`);
  }
  if (st.size > MAX_DESCRIPTOR_BYTES) {
    throw new Error(`Persona manifest exceeds ${MAX_DESCRIPTOR_BYTES} bytes: ${st.size}`);
  }

  const rawText = fs.readFileSync(manifestPath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Invalid JSON in ${PERSONA_MANIFEST_FILE}: ${err.message}`);
  }

  const validation = validatePersonaDescriptor(parsed, rawText, { strictManifest: true });
  if (!validation.ok) {
    throw new Error(`Invalid ${PERSONA_MANIFEST_FILE}: ${validation.reason}`);
  }
  if (parsed.id !== PLUGIN_ID) {
    throw new Error(`Expected ${PERSONA_MANIFEST_FILE} id="${PLUGIN_ID}", got "${parsed.id}"`);
  }
  if (!SAFE_VERSION_RE.test(parsed.version)) {
    throw new Error(`Invalid version in ${PERSONA_MANIFEST_FILE}: ${JSON.stringify(parsed.version)}`);
  }

  return parsed;
}

function registerPersonaPresence(options = {}) {
  const env = options.env || process.env;
  const dryRun = Boolean(options.dryRun);
  const manifest = readAndValidateOwnPersonaManifest(options.manifestPath);
  const crewConfigDir = resolveCrewConfigDir(env);
  const registryDir = path.join(crewConfigDir, 'registry');
  const personasDir = path.join(registryDir, 'personas');
  const descriptorPath = path.join(personasDir, `${manifest.id}.json`);
  const presencePath = path.join(registryDir, 'presence.jsonl');

  if (dryRun) {
    return {
      id: manifest.id,
      handle: manifest.handle,
      version: manifest.version,
      pipelinePriority: manifest.pipelinePriority,
      storeFile: manifest.storeFile,
      crewConfigDir,
      descriptorPath,
      presencePath,
      dryRun: true,
      registered: false,
      action: `would register ${descriptorPath} and append presence event to ${presencePath}`,
    };
  }

  assertNotSymlinkIfExists(registryDir, 'registry directory');
  assertNotSymlinkIfExists(personasDir, 'personas directory');
  assertNotSymlinkIfExists(descriptorPath, 'persona descriptor');
  assertNotSymlinkIfExists(presencePath, 'presence log');

  fs.mkdirSync(personasDir, { recursive: true, mode: 0o700 });

  const descriptorJson = JSON.stringify(manifest, null, 2) + '\n';
  const descriptorBytes = Buffer.byteLength(descriptorJson, 'utf8');
  if (descriptorBytes > MAX_DESCRIPTOR_BYTES) {
    throw new Error(`Serialized persona descriptor exceeds ${MAX_DESCRIPTOR_BYTES} bytes (${descriptorBytes})`);
  }

  const tmpPath = path.join(
    personasDir,
    `.${manifest.id}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`
  );
  try {
    fs.writeFileSync(tmpPath, descriptorJson, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, descriptorPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure
    }
    throw err;
  }

  const presenceEvent = {
    tsIso: new Date().toISOString(),
    event: 'installed',
    id: manifest.id,
    handle: manifest.handle,
    version: manifest.version,
    pipelinePriority: manifest.pipelinePriority,
    storeFile: manifest.storeFile,
  };
  const presenceLine = JSON.stringify(presenceEvent).replace(/[\r\n]/g, '') + '\n';
  const presenceBytes = Buffer.byteLength(presenceLine, 'utf8');
  if (presenceBytes >= MAX_PRESENCE_LINE_BYTES || presenceLine.includes('\r')) {
    throw new Error(`Presence JSONL line violates <${MAX_PRESENCE_LINE_BYTES}B LF-only invariant (${presenceBytes} bytes)`);
  }
  fs.appendFileSync(presencePath, presenceLine, { encoding: 'utf8', mode: 0o600 });

  return {
    id: manifest.id,
    handle: manifest.handle,
    version: manifest.version,
    pipelinePriority: manifest.pipelinePriority,
    storeFile: manifest.storeFile,
    crewConfigDir,
    descriptorPath,
    presencePath,
    dryRun: false,
    registered: true,
    presenceEvent,
    action: `registered ${descriptorPath} and appended installed event to ${presencePath}`,
  };
}

function parseCliArgs(argv = []) {
  const opts = {
    dryRun: false,
    json: false,
    noPull: false,
    help: false,
    sloptimizeMode: undefined,
    graphNavigationMode: undefined,
    antigravityMode: undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--no-pull') opts.noPull = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--sloptimize') opts.sloptimizeMode = 'enabled';
    else if (arg === '--no-sloptimize') opts.sloptimizeMode = 'disabled';
    else if (arg.startsWith('--sloptimize=')) {
      opts.sloptimizeMode = parseToolingFlagValue(arg.slice('--sloptimize='.length), '--sloptimize');
    } else if (arg === '--graph-nav') opts.graphNavigationMode = 'enabled';
    else if (arg === '--no-graph-nav') opts.graphNavigationMode = 'disabled';
    else if (arg.startsWith('--graph-nav=')) {
      opts.graphNavigationMode = parseToolingFlagValue(arg.slice('--graph-nav='.length), '--graph-nav');
    } else if (arg === '--antigravity-skills') opts.antigravityMode = 'skills';
    else if (arg === '--antigravity-agents') opts.antigravityMode = 'agents';
    else if (arg === '--antigravity-mode') {
      throw new Error('Invalid --antigravity-mode: expected skills or agents');
    } else if (arg.startsWith('--antigravity-mode=')) {
      opts.antigravityMode = normalizeAntigravityMode(
        arg.slice('--antigravity-mode='.length),
        '--antigravity-mode',
        { requireValue: true }
      );
    } else {
      throw new Error(`Unknown installer option: ${arg.slice(0, 80)}`);
    }
  }

  return opts;
}

function formatCliHelp() {
  return [
    'Usage: node scripts/install-all.js [options]',
    '',
    'Options:',
    '  --dry-run                             Preview sync without modifying files',
    '  --json                                Print machine-readable JSON report',
    '  --no-pull                             Skip git pull before syncing harnesses',
    '  --sloptimize[=auto|enabled|disabled]  Configure SlopTimize (`st`) mode (default: CREW_SLOPTIMIZE_MODE or auto)',
    '  --no-sloptimize                       Disable SlopTimize (`st`) prefixing and prompt lazy-load',
    '  --graph-nav[=auto|enabled|disabled]   Configure RustyGraphify graph-nav mode (default: CREW_GRAPH_NAVIGATION_MODE or auto)',
    '  --no-graph-nav                        Disable graph-navigation lazy-load',
    '  --antigravity-mode=<skills|agents>    Configure Antigravity plugin mode (default: CREW_ANTIGRAVITY_MODE or skills)',
    '  --antigravity-skills                  Use Antigravity 1x skills mode (alias for --antigravity-mode=skills)',
    '  --antigravity-agents                  Use Antigravity 4x custom agents mode (alias for --antigravity-mode=agents)',
    '  -h, --help                            Show this help message',
  ].join('\n');
}

function syncAllHarnesses(options = {}) {
  const env = options.env || process.env;
  const dryRun = Boolean(options.dryRun);
  const autoPull = options.autoPull !== false && !dryRun;
  const home = getHomeDir(env);

  const antigravityMode = resolveAntigravityMode(options, env);

  const tooling = resolveInstallerToolingOptions({
    env,
    sloptimizeMode: options.sloptimizeMode,
    graphNavigationMode: options.graphNavigationMode,
    sloptimizePromptPath: options.sloptimizePromptPath,
    graphNavigationPromptPath: options.graphNavigationPromptPath,
  });

  const gitBin = findBinaryOnPath('git', env);
  if (autoPull && gitBin && fs.existsSync(path.join(ROOT, '.git'))) {
    const statusRes = runCliSafe(gitBin, hardenedGitArgs(['status', '--porcelain']), env, 5000);
    if (statusRes.ok && statusRes.stdout === '') {
      runCliSafe(gitBin, hardenedGitArgs(['pull', '--ff-only', 'origin', 'main', '--tags']), env, 15000);
    }
  }

  const version = readCurrentVersion();
  const commitSha = getLatestCommitSha(env);

  const bins = {
    claude: findBinaryOnPath('claude', env),
    codex: findBinaryOnPath('codex', env),
    copilot: findBinaryOnPath('copilot', env),
    grok: findBinaryOnPath('grok', env),
    agy: findBinaryOnPath('agy', env),
    gemini: findBinaryOnPath('gemini', env),
    pi: findBinaryOnPath('pi', env),
    omp: findBinaryOnPath('omp', env),
    opencode: findBinaryOnPath('opencode', env),
    kilo: findBinaryOnPath('kilo', env),
  };

  const opts = { env, dryRun, antigravityMode };
  const results = [
    syncClaudeCode(bins.claude, home, version, commitSha, opts),
    syncCodex(bins.codex, home, version, opts),
    syncGrok(bins.grok, home, version, commitSha, opts),
    syncAntigravity(bins.agy, home, version, opts),
    syncGeminiCli(bins.gemini, home, version, opts),
    syncCopilotCli(bins.copilot, home, version, opts),
    ...syncPiAndOpenCode(bins, home, version, opts),
    syncCursorHarness({ rootDir: ROOT, pluginId: 'cloutchaser', version, env, home, dryRun, syncItems: SYNC_ITEMS }),
  ];

  const registry = registerPersonaPresence({ env, dryRun });
  const toolingConfig = writePersistedToolingConfig(tooling, { env, dryRun });

  return {
    version,
    platform: `${process.platform} (${os.arch()})`,
    dryRun,
    antigravityMode,
    results,
    registry,
    tooling,
    toolingConfig,
  };
}

function formatSyncReport(report) {
  const lines = [
    `CloutChaser Multi-Harness Installer & Updater (v${report.version} · ${report.platform}${report.dryRun ? ' · DRY RUN' : ''})`,
    '─'.repeat(86),
  ];
  for (const r of report.results) {
    const icon = r.detected ? '✓' : '○';
    const name = r.harness.padEnd(20, ' ');
    lines.push(`  ${icon} ${name} : ${r.action}`);
  }
  lines.push('─'.repeat(86));
  const updatedCount = report.results.filter((r) => r.detected).length;
  lines.push(`  Harnesses updated : ${updatedCount} / ${report.results.length} compatible agent harnesses detected`);
  if (report.antigravityMode) {
    lines.push(`  Antigravity mode  : ${report.antigravityMode}`);
  }
  if (report.registry && report.registry.action) {
    lines.push(`  Presence registry : ${report.registry.action}`);
  }
  if (report.toolingConfig && report.toolingConfig.action) {
    lines.push(`  Tooling policy    : ${report.toolingConfig.action}`);
  }
  return lines.join('\n');
}

if (require.main === module) {
  let cli;
  try {
    cli = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }
  if (cli.help) {
    process.stdout.write(formatCliHelp() + '\n');
    process.exit(0);
  }

  let report;
  try {
    report = syncAllHarnesses({
      dryRun: cli.dryRun,
      autoPull: !cli.noPull,
      sloptimizeMode: cli.sloptimizeMode,
      graphNavigationMode: cli.graphNavigationMode,
      antigravityMode: cli.antigravityMode,
    });
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }

  if (cli.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    process.stdout.write(formatSyncReport(report) + '\n');
  }
}

module.exports = {
  syncCursorHarness,
  mergeCursorHooksJson,
  REPO_SLUG,
  REPO_URL,
  REPO_GIT_URL,
  SYNC_ITEMS,
  SAFE_PERSONA_ID_RE,
  findBinaryOnPath,
  resolveCmdShim,
  buildSafeSpawnSpec,
  scrubChildEnv,
  mergeGrokEnabledPluginsToml,
  pruneSupersededVersions,
  readAndValidateOwnPersonaManifest,
  registerPersonaPresence,
  parseCliArgs,
  formatCliHelp,
  normalizeToolingMode,
  resolveInstallerToolingOptions,
  normalizeAntigravityMode,
  resolveAntigravityMode,
  applyAntigravityPluginMode,
  syncAntigravityGlobalRule,
  syncAllHarnesses,
  formatSyncReport,
};
