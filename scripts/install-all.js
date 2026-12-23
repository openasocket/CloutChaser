#!/usr/bin/env node
'use strict';

// Cross-platform (Windows, macOS, Linux) hardened, hermetic auto-discovery installer & updater
// for CloutChaser (Viral Vic — Victoria <-> Victor).
//
// Discovers and updates all 9 compatible AI coding agent harnesses with multi-plugin Crew
// coexistence safety, zero shell interpolation (`shell: false` always, RT-GATE-10 `.cmd` shim
// resolution), strict state-machine TOML merging, symlink-safe staged copies, bounded O_NOFOLLOW
// reads, atomic writes, per-harness error isolation, and superseded cache-version pruning:
//   1. Claude Code (`claude`)
//   2. OpenAI Codex (`codex`)
//   3. Grok CLI (`grok`)
//   4. Antigravity CLI (`agy`)
//   5. Gemini CLI (`gemini`)
//   6. GitHub Copilot CLI (`copilot`)
//   7. Pi / Oh My Pi (`pi` / `omp`)
//   8. OpenCode / Kilo Code (`opencode` / `kilo`)
//   9. Cursor (`cursor` / `cursor-agent`)

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  isPlainObject,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readRegularFileBounded,
  writeAtomicNoFollow,
  appendFileNoFollow,
  copyTreeSafe,
  getHomeDir,
  resolveCrewConfigDir,
} = require('../lib/fs-safe');
const { migrateCodexConfig } = require('./codex-config');
const { syncCursorHarness, mergeCursorHooksJson } = require('./cursor-sync');
const {
  normalizeAntigravityMode,
  resolveAntigravityMode,
  applyAntigravityPluginMode,
  syncAntigravityGlobalRule,
} = require('./antigravity-mode');
const {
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
const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_SHIM_BYTES = 16384;
const MAX_PRESENCE_LINE_BYTES = 4096;
const CLAUDE_DEFAULT_IMPORT_LINE = '@~/.claude/CLAUDE.md';
const CLAUDE_BRIDGE_START = '<!-- crew-claude-bridge:start -->';
const CLAUDE_BRIDGE_END = '<!-- crew-claude-bridge:end -->';
const LEGACY_GRAPH_NAV_START = '<!-- crew-graph-nav:start -->';
const LEGACY_GRAPH_NAV_END = '<!-- crew-graph-nav:end -->';
const REPO_SLUG = 'openasocket/CloutChaser';
const REPO_URL = 'https://github.com/openasocket/CloutChaser';
const REPO_GIT_URL = 'https://github.com/openasocket/CloutChaser.git';

const SUPPORTED_HARNESS_IDS = Object.freeze([
  'claude',
  'codex',
  'copilot',
  'grok',
  'antigravity',
  'gemini',
  'pi',
  'opencode',
  'cursor',
]);

const SUPPORTED_HARNESS_SET = new Set(SUPPORTED_HARNESS_IDS);

const HARNESS_DISPLAY_LABELS = Object.freeze({
  claude: 'Claude Code',
  codex: 'OpenAI Codex',
  copilot: 'GitHub Copilot CLI',
  grok: 'Grok CLI',
  antigravity: 'Antigravity CLI',
  gemini: 'Gemini CLI',
  pi: 'Pi / Oh My Pi',
  opencode: 'OpenCode / Kilo Code',
  cursor: 'Cursor',
});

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
  '.crew/sparks.example.yaml',
  '.github/copilot-instructions.md',
  '.github/plugin',
  '.grok-plugin',
  '.opencode',
  'pi-extension',
  'agents',
  'skills',
  'hooks',
  'engine',
  'lib',
  'scripts/auto-update.js',
  'scripts/install-tools.js',
  'assets',
  'favicon.ico',
];

const SAFE_PERSONA_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const SAFE_GROK_SIBLING_ID_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/;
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

function assertSafeVersion(value, fallback = '0.2.5') {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || !SAFE_VERSION_RE.test(raw) || raw.includes('..') || raw.includes('/') || raw.includes('\\')) {
    return fallback;
  }
  return raw;
}

function readJsonObjectFile(filePath, label, fallbackObj = null) {
  assertNoAncestorSymlinks(filePath, label);
  const st = assertNotSymlinkIfExists(filePath, label, 'file');
  if (!st) {
    return fallbackObj;
  }
  const raw = readRegularFileBounded(filePath, MAX_CONFIG_BYTES, label);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${label}: ${err.message}`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`Invalid ${label}: expected JSON object`);
  }
  return parsed;
}

function readCurrentVersion() {
  try {
    const pkg = readJsonObjectFile(path.join(ROOT, 'package.json'), 'package.json');
    return assertSafeVersion(pkg && pkg.version, '0.2.5');
  } catch {
    return '0.2.5';
  }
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
    const content = readRegularFileBounded(cmdPath, MAX_SHIM_BYTES, '.cmd shim');
    const match = content.match(/"(?:%dp0%|%~dp0)[\\/]([^"\r\n]{1,512}\.(?:c?js|mjs))"/i);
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
    const scriptStat = fs.lstatSync(resolvedScript);
    if (scriptStat.isSymbolicLink() || !scriptStat.isFile()) {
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

function runCliSafe(binPath, args, env = process.env, timeoutMs = 25000, cwd = ROOT) {
  const spec = buildSafeSpawnSpec(binPath, args);
  if (!spec.ok) {
    return { ok: false, status: -1, stdout: '', stderr: spec.error };
  }
  const res = spawnSync(spec.command, spec.args, {
    cwd,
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

/**
 * Guarded auto-pull helper (opt-in via `--pull` / `autoPull: true`).
 * Pulls ONLY when:
 *   1. `HEAD` is on branch `main` (never feature branches or detached HEAD),
 *   2. remote `origin` exists,
 *   3. working tree is clean (`git status --porcelain` is empty).
 * Records pull outcome without crashing on offline/non-fast-forward failures.
 */
function maybeAutoPullRepo(repoDir, { gitBin, env = process.env, runCli = runCliSafe } = {}) {
  if (!gitBin || !repoDir || !fs.existsSync(path.join(repoDir, '.git'))) {
    return { attempted: false, ok: false, status: 'skipped', reason: 'no git repository or git binary' };
  }

  const branchRes = runCli(gitBin, hardenedGitArgs(['rev-parse', '--abbrev-ref', 'HEAD']), env, 5000, repoDir);
  const currentBranch = branchRes.ok ? String(branchRes.stdout || '').trim() : '';
  if (!branchRes.ok || currentBranch !== 'main') {
    return {
      attempted: false,
      ok: false,
      status: 'skipped',
      reason: `branch is ${currentBranch || 'unknown'} (expected main)`,
    };
  }

  const remoteRes = runCli(gitBin, hardenedGitArgs(['remote', 'get-url', 'origin']), env, 5000, repoDir);
  if (!remoteRes.ok || !String(remoteRes.stdout || '').trim()) {
    return {
      attempted: false,
      ok: false,
      status: 'skipped',
      reason: 'origin remote not configured',
    };
  }

  const statusRes = runCli(gitBin, hardenedGitArgs(['status', '--porcelain']), env, 5000, repoDir);
  if (!statusRes.ok || String(statusRes.stdout || '').trim() !== '') {
    return {
      attempted: false,
      ok: false,
      status: 'skipped',
      reason: statusRes.ok ? 'working tree is dirty' : 'git status check failed',
    };
  }

  const pullRes = runCli(
    gitBin,
    hardenedGitArgs(['pull', '--ff-only', 'origin', 'main', '--tags']),
    env,
    15000,
    repoDir
  );
  if (pullRes.ok) {
    return {
      attempted: true,
      ok: true,
      status: 'pulled',
      exitCode: pullRes.status,
      stdout: pullRes.stdout,
      stderr: pullRes.stderr,
    };
  }
  return {
    attempted: true,
    ok: false,
    status: 'failed',
    exitCode: pullRes.status,
    stdout: pullRes.stdout,
    stderr: pullRes.stderr,
  };
}

function getLatestCommitSha(env = process.env) {
  const gitBin = findBinaryOnPath('git', env);
  if (!gitBin) return '';
  const res = runCliSafe(gitBin, hardenedGitArgs(['rev-parse', 'HEAD']), env, 5000);
  return res.ok && /^[0-9a-fA-F]{7,40}$/.test(res.stdout) ? res.stdout.slice(0, 40) : '';
}

// ---------------------------------------------------------------------------
// Strict State-Machine TOML Parser & Hardened Grok / Codex Config Mergers
// ---------------------------------------------------------------------------

function isTomlHorizontalWs(ch) {
  return ch === ' ' || ch === '\t';
}

function isTomlBareKeyChar(ch) {
  return /[A-Za-z0-9_-]/.test(ch);
}

function readTomlBasicString(text, startIdx, multiline) {
  const len = text.length;
  let i = startIdx + (multiline ? 3 : 1);
  if (multiline && text[i] === '\n') {
    i += 1;
  }
  let value = '';
  while (i < len) {
    const ch = text[i];
    if (multiline && ch === '"' && text[i + 1] === '"' && text[i + 2] === '"') {
      let extraQuotes = 0;
      while (i + 3 + extraQuotes < len && text[i + 3 + extraQuotes] === '"') {
        extraQuotes += 1;
      }
      if (extraQuotes > 2) {
        throw new Error('Malformed TOML multiline basic string: too many consecutive quotes');
      }
      value += '"'.repeat(extraQuotes);
      return { value, nextIndex: i + 3 + extraQuotes };
    }
    if (!multiline && ch === '"') {
      return { value, nextIndex: i + 1 };
    }
    if (!multiline && ch === '\n') {
      throw new Error('Unclosed TOML basic string');
    }
    if (ch === '\\') {
      if (i + 1 >= len) {
        throw new Error('Unclosed TOML escape sequence');
      }
      const next = text[i + 1];
      if (multiline && (next === '\n' || isTomlHorizontalWs(next))) {
        let j = i + 1;
        while (j < len && isTomlHorizontalWs(text[j])) j += 1;
        if (text[j] !== '\n') {
          throw new Error('Invalid TOML multiline line-ending backslash escape');
        }
        j += 1;
        while (j < len && (isTomlHorizontalWs(text[j]) || text[j] === '\n')) j += 1;
        i = j;
        continue;
      }
      if (next === '"') { value += '"'; i += 2; continue; }
      if (next === '\\') { value += '\\'; i += 2; continue; }
      if (next === 'b') { value += '\b'; i += 2; continue; }
      if (next === 'f') { value += '\f'; i += 2; continue; }
      if (next === 'n') { value += '\n'; i += 2; continue; }
      if (next === 'r') { value += '\r'; i += 2; continue; }
      if (next === 't') { value += '\t'; i += 2; continue; }
      if (next === 'u') {
        const hex = text.slice(i + 2, i + 6);
        if (!/^[0-9A-Fa-f]{4}$/.test(hex)) {
          throw new Error('Invalid TOML \\uXXXX unicode escape');
        }
        value += String.fromCodePoint(parseInt(hex, 16));
        i += 6;
        continue;
      }
      if (next === 'U') {
        const hex = text.slice(i + 2, i + 10);
        if (!/^[0-9A-Fa-f]{8}$/.test(hex)) {
          throw new Error('Invalid TOML \\UXXXXXXXX unicode escape');
        }
        const cp = parseInt(hex, 16);
        if (cp > 0x10ffff) {
          throw new Error('Invalid TOML unicode code point');
        }
        value += String.fromCodePoint(cp);
        i += 10;
        continue;
      }
      throw new Error(`Invalid TOML escape sequence: \\${next}`);
    }
    value += ch;
    i += 1;
  }
  throw new Error(multiline ? 'Unclosed TOML multiline basic string' : 'Unclosed TOML basic string');
}

function readTomlLiteralString(text, startIdx, multiline) {
  const len = text.length;
  let i = startIdx + (multiline ? 3 : 1);
  if (multiline && text[i] === '\n') {
    i += 1;
  }
  let value = '';
  while (i < len) {
    const ch = text[i];
    if (multiline && ch === "'" && text[i + 1] === "'" && text[i + 2] === "'") {
      let extraQuotes = 0;
      while (i + 3 + extraQuotes < len && text[i + 3 + extraQuotes] === "'") {
        extraQuotes += 1;
      }
      if (extraQuotes > 2) {
        throw new Error('Malformed TOML multiline literal string: too many consecutive quotes');
      }
      value += "'".repeat(extraQuotes);
      return { value, nextIndex: i + 3 + extraQuotes };
    }
    if (!multiline && ch === "'") {
      return { value, nextIndex: i + 1 };
    }
    if (!multiline && ch === '\n') {
      throw new Error('Unclosed TOML literal string');
    }
    value += ch;
    i += 1;
  }
  throw new Error(multiline ? 'Unclosed TOML multiline literal string' : 'Unclosed TOML literal string');
}

function readTomlString(text, startIdx) {
  if (text.startsWith('"""', startIdx)) return readTomlBasicString(text, startIdx, true);
  if (text.startsWith("'''", startIdx)) return readTomlLiteralString(text, startIdx, true);
  if (text[startIdx] === '"') return readTomlBasicString(text, startIdx, false);
  if (text[startIdx] === "'") return readTomlLiteralString(text, startIdx, false);
  return null;
}

function parseTomlKeyPath(text, startIdx, stopChar) {
  const len = text.length;
  let i = startIdx;
  const segments = [];
  while (true) {
    while (i < len && isTomlHorizontalWs(text[i])) i += 1;
    if (i >= len) {
      throw new Error('Unexpected end of TOML key');
    }
    if (text[i] === '"') {
      const s = readTomlBasicString(text, i, false);
      segments.push(s.value);
      i = s.nextIndex;
    } else if (text[i] === "'") {
      const s = readTomlLiteralString(text, i, false);
      segments.push(s.value);
      i = s.nextIndex;
    } else {
      const segStart = i;
      while (i < len && isTomlBareKeyChar(text[i])) i += 1;
      if (i === segStart) {
        throw new Error(`Malformed TOML key near ${JSON.stringify(text.slice(i, i + 20))}`);
      }
      segments.push(text.slice(segStart, i));
    }
    while (i < len && isTomlHorizontalWs(text[i])) i += 1;
    if (i < len && text[i] === '.') {
      i += 1;
      continue;
    }
    if (i < len && text[i] === stopChar) {
      return { segments, nextIndex: i };
    }
    throw new Error(`Expected '${stopChar}' after TOML key near ${JSON.stringify(text.slice(i, i + 20))}`);
  }
}

function scanTomlBracketed(text, startIdx, openChar, closeChar, allowNewlines) {
  const len = text.length;
  let i = startIdx + 1;
  let bracketDepth = openChar === '[' ? 1 : 0;
  let braceDepth = openChar === '{' ? 1 : 0;

  while (i < len) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const str = readTomlString(text, i);
      i = str.nextIndex;
      continue;
    }
    if (ch === '#') {
      if (!allowNewlines) {
        throw new Error('Invalid comment inside TOML inline table');
      }
      while (i < len && text[i] !== '\n') i += 1;
      continue;
    }
    if (!allowNewlines && ch === '\n') {
      throw new Error('Unclosed TOML inline table');
    }
    if (ch === '[') {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ']') {
      bracketDepth -= 1;
      if (bracketDepth < 0) {
        throw new Error('Unmatched closing bracket in TOML');
      }
      i += 1;
      if (openChar === '[' && bracketDepth === 0 && braceDepth === 0) {
        return i;
      }
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      braceDepth -= 1;
      if (braceDepth < 0) {
        throw new Error('Unmatched closing brace in TOML');
      }
      i += 1;
      if (openChar === '{' && braceDepth === 0 && bracketDepth === 0) {
        return i;
      }
      continue;
    }
    i += 1;
  }
  throw new Error(openChar === '[' ? 'Unclosed TOML array' : 'Unclosed TOML inline table');
}

function scanTomlValue(text, startIdx) {
  const len = text.length;
  let i = startIdx;
  while (i < len && isTomlHorizontalWs(text[i])) i += 1;
  if (i >= len || text[i] === '\n' || text[i] === '#') {
    throw new Error('Missing TOML value after "="');
  }

  const valueStart = i;
  let value;
  const ch = text[i];
  if (ch === '"' || ch === "'") {
    const str = readTomlString(text, i);
    value = { kind: 'string', value: str.value, raw: text.slice(valueStart, str.nextIndex), start: valueStart, end: str.nextIndex };
    i = str.nextIndex;
  } else if (ch === '[') {
    const endIdx = scanTomlBracketed(text, i, '[', ']', true);
    value = { kind: 'array', raw: text.slice(valueStart, endIdx), start: valueStart, end: endIdx };
    i = endIdx;
  } else if (ch === '{') {
    const endIdx = scanTomlBracketed(text, i, '{', '}', false);
    value = { kind: 'inline-table', raw: text.slice(valueStart, endIdx), start: valueStart, end: endIdx };
    i = endIdx;
  } else {
    while (i < len && text[i] !== '\n' && text[i] !== '#') {
      if (text[i] === '"' || text[i] === "'") {
        throw new Error('Unexpected quote inside TOML scalar value');
      }
      i += 1;
    }
    let trimEnd = i;
    while (trimEnd > valueStart && isTomlHorizontalWs(text[trimEnd - 1])) trimEnd -= 1;
    const raw = text.slice(valueStart, trimEnd);
    if (!raw) {
      throw new Error('Empty TOML scalar value');
    }
    if (raw === 'true' || raw === 'false') {
      value = { kind: 'boolean', value: raw === 'true', raw, start: valueStart, end: trimEnd };
    } else {
      value = { kind: 'scalar', raw, start: valueStart, end: trimEnd };
    }
  }

  while (i < len && isTomlHorizontalWs(text[i])) i += 1;
  if (i < len && text[i] === '#') {
    while (i < len && text[i] !== '\n') i += 1;
  }
  if (i < len && text[i] !== '\n') {
    throw new Error(`Unexpected trailing content after TOML value near ${JSON.stringify(text.slice(i, i + 20))}`);
  }
  const lineEnd = i < len && text[i] === '\n' ? i + 1 : i;
  return { value, lineEnd };
}

function parseTomlDocument(tomlContent) {
  const text = String(tomlContent || '').replace(/\r\n/g, '\n');
  if (text.includes('\r')) {
    throw new Error('Invalid bare carriage return in TOML');
  }
  const len = text.length;
  const rootStatements = [];
  const tables = [];
  let currentTable = null;
  let i = 0;

  while (i < len) {
    const lineStart = i;
    while (i < len && isTomlHorizontalWs(text[i])) i += 1;
    if (i >= len) break;
    if (text[i] === '\n') {
      i += 1;
      continue;
    }
    if (text[i] === '#') {
      while (i < len && text[i] !== '\n') i += 1;
      if (i < len && text[i] === '\n') i += 1;
      continue;
    }

    if (text[i] === '[') {
      const isArrayTable = text[i + 1] === '[';
      const keyStart = i + (isArrayTable ? 2 : 1);
      const parsedHeader = parseTomlKeyPath(text, keyStart, ']');
      let j = parsedHeader.nextIndex + 1;
      if (isArrayTable) {
        if (text[j] !== ']') {
          throw new Error('Malformed TOML array-of-tables header: expected "]]"');
        }
        j += 1;
      }
      while (j < len && isTomlHorizontalWs(text[j])) j += 1;
      if (j < len && text[j] === '#') {
        while (j < len && text[j] !== '\n') j += 1;
      }
      if (j < len && text[j] !== '\n') {
        throw new Error(`Malformed TOML table header trailing content near ${JSON.stringify(text.slice(j, j + 20))}`);
      }
      const lineEnd = j < len && text[j] === '\n' ? j + 1 : j;
      if (currentTable) {
        currentTable.sectionEnd = lineStart;
      }
      currentTable = {
        isArrayTable,
        path: parsedHeader.segments,
        start: lineStart,
        headerEnd: lineEnd,
        sectionEnd: len,
        statements: [],
      };
      tables.push(currentTable);
      i = lineEnd;
      continue;
    }

    const parsedKey = parseTomlKeyPath(text, i, '=');
    const { value, lineEnd } = scanTomlValue(text, parsedKey.nextIndex + 1);
    const stmt = {
      keyPath: parsedKey.segments,
      value,
      start: lineStart,
      end: value.end,
      lineEnd,
    };
    if (currentTable) {
      currentTable.statements.push(stmt);
    } else {
      rootStatements.push(stmt);
    }
    i = lineEnd;
  }

  return { text, rootStatements, tables };
}

function parseTomlStringArrayStrict(arrayRaw) {
  if (typeof arrayRaw !== 'string' || !arrayRaw.startsWith('[') || !arrayRaw.endsWith(']')) {
    throw new Error('Malformed TOML array');
  }
  const end = arrayRaw.length - 1;
  let i = 1;
  const skipWsAndComments = () => {
    while (i < end) {
      const ch = arrayRaw[i];
      if (ch === ' ' || ch === '\t' || ch === '\n') {
        i += 1;
        continue;
      }
      if (ch === '#') {
        while (i < end && arrayRaw[i] !== '\n') i += 1;
        continue;
      }
      break;
    }
  };

  const items = [];
  while (true) {
    skipWsAndComments();
    if (i >= end) break;
    const str = readTomlString(arrayRaw, i);
    if (!str || str.nextIndex > end) {
      throw new Error(`Malformed TOML string array: expected string element near ${JSON.stringify(arrayRaw.slice(i, i + 20))}`);
    }
    items.push(str.value);
    i = str.nextIndex;
    skipWsAndComments();
    if (i >= end) break;
    if (arrayRaw[i] !== ',') {
      throw new Error(`Malformed TOML string array: missing comma near ${JSON.stringify(arrayRaw.slice(i, i + 20))}`);
    }
    i += 1;
  }
  return items;
}

function pathEquals(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function ensureSingleTrailingNewline(str) {
  let end = str.length;
  while (end > 0 && str.charCodeAt(end - 1) === 10) end -= 1;
  return str.slice(0, end) + '\n';
}

function applyTextEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = text;
  for (const edit of sorted) {
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
  }
  return out;
}

/**
 * Safely merges a validated plugin ID (`SAFE_PERSONA_ID_RE`) into Grok's `[plugins]` section's
 * `enabled = [...]` array using a strict state-machine TOML parser.
 *
 * Handles triple-quoted strings, escaped quotes, `#` comments outside quotes, spaced headers
 * (`[ plugins ]`), multiline arrays, and dotted keys (`plugins.enabled`).
 * Fails closed (throws Error) on unclosed arrays/quotes, non-array `enabled`, malformed array
 * syntax (e.g. missing commas), or conflicting dotted `plugins.enabled`.
 */
function mergeGrokEnabledPluginsToml(tomlContent, pluginId = PLUGIN_ID) {
  const safePluginId = assertSafePersonaId(pluginId, 'pluginId');
  const doc = parseTomlDocument(tomlContent);
  const { text, rootStatements, tables } = doc;

  const pluginTables = tables.filter((t) => !t.isArrayTable && pathEquals(t.path, ['plugins']));
  const pluginArrayTables = tables.filter((t) => t.isArrayTable && pathEquals(t.path, ['plugins']));
  const pluginEnabledSubtables = tables.filter(
    (t) => t.path.length >= 2 && t.path[0] === 'plugins' && t.path[1] === 'enabled'
  );
  const rootPluginsStmts = rootStatements.filter((s) => s.keyPath[0] === 'plugins');
  const rootDottedEnabled = rootStatements.filter((s) => pathEquals(s.keyPath, ['plugins', 'enabled']));
  const rootDottedEnabledChild = rootStatements.filter(
    (s) => s.keyPath.length > 2 && s.keyPath[0] === 'plugins' && s.keyPath[1] === 'enabled'
  );
  const rootInlinePlugins = rootStatements.filter((s) => pathEquals(s.keyPath, ['plugins']));

  if (pluginArrayTables.length > 0) {
    throw new Error('Conflicting [[plugins]] array-of-tables in Grok config.toml');
  }
  if (pluginEnabledSubtables.length > 0) {
    throw new Error('Conflicting [plugins.enabled] subtable in Grok config.toml');
  }
  if (rootInlinePlugins.length > 0) {
    throw new Error('Conflicting inline plugins table in Grok config.toml');
  }
  if (rootDottedEnabledChild.length > 0) {
    throw new Error('Conflicting dotted key under plugins.enabled in Grok config.toml');
  }
  if (pluginTables.length > 0 && rootPluginsStmts.length > 0) {
    throw new Error('Conflicting dotted key plugins.enabled with [plugins] table in Grok config.toml');
  }
  if (rootDottedEnabled.length > 1) {
    throw new Error('Conflicting duplicate dotted key plugins.enabled in Grok config.toml');
  }
  if (pluginTables.length > 1) {
    throw new Error('Conflicting duplicate [plugins] table in Grok config.toml');
  }
  if (pluginTables.length === 0 && rootDottedEnabled.length === 0 && rootPluginsStmts.length > 0) {
    throw new Error('Conflicting dotted key under plugins in Grok config.toml');
  }

  // Also reject conflicting dotted `plugins.enabled` inside `[plugins]` (which means plugins.plugins.enabled)
  const collected = new Set();
  const collectFromArrayStmt = (stmt, label) => {
    if (stmt.value.kind !== 'array') {
      throw new Error(`Invalid ${label} in Grok config.toml: expected TOML array`);
    }
    const elements = parseTomlStringArrayStrict(stmt.value.raw);
    for (const rawItem of elements) {
      const clean = rawItem.trim();
      if (clean && SAFE_GROK_SIBLING_ID_RE.test(clean) && clean.length <= 64) {
        collected.add(clean);
      }
    }
  };

  if (pluginTables.length === 0 && rootDottedEnabled.length === 1) {
    const stmt = rootDottedEnabled[0];
    collectFromArrayStmt(stmt, 'plugins.enabled');
    collected.add(safePluginId);
    const formatted = `plugins.enabled = [${[...collected].map((p) => JSON.stringify(p)).join(', ')}]`;
    const merged = applyTextEdits(text, [{ start: stmt.start, end: stmt.end, replacement: formatted }]);
    return ensureSingleTrailingNewline(merged);
  }

  if (pluginTables.length === 0) {
    const prefix = text.trimEnd();
    return (prefix ? `${prefix}\n\n` : '') + `[plugins]\nenabled = [${JSON.stringify(safePluginId)}]\n`;
  }

  const pluginTable = pluginTables[0];
  const nestedEnabledChildStmts = pluginTable.statements.filter(
    (s) => s.keyPath.length > 1 && s.keyPath[0] === 'enabled'
  );
  if (nestedEnabledChildStmts.length > 0) {
    throw new Error('Conflicting dotted key under [plugins].enabled in Grok config.toml');
  }
  const enabledStmts = pluginTable.statements.filter((s) => pathEquals(s.keyPath, ['enabled']));
  for (const stmt of enabledStmts) {
    collectFromArrayStmt(stmt, '[plugins].enabled');
  }

  collected.add(safePluginId);
  const formattedArray = `enabled = [${[...collected].map((p) => JSON.stringify(p)).join(', ')}]`;

  if (enabledStmts.length > 0) {
    const edits = [
      { start: enabledStmts[0].start, end: enabledStmts[0].end, replacement: formattedArray },
    ];
    for (const dup of enabledStmts.slice(1)) {
      edits.push({ start: dup.start, end: dup.lineEnd, replacement: '' });
    }
    const merged = applyTextEdits(text, edits);
    return ensureSingleTrailingNewline(merged);
  }

  const insertPos = pluginTable.headerEnd;
  const needsLeadingNewline = insertPos > 0 && text[insertPos - 1] !== '\n';
  const insertion = `${needsLeadingNewline ? '\n' : ''}${formattedArray}\n`;
  const merged = applyTextEdits(text, [{ start: insertPos, end: insertPos, replacement: insertion }]);
  return ensureSingleTrailingNewline(merged);
}

/**
 * Safely merges `[marketplaces.<pluginId>]` and `[plugins."<pluginId>@<pluginId>"]` into Codex's
 * `config.toml` using the strict state-machine TOML parser. Ignores comments and multiline strings,
 * supports spaced/single-quoted headers, updates `enabled = false` -> `enabled = true`, and fails
 * closed on malformed TOML or non-boolean `enabled` values.
 */
function mergeCodexConfigToml(tomlContent, pluginId = PLUGIN_ID, repoGitUrl = REPO_GIT_URL) {
  const safePluginId = assertSafePersonaId(pluginId, 'pluginId');
  const pluginKey = `${safePluginId}@${safePluginId}`;
  const doc = parseTomlDocument(tomlContent);
  const { text, rootStatements, tables } = doc;

  const mpPath = ['marketplaces', safePluginId];
  const plugPath = ['plugins', pluginKey];

  const mpTables = tables.filter((t) => !t.isArrayTable && pathEquals(t.path, mpPath));
  const hasMpTable = mpTables.length > 0;
  const hasMpDotted =
    rootStatements.some((s) => s.keyPath.length >= 2 && s.keyPath[0] === 'marketplaces' && s.keyPath[1] === safePluginId) ||
    tables.some(
      (t) =>
        !t.isArrayTable &&
        pathEquals(t.path, ['marketplaces']) &&
        t.statements.some((s) => s.keyPath[0] === safePluginId)
    );

  const rootInlineMarketplaces = rootStatements.filter((s) => pathEquals(s.keyPath, ['marketplaces']));
  const conflictingMpArrayTables = tables.filter(
    (t) => t.isArrayTable && (pathEquals(t.path, ['marketplaces']) || pathEquals(t.path, mpPath))
  );

  const rootInlinePlugins = rootStatements.filter((s) => pathEquals(s.keyPath, ['plugins']));
  const rootInlinePlugEntry = rootStatements.filter((s) => pathEquals(s.keyPath, plugPath));
  const conflictingPlugArrayTables = tables.filter(
    (t) => t.isArrayTable && (pathEquals(t.path, ['plugins']) || pathEquals(t.path, plugPath))
  );
  const conflictingPlugEnabledSubtables = tables.filter(
    (t) => t.path.length >= 3 && t.path[0] === 'plugins' && t.path[1] === pluginKey && t.path[2] === 'enabled'
  );

  const plugTables = tables.filter((t) => !t.isArrayTable && pathEquals(t.path, plugPath));
  const rootDottedPlugEnabled = rootStatements.filter((s) =>
    pathEquals(s.keyPath, ['plugins', pluginKey, 'enabled'])
  );
  const rootDottedPlugEnabledChild = rootStatements.filter(
    (s) => s.keyPath.length > 3 && s.keyPath[0] === 'plugins' && s.keyPath[1] === pluginKey && s.keyPath[2] === 'enabled'
  );
  const rootOtherDottedPlug = rootStatements.filter(
    (s) => s.keyPath.length >= 3 && s.keyPath[0] === 'plugins' && s.keyPath[1] === pluginKey && s.keyPath[2] !== 'enabled'
  );
  const pluginsParentTables = tables.filter((t) => !t.isArrayTable && pathEquals(t.path, ['plugins']));
  const nestedInlinePlugEntry = pluginsParentTables.flatMap((t) =>
    t.statements.filter((s) => pathEquals(s.keyPath, [pluginKey]))
  );
  const nestedDottedPlugEnabled = pluginsParentTables.flatMap((t) =>
    t.statements.filter((s) => pathEquals(s.keyPath, [pluginKey, 'enabled']))
  );
  const nestedDottedPlugEnabledChild = pluginsParentTables.flatMap((t) =>
    t.statements.filter((s) => s.keyPath.length > 2 && s.keyPath[0] === pluginKey && s.keyPath[1] === 'enabled')
  );
  const nestedOtherDottedPlug = pluginsParentTables.flatMap((t) =>
    t.statements.filter((s) => s.keyPath.length >= 2 && s.keyPath[0] === pluginKey && s.keyPath[1] !== 'enabled')
  );
  const allDottedPlugEnabled = [...rootDottedPlugEnabled, ...nestedDottedPlugEnabled];

  if (rootInlineMarketplaces.length > 0) {
    throw new Error('Conflicting inline marketplaces table in Codex config.toml');
  }
  if (conflictingMpArrayTables.length > 0) {
    throw new Error(`Conflicting array-of-tables for [marketplaces.${safePluginId}] in Codex config.toml`);
  }
  if (mpTables.length > 1) {
    throw new Error(`Conflicting duplicate [marketplaces.${safePluginId}] table in Codex config.toml`);
  }
  if (hasMpTable && hasMpDotted) {
    throw new Error(`Conflicting dotted key for [marketplaces.${safePluginId}] in Codex config.toml`);
  }
  if (rootInlinePlugins.length > 0) {
    throw new Error('Conflicting inline plugins table in Codex config.toml');
  }
  if (rootInlinePlugEntry.length > 0) {
    throw new Error(`Conflicting inline plugins."${pluginKey}" table in Codex config.toml`);
  }
  if (nestedInlinePlugEntry.length > 0) {
    throw new Error(`Conflicting inline "${pluginKey}" entry under [plugins] in Codex config.toml`);
  }
  if (conflictingPlugArrayTables.length > 0) {
    throw new Error(`Conflicting array-of-tables for [plugins."${pluginKey}"] in Codex config.toml`);
  }
  if (conflictingPlugEnabledSubtables.length > 0) {
    throw new Error(`Conflicting [plugins."${pluginKey}".enabled] subtable in Codex config.toml`);
  }
  if (rootDottedPlugEnabledChild.length > 0 || nestedDottedPlugEnabledChild.length > 0) {
    throw new Error(`Conflicting dotted key under plugins."${pluginKey}".enabled in Codex config.toml`);
  }
  if (plugTables.length > 1) {
    throw new Error(`Conflicting duplicate [plugins."${pluginKey}"] table in Codex config.toml`);
  }
  if (
    plugTables.length > 0 &&
    (allDottedPlugEnabled.length > 0 || rootOtherDottedPlug.length > 0 || nestedOtherDottedPlug.length > 0)
  ) {
    throw new Error(`Conflicting dotted key for [plugins."${pluginKey}"] in Codex config.toml`);
  }
  if (allDottedPlugEnabled.length > 1) {
    throw new Error(`Conflicting duplicate dotted key for plugins."${pluginKey}".enabled in Codex config.toml`);
  }
  if (
    plugTables.length === 0 &&
    allDottedPlugEnabled.length === 0 &&
    (rootOtherDottedPlug.length > 0 || nestedOtherDottedPlug.length > 0)
  ) {
    throw new Error(`Conflicting dotted key under plugins."${pluginKey}" in Codex config.toml`);
  }

  const edits = [];
  let appendBlocks = [];

  if (!hasMpTable && !hasMpDotted) {
    appendBlocks.push(
      `[marketplaces.${safePluginId}]\nsource_type = "git"\nsource = ${JSON.stringify(repoGitUrl)}`
    );
  }

  if (plugTables.length === 1) {
    const plugTable = plugTables[0];
    const nestedEnabledChildStmts = plugTable.statements.filter(
      (s) => s.keyPath.length > 1 && s.keyPath[0] === 'enabled'
    );
    if (nestedEnabledChildStmts.length > 0) {
      throw new Error(`Conflicting dotted key under [plugins."${pluginKey}"].enabled in Codex config.toml`);
    }
    const enabledStmts = plugTable.statements.filter((s) => pathEquals(s.keyPath, ['enabled']));
    if (enabledStmts.length > 1) {
      throw new Error(`Conflicting duplicate enabled keys in [plugins."${pluginKey}"]`);
    }
    if (enabledStmts.length === 1) {
      const stmt = enabledStmts[0];
      if (stmt.value.kind !== 'boolean') {
        throw new Error(`Invalid [plugins."${pluginKey}"].enabled in Codex config.toml: expected boolean`);
      }
      if (stmt.value.value === false) {
        edits.push({ start: stmt.value.start, end: stmt.value.end, replacement: 'true' });
      }
    } else {
      const insertPos = plugTable.headerEnd;
      const needsLeadingNewline = insertPos > 0 && text[insertPos - 1] !== '\n';
      edits.push({
        start: insertPos,
        end: insertPos,
        replacement: `${needsLeadingNewline ? '\n' : ''}enabled = true\n`,
      });
    }
  } else if (allDottedPlugEnabled.length === 1) {
    const stmt = allDottedPlugEnabled[0];
    if (stmt.value.kind !== 'boolean') {
      throw new Error(`Invalid plugins."${pluginKey}".enabled in Codex config.toml: expected boolean`);
    }
    if (stmt.value.value === false) {
      edits.push({ start: stmt.value.start, end: stmt.value.end, replacement: 'true' });
    }
  } else {
    appendBlocks.push(`[plugins.${JSON.stringify(pluginKey)}]\nenabled = true`);
  }

  let out = edits.length > 0 ? applyTextEdits(text, edits) : text;
  if (appendBlocks.length > 0) {
    const prefix = out.trimEnd();
    out = (prefix ? `${prefix}\n\n` : '') + appendBlocks.join('\n\n') + '\n';
  }
  return out;
}

// ---------------------------------------------------------------------------
// Standalone Skill Mirroring vs Default Duplicate Pruning (--mirror-skills)
// ---------------------------------------------------------------------------

function getRepoSkillNames(rootDir = ROOT) {
  const skillsDir = path.join(rootDir, 'skills');
  if (!fs.existsSync(skillsDir)) return [];
  const names = [];
  for (const ent of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (ent.isSymbolicLink() || !ent.isDirectory()) continue;
    if (!SAFE_PERSONA_ID_RE.test(ent.name)) continue;
    const skillMd = path.join(skillsDir, ent.name, 'SKILL.md');
    const st = assertNotSymlinkIfExists(skillMd, `source skill ${ent.name}/SKILL.md`, 'file');
    if (st) names.push(ent.name);
  }
  return names;
}

function pruneDuplicateStandaloneSkills(skillsRoot, skillNames, label = 'standalone skills directory', stopDir = null) {
  assertNoAncestorSymlinks(skillsRoot, label, stopDir);
  const rootStat = assertNotSymlinkIfExists(skillsRoot, label, 'dir');
  if (!rootStat) return [];

  const removed = [];
  for (const skillName of skillNames) {
    assertSafePersonaId(skillName, 'skillName');
    const target = path.join(skillsRoot, skillName);
    const st = assertNotSymlinkIfExists(target, `${label} (${skillName})`);
    if (!st) continue;
    assertNoSymlinksInTree(target, `${label} (${skillName})`);
    fs.rmSync(target, { recursive: true, force: true });
    removed.push(skillName);
  }
  return removed;
}

function syncStandaloneSkills(rootDir, skillsRoot, skillNames, { mirrorSkills = false, label, stopDir = null } = {}) {
  if (!Array.isArray(skillNames) || skillNames.length === 0) {
    return { mirrored: [], pruned: [] };
  }
  if (mirrorSkills) {
    assertNoAncestorSymlinks(skillsRoot, label, stopDir);
    assertNotSymlinkIfExists(skillsRoot, label, 'dir');
    fs.mkdirSync(skillsRoot, { recursive: true });
    for (const skillName of skillNames) {
      assertSafePersonaId(skillName, 'skillName');
      copyTreeSafe(
        path.join(rootDir, 'skills', skillName),
        path.join(skillsRoot, skillName),
        null,
        `${label} (${skillName})`,
        stopDir
      );
    }
    return { mirrored: [...skillNames], pruned: [] };
  }
  const pruned = pruneDuplicateStandaloneSkills(skillsRoot, skillNames, label, stopDir);
  return { mirrored: [], pruned };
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
      const keepVersion = assertSafeVersion(arg2, '0.2.5');
      const removed = [];
      try {
        assertNoAncestorSymlinks(arg1, 'cache parent directory');
        for (const entry of fs.readdirSync(arg1)) {
          if (entry === keepVersion) continue;
          const entryPath = path.join(arg1, entry);
          assertNotSymlinkIfExists(entryPath, 'superseded cache entry');
          fs.rmSync(entryPath, { recursive: true, force: true });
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
  const version = assertSafeVersion(opts.version || readCurrentVersion(), '0.2.5');
  const id = assertSafePersonaId(opts.pluginId || PLUGIN_ID, 'pluginId');
  const preferredGrokFolder = opts.grokCanonicalFolder || null;
  const pruneTargets = Array.isArray(opts.harnesses)
    ? new Set(opts.harnesses)
    : typeof opts.harness === 'string'
      ? new Set([opts.harness])
      : null;
  const shouldPrune = (harnessId) => !pruneTargets || pruneTargets.has(harnessId);

  const pruned = { claude: [], codex: [], grok: [], totalPruned: 0 };

  // 1. Claude Code superseded version pruning (supports multi-profile ~/.claude-* discovery)
  if (shouldPrune('claude')) {
    const claudeRoots = discoverClaudeConfigRoots(home, env, null);
    for (const claudeRoot of claudeRoots) {
      const claudeCacheParent = path.join(claudeRoot, 'plugins', 'cache', id, id);
      const claudeActiveDir = path.join(claudeCacheParent, version);
      if (fs.existsSync(claudeActiveDir) && fs.existsSync(claudeCacheParent)) {
        try {
          assertNoAncestorSymlinks(claudeCacheParent, 'Claude cache parent');
          for (const entry of fs.readdirSync(claudeCacheParent)) {
            if (entry === version) continue;
            const entryPath = path.join(claudeCacheParent, entry);
            assertNotSymlinkIfExists(entryPath, 'Claude superseded cache entry');
            fs.rmSync(entryPath, { recursive: true, force: true });
            pruned.claude.push(entry);
          }
        } catch {
          // Best-effort Claude cache pruning
        }
      }
    }
  }

  // 2. OpenAI Codex superseded version & `plugin-install-*` temp sibling pruning
  const codexRoot = (env && env.CODEX_HOME) || path.join(home, '.codex');
  const codexPersonaRoot = path.join(codexRoot, 'plugins', 'cache', id);
  const codexCacheParent = path.join(codexPersonaRoot, id);
  const codexActiveDir = path.join(codexCacheParent, version);
  if (shouldPrune('codex') && fs.existsSync(codexActiveDir) && fs.existsSync(codexCacheParent)) {
    try {
      assertNoAncestorSymlinks(codexCacheParent, 'Codex cache parent');
      for (const entry of fs.readdirSync(codexCacheParent)) {
        if (entry === version) continue;
        const entryPath = path.join(codexCacheParent, entry);
        assertNotSymlinkIfExists(entryPath, 'Codex superseded cache entry');
        fs.rmSync(entryPath, { recursive: true, force: true });
        pruned.codex.push(entry);
      }
    } catch {
      // Best-effort Codex version pruning
    }
  }
  if (shouldPrune('codex') && fs.existsSync(codexPersonaRoot)) {
    try {
      assertNoAncestorSymlinks(codexPersonaRoot, 'Codex persona cache root');
      for (const sibling of fs.readdirSync(codexPersonaRoot)) {
        if (sibling.startsWith('plugin-install-')) {
          const sibPath = path.join(codexPersonaRoot, sibling);
          assertNotSymlinkIfExists(sibPath, 'Codex temp install dir');
          fs.rmSync(sibPath, { recursive: true, force: true });
          pruned.codex.push(sibling);
        }
      }
    } catch {
      // Best-effort Codex temp dir pruning
    }
  }

  // 3. Grok CLI stale duplicate `cloutchaser-*` pruning + stale registry.json key cleanup
  const grokInstalledDir = path.join(home, '.grok', 'installed-plugins');
  if (shouldPrune('grok') && fs.existsSync(grokInstalledDir)) {
    try {
      assertNoAncestorSymlinks(grokInstalledDir, 'Grok installed-plugins dir');
      const regFile = path.join(grokInstalledDir, 'registry.json');
      let reg = null;
      if (fs.existsSync(regFile)) {
        try {
          reg = readJsonObjectFile(regFile, 'Grok registry.json');
        } catch {
          reg = null;
        }
      }

      const matchingDirs = fs
        .readdirSync(grokInstalledDir, { withFileTypes: true })
        .filter((d) => !d.isSymbolicLink() && d.isDirectory() && (d.name === id || d.name.startsWith(`${id}-`)))
        .map((d) => {
          const full = path.join(grokInstalledDir, d.name);
          let mtimeMs = 0;
          let hasActiveVersion = false;
          try {
            mtimeMs = fs.lstatSync(full).mtimeMs;
          } catch {
            // ignore
          }
          try {
            const pkg = readJsonObjectFile(path.join(full, 'package.json'), `Grok ${d.name}/package.json`);
            hasActiveVersion = Boolean(pkg && pkg.version === version);
          } catch {
            // ignore
          }
          const isStaleNamed = /(?:^|[-_])(stale|old|tmp|bak|backup)(?:$|[-_])/i.test(d.name);
          const isPreferred = Boolean(preferredGrokFolder && d.name === preferredGrokFolder);
          const isRegistered = Boolean(
            reg && isPlainObject(reg.repos) && Object.prototype.hasOwnProperty.call(reg.repos, d.name)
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
          assertNotSymlinkIfExists(stale.full, 'Grok stale plugin dir');
          fs.rmSync(stale.full, { recursive: true, force: true });
          pruned.grok.push(stale.name);
        } catch {
          // ignore
        }
      }

      if (reg && isPlainObject(reg.repos)) {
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
          writeAtomicNoFollow(regFile, JSON.stringify(reg, null, 2) + '\n', 'Grok registry.json', 0o600);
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
// Claude Code Multi-Profile Discovery & Secondary CLAUDE.md Hygiene
// ---------------------------------------------------------------------------

function lstatExists(targetPath) {
  try {
    fs.lstatSync(targetPath);
    return true;
  } catch (err) {
    if (err && err.code === 'ENOENT') return false;
    throw err;
  }
}

function isClaudeProfileDirectory(dirPath) {
  try {
    const st = fs.lstatSync(dirPath);
    if (st.isSymbolicLink() || !st.isDirectory()) return false;
    for (const marker of ['settings.json', '.claude.json', 'plugins', 'projects']) {
      if (lstatExists(path.join(dirPath, marker))) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function discoverClaudeConfigRoots(home, env, binPath) {
  const explicit =
    env && typeof env.CLAUDE_CONFIG_DIR === 'string' && env.CLAUDE_CONFIG_DIR.trim()
      ? env.CLAUDE_CONFIG_DIR.trim()
      : '';
  if (explicit) {
    const root = path.resolve(explicit);
    return lstatExists(root) || binPath ? [root] : [];
  }

  const roots = [];
  const defaultRoot = path.join(home, '.claude');
  if (lstatExists(defaultRoot) || binPath) {
    roots.push(defaultRoot);
  }

  try {
    const homeSt = fs.lstatSync(home);
    if (!homeSt.isSymbolicLink() && homeSt.isDirectory()) {
      const entries = fs.readdirSync(home).sort();
      for (const name of entries) {
        if (!/^\.claude-[A-Za-z0-9._-]+$/.test(name)) continue;
        const candidate = path.join(home, name);
        if (isClaudeProfileDirectory(candidate)) {
          roots.push(candidate);
        }
      }
    }
  } catch {
    // Ignore unreadable home directory
  }

  return roots;
}

function hasClaudeDefaultImport(text, defaultClaudeRoot = null) {
  const src = String(text || '');
  const resolvedDefaultMd =
    typeof defaultClaudeRoot === 'string' && defaultClaudeRoot.trim()
      ? path.join(path.resolve(defaultClaudeRoot.trim()), 'CLAUDE.md')
      : '';
  for (const rawLine of src.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('@')) continue;
    const ref = line.slice(1).trim();
    if (
      ref === '~/.claude/CLAUDE.md' ||
      ref === '$HOME/.claude/CLAUDE.md' ||
      (resolvedDefaultMd && ref === resolvedDefaultMd)
    ) {
      return true;
    }
  }
  return false;
}

function stripManagedFencedBlock(content, startMarker, endMarker) {
  let updated = String(content || '');
  let removed = false;
  while (true) {
    const startIdx = updated.indexOf(startMarker);
    if (startIdx === -1) break;
    const endIdx = updated.indexOf(endMarker, startIdx + startMarker.length);
    if (endIdx === -1) break;
    removed = true;
    const before = updated.slice(0, startIdx).replace(/[ \t]*(?:\r?\n)*$/, '');
    const after = updated.slice(endIdx + endMarker.length).replace(/^[ \t]*(?:\r?\n)*/, '');
    if (before && after) {
      updated = `${before}\n\n${after}`;
    } else if (before) {
      updated = before;
    } else if (after) {
      updated = after;
    } else {
      updated = '';
    }
  }
  return { content: updated, removed };
}

/**
 * Claude Code 2.1.356+ compatibility for secondary profiles (`claudeRoot !== ~/.claude`):
 * When `~/.claude/CLAUDE.md` exists (and `CREW_CLAUDE_NO_IMPORT=1` is not set), ensures
 * the secondary profile's `CLAUDE.md` imports `@~/.claude/CLAUDE.md` and strips duplicate
 * managed Crew blocks (`<!-- crew-claude-bridge:start -->`, `<!-- crew-graph-nav:start -->`)
 * already provided by `~/.claude/CLAUDE.md` so zero duplicate tokens burn per turn.
 * Never creates or modifies primary `~/.claude/CLAUDE.md`.
 */
function syncSecondaryClaudeMdImport(claudeRoot, home, opts = {}) {
  const resolvedRoot = path.resolve(claudeRoot);
  const resolvedDefaultRoot = path.resolve(
    (opts && typeof opts.defaultClaudeRoot === 'string' && opts.defaultClaudeRoot.trim()) ||
      path.join(home, '.claude')
  );
  const claudeMdPath = path.join(resolvedRoot, 'CLAUDE.md');

  if (resolvedRoot === resolvedDefaultRoot) {
    return {
      changed: false,
      isSecondary: false,
      inheritedDefaultClaudeMd: false,
      deduplicatedBlocks: false,
      path: claudeMdPath,
    };
  }

  assertNoAncestorSymlinks(claudeMdPath, 'Claude CLAUDE.md');
  const existingStat = assertNotSymlinkIfExists(claudeMdPath, 'Claude CLAUDE.md', 'file');

  const optEnv = (opts && opts.env) || process.env;
  const noDefaultImport =
    Boolean(opts && opts.noDefaultImport === true) ||
    String((optEnv && optEnv.CREW_CLAUDE_NO_IMPORT) || '').trim() === '1';

  if (noDefaultImport) {
    return {
      changed: false,
      isSecondary: true,
      inheritedDefaultClaudeMd: false,
      deduplicatedBlocks: false,
      path: claudeMdPath,
    };
  }

  let defaultText = '';
  try {
    const defaultMdPath = path.join(resolvedDefaultRoot, 'CLAUDE.md');
    assertNoAncestorSymlinks(defaultMdPath, 'Default Claude CLAUDE.md');
    const defSt = assertNotSymlinkIfExists(defaultMdPath, 'Default Claude CLAUDE.md', 'file');
    if (defSt && defSt.size > 0 && defSt.size <= MAX_CONFIG_BYTES) {
      defaultText = readRegularFileBounded(defaultMdPath, MAX_CONFIG_BYTES, 'Default Claude CLAUDE.md');
    }
  } catch {
    defaultText = '';
  }

  if (!defaultText.trim()) {
    return {
      changed: false,
      isSecondary: true,
      inheritedDefaultClaudeMd: false,
      deduplicatedBlocks: false,
      path: claudeMdPath,
    };
  }

  const existing = existingStat
    ? readRegularFileBounded(claudeMdPath, MAX_CONFIG_BYTES, 'Claude CLAUDE.md')
    : '';

  let bodyText = existing.trim();
  let deduplicatedBlocks = false;

  const managedBlocks = [
    [CLAUDE_BRIDGE_START, CLAUDE_BRIDGE_END],
    [LEGACY_GRAPH_NAV_START, LEGACY_GRAPH_NAV_END],
  ];
  for (const [startMarker, endMarker] of managedBlocks) {
    if (defaultText.includes(startMarker) && defaultText.includes(endMarker)) {
      const stripped = stripManagedFencedBlock(bodyText, startMarker, endMarker);
      if (stripped.removed) {
        bodyText = stripped.content.trim();
        deduplicatedBlocks = true;
      }
    }
  }

  if (!hasClaudeDefaultImport(bodyText, resolvedDefaultRoot)) {
    bodyText = bodyText
      ? `${CLAUDE_DEFAULT_IMPORT_LINE}\n\n${bodyText}`
      : CLAUDE_DEFAULT_IMPORT_LINE;
  }

  const next = `${bodyText.trimEnd()}\n`;
  if (existingStat && next === existing) {
    return {
      changed: false,
      isSecondary: true,
      inheritedDefaultClaudeMd: true,
      deduplicatedBlocks,
      path: claudeMdPath,
    };
  }

  writeAtomicNoFollow(claudeMdPath, next, 'Claude CLAUDE.md', 0o600);
  return {
    changed: true,
    isSecondary: true,
    inheritedDefaultClaudeMd: true,
    deduplicatedBlocks,
    path: claudeMdPath,
  };
}

// ---------------------------------------------------------------------------
// Per-Harness Sync Drivers (All 9 Compatible AI Coding Harnesses)
// ---------------------------------------------------------------------------

function syncSingleClaudeConfigRoot(claudeRoot, binPath, home, version, commitSha, opts) {
  const pluginsRoot = path.join(claudeRoot, 'plugins');
  const actions = [];
  const profileEnv = { ...(opts.env || process.env), CLAUDE_CONFIG_DIR: claudeRoot };

  if (binPath) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], profileEnv);
    runCliSafe(binPath, ['plugin', 'marketplace', 'update', PLUGIN_ID], profileEnv);
    const up = runCliSafe(binPath, ['plugin', 'update', `${PLUGIN_ID}@${PLUGIN_ID}`], profileEnv);
    const cliRes = up.ok
      ? up
      : runCliSafe(binPath, ['plugin', 'install', `${PLUGIN_ID}@${PLUGIN_ID}`], profileEnv);
    if (cliRes.ok) {
      actions.push('CLI updated');
    }
  }

  assertNoAncestorSymlinks(claudeRoot, 'Claude config directory');
  assertNotSymlinkIfExists(claudeRoot, 'Claude config directory', 'dir');
  fs.mkdirSync(pluginsRoot, { recursive: true });

  const nowIso = new Date().toISOString();
  const mpDir = path.join(pluginsRoot, 'marketplaces', PLUGIN_ID);
  copyTreeSafe(ROOT, mpDir, SYNC_ITEMS, 'Claude marketplace directory');

  const cacheParent = path.join(pluginsRoot, 'cache', PLUGIN_ID, PLUGIN_ID);
  const targetCacheDir = path.join(cacheParent, version);
  copyTreeSafe(ROOT, targetCacheDir, SYNC_ITEMS, 'Claude plugin cache directory');

  const pruned = pruneSupersededVersions({
    home,
    version,
    env: profileEnv,
    pluginId: PLUGIN_ID,
    harnesses: ['claude'],
  });

  const skillRes =
    opts.noHooks && !opts.mirrorSkills
      ? { mirrored: [], pruned: [] }
      : syncStandaloneSkills(ROOT, path.join(claudeRoot, 'skills'), getRepoSkillNames(ROOT), {
          mirrorSkills: Boolean(opts.mirrorSkills),
          label: 'Claude standalone skills directory',
        });

  const knownMpFile = path.join(pluginsRoot, 'known_marketplaces.json');
  const known = readJsonObjectFile(knownMpFile, 'Claude known_marketplaces.json', {});
  known[PLUGIN_ID] = {
    source: { source: 'github', repo: REPO_SLUG },
    installLocation: mpDir,
    lastUpdated: nowIso,
  };
  writeAtomicNoFollow(knownMpFile, JSON.stringify(known, null, 2) + '\n', 'Claude known_marketplaces.json', 0o600);

  const installedFile = path.join(pluginsRoot, 'installed_plugins.json');
  const data = readJsonObjectFile(installedFile, 'Claude installed_plugins.json', { version: 2, plugins: {} });
  if (data.plugins !== undefined && !isPlainObject(data.plugins)) {
    throw new Error('Invalid Claude installed_plugins.json: expected "plugins" to be an object');
  }
  data.plugins = data.plugins || {};
  const key = `${PLUGIN_ID}@${PLUGIN_ID}`;
  const prevEntry = Array.isArray(data.plugins[key]) && isPlainObject(data.plugins[key][0]) ? data.plugins[key][0] : null;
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
  writeAtomicNoFollow(installedFile, JSON.stringify(data, null, 2) + '\n', 'Claude installed_plugins.json', 0o600);

  const settingsFile = path.join(claudeRoot, 'settings.json');
  const s = readJsonObjectFile(settingsFile, 'Claude settings.json', {});
  if (s.enabledPlugins !== undefined && !isPlainObject(s.enabledPlugins)) {
    throw new Error('Invalid Claude settings.json: expected "enabledPlugins" to be an object');
  }
  if (s.extraKnownMarketplaces !== undefined && !isPlainObject(s.extraKnownMarketplaces)) {
    throw new Error('Invalid Claude settings.json: expected "extraKnownMarketplaces" to be an object');
  }
  s.enabledPlugins = s.enabledPlugins || {};
  s.enabledPlugins[`${PLUGIN_ID}@${PLUGIN_ID}`] = !opts.noHooks;
  s.extraKnownMarketplaces = s.extraKnownMarketplaces || {};
  s.extraKnownMarketplaces[PLUGIN_ID] = {
    source: { source: 'github', repo: REPO_SLUG },
  };
  writeAtomicNoFollow(settingsFile, JSON.stringify(s, null, 2) + '\n', 'Claude settings.json', 0o600);

  const claudeMdSync = syncSecondaryClaudeMdImport(claudeRoot, home, { env: opts.env });

  const notes = [];
  if (opts.noHooks) notes.push('managed/no-hooks');
  if (pruned.claude.length > 0) notes.push(`pruned ${pruned.claude.length} old`);
  if (skillRes.pruned.length > 0) notes.push(`pruned ${skillRes.pruned.length} dup skills`);
  if (skillRes.mirrored.length > 0) notes.push(`mirrored ${skillRes.mirrored.length} skills`);
  if (claudeMdSync.deduplicatedBlocks) notes.push('deduplicated CLAUDE.md');

  return {
    claudeRoot,
    actions,
    notes,
    claudeMdSync,
  };
}

function syncClaudeCode(binPath, home, version, commitSha, opts) {
  const roots = discoverClaudeConfigRoots(home, opts.env, binPath);
  if (roots.length === 0) {
    return {
      id: 'claude',
      harness: HARNESS_DISPLAY_LABELS.claude,
      detected: false,
      status: 'skipped',
      action: 'skipped (not installed)',
    };
  }
  const profileNames = roots.map((r) => path.basename(r));
  const profileSuffix =
    roots.length > 1 ? ` across ${roots.length} profiles (${profileNames.join(', ')})` : '';

  if (opts.dryRun) {
    return {
      id: 'claude',
      harness: HARNESS_DISPLAY_LABELS.claude,
      detected: true,
      status: 'would-sync',
      binary: binPath || roots[0],
      profiles: profileNames,
      action: `would update${profileSuffix} to v${version} and prune superseded cache versions`,
    };
  }

  let cliUpdated = false;
  const allNotes = [];
  for (const claudeRoot of roots) {
    const synced = syncSingleClaudeConfigRoot(claudeRoot, binPath, home, version, commitSha, opts);
    if (synced.actions.includes('CLI updated')) cliUpdated = true;
    for (const note of synced.notes) {
      if (!allNotes.includes(note)) allNotes.push(note);
    }
  }

  const actions = [];
  if (cliUpdated) actions.push('CLI updated');
  actions.push(
    `cache & marketplace synced${profileSuffix} -> v${version}${allNotes.length > 0 ? ` (${allNotes.join(', ')})` : ''}`
  );

  return {
    id: 'claude',
    harness: HARNESS_DISPLAY_LABELS.claude,
    detected: true,
    status: 'synced',
    binary: binPath || roots[0],
    profiles: profileNames,
    action: actions.join(' · '),
  };
}

function syncCodex(binPath, home, version, opts) {
  migrateCodexConfig({ home, env: opts.env, binary: binPath, dryRun: opts.dryRun });
  const codexRoot = (opts.env && opts.env.CODEX_HOME) || path.join(home, '.codex');
  const hasDir = fs.existsSync(codexRoot);
  if (!binPath && !hasDir) {
    return {
      id: 'codex',
      harness: HARNESS_DISPLAY_LABELS.codex,
      detected: false,
      status: 'skipped',
      action: 'skipped (not installed)',
    };
  }
  if (opts.dryRun) {
    return {
      id: 'codex',
      harness: HARNESS_DISPLAY_LABELS.codex,
      detected: true,
      status: 'would-sync',
      binary: binPath || codexRoot,
      action: `would update to v${version} and prune superseded caches`,
    };
  }

  const actions = [];
  if (binPath) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    const addRes = runCliSafe(binPath, ['plugin', 'add', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    if (addRes.ok) {
      actions.push('CLI updated');
    }
  }

  assertNoAncestorSymlinks(codexRoot, 'Codex home directory');
  assertNotSymlinkIfExists(codexRoot, 'Codex home directory', 'dir');
  fs.mkdirSync(codexRoot, { recursive: true });

  const cacheParent = path.join(codexRoot, 'plugins', 'cache', PLUGIN_ID, PLUGIN_ID);
  const targetCacheDir = path.join(cacheParent, version);
  copyTreeSafe(ROOT, targetCacheDir, SYNC_ITEMS, 'Codex plugin cache directory');

  const pruned = pruneSupersededVersions({
    home,
    version,
    env: opts.env,
    pluginId: PLUGIN_ID,
    harnesses: ['codex'],
  });

  const skillRes = syncStandaloneSkills(ROOT, path.join(codexRoot, 'skills'), getRepoSkillNames(ROOT), {
    mirrorSkills: Boolean(opts.mirrorSkills),
    label: 'Codex standalone skills directory',
  });

  const configToml = path.join(codexRoot, 'config.toml');
  assertNoAncestorSymlinks(configToml, 'Codex config.toml');
  const existingCfgStat = assertNotSymlinkIfExists(configToml, 'Codex config.toml', 'file');
  const rawToml = existingCfgStat ? readRegularFileBounded(configToml, MAX_CONFIG_BYTES, 'Codex config.toml') : '';
  const mergedToml = mergeCodexConfigToml(rawToml, PLUGIN_ID, REPO_GIT_URL);
  if (!existingCfgStat || mergedToml !== rawToml) {
    writeAtomicNoFollow(configToml, mergedToml, 'Codex config.toml', 0o600);
  }

  const notes = [];
  if (pruned.codex.length > 0) notes.push(`pruned ${pruned.codex.length} stale`);
  if (skillRes.pruned.length > 0) notes.push(`pruned ${skillRes.pruned.length} dup skills`);
  if (skillRes.mirrored.length > 0) notes.push(`mirrored ${skillRes.mirrored.length} skills`);

  actions.push(`cache & config synced -> v${version}${notes.length > 0 ? ` (${notes.join(', ')})` : ''}`);

  return {
    id: 'codex',
    harness: HARNESS_DISPLAY_LABELS.codex,
    detected: true,
    status: 'synced',
    binary: binPath || codexRoot,
    action: actions.join(' · '),
  };
}

function syncGrok(binPath, home, version, commitSha, opts) {
  const grokRoot = path.join(home, '.grok');
  const hasDir = fs.existsSync(grokRoot);
  if (!binPath && !hasDir) {
    return {
      id: 'grok',
      harness: HARNESS_DISPLAY_LABELS.grok,
      detected: false,
      status: 'skipped',
      action: 'skipped (not installed)',
    };
  }
  if (opts.dryRun) {
    return {
      id: 'grok',
      harness: HARNESS_DISPLAY_LABELS.grok,
      detected: true,
      status: 'would-sync',
      binary: binPath || grokRoot,
      action: `would update to v${version} and prune duplicate installs`,
    };
  }

  const actions = [];
  if (binPath) {
    const cliRes = runCliSafe(binPath, ['plugin', 'install', REPO_SLUG, '--trust'], opts.env);
    if (cliRes.ok) {
      actions.push('CLI updated');
    }
  }

  assertNoAncestorSymlinks(grokRoot, 'Grok config directory');
  assertNotSymlinkIfExists(grokRoot, 'Grok config directory', 'dir');

  const nowIso = new Date().toISOString();
  const installedDir = path.join(grokRoot, 'installed-plugins');
  assertNoAncestorSymlinks(installedDir, 'Grok installed-plugins directory');
  assertNotSymlinkIfExists(installedDir, 'Grok installed-plugins directory', 'dir');
  fs.mkdirSync(installedDir, { recursive: true });

  const entries = fs
    .readdirSync(installedDir, { withFileTypes: true })
    .filter((d) => !d.isSymbolicLink() && d.isDirectory() && (d.name === PLUGIN_ID || d.name.startsWith(`${PLUGIN_ID}-`)))
    .map((d) => d.name)
    .filter((name) => !/(?:^|[-_])(stale|old|tmp|bak|backup)(?:$|[-_])/i.test(name));
  const targetFolder = entries.find((n) => n !== `${PLUGIN_ID}-local`) || entries[0] || `${PLUGIN_ID}-local`;
  const targetPath = path.join(installedDir, targetFolder);
  copyTreeSafe(ROOT, targetPath, SYNC_ITEMS, 'Grok installed plugin directory');

  const regFile = path.join(installedDir, 'registry.json');
  const reg = readJsonObjectFile(regFile, 'Grok registry.json', { version: 1, repos: {} });
  if (reg.repos !== undefined && !isPlainObject(reg.repos)) {
    throw new Error('Invalid Grok registry.json: expected "repos" to be an object');
  }
  reg.version = reg.version || 1;
  reg.repos = reg.repos || {};
  const existing = isPlainObject(reg.repos[targetFolder]) ? reg.repos[targetFolder] : null;
  reg.repos[targetFolder] = {
    kind: {
      type: 'Git',
      url: REPO_URL,
      commit: commitSha || (existing && isPlainObject(existing.kind) && existing.kind.commit) || 'HEAD',
    },
    installed_at: (existing && existing.installed_at) || nowIso,
    updated_at: nowIso,
    path: targetPath,
    plugins: { [PLUGIN_ID]: {} },
  };
  writeAtomicNoFollow(regFile, JSON.stringify(reg, null, 2) + '\n', 'Grok registry.json', 0o600);

  const pruned = pruneSupersededVersions({
    home,
    version,
    env: opts.env,
    pluginId: PLUGIN_ID,
    grokCanonicalFolder: targetFolder,
    harnesses: ['grok'],
  });

  const skillRes = syncStandaloneSkills(ROOT, path.join(grokRoot, 'skills'), getRepoSkillNames(ROOT), {
    mirrorSkills: Boolean(opts.mirrorSkills),
    label: 'Grok standalone skills directory',
  });

  const notes = [];
  if (pruned.grok.length > 0) notes.push(`pruned ${pruned.grok.length} stale`);
  if (skillRes.pruned.length > 0) notes.push(`pruned ${skillRes.pruned.length} dup skills`);
  if (skillRes.mirrored.length > 0) notes.push(`mirrored ${skillRes.mirrored.length} skills`);

  actions.push(`synced ${targetFolder} -> v${version}${notes.length > 0 ? ` (${notes.join(', ')})` : ''}`);

  const cfgFile = path.join(grokRoot, 'config.toml');
  assertNoAncestorSymlinks(cfgFile, 'Grok config.toml');
  const existingCfgStat = assertNotSymlinkIfExists(cfgFile, 'Grok config.toml', 'file');
  const raw = existingCfgStat ? readRegularFileBounded(cfgFile, MAX_CONFIG_BYTES, 'Grok config.toml') : '';
  const merged = mergeGrokEnabledPluginsToml(raw, PLUGIN_ID);
  if (!existingCfgStat || merged !== raw) {
    writeAtomicNoFollow(cfgFile, merged, 'Grok config.toml', 0o600);
    actions.push('enabled in config.toml');
  }

  return {
    id: 'grok',
    harness: HARNESS_DISPLAY_LABELS.grok,
    detected: true,
    status: 'synced',
    binary: binPath || grokRoot,
    action: actions.join(' · '),
  };
}

function syncAntigravity(binPath, home, version, opts = {}) {
  const agyPluginsRoot = path.join(home, '.gemini', 'config', 'plugins');
  const agyPluginDir = path.join(agyPluginsRoot, PLUGIN_ID);
  const hasDir = fs.existsSync(agyPluginsRoot);
  const antigravityMode = resolveAntigravityMode(opts, opts && opts.env);
  if (!binPath && !hasDir) {
    return {
      id: 'antigravity',
      harness: HARNESS_DISPLAY_LABELS.antigravity,
      detected: false,
      status: 'skipped',
      action: 'skipped (not installed)',
    };
  }
  if (opts.dryRun) {
    return {
      id: 'antigravity',
      harness: HARNESS_DISPLAY_LABELS.antigravity,
      detected: true,
      status: 'would-sync',
      binary: binPath || agyPluginDir,
      antigravityMode,
      action: `would update to v${version} (mode=${antigravityMode})`,
    };
  }

  if (binPath) {
    runCliSafe(binPath, ['plugin', 'install', REPO_URL], opts.env);
  }
  assertNoAncestorSymlinks(agyPluginDir, 'Antigravity plugin directory');
  fs.mkdirSync(agyPluginsRoot, { recursive: true });
  copyTreeSafe(ROOT, agyPluginDir, SYNC_ITEMS, 'Antigravity plugin directory');
  applyAntigravityPluginMode(agyPluginDir, antigravityMode);
  syncAntigravityGlobalRule(home, antigravityMode);

  return {
    id: 'antigravity',
    harness: HARNESS_DISPLAY_LABELS.antigravity,
    detected: true,
    status: 'synced',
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
    return {
      id: 'gemini',
      harness: HARNESS_DISPLAY_LABELS.gemini,
      detected: false,
      status: 'skipped',
      action: 'skipped (not installed)',
    };
  }
  if (opts.dryRun) {
    return {
      id: 'gemini',
      harness: HARNESS_DISPLAY_LABELS.gemini,
      detected: true,
      status: 'would-sync',
      binary: binPath || geminiExtRoot,
      action: `would update to v${version}`,
    };
  }

  const extDir = path.join(geminiExtRoot, PLUGIN_ID);
  assertNoAncestorSymlinks(extDir, 'Gemini extension directory');
  fs.mkdirSync(geminiExtRoot, { recursive: true });
  copyTreeSafe(ROOT, extDir, SYNC_ITEMS, 'Gemini extension directory');

  return {
    id: 'gemini',
    harness: HARNESS_DISPLAY_LABELS.gemini,
    detected: true,
    status: 'synced',
    binary: binPath || extDir,
    action: `synced ~/.gemini/extensions/${PLUGIN_ID} -> v${version}`,
  };
}

function syncCopilotCli(binPath, home, version, opts) {
  const copilotRoot = path.join(home, '.copilot');
  const copilotPluginsRoot = path.join(copilotRoot, 'plugins');
  const hasDir = fs.existsSync(copilotRoot) || fs.existsSync(copilotPluginsRoot);
  if (!binPath && !hasDir) {
    return {
      id: 'copilot',
      harness: HARNESS_DISPLAY_LABELS.copilot,
      detected: false,
      status: 'skipped',
      action: 'skipped (not installed)',
    };
  }
  if (opts.dryRun) {
    return {
      id: 'copilot',
      harness: HARNESS_DISPLAY_LABELS.copilot,
      detected: true,
      status: 'would-sync',
      binary: binPath || copilotPluginsRoot,
      action: `would update to v${version}`,
    };
  }

  const actions = [];
  if (binPath) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    const up = runCliSafe(binPath, ['plugin', 'update', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    const cliRes = up.ok
      ? up
      : runCliSafe(binPath, ['plugin', 'install', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    if (cliRes.ok) {
      actions.push('CLI updated');
    }
  }

  const targetPluginDir = path.join(copilotPluginsRoot, PLUGIN_ID);
  assertNoAncestorSymlinks(targetPluginDir, 'Copilot plugin directory');
  fs.mkdirSync(copilotPluginsRoot, { recursive: true });
  copyTreeSafe(ROOT, targetPluginDir, SYNC_ITEMS, 'Copilot plugin directory');
  actions.push(`synced ~/.copilot/plugins/${PLUGIN_ID}`);

  return {
    id: 'copilot',
    harness: HARNESS_DISPLAY_LABELS.copilot,
    detected: true,
    status: 'synced',
    binary: binPath || copilotPluginsRoot,
    action: `${actions.join(' · ')} -> v${version}`,
  };
}

function syncPi(bins, home, version, opts) {
  const piBin = bins.pi || bins.omp;
  const piDir = path.join(home, '.pi', 'agent', 'extensions');
  if (!piBin && !fs.existsSync(piDir)) {
    return {
      id: 'pi',
      harness: HARNESS_DISPLAY_LABELS.pi,
      detected: false,
      status: 'skipped',
      action: 'skipped (not installed)',
    };
  }
  if (opts.dryRun) {
    return {
      id: 'pi',
      harness: HARNESS_DISPLAY_LABELS.pi,
      detected: true,
      status: 'would-sync',
      binary: piBin || piDir,
      action: `would sync pi-extension -> v${version}`,
    };
  }

  const actions = [];
  if (piBin) {
    const cliRes = runCliSafe(piBin, ['install', ROOT], opts.env);
    if (cliRes.ok) {
      actions.push('CLI updated');
    }
  }
  const targetDir = path.join(piDir, PLUGIN_ID);
  assertNoAncestorSymlinks(targetDir, 'Pi extension directory');
  fs.mkdirSync(piDir, { recursive: true });
  copyTreeSafe(ROOT, targetDir, SYNC_ITEMS, 'Pi extension directory');
  actions.push(`synced pi-extension -> v${version}`);

  return {
    id: 'pi',
    harness: HARNESS_DISPLAY_LABELS.pi,
    detected: true,
    status: 'synced',
    binary: piBin || piDir,
    action: actions.join(' · '),
  };
}

function syncOpenCode(bins, home, version, opts) {
  const ocBin = bins.opencode || bins.kilo;
  const ocRoot =
    opts.env && opts.env.XDG_CONFIG_HOME
      ? path.join(opts.env.XDG_CONFIG_HOME, 'opencode')
      : path.join(home, '.config', 'opencode');
  const ocDir = path.join(ocRoot, 'plugins');
  if (!ocBin && !fs.existsSync(ocRoot)) {
    return {
      id: 'opencode',
      harness: HARNESS_DISPLAY_LABELS.opencode,
      detected: false,
      status: 'skipped',
      action: 'skipped (not installed)',
    };
  }
  if (opts.dryRun) {
    return {
      id: 'opencode',
      harness: HARNESS_DISPLAY_LABELS.opencode,
      detected: true,
      status: 'would-sync',
      binary: ocBin || ocDir,
      action: `would sync ${PLUGIN_ID}.mjs -> v${version}`,
    };
  }
  const srcPlugin = path.join(ROOT, '.opencode', 'plugins', `${PLUGIN_ID}.mjs`);
  const destPlugin = path.join(ocDir, `${PLUGIN_ID}.mjs`);
  assertNoAncestorSymlinks(destPlugin, 'OpenCode plugin file');
  const content = readRegularFileBounded(srcPlugin, MAX_CONFIG_BYTES, 'OpenCode plugin source');
  writeAtomicNoFollow(destPlugin, content, 'OpenCode plugin file', 0o600);

  return {
    id: 'opencode',
    harness: HARNESS_DISPLAY_LABELS.opencode,
    detected: true,
    status: 'synced',
    binary: ocBin || ocDir,
    action: `synced ${PLUGIN_ID}.mjs -> v${version}`,
  };
}

function syncPiAndOpenCode(bins, home, version, opts) {
  return [syncPi(bins, home, version, opts), syncOpenCode(bins, home, version, opts)];
}

// ---------------------------------------------------------------------------
// Canon §4.5 Atomic Drop-In Presence Registry ($CREW_CONFIG_DIR/registry/)
// ---------------------------------------------------------------------------

function readAndValidateOwnPersonaManifest(manifestPath = path.join(ROOT, PERSONA_MANIFEST_FILE)) {
  const rawText = readRegularFileBounded(manifestPath, MAX_DESCRIPTOR_BYTES, PERSONA_MANIFEST_FILE);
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

  assertNoAncestorSymlinks(descriptorPath, 'persona descriptor');
  assertNoAncestorSymlinks(presencePath, 'presence log');

  fs.mkdirSync(personasDir, { recursive: true, mode: 0o700 });

  // Strip repo-local installerTargets and tooling before persisting the drop-in descriptor so
  // Rust #[serde(deny_unknown_fields)] in registry_discovery.rs accepts it cleanly.
  const descriptor = { ...manifest };
  delete descriptor.installerTargets;
  delete descriptor.tooling;

  const descriptorJson = JSON.stringify(descriptor, null, 2) + '\n';
  const descriptorBytes = Buffer.byteLength(descriptorJson, 'utf8');
  if (descriptorBytes > MAX_DESCRIPTOR_BYTES) {
    throw new Error(`Serialized persona descriptor exceeds ${MAX_DESCRIPTOR_BYTES} bytes (${descriptorBytes})`);
  }

  writeAtomicNoFollow(descriptorPath, descriptorJson, 'persona descriptor', 0o600);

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
  appendFileNoFollow(presencePath, presenceLine, 'presence log', 0o600);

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

function parseHarnessFlagValue(rawValue, flagName = '--harness') {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    throw new Error(
      `Invalid ${flagName}: expected non-empty harness ID(s) from ${SUPPORTED_HARNESS_IDS.join(', ')}`
    );
  }
  const parts = rawValue.split(',');
  const parsed = [];
  for (const part of parts) {
    const id = part.trim();
    if (!id) {
      throw new Error(
        `Invalid ${flagName}: empty harness ID in "${rawValue}". Allowed: ${SUPPORTED_HARNESS_IDS.join(', ')}`
      );
    }
    if (!SUPPORTED_HARNESS_SET.has(id)) {
      throw new Error(
        `Invalid ${flagName}: unknown harness "${id}". Allowed: ${SUPPORTED_HARNESS_IDS.join(', ')}`
      );
    }
    parsed.push(id);
  }
  return parsed;
}

function normalizeTargetHarnesses(rawHarnesses) {
  if (rawHarnesses === undefined || rawHarnesses === null) {
    return null;
  }
  if (typeof rawHarnesses === 'string') {
    return [...new Set(parseHarnessFlagValue(rawHarnesses, '--harness'))];
  }
  if (!Array.isArray(rawHarnesses) || rawHarnesses.length === 0) {
    throw new Error(
      `Invalid --harness: expected non-empty harness ID(s) from ${SUPPORTED_HARNESS_IDS.join(', ')}`
    );
  }
  const normalized = [];
  for (const entry of rawHarnesses) {
    if (typeof entry !== 'string') {
      throw new Error(
        `Invalid --harness: expected string harness ID from ${SUPPORTED_HARNESS_IDS.join(', ')}`
      );
    }
    normalized.push(...parseHarnessFlagValue(entry, '--harness'));
  }
  return [...new Set(normalized)];
}

function parseCliArgs(argv = []) {
  const opts = {
    dryRun: false,
    json: false,
    pull: false,
    noPull: false,
    noHooks: false,
    mirrorSkills: false,
    help: false,
    harnesses: undefined,
    sloptimizeMode: undefined,
    graphNavigationMode: undefined,
    antigravityMode: undefined,
  };
  const selectedHarnesses = [];
  let hasHarnessFlag = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--pull') {
      opts.pull = true;
      opts.noPull = false;
    } else if (arg === '--no-pull') {
      opts.noPull = true;
      opts.pull = false;
    } else if (arg === '--no-hooks') {
      opts.noHooks = true;
    } else if (arg === '--mirror-skills') {
      opts.mirrorSkills = true;
    } else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--harness' || arg === '--harnesses') {
      if (i + 1 >= argv.length) {
        throw new Error(
          `Invalid ${arg}: expected non-empty harness ID(s) from ${SUPPORTED_HARNESS_IDS.join(', ')}`
        );
      }
      hasHarnessFlag = true;
      selectedHarnesses.push(...parseHarnessFlagValue(String(argv[++i]), arg));
    } else if (arg.startsWith('--harness=')) {
      hasHarnessFlag = true;
      selectedHarnesses.push(...parseHarnessFlagValue(arg.slice('--harness='.length), '--harness'));
    } else if (arg.startsWith('--harnesses=')) {
      hasHarnessFlag = true;
      selectedHarnesses.push(...parseHarnessFlagValue(arg.slice('--harnesses='.length), '--harnesses'));
    } else if (arg === '--sloptimize') opts.sloptimizeMode = 'enabled';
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

  if (hasHarnessFlag) {
    opts.harnesses = [...new Set(selectedHarnesses)];
  }

  return opts;
}

function formatCliHelp() {
  return [
    'Usage: node scripts/install-all.js [options]',
    '',
    'Options:',
    '  --harness <id[,id...]>                Target specific harness(es) only (repeatable/CSV; alias: --harnesses)',
    `                                        Allowed: ${SUPPORTED_HARNESS_IDS.join(', ')}`,
    '  --dry-run                             Preview sync without modifying files',
    '  --json                                Print machine-readable JSON report',
    '  --pull                                Fast-forward pull origin/main before syncing (only on clean main branch)',
    '  --no-pull                             Skip git pull before syncing harnesses (default)',
    '  --no-hooks                            Skip eager per-persona hook activation (managed mode; also via CREW_MANAGED_INSTALL=1)',
    '  --mirror-skills                       Also mirror standalone skills/* dirs into harness ~/.<harness>/skills/ (default: off, prunes duplicates)',
    '  --sloptimize[=auto|enabled|disabled]  Configure SlopTimize (`st`) mode (default: CREW_SLOPTIMIZE_MODE or auto)',
    '  --no-sloptimize                       Disable SlopTimize (`st`) prefixing and prompt lazy-load',
    '  --graph-nav[=auto|enabled|disabled]   Configure CrewGraph (`crew-graph`) graph-nav mode (default: CREW_GRAPH_NAVIGATION_MODE or auto)',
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
  const autoPull = options.autoPull === true && !dryRun;
  const noHooks =
    options.noHooks === true || String((env && env.CREW_MANAGED_INSTALL) || '').trim() === '1';
  const mirrorSkills = options.mirrorSkills === true;
  const home = getHomeDir(env);

  const rawTargets = options.harnesses !== undefined ? options.harnesses : options.targetHarnesses;
  const targetHarnesses = normalizeTargetHarnesses(rawTargets);
  const targetSet = targetHarnesses ? new Set(targetHarnesses) : null;
  const isSelected = (harnessId) => !targetSet || targetSet.has(harnessId);

  const antigravityMode = resolveAntigravityMode(options, env);

  const tooling = resolveInstallerToolingOptions({
    env,
    sloptimizeMode: options.sloptimizeMode,
    graphNavigationMode: options.graphNavigationMode,
    sloptimizePromptPath: options.sloptimizePromptPath,
    graphNavigationPromptPath: options.graphNavigationPromptPath,
  });

  const gitBin = findBinaryOnPath('git', env);
  const pullStatus = autoPull
    ? maybeAutoPullRepo(ROOT, { gitBin, env })
    : { attempted: false, ok: false, status: 'disabled' };

  const version = readCurrentVersion();
  const commitSha = getLatestCommitSha(env);

  const bins = {
    claude: isSelected('claude') ? findBinaryOnPath('claude', env) : null,
    codex: isSelected('codex') ? findBinaryOnPath('codex', env) : null,
    copilot: isSelected('copilot') ? findBinaryOnPath('copilot', env) : null,
    grok: isSelected('grok') ? findBinaryOnPath('grok', env) : null,
    agy: isSelected('antigravity') ? findBinaryOnPath('agy', env) : null,
    gemini: isSelected('gemini') ? findBinaryOnPath('gemini', env) : null,
    pi: isSelected('pi') ? findBinaryOnPath('pi', env) : null,
    omp: isSelected('pi') ? findBinaryOnPath('omp', env) : null,
    opencode: isSelected('opencode') ? findBinaryOnPath('opencode', env) : null,
    kilo: isSelected('opencode') ? findBinaryOnPath('kilo', env) : null,
  };

  const opts = { env, dryRun, antigravityMode, mirrorSkills, noHooks };
  const harnessRunners = [
    ['claude', () => syncClaudeCode(bins.claude, home, version, commitSha, opts)],
    ['codex', () => syncCodex(bins.codex, home, version, opts)],
    ['grok', () => syncGrok(bins.grok, home, version, commitSha, opts)],
    ['antigravity', () => syncAntigravity(bins.agy, home, version, opts)],
    ['gemini', () => syncGeminiCli(bins.gemini, home, version, opts)],
    ['copilot', () => syncCopilotCli(bins.copilot, home, version, opts)],
    ['pi', () => syncPi(bins, home, version, opts)],
    ['opencode', () => syncOpenCode(bins, home, version, opts)],
    [
      'cursor',
      () =>
        syncCursorHarness({
          rootDir: ROOT,
          pluginId: PLUGIN_ID,
          version,
          env,
          home,
          dryRun,
          syncItems: SYNC_ITEMS,
          mirrorSkills,
          noHooks,
        }),
    ],
  ];

  const results = [];
  for (const [harnessId, run] of harnessRunners) {
    if (!isSelected(harnessId)) continue;
    try {
      results.push(run());
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      results.push({
        id: harnessId,
        harness: HARNESS_DISPLAY_LABELS[harnessId] || harnessId,
        detected: true,
        status: 'error',
        error: message,
        action: `error: ${message}`,
      });
    }
  }

  const registry = registerPersonaPresence({ env, dryRun });
  const toolingConfig = writePersistedToolingConfig(tooling, { env, dryRun });

  return {
    version,
    platform: `${process.platform} (${os.arch()})`,
    dryRun,
    antigravityMode,
    mirrorSkills,
    pullStatus,
    ...(targetHarnesses ? { targetHarnesses } : {}),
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
    const icon = r.status === 'error' ? '✗' : r.detected ? '✓' : '○';
    const label = r.harness || HARNESS_DISPLAY_LABELS[r.id] || String(r.id || 'unknown');
    const name = label.padEnd(20, ' ');
    lines.push(`  ${icon} ${name} : ${r.action}`);
  }
  lines.push('─'.repeat(86));
  const updatedCount = report.results.filter((r) => r.detected && r.status !== 'error').length;
  const scopeLabel =
    Array.isArray(report.targetHarnesses) && report.targetHarnesses.length > 0
      ? `selected harnesses detected (${report.targetHarnesses.join(', ')})`
      : 'compatible agent harnesses detected';
  lines.push(`  Harnesses updated : ${updatedCount} / ${report.results.length} ${scopeLabel}`);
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
      autoPull: Boolean(cli.pull && !cli.noPull),
      noHooks: Boolean(cli.noHooks),
      mirrorSkills: Boolean(cli.mirrorSkills),
      harnesses: cli.harnesses,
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
  CLAUDE_DEFAULT_IMPORT_LINE,
  CLAUDE_BRIDGE_START,
  CLAUDE_BRIDGE_END,
  SAFE_PERSONA_ID_RE,
  SAFE_WIN_PATHEXT,
  SUPPORTED_HARNESS_IDS,
  HARNESS_DISPLAY_LABELS,
  findBinaryOnPath,
  resolveCmdShim,
  buildSafeSpawnSpec,
  scrubChildEnv,
  maybeAutoPullRepo,
  mergeGrokEnabledPluginsToml,
  mergeCodexConfigToml,
  isClaudeProfileDirectory,
  discoverClaudeConfigRoots,
  hasClaudeDefaultImport,
  syncSecondaryClaudeMdImport,
  pruneDuplicateStandaloneSkills,
  pruneSupersededVersions,
  readAndValidateOwnPersonaManifest,
  registerPersonaPresence,
  parseHarnessFlagValue,
  normalizeTargetHarnesses,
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
