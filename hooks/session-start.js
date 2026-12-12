'use strict';
const _act = require('./activation');
// SessionStart hook for CloutChaser (Viral Vic — Victoria / Victor):
//   - Loads active level & persona, runs 13-persona detectCrewEnsemble('cloutchaser', cwd, env).
//   - Injects adapted ruleset, compact .cloutchaser.json digest (<= 800 tokens; zero raw JSON dumps),
//     and deviation-driven $CREW_CONFIG_DIR memory slice (<= 2,000 tok default; hard ceiling <= 2,500 tok)
//     honoring compliancePosture / enclaveId Compartment Wall.
//   - Emits Crew Peers [active] summary ONLY when isEnsembleLeader === true.
// Zero external dependencies, Node >= 18.

const {
  readInput,
  readLevel,
  writeLevel,
  defaultPersona,
  estimateTokens,
  emitContext,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
  defaultLevel,
  stateDir,
} = require('./lib');
const { readLedger, formatLedgerContext } = require('./ledger');
const { selectMemoriesForTurn, formatMemoryContext, MAX_INJECTION_TOKENS } = require('./memory');
const { resolveRuntimeTooling, formatToolingContext } = require('./tooling');
const { maybeSpawnBackgroundUpdateCheck } = require('../lib/auto-update');

const DEFAULT_SESSION_MEMORY_TOKENS = 2000;

function resolveMemoryBudget(env, fallback, ceiling) {
  const raw = env && Number(env.CLOUTCHASER_MEMORY_TOKENS);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.min(ceiling, Math.max(100, Math.trunc(raw)));
  }
  return Math.min(ceiling, fallback);
}

function buildSessionContext(cwd = process.cwd(), level = 'full', env = process.env) {
  const workspace = cwd || process.cwd();
  const cfg = readLedger(workspace, env);
  const persona = (cfg && cfg.persona) || defaultPersona(env);

  if (!level || level === 'off') {
    return {
      text: '',
      rulesText: '',
      ledgerDigest: '',
      memorySlice: '',
      tooling: null,
      toolingNotice: '',
      ensembleInfo: null,
      level: 'off',
      persona,
      ledgerTokens: 0,
      memoryTokens: 0,
      toString() {
        return this.text;
      },
    };
  }

  const ensembleInfo = detectCrewEnsemble('cloutchaser', workspace, env);
  const rulesText = formatEnsembleRules(rules(level, persona), ensembleInfo);

  let ledgerDigest = '';
  try {
    ledgerDigest = formatLedgerContext(workspace, env, {
      includeCrewPeers: ensembleInfo.isEnsembleLeader,
    });
  } catch { /* best-effort */ }

  let memorySlice = '';
  try {
    const maxTokens = resolveMemoryBudget(env, DEFAULT_SESSION_MEMORY_TOKENS, MAX_INJECTION_TOKENS);
    const selection = selectMemoriesForTurn({
      env,
      classification: (cfg && cfg.compliancePosture) || 'commercial',
      enclaveId: (cfg && cfg.enclaveId) || '',
      teamSlug: (cfg && cfg.teamSlug) || 'default',
      platform: (cfg && Array.isArray(cfg.platforms) && cfg.platforms[0]) || '',
      maxTokens,
    });
    if (selection && Array.isArray(selection.selected) && selection.selected.length > 0) {
      memorySlice = formatMemoryContext(selection);
    }
  } catch { /* best-effort */ }

  let tooling = null;
  let toolingNotice = '';
  try {
    tooling = resolveRuntimeTooling(workspace, env);
    toolingNotice = formatToolingContext(tooling);
  } catch { /* best-effort */ }

  const parts = [rulesText];
  if (toolingNotice) parts.push(toolingNotice);
  if (ledgerDigest) parts.push(ledgerDigest);
  if (memorySlice) parts.push(memorySlice);
  const text = parts.join('\n\n');

  return {
    text,
    rulesText,
    ledgerDigest,
    memorySlice,
    tooling,
    toolingNotice,
    ensembleInfo,
    level,
    persona,
    ledgerTokens: estimateTokens(ledgerDigest),
    memoryTokens: estimateTokens(memorySlice),
    toString() {
      return this.text;
    },
  };
}

function triggerSoloAutoUpdateCheck(input = {}, env = process.env, options = {}) {
  try {
    const harness = input && typeof input.harness === 'string' ? input.harness : null;
    return maybeSpawnBackgroundUpdateCheck({
      env,
      harness,
      ...options,
    });
  } catch {
    return { spawned: false, reason: 'error' };
  }
}

module.exports = { buildSessionContext, triggerSoloAutoUpdateCheck };

if (require.main === module) {
  (async () => {
    const input = await readInput();
    // Non-blocking (<1 ms fast-path, 0 stdout bytes) solo-mode daily auto-update check;
    // defers automatically to CrewFlashMob when installed with persona updates enabled.
    triggerSoloAutoUpdateCheck(input, process.env);
    const sessionId = input.session_id || input.sessionId || '';
    const cwd = input.cwd || process.cwd();
    const sDir = typeof stateDir === 'function' ? stateDir(process.env) : null;
    const act = _act.resolveActivation('cloutchaser', sessionId, process.env, {
      personaStateDir: sDir,
      defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
    });
    if (!act.active) return;
    try { writeLevel(sessionId, act.level); } catch { /* best-effort */ }
    const ensembleInfo = detectCrewEnsemble('cloutchaser', cwd, process.env);
    if (act.mode === 'crew') {
      if (ensembleInfo.isEnsembleLeader || (ensembleInfo.installedPeers && ensembleInfo.installedPeers.length <= 1)) {
        const roster = _act.formatCrewRosterBanner(ensembleInfo, act.level);
        if (roster) emitContext('SessionStart', roster);
      }
      return;
    }
    const _built = buildSessionContext(cwd, act.level, process.env, input);
    const text = typeof _built === 'string' ? _built : (_built && typeof _built.text === 'string' ? _built.text : '');
    _act.markHydrated('cloutchaser', sessionId, sDir);
    if (text) emitContext('SessionStart', text);
  })().finally(() => setTimeout(() => process.exit(0), 0));
}
module.exports.buildFullContext = function buildFullContext(input = {}, env = process.env, _ens = null, levelOverride = null) {
  const cwd = (input && input.cwd) || process.cwd();
  const lvl = levelOverride || 'full';
  const _b = buildSessionContext(cwd, lvl, env || process.env, input || {});
  return typeof _b === 'string' ? _b : (_b && typeof _b.text === 'string' ? _b.text : '');
};
