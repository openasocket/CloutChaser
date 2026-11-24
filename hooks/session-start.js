'use strict';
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
} = require('./lib');
const { readLedger, formatLedgerContext } = require('./ledger');
const { selectMemoriesForTurn, formatMemoryContext, MAX_INJECTION_TOKENS } = require('./memory');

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

  const parts = [rulesText];
  if (ledgerDigest) parts.push(ledgerDigest);
  if (memorySlice) parts.push(memorySlice);
  const text = parts.join('\n\n');

  return {
    text,
    rulesText,
    ledgerDigest,
    memorySlice,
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

module.exports = { buildSessionContext };

if (require.main === module) {
  (async () => {
    const input = await readInput();
    const level = readLevel(input.session_id);
    try {
      writeLevel(input.session_id, level);
    } catch { /* best-effort */ }
    if (level === 'off') return;

    const cwd = input.cwd || process.cwd();
    const ctx = buildSessionContext(cwd, level, process.env);
    if (ctx.text) emitContext('SessionStart', ctx.text);
  })().finally(() => setTimeout(() => process.exit(0), 0));
}
