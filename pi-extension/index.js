// CloutChaser (Viral Vic — Victoria <-> Victor) native extension for Pi and Oh My Pi (omp).
// Renders live TUI status bar (`● 📣 cloutchaser(victoria): FULL [Step 1 Draft-Only]`),
// registers `/cloutchaser`, `/vic`, `/victoria`, `/victor`, and all 5 branch skill commands
// (`cloutchaser-draft`, `cloutchaser-reply`, `cloutchaser-crisis`, `cloutchaser-memory`, `cloutchaser-gain`),
// and injects 13-persona Ensemble-adapted rules + compact `.cloutchaser.json` digest (<= 800 tokens) +
// deviation-driven `$CREW_CONFIG_DIR` 3-Tier Memory slice (<= 2,000 tokens; zero raw `.json` dumps)
// on every `before_agent_start`.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  LEVELS,
  DEFAULT_LEVEL,
  normalizeLevel,
  personaLabel,
  defaultLevel,
  defaultPersona,
  readGuardStats,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
} = require('../hooks/lib.js');
const {
  MAX_CONTEXT_CHARS,
  readLedger,
  formatLedgerContext,
} = require('../hooks/ledger.js');
const {
  MAX_INJECTION_TOKENS,
  selectMemoriesForTurn,
  formatMemoryContext,
} = require('../hooks/memory.js');
const {
  parseCommand,
  handleSubcommand,
} = require('../hooks/prompt.js');
const {
  maybeSpawnBackgroundUpdateCheck,
} = require('../lib/auto-update.js');

export const DEFAULT_PI_MEMORY_TOKENS = 2000;

export const BRANCH_SKILLS = [
  'cloutchaser-draft',
  'cloutchaser-reply',
  'cloutchaser-crisis',
  'cloutchaser-memory',
  'cloutchaser-gain',
];

const BASE_COMPLETIONS = [
  ...LEVELS,
  'ultra',
  'off',
  'status',
  'persona victoria',
  'persona victor',
  'trust 1',
  'trust 2',
  'trust 3',
  'crisis status',
  'crisis trip ',
  'crisis clear',
  'voice ',
  'memory inspect',
  'memory list',
  'memory pin ',
  'memory edit ',
  'memory forget ',
  'memory reset',
  'gain',
  'crew',
  'share on',
  'share off',
];

const MEMORY_COMPLETIONS = [
  'inspect',
  'list',
  'pin ',
  'unpin ',
  'edit ',
  'forget ',
  'reset',
  'reset preferences',
  'reset insights',
  'reset learned-skills',
  'reset dead-ends',
];

const CRISIS_COMPLETIONS = ['status', 'trip ', 'clear'];

function shortTrustStepTag(step, crisisTripped = false) {
  let base = 'Step 1 Draft-Only';
  if (step === 2 && !crisisTripped) base = 'Step 2 Supervised Auto-Reply';
  else if (step === 3 && !crisisTripped) base = 'Step 3 Autonomous';
  return crisisTripped ? `${base} · CRISIS TRIPPED` : base;
}

export function parseCloutchaserCommand(rawInput, currentLevel = DEFAULT_LEVEL) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return currentLevel && currentLevel !== 'off'
      ? { type: 'status' }
      : { type: 'set-level', level: DEFAULT_LEVEL };
  }
  if (trimmed.toLowerCase() === 'status') {
    return { type: 'status' };
  }
  const parsed = parseCommand(`/cloutchaser ${trimmed}`);
  if (parsed === 'on') {
    return {
      type: 'set-level',
      level: currentLevel && currentLevel !== 'off' ? currentLevel : DEFAULT_LEVEL,
    };
  }
  if (typeof parsed === 'string') {
    const lvl = normalizeLevel(parsed);
    return lvl ? { type: 'set-level', level: lvl } : { type: 'invalid' };
  }
  if (parsed && typeof parsed === 'object' && parsed.action) {
    return { type: 'subcommand', cmd: parsed };
  }
  return { type: 'invalid' };
}

export function buildPiContextBundle(activeLevel, cwd = process.cwd(), env = process.env, evtPrompt = '') {
  if (!activeLevel || activeLevel === 'off') return '';
  const workspace = cwd || process.cwd();
  const cfg = readLedger(workspace, env);
  const persona = (cfg && cfg.persona) || defaultPersona(env);
  const classification = (cfg && cfg.compliancePosture) || 'commercial';
  const enclaveId = (cfg && cfg.enclaveId) || '';
  const teamSlug = (cfg && cfg.teamSlug) || 'default';
  const primaryPlatform = (cfg && Array.isArray(cfg.platforms) && cfg.platforms[0]) || '';
  const ensembleInfo = detectCrewEnsemble('cloutchaser', workspace, env);

  const parts = [formatEnsembleRules(rules(activeLevel, persona), ensembleInfo)];

  try {
    const digest = formatLedgerContext(workspace, env, {
      includeCrewPeers: Boolean(ensembleInfo.isEnsembleLeader),
      maxChars: MAX_CONTEXT_CHARS,
    });
    if (digest) parts.push(digest.slice(0, MAX_CONTEXT_CHARS));
  } catch {
    // Best-effort compact store digest (<= 800 tok; never dumps raw JSON)
  }

  try {
    const rawBudget = env && Number(env.CLOUTCHASER_MEMORY_TOKENS);
    const maxTokens =
      Number.isFinite(rawBudget) && rawBudget > 0
        ? Math.min(MAX_INJECTION_TOKENS, Math.max(100, Math.trunc(rawBudget)))
        : Math.min(MAX_INJECTION_TOKENS, DEFAULT_PI_MEMORY_TOKENS);
    const selection = selectMemoriesForTurn({
      env,
      classification,
      enclaveId,
      teamSlug,
      platform: primaryPlatform,
      domain: evtPrompt || '',
      maxTokens,
    });
    const memText = formatMemoryContext(selection);
    if (memText) parts.push(memText);
  } catch {
    // Best-effort deviation-driven $CREW_CONFIG_DIR memory slice (<= 2,000 tok)
  }

  return parts.filter(Boolean).join('\n\n');
}

export function formatStatusStripText({
  activeLevel = DEFAULT_LEVEL,
  persona = 'victoria',
  trustLadderStep = 1,
  crisisTripped = false,
  guardBlocks = 0,
  agentBusy = true,
  paint = (_tone, text) => text,
} = {}) {
  const dot = agentBusy ? paint('accent', '●') : paint('dim', '○');
  const trustTag = shortTrustStepTag(trustLadderStep, crisisTripped);
  const badge = `${dot} 📣 ${paint('muted', `cloutchaser(${persona}):`)} ${paint('text', String(activeLevel).toUpperCase())} ${paint(crisisTripped ? 'error' : 'muted', `[${trustTag}]`)}`;
  if (guardBlocks > 0) {
    return badge + paint('muted', ` · 🛡️ ${guardBlocks} blocked`);
  }
  return badge;
}

export default function registerCloutchaserPi(host) {
  let activeLevel = defaultLevel();
  let agentBusy = false;

  function renderStatusStrip(ctx) {
    const ui = ctx?.ui;
    if (!ui?.setStatus) return;
    if (activeLevel === 'off') {
      ui.setStatus('cloutchaser', undefined);
      return;
    }
    let paint = (_tone, text) => text;
    try {
      if (ui.theme && typeof ui.theme.fg === 'function') {
        paint = (tone, str) => ui.theme.fg(tone, str);
      }
    } catch {
      return;
    }
    const cwd = process.cwd();
    const cfg = readLedger(cwd, process.env);
    const persona = (cfg && cfg.persona) || defaultPersona(process.env);
    const trustLadderStep = cfg ? cfg.trustLadderStep : 1;
    const crisisTripped = Boolean(cfg && cfg.crisisBreaker && cfg.crisisBreaker.tripped);
    const guard = readGuardStats(process.env);
    const strip = formatStatusStripText({
      activeLevel,
      persona,
      trustLadderStep,
      crisisTripped,
      guardBlocks: Number(guard?.total) || 0,
      agentBusy,
      paint,
    });
    ui.setStatus('cloutchaser', strip);
  }

  function dispatchSkillPrompt(skillCmd, args, ctx) {
    const trimmed = String(args || '').trim();
    const prompt = trimmed ? `/skill:${skillCmd} ${trimmed}` : `/skill:${skillCmd}`;
    if (ctx?.isIdle?.() === false) {
      host.sendUserMessage(prompt, { expandPromptTemplates: true, deliverAs: 'followUp' });
    } else {
      host.sendUserMessage(prompt, { expandPromptTemplates: true });
    }
  }

  const cloutchaserCommandSpec = {
    description:
      'Configure CloutChaser (Viral Vic: Victoria/Victor) level (lite|full|paranoid|off), persona, trust ladder (1|2|3), crisis breaker, voice, $CREW_CONFIG_DIR memory (inspect|pin|edit|forget|reset), gain telemetry, crew peers, or git sharing',
    getArgumentCompletions: (prefix) => {
      const p = String(prefix || '').trimStart().toLowerCase();
      return BASE_COMPLETIONS
        .filter((opt) => opt.toLowerCase().startsWith(p))
        .map((value) => ({ value, label: value }));
    },
    handler: async (args, ctx) => {
      const cwd = process.cwd();
      const parsed = parseCloutchaserCommand(args, activeLevel);

      if (parsed.type === 'status') {
        const cfg = readLedger(cwd, process.env);
        const persona = (cfg && cfg.persona) || defaultPersona(process.env);
        const step = cfg ? cfg.trustLadderStep : 1;
        const crisisTripped = Boolean(cfg && cfg.crisisBreaker && cfg.crisisBreaker.tripped);
        const scope = cfg && cfg.enclaveId
          ? `${cfg.compliancePosture}/enclave:${cfg.enclaveId}`
          : (cfg && cfg.compliancePosture) || 'commercial';
        ctx?.ui?.notify?.(
          `CloutChaser [${activeLevel}] • ${personaLabel(persona)} • [${shortTrustStepTag(step, crisisTripped)}] • scope=${scope}`,
          'info'
        );
        return;
      }

      if (parsed.type === 'set-level') {
        activeLevel = parsed.level;
        host.appendEntry?.('cloutchaser-level', { level: activeLevel });
        renderStatusStrip(ctx);
        ctx?.ui?.notify?.(`CloutChaser level switched to ${activeLevel}.`, 'info');
        return;
      }

      if (parsed.type === 'subcommand') {
        const out = handleSubcommand(parsed.cmd, cwd, process.env);
        renderStatusStrip(ctx);
        ctx?.ui?.notify?.(out || 'CloutChaser command completed.', 'info');
        return;
      }

      ctx?.ui?.notify?.(
        'Usage: /cloutchaser [lite|full|paranoid|off|status|persona victoria|victor|trust 1|2|3|crisis status|trip <reason>|clear|voice <tone>|memory inspect|pin|edit|forget|reset|gain|crew|share on|off]',
        'warning'
      );
    },
  };

  function makePersonaCommandSpec(targetPersona) {
    return {
      description: `Switch CloutChaser to ${personaLabel(targetPersona)} or run a CloutChaser level/subcommand`,
      getArgumentCompletions: cloutchaserCommandSpec.getArgumentCompletions,
      handler: async (args, ctx) => {
        const trimmed = String(args || '').trim();
        if (!trimmed) {
          const out = handleSubcommand({ action: 'persona', value: targetPersona }, process.cwd(), process.env);
          renderStatusStrip(ctx);
          ctx?.ui?.notify?.(out || `Switched to ${personaLabel(targetPersona)}.`, 'info');
          return;
        }
        return cloutchaserCommandSpec.handler(trimmed, ctx);
      },
    };
  }

  host.registerCommand('cloutchaser', cloutchaserCommandSpec);
  host.registerCommand('vic', cloutchaserCommandSpec);
  host.registerCommand('victoria', makePersonaCommandSpec('victoria'));
  host.registerCommand('victor', makePersonaCommandSpec('victor'));

  host.registerCommand('cloutchaser-draft', {
    description: 'Run /skill:cloutchaser-draft for founder-voiced, platform-native drafting (Step 1 Draft-Only)',
    handler: (args, ctx) => dispatchSkillPrompt('cloutchaser-draft', args, ctx),
  });

  host.registerCommand('cloutchaser-reply', {
    description: 'Run /skill:cloutchaser-reply for shielded inbound reply & DM triage',
    handler: (args, ctx) => dispatchSkillPrompt('cloutchaser-reply', args, ctx),
  });

  host.registerCommand('cloutchaser-crisis', {
    description: 'Inspect, trip, or clear the Crisis Circuit Breaker, or run /skill:cloutchaser-crisis',
    getArgumentCompletions: (prefix) => {
      const p = String(prefix || '').trimStart().toLowerCase();
      return CRISIS_COMPLETIONS
        .filter((opt) => opt.toLowerCase().startsWith(p))
        .map((value) => ({ value, label: value }));
    },
    handler: async (args, ctx) => {
      const trimmed = String(args || '').trim();
      const parsed = trimmed ? parseCommand(`/cloutchaser-crisis ${trimmed}`) : null;
      if (parsed && typeof parsed === 'object' && parsed.action === 'crisis') {
        const out = handleSubcommand(parsed, process.cwd(), process.env);
        renderStatusStrip(ctx);
        ctx?.ui?.notify?.(out || 'CloutChaser crisis command completed.', 'info');
        return;
      }
      dispatchSkillPrompt('cloutchaser-crisis', trimmed, ctx);
    },
  });

  host.registerCommand('cloutchaser-memory', {
    description: 'Inspect, pin, edit, forget, or reset CloutChaser $CREW_CONFIG_DIR 3-Tier Memory',
    getArgumentCompletions: (prefix) => {
      const p = String(prefix || '').trimStart().toLowerCase();
      return MEMORY_COMPLETIONS
        .filter((opt) => opt.toLowerCase().startsWith(p))
        .map((value) => ({ value, label: value }));
    },
    handler: async (args, ctx) => {
      const trimmed = String(args || '').trim();
      const parsed = parseCommand(`/cloutchaser-memory ${trimmed}`.trim());
      if (parsed && typeof parsed === 'object' && parsed.action === 'memory') {
        const out = handleSubcommand(parsed, process.cwd(), process.env);
        ctx?.ui?.notify?.(out || 'CloutChaser memory command completed.', 'info');
        return;
      }
      dispatchSkillPrompt('cloutchaser-memory', trimmed, ctx);
    },
  });

  host.registerCommand('cloutchaser-gain', {
    description: 'Show CloutChaser local voice, safety, guard, memory, VIBES, and Crew Spark telemetry',
    handler: async (args, ctx) => {
      const trimmed = String(args || '').trim();
      if (!trimmed) {
        const out = handleSubcommand({ action: 'gain' }, process.cwd(), process.env);
        ctx?.ui?.notify?.(out || 'CloutChaser telemetry ready.', 'info');
        return;
      }
      dispatchSkillPrompt('cloutchaser-gain', trimmed, ctx);
    },
  });

  host.on('session_start', async (_evt, ctx) => {
    try {
      maybeSpawnBackgroundUpdateCheck({ harness: 'pi', env: process.env });
    } catch {
      // Non-blocking solo-mode daily auto-update check
    }
    activeLevel = defaultLevel();
    renderStatusStrip(ctx);
  });

  host.on('agent_start', async (_evt, ctx) => {
    agentBusy = true;
    renderStatusStrip(ctx);
  });

  host.on('agent_end', async (_evt, ctx) => {
    agentBusy = false;
    renderStatusStrip(ctx);
  });

  host.on('before_agent_start', async (evt) => {
    if (!activeLevel || activeLevel === 'off') {
      if (evt?.systemPromptOptions?.sections) {
        delete evt.systemPromptOptions.sections.cloutchaser;
      }
      return;
    }
    const evtPrompt = typeof evt?.prompt === 'string' ? evt.prompt : '';
    const bundle = buildPiContextBundle(activeLevel, process.cwd(), process.env, evtPrompt);
    if (!bundle) return;
    if (evt?.systemPromptOptions?.sections && typeof evt.systemPromptOptions.sections === 'object') {
      evt.systemPromptOptions.sections.cloutchaser = bundle;
      return;
    }
    if (Array.isArray(evt?.systemPrompt)) {
      return { systemPrompt: [...evt.systemPrompt, bundle] };
    }
    const prefix = evt?.systemPrompt ? `${evt.systemPrompt}\n\n` : '';
    return { systemPrompt: `${prefix}${bundle}` };
  });
}
