'use strict';
// Shared by every CloutChaser hook: levels, persona (victoria|victor), per-session state,
// unified $CREW_CONFIG_DIR resolution, guard telemetry counters, token estimator, and hook I/O.
// Zero external dependencies, no network calls, Node >= 18.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const { detectCrewEnsemble, formatEnsembleRules } = require('./ensemble');

const LEVELS = ['lite', 'full', 'paranoid'];
const DEFAULT_LEVEL = 'full';
const PERSONAS = ['victoria', 'victor'];
const DEFAULT_PERSONA = 'victoria';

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
  const explicit = String(env.CLAUDE_CONFIG_DIR || '').trim();
  return explicit || path.join(homeDir(env), '.claude');
}

function telemetryDir(env = process.env) {
  return path.join(configBase(env), 'cloutchaser', 'telemetry');
}

// CLOUTCHASER_LEVEL beats ~/.config/cloutchaser/config.json; unreadable falls back to 'full'.
function defaultLevel(env = process.env) {
  const fromEnv = normalizeLevel(env.CLOUTCHASER_LEVEL);
  if (fromEnv) return fromEnv;
  try {
    const cfg = JSON.parse(
      fs.readFileSync(path.join(configBase(env), 'cloutchaser', 'config.json'), 'utf8')
    );
    return normalizeLevel(cfg.defaultLevel) || DEFAULT_LEVEL;
  } catch {
    return DEFAULT_LEVEL;
  }
}

function defaultPersona(env = process.env) {
  const fromEnv = normalizePersona(env.CLOUTCHASER_PERSONA);
  if (fromEnv) return fromEnv;
  try {
    const cfg = JSON.parse(
      fs.readFileSync(path.join(configBase(env), 'cloutchaser', 'config.json'), 'utf8')
    );
    return normalizePersona(cfg.persona) || DEFAULT_PERSONA;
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
      const v = normalizeLevel(fs.readFileSync(file, 'utf8'));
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
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, normalized, { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  try {
    const dir = stateDir(env);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const active = path.join(dir, '.cloutchaser-active');
    const tmp = `${active}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, normalized, { mode: 0o600 });
    fs.renameSync(tmp, active);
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
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    let data = { total: 0, sessions: {}, projects: {}, byKind: {} };
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = {
          total: Number(parsed.total) || 0,
          sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
          projects: parsed.projects && typeof parsed.projects === 'object' ? parsed.projects : {},
          byKind: parsed.byKind && typeof parsed.byKind === 'object' ? parsed.byKind : {},
        };
      }
    } catch { /* fresh stats */ }

    const k = String(kind || 'unknown').trim() || 'unknown';
    const sid = String(sessionId || 'default');
    const proj = path.basename(path.resolve(cwd || process.cwd())) || 'default';

    data.total += 1;
    data.sessions[sid] = (Number(data.sessions[sid]) || 0) + 1;
    data.byKind[k] = (Number(data.byKind[k]) || 0) + 1;
    if (!data.projects[proj] || typeof data.projects[proj] !== 'object') {
      data.projects[proj] = { blocks: 0, byKind: {} };
    }
    data.projects[proj].blocks = (Number(data.projects[proj].blocks) || 0) + 1;
    if (!data.projects[proj].byKind || typeof data.projects[proj].byKind !== 'object') {
      data.projects[proj].byKind = {};
    }
    data.projects[proj].byKind[k] = (Number(data.projects[proj].byKind[k]) || 0) + 1;

    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch { /* best-effort */ }
}

function readGuardStats(env = process.env) {
  try {
    const parsed = JSON.parse(fs.readFileSync(guardStatsPath(env), 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        total: Number(parsed.total) || 0,
        sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
        projects: parsed.projects && typeof parsed.projects === 'object' ? parsed.projects : {},
        byKind: parsed.byKind && typeof parsed.byKind === 'object' ? parsed.byKind : {},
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
        resolve(JSON.parse(raw.replace(/^\uFEFF/, '') || '{}'));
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

// Core ruleset reads skills/cloutchaser/SKILL.md directly so /cloutchaser and hooks stay in parity.
function rules(level, persona = DEFAULT_PERSONA) {
  let body;
  try {
    body = fs.readFileSync(SKILL, 'utf8').replace(/^---[\s\S]*?---\s*/, '');
  } catch {
    body =
      'Viral Vic (Victoria / Victor) — Founder-voiced, platform-native social publishing and community management that kills AI-slop, shields live external-human boundaries, and defaults to Draft-Only safety.';
  }
  return `CLOUTCHASER MODE ACTIVE (${personaLabel(persona)}), level: ${level}. Switch with /cloutchaser, /vic, $cloutchaser, or @cloutchaser, then lite, full, paranoid, or off.\n\n${body.trim()}`;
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
