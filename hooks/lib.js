'use strict';
// Shared by every CloutChaser hook: levels, persona (victoria|victor), per-session state,
// unified $CREW_CONFIG_DIR resolution, guard telemetry counters, token estimator, and hook I/O.
// Zero external dependencies, no network calls, Node >= 18.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const {
  isPlainObject,
  assertNoAncestorSymlinks,
  readRegularFileBounded,
  writeAtomicNoFollow,
} = require('../lib/fs-safe');
const { detectCrewEnsemble, formatEnsembleRules } = require('./ensemble');

const LEVELS = ['lite', 'full', 'paranoid'];
const DEFAULT_LEVEL = 'full';
const PERSONAS = ['victoria', 'victor'];
const DEFAULT_PERSONA = 'victoria';
const MAX_STATE_FILE_BYTES = 256 * 1024;

function normalizeLevel(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'ultra') return 'paranoid';
  return v === 'off' || LEVELS.includes(v) ? v : null;
}

function normalizePersona(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'victoria' || v === 'vic') return 'victoria';
  if (v === 'victor') return 'victor';
  return null;
}

function personaLabel(persona) {
  return normalizePersona(persona) === 'victor'
    ? 'Viral Vic (Victor)'
    : 'Viral Vic (Victoria)';
}

function homeDir(env = process.env) {
  return env.HOME || env.USERPROFILE || os.homedir();
}

function configBase(env = process.env) {
  const xdg = String(env.XDG_CONFIG_HOME || '').trim();
  return xdg || path.join(homeDir(env), '.config');
}

function crewConfigDir(env = process.env) {
  const explicit = String(env.CREW_CONFIG_DIR || '').trim();
  return explicit || path.join(configBase(env), 'crew');
}

function claudeDir(env = process.env) {
  const explicit = String((env && env.CLAUDE_CONFIG_DIR) || '').trim();
  return explicit ? path.resolve(explicit) : path.join(homeDir(env), '.claude');
}

function claudeFallbackDirs(env = process.env) {
  const primary = claudeDir(env);
  const defaultRoot = path.resolve(path.join(homeDir(env), '.claude'));
  return primary === defaultRoot ? [primary] : [primary, defaultRoot];
}

function telemetryDir(env = process.env) {
  return path.join(configBase(env), 'cloutchaser', 'telemetry');
}

// CLOUTCHASER_LEVEL beats ~/.config/cloutchaser/config.json; unreadable falls back to 'full'.
function defaultLevel(env = process.env) {
  const fromEnv = normalizeLevel(env.CLOUTCHASER_LEVEL);
  if (fromEnv) return fromEnv;
  try {
    const raw = readRegularFileBounded(
      path.join(configBase(env), 'cloutchaser', 'config.json'),
      MAX_STATE_FILE_BYTES,
      'cloutchaser config.json'
    );
    const cfg = JSON.parse(raw);
    return isPlainObject(cfg) ? normalizeLevel(cfg.defaultLevel) || DEFAULT_LEVEL : DEFAULT_LEVEL;
  } catch {
    return DEFAULT_LEVEL;
  }
}

function defaultPersona(env = process.env) {
  const fromEnv = normalizePersona(env.CLOUTCHASER_PERSONA);
  if (fromEnv) return fromEnv;
  try {
    const raw = readRegularFileBounded(
      path.join(configBase(env), 'cloutchaser', 'config.json'),
      MAX_STATE_FILE_BYTES,
      'cloutchaser config.json'
    );
    const cfg = JSON.parse(raw);
    return isPlainObject(cfg) ? normalizePersona(cfg.persona) || DEFAULT_PERSONA : DEFAULT_PERSONA;
  } catch {
    return DEFAULT_PERSONA;
  }
}

// One file per session so parallel agents in the same project never flip each other's level.
// Session IDs are sha256-hashed (32 hex chars) and never used directly as filesystem paths.
function stateDir(env = process.env) {
  const explicit = String(env.CLOUTCHASER_STATE_DIR || '').trim();
  if (explicit) return explicit;
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'u';
  return path.join(os.tmpdir(), `cloutchaser-${uid}`);
}

function statePath(sessionId, env = process.env) {
  if (!sessionId) return null;
  const key = createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 32);
  return path.join(stateDir(env), key);
}

function readLevel(sessionId, env = process.env) {
  const file = statePath(sessionId, env);
  if (file) {
    try {
      const v = normalizeLevel(readRegularFileBounded(file, MAX_STATE_FILE_BYTES, 'session level state'));
      if (v) return v;
    } catch { /* no session state yet */ }
  }
  return defaultLevel(env);
}

function writeLevel(sessionId, level, env = process.env) {
  const normalized = normalizeLevel(level);
  if (!normalized) return null;
  const file = statePath(sessionId, env);
  if (file) {
    assertNoAncestorSymlinks(file, 'session level state');
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeAtomicNoFollow(file, normalized, 'session level state', 0o600);
  }
  try {
    const dir = stateDir(env);
    const active = path.join(dir, '.cloutchaser-active');
    assertNoAncestorSymlinks(active, 'active level state');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeAtomicNoFollow(active, normalized, 'active level state', 0o600);
  } catch { /* best-effort */ }
  return normalized;
}

// Local-only PreToolUse guard block telemetry counter.
function guardStatsPath(env = process.env) {
  return path.join(stateDir(env), 'guard-stats.json');
}

function recordGuardBlock(sessionId, kind, cwd = process.cwd(), env = process.env) {
  try {
    const file = guardStatsPath(env);
    assertNoAncestorSymlinks(file, 'guard stats');
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    let data = { total: 0, sessions: {}, projects: {}, byKind: {} };
    try {
      const parsed = JSON.parse(readRegularFileBounded(file, MAX_STATE_FILE_BYTES, 'guard stats'));
      if (isPlainObject(parsed)) {
        data = {
          total: Number(parsed.total) || 0,
          sessions: isPlainObject(parsed.sessions) ? parsed.sessions : {},
          projects: isPlainObject(parsed.projects) ? parsed.projects : {},
          byKind: isPlainObject(parsed.byKind) ? parsed.byKind : {},
        };
      }
    } catch { /* fresh stats */ }

    const k = String(kind || 'unknown').trim() || 'unknown';
    const sid = String(sessionId || 'default');
    const proj = path.basename(path.resolve(cwd || process.cwd())) || 'default';

    data.total += 1;
    data.sessions[sid] = (Number(data.sessions[sid]) || 0) + 1;
    data.byKind[k] = (Number(data.byKind[k]) || 0) + 1;
    if (!isPlainObject(data.projects[proj])) {
      data.projects[proj] = { blocks: 0, byKind: {} };
    }
    data.projects[proj].blocks = (Number(data.projects[proj].blocks) || 0) + 1;
    if (!isPlainObject(data.projects[proj].byKind)) {
      data.projects[proj].byKind = {};
    }
    data.projects[proj].byKind[k] = (Number(data.projects[proj].byKind[k]) || 0) + 1;

    writeAtomicNoFollow(file, JSON.stringify(data), 'guard stats', 0o600);
  } catch { /* best-effort */ }
}

function readGuardStats(env = process.env) {
  try {
    const parsed = JSON.parse(readRegularFileBounded(guardStatsPath(env), MAX_STATE_FILE_BYTES, 'guard stats'));
    if (isPlainObject(parsed)) {
      return {
        total: Number(parsed.total) || 0,
        sessions: isPlainObject(parsed.sessions) ? parsed.sessions : {},
        projects: isPlainObject(parsed.projects) ? parsed.projects : {},
        byKind: isPlainObject(parsed.byKind) ? parsed.byKind : {},
      };
    }
  } catch { /* fresh stats */ }
  return { total: 0, sessions: {}, projects: {}, byKind: {} };
}

function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4);
}

// Bounded stdin JSON reader: 4 MB cap + 1s timeout so hooks never hang on stuck pipes.
const MAX_INPUT = 4 * 1024 * 1024;

function readInput(timeoutMs = 1000) {
  return new Promise((resolve) => {
    let raw = '';
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try {
        const parsed = JSON.parse(raw.replace(/^\uFEFF/, '') || '{}');
        resolve(isPlainObject(parsed) ? parsed : {});
      } catch {
        resolve({});
      }
    };
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      if (raw.length < MAX_INPUT) raw += chunk.slice(0, MAX_INPUT - raw.length);
      if (raw.length >= MAX_INPUT) finish();
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
    setTimeout(finish, timeoutMs).unref();
  });
}

function emitContext(event, text) {
  if (!text) return;
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } })
  );
}

function emitDeny(reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    })
  );
}

const SKILL = path.join(__dirname, '..', 'skills', 'cloutchaser', 'SKILL.md');

function stripYamlFrontmatter(raw) {
  const s = String(raw || '');
  if (!s.startsWith('---')) return s;
  const closeIdx = s.indexOf('---', 3);
  if (closeIdx === -1) return s;
  return s.slice(closeIdx + 3).trimStart();
}

// Core ruleset reads skills/cloutchaser/SKILL.md directly so /cloutchaser and hooks stay in parity.
function rules(level, persona = DEFAULT_PERSONA) {
  let body;
  try {
    body = stripYamlFrontmatter(
      readRegularFileBounded(SKILL, 512 * 1024, 'SKILL.md', path.resolve(__dirname, '..'))
    );
  } catch {
    body =
      'Viral Vic (Victoria / Victor) — Founder-voiced, platform-native social publishing and community management that kills AI-slop, shields live external-human boundaries, and defaults to Draft-Only safety.';
  }
  return `CLOUTCHASER MODE ACTIVE (${personaLabel(persona)}), level: ${level}. Switch: /cloutchaser or /vic [lite|full|paranoid|off].\n\n${body.trim()}`;
}

module.exports = {
  LEVELS,
  DEFAULT_LEVEL,
  PERSONAS,
  DEFAULT_PERSONA,
  normalizeLevel,
  normalizePersona,
  personaLabel,
  configBase,
  crewConfigDir,
  claudeDir,
  claudeFallbackDirs,
  telemetryDir,
  defaultLevel,
  defaultPersona,
  stateDir,
  statePath,
  readLevel,
  writeLevel,
  guardStatsPath,
  recordGuardBlock,
  readGuardStats,
  estimateTokens,
  readInput,
  emitContext,
  emitDeny,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
};
