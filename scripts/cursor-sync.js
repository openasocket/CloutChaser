'use strict';
// Cross-platform Cursor IDE / CLI sync helper (scripts/cursor-sync.js).
// Zero external dependencies, zero shell interpolation, fail-closed symlink checks,
// bounded O_NOFOLLOW reads, atomic writes, and idempotent multi-persona merging into ~/.cursor/hooks.json.

const fs = require('fs');
const path = require('path');
const {
  isPlainObject,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readRegularFileBounded,
  writeAtomicNoFollow,
  copyTreeSafe,
  getHomeDir,
} = require('../lib/fs-safe');

const MAX_CONFIG_BYTES = 1024 * 1024;
const SAFE_SKILL_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const UNSAFE_HOOK_PATH_RE = /["\r\n\0%$`]/;

const CURSOR_EVENTS = [
  { event: 'sessionStart' },
  { event: 'subagentStart' },
  { event: 'beforeSubmitPrompt' },
  { event: 'preToolUse', matcher: 'Write|Edit|MultiEdit|StrReplace|Shell|Bash' },
];

const CURSOR_SYNC_ITEMS = Object.freeze([
  'AGENTS.md',
  'README.md',
  'package.json',
  'crew-persona.json',
  '.cursor-plugin',
  'rules',
  'skills',
  'agents',
  'hooks',
  'engine',
  'lib',
  'scripts/install-tools.js',
  'assets',
]);

function resolveCursorRoot(home, env = process.env) {
  if (env && env.CURSOR_CONFIG_DIR && String(env.CURSOR_CONFIG_DIR).trim()) {
    return path.resolve(String(env.CURSOR_CONFIG_DIR).trim());
  }
  return path.join(home || getHomeDir(env), '.cursor');
}

function findCursorBinary(env = process.env) {
  if (env && Object.prototype.hasOwnProperty.call(env, 'PATH') && env.PATH === '') {
    return null;
  }
  const isWin = process.platform === 'win32';
  const home = getHomeDir(env);
  const pathSep = isWin ? ';' : ':';
  const rawDirs = ((env && env.PATH) || '').split(pathSep).filter(Boolean);
  const extraDirs = isWin
    ? [path.join(home, 'AppData', 'Local', 'Programs', 'cursor', 'resources', 'app', 'bin')]
    : ['/usr/local/bin', '/opt/homebrew/bin', path.join(home, '.local', 'bin')];
  const dirs = [...new Set([...rawDirs, ...extraDirs])];
  const names = isWin
    ? ['cursor.cmd', 'cursor.exe', 'cursor-agent.cmd', 'cursor-agent.exe']
    : ['cursor', 'cursor-agent'];
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        if (!isWin) {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        return candidate;
      } catch {
        /* next */
      }
    }
  }
  return null;
}

/**
 * Validates a Cursor hook adapter / plugin path before embedding it inside
 * `node "<adapterPath>" <event>`. Fails closed on quotes, control characters,
 * shell expansion characters (`%`, `$`, `` ` ``), trailing backslash, and
 * embedded backslashes on POSIX platforms.
 */
function validateCursorHookPath(targetPath, platform = process.platform) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new Error('Invalid Cursor hook path: expected non-empty string');
  }
  if (UNSAFE_HOOK_PATH_RE.test(targetPath)) {
    throw new Error(
      `Invalid Cursor hook path: contains unsafe quoting/control/expansion character (${JSON.stringify(targetPath)})`
    );
  }
  if (targetPath.endsWith('\\')) {
    throw new Error(`Invalid Cursor hook path: trailing backslash rejected (${JSON.stringify(targetPath)})`);
  }
  if (platform !== 'win32' && targetPath.includes('\\')) {
    throw new Error(`Invalid Cursor hook path: backslash rejected on POSIX (${JSON.stringify(targetPath)})`);
  }
  return targetPath;
}

function mergeCursorHooksJson(existing, pluginId, pluginDir) {
  if (existing !== undefined && existing !== null && !isPlainObject(existing)) {
    throw new Error('Invalid cursor hooks.json: expected JSON object');
  }
  if (typeof pluginId !== 'string' || !SAFE_SKILL_NAME_RE.test(pluginId)) {
    throw new Error(`Invalid Cursor pluginId: ${JSON.stringify(String(pluginId || ''))}`);
  }
  validateCursorHookPath(pluginDir);

  const base = existing ? { ...existing } : {};
  if (base.hooks !== undefined && !isPlainObject(base.hooks)) {
    throw new Error('Invalid cursor hooks.json: expected "hooks" property to be an object');
  }
  base.version = 1;
  const hooks = base.hooks ? { ...base.hooks } : {};
  const adapterPath = path.join(pluginDir, 'hooks', 'cursor-adapter.js');
  validateCursorHookPath(adapterPath);

  const marker = `/${pluginId}/hooks/cursor-adapter.js`;
  const winMarker = `\\${pluginId}\\hooks\\cursor-adapter.js`;

  for (const spec of CURSOR_EVENTS) {
    if (hooks[spec.event] !== undefined && !Array.isArray(hooks[spec.event])) {
      throw new Error(`Invalid cursor hooks.json: expected hooks.${spec.event} to be an array`);
    }
    const prev = Array.isArray(hooks[spec.event]) ? hooks[spec.event] : [];
    const filtered = prev.filter((item) => {
      if (!item || typeof item !== 'object') return true;
      const cmd = String(item.command || '');
      return !cmd.includes(marker) && !cmd.includes(winMarker) && item._crewPersona !== pluginId;
    });
    const entry = {
      command: `node "${adapterPath}" ${spec.event}`,
      timeout: 10,
    };
    if (spec.matcher) entry.matcher = spec.matcher;
    filtered.push(entry);
    hooks[spec.event] = filtered;
  }

  base.hooks = hooks;
  return base;
}

function listSkillNames(srcSkills) {
  if (!fs.existsSync(srcSkills)) return [];
  const names = [];
  for (const ent of fs.readdirSync(srcSkills, { withFileTypes: true })) {
    if (ent.isSymbolicLink() || !ent.isDirectory()) continue;
    if (!SAFE_SKILL_NAME_RE.test(ent.name)) continue;
    const skillMd = path.join(srcSkills, ent.name, 'SKILL.md');
    const st = assertNotSymlinkIfExists(skillMd, `source skill ${ent.name}/SKILL.md`, 'file');
    if (st) names.push(ent.name);
  }
  return names;
}

function pruneDuplicateCursorSkills(destSkills, skillNames) {
  assertNoAncestorSymlinks(destSkills, 'cursor skills dir');
  const rootStat = assertNotSymlinkIfExists(destSkills, 'cursor skills dir', 'dir');
  if (!rootStat) return [];

  const pruned = [];
  for (const skillName of skillNames) {
    const target = path.join(destSkills, skillName);
    const st = assertNotSymlinkIfExists(target, `cursor skill dir (${skillName})`);
    if (!st) continue;
    assertNoSymlinksInTree(target, `cursor skill dir (${skillName})`);
    fs.rmSync(target, { recursive: true, force: true });
    pruned.push(skillName);
  }
  return pruned;
}

function syncCursorHarness({
  rootDir,
  pluginId,
  version,
  env = process.env,
  home,
  dryRun = false,
  syncItems = [],
  mirrorSkills = false,
  noHooks = false,
}) {
  const resolvedHome = home || getHomeDir(env);
  const cursorRoot = resolveCursorRoot(resolvedHome, env);
  const binPath = findCursorBinary(env);
  const hasDir = fs.existsSync(cursorRoot);

  if (!binPath && !hasDir) {
    return {
      harness: 'Cursor',
      id: 'cursor',
      detected: false,
      status: 'skipped',
      pruned: [],
      targets: [],
      copiedCount: 0,
      action: 'skipped (not installed)',
    };
  }

  if (dryRun) {
    return {
      harness: 'Cursor',
      id: 'cursor',
      detected: true,
      binary: binPath || cursorRoot,
      status: 'would-sync',
      pruned: [],
      targets: [cursorRoot],
      copiedCount: 0,
      action: `would sync plugin, rules, ${mirrorSkills ? 'mirrored skills, ' : ''}agents & hooks -> v${version}`,
    };
  }

  assertNoAncestorSymlinks(cursorRoot, 'cursor root');
  assertNotSymlinkIfExists(cursorRoot, 'cursor root', 'dir');
  fs.mkdirSync(cursorRoot, { recursive: true });

  const pluginsDir = path.join(cursorRoot, 'plugins');
  const pluginDest = path.join(pluginsDir, pluginId);
  const items = syncItems.length > 0 ? syncItems : [...CURSOR_SYNC_ITEMS];
  copyTreeSafe(rootDir, pluginDest, items, 'cursor plugin dir');

  // Standalone skills in ~/.cursor/skills/<skill-name>: opt-in mirroring vs default pruning
  const srcSkills = path.join(rootDir, 'skills');
  const destSkills = path.join(cursorRoot, 'skills');
  const skillNames = listSkillNames(srcSkills);
  let pruned = [];
  if (mirrorSkills) {
    if (skillNames.length > 0) {
      assertNoAncestorSymlinks(destSkills, 'cursor skills dir');
      assertNotSymlinkIfExists(destSkills, 'cursor skills dir', 'dir');
      fs.mkdirSync(destSkills, { recursive: true });
      for (const skillName of skillNames) {
        copyTreeSafe(
          path.join(srcSkills, skillName),
          path.join(destSkills, skillName),
          null,
          `cursor skill dir (${skillName})`
        );
      }
    }
  } else if (skillNames.length > 0) {
    pruned = pruneDuplicateCursorSkills(destSkills, skillNames);
  }

  // Sync agents into ~/.cursor/agents/ via bounded read + atomic O_NOFOLLOW write
  const srcAgents = path.join(rootDir, 'agents');
  if (fs.existsSync(srcAgents)) {
    const destAgents = path.join(cursorRoot, 'agents');
    assertNoAncestorSymlinks(destAgents, 'cursor agents dir');
    assertNotSymlinkIfExists(destAgents, 'cursor agents dir', 'dir');
    fs.mkdirSync(destAgents, { recursive: true });
    for (const ent of fs.readdirSync(srcAgents, { withFileTypes: true })) {
      if (ent.isSymbolicLink() || !ent.isFile() || !ent.name.endsWith('.md')) continue;
      const srcPath = path.join(srcAgents, ent.name);
      const target = path.join(destAgents, ent.name);
      const content = readRegularFileBounded(srcPath, MAX_CONFIG_BYTES, 'cursor agent source');
      writeAtomicNoFollow(target, content, 'cursor agent file', 0o600);
    }
  }

  // Sync Cursor MDC rule into ~/.cursor/rules/<pluginId>.mdc via bounded read + atomic O_NOFOLLOW write
  const srcRules = path.join(rootDir, 'rules');
  if (fs.existsSync(srcRules)) {
    const destRules = path.join(cursorRoot, 'rules');
    assertNoAncestorSymlinks(destRules, 'cursor rules dir');
    assertNotSymlinkIfExists(destRules, 'cursor rules dir', 'dir');
    fs.mkdirSync(destRules, { recursive: true });
    for (const ent of fs.readdirSync(srcRules, { withFileTypes: true })) {
      if (ent.isSymbolicLink() || !ent.isFile() || !ent.name.endsWith('.mdc')) continue;
      const srcPath = path.join(srcRules, ent.name);
      const target = path.join(destRules, ent.name);
      const content = readRegularFileBounded(srcPath, MAX_CONFIG_BYTES, 'cursor rule source');
      writeAtomicNoFollow(target, content, 'cursor rule file', 0o600);
    }
  }

  // Idempotently merge Cursor hooks into ~/.cursor/hooks.json (fail-closed on corrupt/non-object JSON)
  if (!noHooks) {
    const hooksFile = path.join(cursorRoot, 'hooks.json');
    assertNoAncestorSymlinks(hooksFile, 'cursor hooks.json');
    const existingStat = assertNotSymlinkIfExists(hooksFile, 'cursor hooks.json', 'file');
    let existingHooks = {};
    if (existingStat) {
      const rawHooks = readRegularFileBounded(hooksFile, MAX_CONFIG_BYTES, 'cursor hooks.json');
      let parsed;
      try {
        parsed = JSON.parse(rawHooks);
      } catch (err) {
        throw new Error(`Invalid JSON in cursor hooks.json: ${err.message}`);
      }
      if (!isPlainObject(parsed)) {
        throw new Error('Invalid cursor hooks.json: expected JSON object');
      }
      existingHooks = parsed;
    }

    const mergedHooks = mergeCursorHooksJson(existingHooks, pluginId, pluginDest);
    writeAtomicNoFollow(hooksFile, JSON.stringify(mergedHooks, null, 2) + '\n', 'cursor hooks.json', 0o600);
  }

  const skillNote = mirrorSkills
    ? 'mirrored skills, '
    : pruned.length > 0
      ? `pruned ${pruned.length} duplicate skills, `
      : '';
  const hooksNote = noHooks ? 'agents (hooks skipped)' : 'agents & hooks';

  return {
    harness: 'Cursor',
    id: 'cursor',
    detected: true,
    binary: binPath || cursorRoot,
    status: 'synced',
    pruned,
    targets: [pluginDest],
    copiedCount: items.length,
    action: `synced plugin, rules, ${skillNote}${hooksNote} -> v${version}`,
  };
}

module.exports = {
  CURSOR_EVENTS,
  CURSOR_SYNC_ITEMS,
  resolveCursorRoot,
  findCursorBinary,
  validateCursorHookPath,
  mergeCursorHooksJson,
  syncCursorHarness,
};
