#!/usr/bin/env node
'use strict';
/**
 * CloutChaser Cross-Platform Local CLI Tool Installer (macOS / Linux / Windows).
 *
 * Explicit, user-invoked installer for CloutChaser's local code-graph, JSON, SVG brand card,
 * and media verification utilities (`crew-graph`, `jq`, `svgo`, `resvg`, `ffmpeg`, `sharp`).
 * Never invoked automatically by hooks or engine runs.
 *
 * Option A Graph Ownership Handoff:
 *   - Solo mode (CrewFlashMob absent): installs `crew-graph` from `openasocket/crew-graph`
 *     via SHA-256-verified GitHub Release binaries (with `cargo install --git` fallback).
 *   - CrewFlashMob mode (`$CREW_CONFIG_DIR/graph-owner.json` has `owner: "crew-flashmob"`):
 *     defers default `crew-graph` management cleanly to CrewFlashMob without fighting over
 *     ownership, while allowing explicit `--tools crew-graph` when requested.
 *
 * Security invariants (TinFoil model):
 *   - `shell: false` everywhere with strict argument arrays (zero shell pipes or remote shell scripts)
 *   - SHA-256-verified HTTPS downloads against allowlisted GitHub Release hosts with fail-closed symlink checks
 *   - scrubbed child environment stripping dynamic-linker, Node, Git, and shell-startup injection keys
 *   - zero external npm dependencies; reuses `lib/fs-safe.js` and `engine/spec-loader.js` `boundJsonOutput`
 *   - compact bounded `--json` output (`<= 8192` UTF-8 bytes) with zero raw environment variable leakage
 *   - fail-closed exit code `2` on unknown flags, platforms, categories, or tool IDs
 */

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const {
  getHomeDir,
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  writeAtomicNoFollow,
} = require('../lib/fs-safe');
const { boundJsonOutput, MAX_QUERY_OUTPUT_BYTES } = require('../engine/spec-loader');
const { findSecret } = require('../hooks/guard');
const {
  FLASHMOB_OWNER,
  CREW_GRAPH_REPO_URL,
  readGraphOwner,
  findCrewGraphBinary,
} = require('../hooks/tooling');

const REPO_ROOT = path.resolve(__dirname, '..');
const MAX_JSON_OUTPUT_BYTES = MAX_QUERY_OUTPUT_BYTES; // 8192 UTF-8 bytes
const CREW_GRAPH_RELEASE_BASE_URL = `${CREW_GRAPH_REPO_URL}/releases/latest/download`;
const CREW_GRAPH_GIT_URL = `${CREW_GRAPH_REPO_URL}.git`;
const MIN_CREW_GRAPH_VERSION = '0.4.0';
const DEFAULT_VERSION_TIMEOUT_MS = 3000;
const SEMVER_TOKEN_RE = /^v?(\d{1,5})\.(\d{1,5})\.(\d{1,5})(?:-([0-9A-Za-z.-]{1,32}))?$/;
const MAX_RELEASE_REDIRECTS = 5;
const MAX_CHECKSUMS_BYTES = 256 * 1024;
const MAX_RELEASE_ARCHIVE_BYTES = 16 * 1024 * 1024;
const MAX_RELEASE_BINARY_BYTES = 4 * 1024 * 1024;
const DEFAULT_HTTPS_TIMEOUT_MS = 30000;
const HEX_SHA256_RE = /^[a-f0-9]{64}$/i;
const SAFE_ASSET_NAME_RE = /^[A-Za-z0-9._-]+$/;

const ALLOWED_RELEASE_HOSTS = Object.freeze(new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]));

const CREW_GRAPH_RELEASE_TARGETS = Object.freeze({
  'darwin:arm64': Object.freeze({
    target: 'aarch64-apple-darwin',
    assetName: 'crew-graph-aarch64-apple-darwin.tar.gz',
    archiveFormat: 'tar.gz',
    binaryName: 'crew-graph',
  }),
  'darwin:x64': Object.freeze({
    target: 'x86_64-apple-darwin',
    assetName: 'crew-graph-x86_64-apple-darwin.tar.gz',
    archiveFormat: 'tar.gz',
    binaryName: 'crew-graph',
  }),
  'linux:x64': Object.freeze({
    target: 'x86_64-unknown-linux-gnu',
    assetName: 'crew-graph-x86_64-unknown-linux-gnu.tar.gz',
    archiveFormat: 'tar.gz',
    binaryName: 'crew-graph',
  }),
  'linux:arm64': Object.freeze({
    target: 'aarch64-unknown-linux-gnu',
    assetName: 'crew-graph-aarch64-unknown-linux-gnu.tar.gz',
    archiveFormat: 'tar.gz',
    binaryName: 'crew-graph',
  }),
  'win32:x64': Object.freeze({
    target: 'x86_64-pc-windows-msvc',
    assetName: 'crew-graph-x86_64-pc-windows-msvc.zip',
    archiveFormat: 'zip',
    binaryName: 'crew-graph.exe',
  }),
});

const VALID_CATEGORIES = Object.freeze(new Set(['graph', 'json', 'svg', 'media', 'all']));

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
  'crew-graph': Object.freeze({
    id: 'crew-graph',
    category: 'graph',
    kind: 'cli',
    binaries: Object.freeze(['crew-graph']),
    minVersion: MIN_CREW_GRAPH_VERSION,
    purpose: 'Standalone pure-Rust 25-language code-graph CLI (openasocket/crew-graph) producing .crew/graph.json',
  }),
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
  'crew-graph': Object.freeze({
    homepage: CREW_GRAPH_REPO_URL,
    darwin: Object.freeze([
      Object.freeze({
        manager: 'github-release',
        args: Object.freeze(['crew-graph']),
        note: 'Downloads SHA-256-verified prebuilt crew-graph binary from openasocket/crew-graph releases into ~/.local/bin.',
      }),
      Object.freeze({
        manager: 'cargo',
        args: Object.freeze(['install', '--git', CREW_GRAPH_GIT_URL, '--locked', 'crew-graph']),
        note: 'Builds crew-graph (25 languages, zero external crates) from source into ~/.cargo/bin.',
      }),
    ]),
    linux: Object.freeze([
      Object.freeze({
        manager: 'github-release',
        args: Object.freeze(['crew-graph']),
        note: 'Downloads SHA-256-verified prebuilt crew-graph binary from openasocket/crew-graph releases into ~/.local/bin.',
      }),
      Object.freeze({
        manager: 'cargo',
        args: Object.freeze(['install', '--git', CREW_GRAPH_GIT_URL, '--locked', 'crew-graph']),
        note: 'Builds crew-graph (25 languages, zero external crates) from source into ~/.cargo/bin.',
      }),
    ]),
    win32: Object.freeze([
      Object.freeze({
        manager: 'github-release',
        args: Object.freeze(['crew-graph']),
        note: 'Downloads SHA-256-verified prebuilt crew-graph.exe from openasocket/crew-graph releases into %USERPROFILE%\\.local\\bin.',
      }),
      Object.freeze({
        manager: 'cargo',
        args: Object.freeze(['install', '--git', CREW_GRAPH_GIT_URL, '--locked', 'crew-graph']),
        note: 'Builds crew-graph (25 languages, zero external crates) from source into %USERPROFILE%\\.cargo\\bin.',
      }),
    ]),
  }),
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

function resolveReleaseTarget(platform = process.platform, arch = process.arch) {
  const plat = normalizePlatform(platform);
  const rawArch = String(arch || process.arch).trim().toLowerCase();
  const normArch = rawArch === 'aarch64' ? 'arm64' : rawArch === 'amd64' ? 'x64' : rawArch;
  const key = `${plat}:${normArch}`;
  if (hasOwn(CREW_GRAPH_RELEASE_TARGETS, key)) {
    return CREW_GRAPH_RELEASE_TARGETS[key];
  }
  // Cross-OS dry-run fallback when inspecting another platform from a different arch (e.g., darwin:arm64 -> win32)
  if (plat === 'win32') return CREW_GRAPH_RELEASE_TARGETS['win32:x64'];
  return null;
}

function parseSha256Sums(rawText) {
  const map = new Map();
  const lines = String(rawText || '').split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const firstSpace = line.indexOf(' ');
    const firstTab = line.indexOf('\t');
    let sepIdx = -1;
    if (firstSpace !== -1 && firstTab !== -1) sepIdx = Math.min(firstSpace, firstTab);
    else sepIdx = firstSpace !== -1 ? firstSpace : firstTab;
    if (sepIdx <= 0) continue;
    const digest = line.slice(0, sepIdx).trim().toLowerCase();
    let filename = line.slice(sepIdx).trim();
    if (filename.startsWith('*')) filename = filename.slice(1);
    if (filename.startsWith('./')) filename = filename.slice(2);
    if (!HEX_SHA256_RE.test(digest) || !SAFE_ASSET_NAME_RE.test(filename)) continue;
    map.set(filename, digest);
  }
  return map;
}

function verifyBufferSha256(buffer, expectedHex) {
  const expected = String(expectedHex || '').trim().toLowerCase();
  if (!HEX_SHA256_RE.test(expected)) {
    throw new Error('Invalid expected SHA-256 digest format');
  }
  const actual = crypto.createHash('sha256').update(buffer).digest('hex').toLowerCase();
  const actualBuf = Buffer.from(actual, 'hex');
  const expectedBuf = Buffer.from(expected, 'hex');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    throw new Error(`SHA-256 mismatch: expected ${expected}, got ${actual}`);
  }
  return actual;
}

function extractSingleBinaryFromTarGz(gzBuffer, expectedBinaryName) {
  if (!Buffer.isBuffer(gzBuffer) || gzBuffer.length === 0) {
    throw new Error('Empty .tar.gz archive');
  }
  const tarBuf = zlib.gunzipSync(gzBuffer, { maxOutputLength: MAX_RELEASE_BINARY_BYTES + 131072 });
  let offset = 0;
  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const typeFlag = header[156];
    const sizeOctal = header.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim();
    const size = sizeOctal ? parseInt(sizeOctal, 8) : 0;
    if (!Number.isFinite(size) || size < 0 || size > MAX_RELEASE_BINARY_BYTES) {
      throw new Error(`Invalid tar entry size: ${sizeOctal}`);
    }
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > tarBuf.length) {
      throw new Error('Truncated tar archive entry');
    }

    const cleanName = rawName.replace(/^\.\//, '');
    if (cleanName.includes('..') || cleanName.startsWith('/')) {
      throw new Error(`Unsafe tar entry path: ${rawName}`);
    }
    // Reject symlinks ('2') and hardlinks ('1')
    if (typeFlag === 0x31 || typeFlag === 0x32) {
      throw new Error(`Refusing link entry in release archive: ${rawName}`);
    }
    if ((typeFlag === 0 || typeFlag === 0x30) && cleanName === expectedBinaryName) {
      if (size === 0) throw new Error(`Empty binary entry ${expectedBinaryName} in tar archive`);
      return Buffer.from(tarBuf.subarray(dataStart, dataEnd));
    }

    const padded = Math.ceil(size / 512) * 512;
    offset = dataStart + padded;
  }
  throw new Error(`Expected binary "${expectedBinaryName}" not found in tar.gz archive`);
}

function extractSingleBinaryFromZip(zipBuffer, expectedBinaryName) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw new Error('Invalid or truncated .zip archive');
  }
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const searchStart = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= searchStart; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('ZIP End of Central Directory not found');
  }
  const entryCount = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  let cursor = cdOffset;

  for (let idx = 0; idx < entryCount; idx += 1) {
    if (cursor + 46 > zipBuffer.length || zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Invalid ZIP central directory header');
    }
    const method = zipBuffer.readUInt16LE(cursor + 10);
    const compSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const extAttrs = zipBuffer.readUInt32LE(cursor + 38);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const entryName = zipBuffer.subarray(nameStart, nameStart + nameLen).toString('utf8');
    cursor = nameStart + nameLen + extraLen + commentLen;

    const cleanName = entryName.replace(/^\.\//, '');
    if (cleanName.includes('..') || cleanName.startsWith('/') || cleanName.includes('\\')) {
      throw new Error(`Unsafe zip entry path: ${entryName}`);
    }
    // Check Unix symlink bit (0120000) in external attributes
    const unixMode = (extAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error(`Refusing symlink entry in zip archive: ${entryName}`);
    }
    if (cleanName !== expectedBinaryName) continue;

    if (uncompSize <= 0 || uncompSize > MAX_RELEASE_BINARY_BYTES) {
      throw new Error(`Invalid zip binary size: ${uncompSize}`);
    }
    if (localHeaderOffset + 30 > zipBuffer.length || zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error('Invalid ZIP local file header');
    }
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > zipBuffer.length) {
      throw new Error('Truncated ZIP entry payload');
    }
    const payload = zipBuffer.subarray(dataStart, dataEnd);
    if (method === 0) {
      return Buffer.from(payload);
    }
    if (method === 8) {
      return zlib.inflateRawSync(payload, { maxOutputLength: MAX_RELEASE_BINARY_BYTES });
    }
    throw new Error(`Unsupported ZIP compression method: ${method}`);
  }

  throw new Error(`Expected binary "${expectedBinaryName}" not found in zip archive`);
}

function assertAllowedReleaseUrl(urlString) {
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new Error(`Invalid release URL: ${urlString}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Refusing non-HTTPS release URL: ${parsed.protocol}`);
  }
  if (!ALLOWED_RELEASE_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Refusing untrusted release host: ${parsed.hostname}`);
  }
  return parsed;
}

function fetchHttpsBuffer(urlString, maxBytes, timeoutMs = DEFAULT_HTTPS_TIMEOUT_MS, redirectsLeft = MAX_RELEASE_REDIRECTS) {
  const parsed = assertAllowedReleaseUrl(urlString);
  return new Promise((resolve, reject) => {
    const req = https.get(
      parsed,
      {
        headers: { 'User-Agent': 'cloutchaser-install-tools' },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error('Too many HTTPS redirects'));
            return;
          }
          const nextUrl = new URL(res.headers.location, parsed).toString();
          fetchHttpsBuffer(nextUrl, maxBytes, timeoutMs, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error(`HTTPS ${status} fetching ${parsed.pathname}`));
          return;
        }
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > maxBytes) {
            req.destroy();
            reject(new Error(`Download exceeded maximum allowed size (${maxBytes} bytes)`));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`HTTPS request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
  });
}

function resolveCrewGraphInstallDir(env = process.env) {
  const home = getHomeDir(env);
  if (!home) throw new Error('Unable to resolve HOME directory for crew-graph install');
  return path.join(path.resolve(home), '.local', 'bin');
}

/**
 * Download, SHA-256 verify, extract, and atomically install `crew-graph` from
 * `https://github.com/openasocket/crew-graph/releases/latest/download/`.
 */
async function installCrewGraphFromRelease(options = {}) {
  const env = options.env || process.env;
  const platform = normalizePlatform(options.platform || process.platform);
  const arch = options.arch || process.arch;
  const targetSpec = resolveReleaseTarget(platform, arch);
  if (!targetSpec) {
    throw new Error(`No prebuilt crew-graph release asset available for ${platform}/${arch}`);
  }
  const baseUrl = options.baseUrl || CREW_GRAPH_RELEASE_BASE_URL;
  const fetchFn = options.fetchBufferFn || fetchHttpsBuffer;
  const installDir = options.installDir ? path.resolve(options.installDir) : resolveCrewGraphInstallDir(env);
  const destPath = path.join(installDir, targetSpec.binaryName);
  const stopDir = options.installDir ? path.dirname(installDir) : path.resolve(getHomeDir(env));

  assertNoAncestorSymlinks(destPath, 'crew-graph install path', stopDir);
  assertNotSymlinkIfExists(installDir, 'crew-graph install directory', 'dir');
  assertNotSymlinkIfExists(destPath, 'crew-graph binary', 'file');

  const checksumsUrl = `${baseUrl}/SHA256SUMS.txt`;
  const archiveUrl = `${baseUrl}/${targetSpec.assetName}`;

  const sumsBuf = await fetchFn(checksumsUrl, MAX_CHECKSUMS_BYTES);
  const sumsMap = parseSha256Sums(sumsBuf.toString('utf8'));
  const expectedSha256 = sumsMap.get(targetSpec.assetName);
  if (!expectedSha256) {
    throw new Error(`SHA256SUMS.txt does not contain an entry for ${targetSpec.assetName}`);
  }

  const archiveBuf = await fetchFn(archiveUrl, MAX_RELEASE_ARCHIVE_BYTES);
  const verifiedSha256 = verifyBufferSha256(archiveBuf, expectedSha256);

  const binaryBuf = targetSpec.archiveFormat === 'zip'
    ? extractSingleBinaryFromZip(archiveBuf, targetSpec.binaryName)
    : extractSingleBinaryFromTarGz(archiveBuf, targetSpec.binaryName);

  fs.mkdirSync(installDir, { recursive: true, mode: 0o755 });
  assertNoAncestorSymlinks(destPath, 'crew-graph install path', stopDir);
  writeAtomicNoFollow(destPath, binaryBuf, 'crew-graph binary', 0o755);
  if (platform !== 'win32') {
    fs.chmodSync(destPath, 0o755);
  }

  return {
    ok: true,
    installedPath: destPath,
    assetName: targetSpec.assetName,
    sha256: verifiedSha256,
    bytes: binaryBuf.length,
  };
}

function detectPackageManagers(env = process.env, options = {}) {
  const platform = normalizePlatform(options.platform || process.platform);
  const arch = options.arch || process.arch;
  const detected = {};
  if (options.includeReleaseDownload !== false && resolveReleaseTarget(platform, arch)) {
    detected['github-release'] = 'builtin:https-sha256';
  }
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
  if (toolId === 'crew-graph') {
    const plat = normalizePlatform(options.platform || process.platform);
    if (plat === process.platform) {
      const foundViaHelper = findCrewGraphBinary(env);
      if (foundViaHelper) return foundViaHelper;
    }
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
  arch = process.arch,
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

    if (strat.manager === 'github-release' && toolId === 'crew-graph') {
      const targetSpec = resolveReleaseTarget(plat, arch);
      if (!targetSpec) continue;
      return {
        manager: 'github-release',
        binary: 'github-release',
        args: ['--internal-fetch-crew-graph', '--platform', plat, '--arch', arch],
        display: `github-release ${CREW_GRAPH_RELEASE_BASE_URL}/${targetSpec.assetName} (SHA-256 verified)`,
        note: strat.note || null,
        homepage: recipe.homepage,
        suggestedManagers: [],
      };
    }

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

function isEnclaveBlocked(env = process.env, explicitEnclave = false) {
  if (explicitEnclave === true) return true;
  if (!env || typeof env !== 'object') return false;
  const enc = String(env.CREW_ENCLAVE || '').trim().toLowerCase();
  const noNet = String(env.CREW_NO_NETWORK || '').trim().toLowerCase();
  return enc === '1' || enc === 'true' || enc === 'yes' || noNet === '1' || noNet === 'true' || noNet === 'yes';
}

function parseSemverParts(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  const m = SEMVER_TOKEN_RE.exec(trimmed);
  if (!m) return null;
  return {
    major: Number.parseInt(m[1], 10),
    minor: Number.parseInt(m[2], 10),
    patch: Number.parseInt(m[3], 10),
    prerelease: m[4] || '',
    normalized: `${Number.parseInt(m[1], 10)}.${Number.parseInt(m[2], 10)}.${Number.parseInt(m[3], 10)}${m[4] ? `-${m[4]}` : ''}`,
  };
}

/**
 * Extract a normalized semver string from `crew-graph --version` output
 * (e.g. `crew-graph 0.4.0` -> `0.4.0`). Linear O(N) scan (zero ReDoS).
 */
function parseCrewGraphVersion(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const bounded = raw.slice(0, 512);
  for (const tok of bounded.split(/[\s,();]+/)) {
    if (!tok) continue;
    const parsed = parseSemverParts(tok);
    if (parsed) return parsed.normalized;
  }
  return null;
}

function compareSemver(a, b) {
  const pa = parseSemverParts(String(a || ''));
  const pb = parseSemverParts(String(b || ''));
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  if (pa.prerelease === pb.prerelease) return 0;
  if (!pa.prerelease) return 1;
  if (!pb.prerelease) return -1;
  return pa.prerelease < pb.prerelease ? -1 : 1;
}

/**
 * Offline `<10 ms` binary version probe (`crew-graph --version`, `shell: false`, scrubbed env).
 */
function getCrewGraphVersion(binPath, options = {}) {
  if (typeof binPath !== 'string' || !binPath.trim()) return null;
  const env = options.env || process.env;
  const spawnFn = typeof options.spawnFn === 'function' ? options.spawnFn : spawnSync;
  const timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs > 0
    ? Math.min(options.timeoutMs, 10000)
    : DEFAULT_VERSION_TIMEOUT_MS;
  try {
    const res = spawnFn(binPath, ['--version'], {
      encoding: 'utf8',
      shell: false,
      env: scrubChildEnv(env),
      timeout: timeoutMs,
      maxBuffer: 16 * 1024,
    });
    if (!res || res.error || res.status !== 0) return null;
    return parseCrewGraphVersion(`${String(res.stdout || '')}\n${String(res.stderr || '')}`);
  } catch {
    return null;
  }
}

function buildInstallPlan(options = {}) {
  const env = options.env || process.env;
  const platform = normalizePlatform(options.platform || process.platform);
  const arch = options.arch || process.arch;
  const managers = options.managers || detectPackageManagers(env, {
    platform,
    arch,
    includeDefaultDirs: options.includeDefaultDirs,
    includeReleaseDownload: options.includeReleaseDownload,
  });
  const selectedIds = selectTargetTools({
    tools: options.tools || [],
    categories: options.categories || [],
  });
  const explicitToolSelection = Array.isArray(options.tools) && options.tools.length > 0;
  const noSudo = Boolean(options.noSudo);
  const upgrade = Boolean(options.upgrade);
  const enclave = isEnclaveBlocked(env, Boolean(options.enclave));
  const isRoot = typeof options.isRoot === 'boolean'
    ? options.isRoot
    : (typeof process.getuid === 'function' ? process.getuid() === 0 : false);

  let graphOwner = {
    exists: false,
    owner: null,
    ownedByFlashmob: false,
    ownerFile: '$CREW_CONFIG_DIR/graph-owner.json',
  };
  try {
    graphOwner = readGraphOwner(env, { crewConfigDir: options.crewConfigDir });
  } catch {
    graphOwner = {
      exists: false,
      owner: null,
      ownedByFlashmob: false,
      symlinkRejected: true,
      ownerFile: '$CREW_CONFIG_DIR/graph-owner.json',
    };
  }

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

    const installedVersion =
      installedPath && id === 'crew-graph' && !options.skipVersionProbe
        ? getCrewGraphVersion(installedPath, { env, spawnFn: options.versionSpawnFn })
        : null;
    const minVersion = spec.minVersion || null;
    const outdated = Boolean(
      installedVersion && minVersion && compareSemver(installedVersion, minVersion) < 0
    );

    if (id === 'crew-graph' && graphOwner.ownedByFlashmob && !explicitToolSelection) {
      const outdatedHint = outdated
        ? ` Installed v${installedVersion} is OUTDATED (< v${minVersion}); run \`crew-flashmob graph upgrade\`.`
        : '';
      return {
        id,
        category: spec.category,
        kind: spec.kind,
        binaries: [...spec.binaries],
        purpose: spec.purpose,
        installed: Boolean(installedPath),
        installedPath: installedPath || null,
        installedVersion,
        minVersion,
        outdated,
        action: 'delegated-owner',
        delegatedOwner: FLASHMOB_OWNER,
        manager: null,
        binary: null,
        args: [],
        command: null,
        note: `Graph tooling is owned by crew-flashmob ($CREW_CONFIG_DIR/graph-owner.json); manage via \`crew-flashmob graph status|refresh|upgrade\` (or pass \`--tools crew-graph\` explicitly).${outdatedHint}`,
        homepage: CREW_GRAPH_REPO_URL,
        suggestedManagers: [],
      };
    }

    const plan = resolveInstallCommand(id, { platform, arch, managers, noSudo, isRoot });
    const wantsUpgrade = Boolean(installedPath && upgrade);
    const effectiveArgs = plan
      ? (wantsUpgrade && plan.manager === 'cargo' && !plan.args.includes('--force')
        ? [...plan.args.slice(0, -1), '--force', plan.args[plan.args.length - 1]]
        : [...plan.args])
      : [];
    const effectiveCommand = plan && plan.display
      ? (wantsUpgrade && plan.manager === 'cargo' && !plan.args.includes('--force')
        ? `${plan.manager} ${effectiveArgs.join(' ')}`
        : plan.display)
      : null;

    let action;
    if (installedPath && !wantsUpgrade) {
      action = 'already-installed';
    } else if (enclave) {
      action = 'blocked-enclave';
    } else if (plan && plan.binary) {
      action = wantsUpgrade ? 'upgrade' : 'install';
    } else {
      action = 'manual-required';
    }

    const ownershipNote =
      id === 'crew-graph' && graphOwner.ownedByFlashmob
        ? 'Note: .crew/graph.json is owned by crew-flashmob ($CREW_CONFIG_DIR/graph-owner.json); CloutChaser uses read-only access.'
        : null;
    const outdatedNote =
      outdated && !wantsUpgrade
        ? `Installed v${installedVersion} is OUTDATED (< v${minVersion}); run \`crew-flashmob graph upgrade\` or \`node scripts/install-tools.js --tools crew-graph --upgrade\`.`
        : null;
    const enclaveNote =
      action === 'blocked-enclave'
        ? 'Blocked by --enclave / CREW_ENCLAVE / CREW_NO_NETWORK (local check only).'
        : null;
    const combinedNote = [enclaveNote, plan && plan.note, outdatedNote, ownershipNote].filter(Boolean).join(' ') || null;

    return {
      id,
      category: spec.category,
      kind: spec.kind,
      binaries: [...spec.binaries],
      purpose: spec.purpose,
      installed: Boolean(installedPath),
      installedPath: installedPath || null,
      installedVersion,
      minVersion,
      outdated,
      action,
      delegatedOwner: id === 'crew-graph' && graphOwner.ownedByFlashmob ? FLASHMOB_OWNER : null,
      manager: plan ? plan.manager : null,
      binary: plan ? plan.binary : null,
      args: effectiveArgs,
      command: effectiveCommand,
      note: combinedNote,
      homepage: plan ? plan.homepage : null,
      suggestedManagers: (plan && plan.suggestedManagers) || [],
    };
  });

  return {
    platform,
    arch,
    noSudo,
    upgrade,
    enclave,
    graphOwner: graphOwner.owner,
    ownedByFlashmob: graphOwner.ownedByFlashmob,
    managers: Object.keys(managers).sort(),
    totalSelected: items.length,
    alreadyInstalled: items.filter((i) => i.installed && i.action === 'already-installed').length,
    delegatedToOwner: items.filter((i) => i.action === 'delegated-owner').length,
    toInstall: items.filter((i) => i.action === 'install').length,
    toUpgrade: items.filter((i) => i.action === 'upgrade').length,
    blockedEnclave: items.filter((i) => i.action === 'blocked-enclave').length,
    outdatedCount: items.filter((i) => i.outdated).length,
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
    if (item.action === 'delegated-owner') {
      const rec = { ...item, status: 'delegated-owner', ok: true };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }
    if (item.action === 'already-installed') {
      const rec = { ...item, status: 'skipped-installed', ok: true };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }
    if (item.action === 'blocked-enclave') {
      const rec = { ...item, status: 'blocked-enclave', ok: false };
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
      const rec = { ...item, status: item.action === 'upgrade' ? 'would-upgrade' : 'would-install', ok: true };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }

    let res;
    if (item.manager === 'github-release' && item.id === 'crew-graph') {
      if (typeof options.downloadReleaseFn === 'function') {
        res = options.downloadReleaseFn(item, { env, platform: plan.platform, arch: plan.arch });
      } else {
        const spawnOpts = {
          env,
          encoding: 'utf8',
          timeout: timeoutMs,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
        };
        res = spawnFn(process.execPath, [__filename, ...item.args], spawnOpts);
      }
    } else {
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
      res = spawnFn(inv.binary, inv.args, spawnOpts);
    }

    const ok = Boolean(res && !res.error && res.status === 0);
    const rec = {
      ...item,
      status: ok ? (item.action === 'upgrade' ? 'upgraded' : 'installed') : 'failed',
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
  const upgradedCount = results.filter((r) => r.status === 'upgraded').length;
  const failedCount = results.filter((r) => r.status === 'failed').length;
  const manualCount = results.filter((r) => r.status === 'manual-required').length;
  const delegatedCount = results.filter((r) => r.status === 'delegated-owner').length;
  const blockedEnclaveCount = results.filter((r) => r.status === 'blocked-enclave').length;
  return {
    platform: plan.platform,
    mode: checkOnly ? 'check' : (dryRun ? 'dry-run' : 'install'),
    checkOnly,
    dryRun,
    noSudo: Boolean(plan.noSudo),
    upgrade: Boolean(plan.upgrade),
    enclave: Boolean(plan.enclave),
    graphOwner: plan.graphOwner || null,
    ownedByFlashmob: Boolean(plan.ownedByFlashmob),
    managers: plan.managers,
    summary: {
      total: plan.totalSelected,
      alreadyInstalled: plan.alreadyInstalled,
      delegatedToOwner: delegatedCount,
      installed: installedCount,
      upgraded: upgradedCount,
      wouldInstall: results.filter((r) => r.status === 'would-install').length,
      wouldUpgrade: results.filter((r) => r.status === 'would-upgrade').length,
      blockedEnclave: blockedEnclaveCount,
      outdated: results.filter((r) => r.outdated).length,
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
    upgrade: false,
    enclave: false,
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
    } else if (a === '--upgrade') {
      opts.upgrade = true;
    } else if (a === '--enclave') {
      opts.enclave = true;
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
    '  --upgrade                       Upgrade already-installed tools (e.g., crew-graph via release / cargo --force)',
    '  --enclave                       Hard-block remote downloads/installs (local check only)',
    '  --category <list>               Filter by category: graph,json,svg,media,all',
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
  if (argv[0] === '--internal-fetch-crew-graph') {
    if (isEnclaveBlocked(process.env)) {
      console.error('[cloutchaser-install-tools] Remote crew-graph download blocked by CREW_ENCLAVE / CREW_NO_NETWORK');
      process.exit(1);
    }
    let plat = process.platform;
    let arch = process.arch;
    for (let i = 1; i < argv.length; i += 1) {
      if (argv[i] === '--platform' && argv[i + 1]) {
        plat = argv[i + 1];
        i += 1;
      } else if (argv[i] === '--arch' && argv[i + 1]) {
        arch = argv[i + 1];
        i += 1;
      }
    }
    installCrewGraphFromRelease({ platform: plat, arch })
      .then((res) => {
        process.stdout.write(`${JSON.stringify(res)}\n`);
        process.exit(0);
      })
      .catch((err) => {
        console.error(`[cloutchaser-install-tools] ${err.message}`);
        process.exit(1);
      });
    return;
  }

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
      upgrade: opts.upgrade,
      enclave: opts.enclave,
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
      if (rec.status === 'delegated-owner') {
        const verSuffix = rec.installedVersion
          ? ` (v${rec.installedVersion}${rec.outdated ? `, OUTDATED < v${rec.minVersion}; run \`crew-flashmob graph upgrade\`` : ''})`
          : '';
        console.log(`  [owner]   ${rec.id.padEnd(10)} (${rec.category.padEnd(5)}) owned by ${rec.delegatedOwner}${verSuffix} — ${rec.note}`);
      } else if (rec.status === 'skipped-installed') {
        const verSuffix = rec.installedVersion
          ? ` (v${rec.installedVersion}${rec.outdated ? `, OUTDATED < v${rec.minVersion}; run \`crew-flashmob graph upgrade\` or \`--upgrade\`` : ''})`
          : '';
        console.log(`  [ok]      ${rec.id.padEnd(10)} (${rec.category.padEnd(5)}) already installed at ${rec.installedPath}${verSuffix}`);
      } else if (rec.status === 'would-install' || rec.status === 'would-upgrade') {
        console.log(`  [plan]    ${rec.id.padEnd(10)} (${rec.category.padEnd(5)}) -> ${rec.command}`);
      } else if (rec.status === 'blocked-enclave') {
        console.log(`  [enclave] ${rec.id.padEnd(10)} (${rec.category.padEnd(5)}) ${rec.note}`);
      } else if (rec.status === 'installed' || rec.status === 'upgraded') {
        console.log(`  [${rec.status === 'upgraded' ? 'upgraded' : 'added'}]   ${rec.id.padEnd(10)} (${rec.category.padEnd(5)}) ${rec.status} via ${rec.manager}`);
      } else if (rec.status === 'manual-required') {
        console.log(`  [manual]  ${rec.id.padEnd(10)} (${rec.category.padEnd(5)}) ${rec.note}`);
      } else {
        console.log(`  [failed]  ${rec.id.padEnd(10)} (${rec.category.padEnd(5)}) ${rec.command} -> ${rec.error || `exit ${rec.exitCode}`}`);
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
  CREW_GRAPH_RELEASE_BASE_URL,
  CREW_GRAPH_GIT_URL,
  MIN_CREW_GRAPH_VERSION,
  CREW_GRAPH_RELEASE_TARGETS,
  ALLOWED_RELEASE_HOSTS,
  isEnclaveBlocked,
  parseCrewGraphVersion,
  compareSemver,
  getCrewGraphVersion,
  filterWindowsPathext,
  scrubChildEnv,
  findExecutable,
  resolveReleaseTarget,
  parseSha256Sums,
  verifyBufferSha256,
  extractSingleBinaryFromTarGz,
  extractSingleBinaryFromZip,
  assertAllowedReleaseUrl,
  installCrewGraphFromRelease,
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
