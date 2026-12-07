'use strict';
/**
 * Shared zero-dependency filesystem safety helpers for CloutChaser.
 *
 * Enforces fail-closed `lstatSync` symlink checks (ancestor chains, leaf targets,
 * and recursive directory trees), bounded regular-file UTF-8 reads (`O_NOFOLLOW`
 * where supported), atomic exclusive (`O_CREAT | O_EXCL | O_NOFOLLOW`) sibling-temp
 * writes with `fsyncSync` and guaranteed `.tmp` cleanup on failure, `O_NOFOLLOW`
 * regular-file appends, staged symlink-safe tree copies, and `$CREW_CONFIG_DIR`
 * path resolution.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DARWIN_SYSTEM_SYMLINKS = new Set(['/var', '/tmp', '/etc']);
const FSYNC_IGNORABLE_CODES = new Set(['EINVAL', 'EROFS', 'EPERM', 'ENOTSUP']);
const MAX_TREE_DEPTH = 64;
const MAX_TREE_ENTRIES = 50000;
const MAX_ANCESTOR_STEPS = 256;
const MAX_JSON_DEPTH = 32;
const MAX_JSON_NODES = 100000;

function dirInodeKey(st) {
  if (!st || !Number.isFinite(st.dev) || !Number.isFinite(st.ino) || st.ino === 0) return null;
  return `${st.dev}:${st.ino}`;
}

function assertJsonDepth(value, maxDepth = MAX_JSON_DEPTH, depth = 0, state = null) {
  const ctx = state || { seen: new WeakSet(), nodes: 0 };
  if (depth > maxDepth) {
    throw new Error(`JSON nesting depth exceeds maximum (${maxDepth})`);
  }
  ctx.nodes += 1;
  if (ctx.nodes > MAX_JSON_NODES) {
    throw new Error(`JSON node count exceeds maximum (${MAX_JSON_NODES})`);
  }
  if (value && typeof value === 'object') {
    if (ctx.seen.has(value)) {
      throw new Error('Circular reference detected in JSON structure');
    }
    ctx.seen.add(value);
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertJsonDepth(value[i], maxDepth, depth + 1, ctx);
    }
  } else if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      assertJsonDepth(value[keys[i]], maxDepth, depth + 1, ctx);
    }
  }
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function assertNonEmptyPath(targetPath, label) {
  if (typeof targetPath !== 'string' || !targetPath.trim() || targetPath.includes('\0')) {
    throw new Error(`Invalid ${label || 'path'}: expected non-empty path without null bytes`);
  }
}

/**
 * Inspect `targetPath` via `fs.lstatSync` without following symlinks.
 * Throws if `targetPath` is a symlink (including dangling symlinks); returns `null` on `ENOENT`.
 * When `expectedType` is `'file'` or `'dir'`, validates `st.isFile()` / `st.isDirectory()`.
 */
function assertNotSymlinkIfExists(targetPath, label = 'path', expectedType = null) {
  assertNonEmptyPath(targetPath, label);
  if (
    expectedType !== null &&
    expectedType !== undefined &&
    expectedType !== 'file' &&
    expectedType !== 'dir'
  ) {
    throw new Error(`Invalid expectedType for ${label}: ${expectedType}`);
  }
  try {
    const st = fs.lstatSync(targetPath);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing symlink at ${label}: ${targetPath}`);
    }
    if (expectedType === 'file' && !st.isFile()) {
      throw new Error(`Invalid ${label}: expected regular file (${targetPath})`);
    }
    if (expectedType === 'dir' && !st.isDirectory()) {
      throw new Error(`Invalid ${label}: expected directory (${targetPath})`);
    }
    return st;
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * Walk every path component from `stopDir` (or filesystem root) down to `targetPath`
 * and verify no component is a symlink. Skips macOS system root symlinks (`/var`,
 * `/tmp`, `/etc`) only when they are intermediate ancestors, never when they are the leaf.
 */
function assertNoAncestorSymlinks(targetPath, label = 'path', stopDir = null) {
  assertNonEmptyPath(targetPath, label);
  if (stopDir !== null && stopDir !== undefined) {
    assertNonEmptyPath(stopDir, `${label} stopDir`);
  }
  const resolved = path.resolve(targetPath);
  const root = path.parse(resolved).root;
  const stop = stopDir ? path.resolve(stopDir) : root;
  const chain = [];
  let current = resolved;
  let steps = 0;
  while (true) {
    steps += 1;
    if (steps > MAX_ANCESTOR_STEPS) {
      throw new Error(`Path ancestor depth exceeds maximum (${MAX_ANCESTOR_STEPS}) for ${label}: ${targetPath}`);
    }
    chain.push(current);
    if (current === stop || current === root) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  for (const p of chain.reverse()) {
    if (process.platform === 'darwin' && p !== resolved && DARWIN_SYSTEM_SYMLINKS.has(p)) {
      continue;
    }
    assertNotSymlinkIfExists(p, label);
  }
}

/**
 * Walk an existing directory tree iteratively with `fs.lstatSync` (never following
 * symlinks) and throw immediately if the root or any nested file/subdirectory is a symlink.
 * Returns `null` if `rootPath` does not exist (`ENOENT`).
 */
function assertNoSymlinksInTree(
  rootPath,
  label = 'directory tree',
  maxDepth = MAX_TREE_DEPTH,
  maxEntries = MAX_TREE_ENTRIES
) {
  const rootStat = assertNotSymlinkIfExists(rootPath, label);
  if (!rootStat || !rootStat.isDirectory()) return rootStat;

  const seenDirs = new Set();
  const rootKey = dirInodeKey(rootStat);
  if (rootKey) seenDirs.add(rootKey);

  let visitedEntries = 0;
  const stack = [{ dir: path.resolve(rootPath), depth: 0 }];
  while (stack.length > 0) {
    const { dir: currentDir, depth } = stack.pop();
    if (depth >= maxDepth) {
      throw new Error(`Directory traversal depth exceeds maximum (${maxDepth}) in ${label}: ${currentDir}`);
    }
    const entries = fs.readdirSync(currentDir).sort().reverse();
    for (const entryName of entries) {
      visitedEntries += 1;
      if (visitedEntries > maxEntries) {
        throw new Error(`Directory traversal entry count exceeds maximum (${maxEntries}) in ${label}: ${currentDir}`);
      }
      const entryPath = path.join(currentDir, entryName);
      const st = fs.lstatSync(entryPath);
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing nested symlink in ${label}: ${entryPath}`);
      }
      if (st.isDirectory()) {
        const key = dirInodeKey(st);
        if (key) {
          if (seenDirs.has(key)) continue;
          seenDirs.add(key);
        }
        stack.push({ dir: entryPath, depth: depth + 1 });
      }
    }
  }
  return rootStat;
}

/**
 * Read a UTF-8 regular file after verifying no ancestor or leaf symlinks exist,
 * `st.isFile()` holds, and byte size does not exceed `maxBytes`.
 */
function readRegularFileBounded(filePath, maxBytes, label = 'file', stopDir = null) {
  if (!Number.isInteger(maxBytes) || maxBytes < 0) {
    throw new Error(`Invalid maxBytes for ${label}: ${maxBytes}`);
  }
  assertNoAncestorSymlinks(filePath, label, stopDir);
  const resolved = path.resolve(filePath);
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing symlink at ${label}: ${filePath}`);
  }
  if (!st.isFile()) {
    throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
  }
  if (st.size > maxBytes) {
    throw new Error(`Invalid ${label}: size ${st.size} bytes exceeds ${maxBytes} byte limit (${filePath})`);
  }

  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(resolved, openFlags);
  try {
    const fdSt = fs.fstatSync(fd);
    if (!fdSt.isFile()) {
      throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
    }
    if (fdSt.size > maxBytes) {
      throw new Error(`Invalid ${label}: size ${fdSt.size} bytes exceeds ${maxBytes} byte limit (${filePath})`);
    }
    if (maxBytes === 0) {
      const probe = Buffer.alloc(1);
      if (fs.readSync(fd, probe, 0, 1, 0) > 0) {
        throw new Error(`Invalid ${label}: content exceeds 0 byte limit (${filePath})`);
      }
      return '';
    }
    const chunks = [];
    let total = 0;
    const buf = Buffer.allocUnsafe(Math.min(65536, maxBytes + 1));
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) {
        throw new Error(`Invalid ${label}: content exceeds ${maxBytes} byte limit (${filePath})`);
      }
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return Buffer.concat(chunks, total).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function writeAllSync(fd, buf, label, targetPath) {
  let offset = 0;
  while (offset < buf.length) {
    const written = fs.writeSync(fd, buf, offset, buf.length - offset);
    if (written === 0) {
      throw new Error(`Short write to ${label}: ${targetPath}`);
    }
    offset += written;
  }
}

/**
 * Atomically write `content` to `filePath` via an exclusive (`O_CREAT | O_EXCL | O_NOFOLLOW`)
 * sibling `.tmp` file after verifying `assertNoAncestorSymlinks`. Guarantees `.tmp` cleanup
 * on any error only when this call created the temp file, never clobbering a foreign file on `EEXIST`.
 */
function writeAtomicNoFollow(filePath, content, label = 'file', mode = 0o600, stopDir = null) {
  if (typeof content !== 'string' && !Buffer.isBuffer(content)) {
    throw new TypeError(`Invalid content for ${label}: expected string or Buffer`);
  }
  assertNoAncestorSymlinks(filePath, label, stopDir);
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });

  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  const tmpPath = `${resolved}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const openFlags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    (fs.constants.O_NOFOLLOW || 0);

  let createdTmp = false;
  try {
    const fd = fs.openSync(tmpPath, openFlags, mode);
    createdTmp = true;
    try {
      writeAllSync(fd, buf, label, tmpPath);
      try {
        fs.fsyncSync(fd);
      } catch (syncErr) {
        if (!syncErr || !FSYNC_IGNORABLE_CODES.has(syncErr.code)) {
          throw syncErr;
        }
      }
    } finally {
      fs.closeSync(fd);
    }
    if (process.platform !== 'win32') {
      fs.chmodSync(tmpPath, mode);
    }
    assertNotSymlinkIfExists(resolved, label);
    fs.renameSync(tmpPath, resolved);
  } catch (err) {
    if (createdTmp) {
      try {
        const st = fs.lstatSync(tmpPath);
        if (!st.isSymbolicLink() && st.isFile()) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        // Best-effort cleanup if tmpPath was already removed
      }
    }
    throw err;
  }
}

/**
 * Append `content` to a regular file without following symlinks (`O_APPEND | O_CREAT | O_NOFOLLOW`).
 */
function appendFileNoFollow(filePath, content, label = 'file', mode = 0o600, stopDir = null) {
  if (typeof content !== 'string' && !Buffer.isBuffer(content)) {
    throw new TypeError(`Invalid content for ${label}: expected string or Buffer`);
  }
  assertNoAncestorSymlinks(filePath, label, stopDir);
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });

  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  const openFlags =
    fs.constants.O_WRONLY |
    fs.constants.O_APPEND |
    fs.constants.O_CREAT |
    (fs.constants.O_NOFOLLOW || 0);

  const fd = fs.openSync(resolved, openFlags, mode);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
    }
    writeAllSync(fd, buf, label, resolved);
  } finally {
    fs.closeSync(fd);
  }
}

function resolveRelativeItem(baseDir, item, label) {
  assertNonEmptyPath(item, `${label} item`);
  if (path.isAbsolute(item)) {
    throw new Error(`Invalid ${label} item: expected relative path (${item})`);
  }
  const target = path.resolve(baseDir, item);
  const rel = path.relative(baseDir, target);
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Invalid ${label} item escapes root: ${item}`);
  }
  return { target, rel };
}

/**
 * Safely copy `items` (array of relative paths from `srcRoot`, supporting top-level and nested paths)
 * or copy `srcRoot` itself (when `items` is `null`/`undefined`) into `destDir` via an exclusive
 * sibling staging directory with `dereference: false`, full symlink tree validation before and
 * during swap, atomic backup/rollback on rename failure, and guaranteed staging cleanup.
 */
function copyTreeSafe(srcRoot, destDir, items, label = 'plugin directory', stopDir = null) {
  assertNonEmptyPath(srcRoot, `${label} source`);
  assertNonEmptyPath(destDir, label);
  if (items !== null && items !== undefined && !Array.isArray(items)) {
    throw new TypeError(`Invalid items for ${label}: expected array or null/undefined`);
  }

  const resolvedSrc = path.resolve(srcRoot);
  const resolvedDest = path.resolve(destDir);

  assertNoAncestorSymlinks(resolvedDest, label, stopDir);
  assertNoSymlinksInTree(resolvedDest, label);

  const parent = path.dirname(resolvedDest);
  fs.mkdirSync(parent, { recursive: true });

  const stageDir = fs.mkdtempSync(path.join(parent, '.cloutchaser-stage-'));
  let swapSource = stageDir;
  let backupPath = null;
  let swapped = false;

  try {
    if (items === null || items === undefined) {
      const srcStat = fs.lstatSync(resolvedSrc);
      if (srcStat.isSymbolicLink()) {
        throw new Error(`Refusing symlink at ${label} source: ${srcRoot}`);
      }
      if (srcStat.isDirectory()) {
        fs.cpSync(resolvedSrc, stageDir, {
          recursive: true,
          force: true,
          dereference: false,
        });
        swapSource = stageDir;
      } else if (srcStat.isFile()) {
        const stagedFile = path.join(stageDir, 'entry');
        fs.cpSync(resolvedSrc, stagedFile, {
          recursive: true,
          force: true,
          dereference: false,
        });
        swapSource = stagedFile;
      } else {
        throw new Error(`Invalid ${label} source: unsupported file type (${srcRoot})`);
      }
    } else {
      for (const item of items) {
        const { target: srcPath, rel } = resolveRelativeItem(resolvedSrc, item, label);
        assertNoAncestorSymlinks(srcPath, `${label} source`, resolvedSrc);
        let srcStat;
        try {
          srcStat = fs.lstatSync(srcPath);
        } catch (err) {
          if (err && err.code === 'ENOENT') continue;
          throw err;
        }
        if (srcStat.isSymbolicLink()) {
          throw new Error(`Refusing symlink at ${label} source: ${srcPath}`);
        }
        const stagedTarget = path.resolve(stageDir, rel);
        fs.mkdirSync(path.dirname(stagedTarget), { recursive: true });
        fs.cpSync(srcPath, stagedTarget, {
          recursive: true,
          force: true,
          dereference: false,
        });
      }
    }

    assertNoSymlinksInTree(stageDir, label);
    assertNoAncestorSymlinks(resolvedDest, label, stopDir);
    const existingDestStat = assertNoSymlinksInTree(resolvedDest, label);

    if (existingDestStat) {
      const candidateBackup = path.join(
        parent,
        `.cloutchaser-backup-${process.pid}-${crypto.randomBytes(6).toString('hex')}`
      );
      fs.renameSync(resolvedDest, candidateBackup);
      backupPath = candidateBackup;
    }

    try {
      fs.renameSync(swapSource, resolvedDest);
      swapped = true;
    } catch (renameErr) {
      if (backupPath) {
        try {
          fs.renameSync(backupPath, resolvedDest);
          backupPath = null;
        } catch {
          // Preserve original rename error if rollback fails
        }
      }
      throw renameErr;
    }

    if (backupPath) {
      const toRemove = backupPath;
      backupPath = null;
      fs.rmSync(toRemove, { recursive: true, force: true });
    }
  } finally {
    if (!swapped || swapSource !== stageDir) {
      try {
        fs.rmSync(stageDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of staging directory
      }
    }
  }
}

function getHomeDir(env = process.env) {
  const safeEnv = env || process.env;
  const fromEnv = [safeEnv.HOME, safeEnv.USERPROFILE].find(
    (v) => typeof v === 'string' && v.trim() !== ''
  );
  return fromEnv ? fromEnv.trim() : os.homedir();
}

/**
 * Resolve the Crew configuration root directory supporting `CREW_CONFIG_DIR`,
 * `XDG_CONFIG_HOME`, and `HOME` / `USERPROFILE` fallbacks.
 */
function resolveCrewConfigDir(env = process.env) {
  const safeEnv = env || process.env;
  if (safeEnv.CREW_CONFIG_DIR && String(safeEnv.CREW_CONFIG_DIR).trim()) {
    return path.resolve(String(safeEnv.CREW_CONFIG_DIR).trim());
  }
  const home = getHomeDir(safeEnv);
  const configBase =
    safeEnv.XDG_CONFIG_HOME && String(safeEnv.XDG_CONFIG_HOME).trim()
      ? path.resolve(String(safeEnv.XDG_CONFIG_HOME).trim())
      : path.join(home, '.config');
  return path.join(configBase, 'crew');
}

module.exports = {
  DARWIN_SYSTEM_SYMLINKS,
  MAX_TREE_DEPTH,
  MAX_TREE_ENTRIES,
  MAX_JSON_DEPTH,
  MAX_JSON_NODES,
  dirInodeKey,
  isPlainObject,
  assertJsonDepth,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readRegularFileBounded,
  writeAtomicNoFollow,
  appendFileNoFollow,
  copyTreeSafe,
  getHomeDir,
  resolveCrewConfigDir,
};
