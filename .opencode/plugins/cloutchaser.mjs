// CloutChaser (Viral Vic — Victoria <-> Victor) native plugin for OpenCode & Kilo Code.
// Loads all 6 bundled CloutChaser skills from ../../skills, registers /cloutchaser (plus
// /vic, /cloutchaser-memory, /cloutchaser-crisis, /cloutchaser-gain), and injects
// 13-persona Ensemble-adapted rules + compact .cloutchaser.json digest (<= 800 tokens) +
// deviation-driven $CREW_CONFIG_DIR 3-Tier Memory slice (<= 2,000 tokens; zero raw .json dumps)
// on context, compaction, and experimental.chat.system.transform.

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pluginDir = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const {
  defaultLevel,
  defaultPersona,
  normalizeLevel,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
} = require('../../hooks/lib.js');
const {
  parseCommand,
  handleSubcommand,
} = require('../../hooks/prompt.js');
const {
  MAX_CONTEXT_CHARS,
  readLedger,
  formatLedgerContext,
} = require('../../hooks/ledger.js');
const {
  MAX_INJECTION_TOKENS,
  selectMemoriesForTurn,
  formatMemoryContext,
} = require('../../hooks/memory.js');

export const DEFAULT_OPENCODE_MEMORY_TOKENS = 2000;

let sessionLevel = defaultLevel();

export function assembleContextPayload(workspaceRoot = process.cwd(), env = process.env, taskPrompt = '') {
  if (!sessionLevel || sessionLevel === 'off') return '';
  const workspace = workspaceRoot || process.cwd();
  const cfg = readLedger(workspace, env);
  const persona = (cfg && cfg.persona) || defaultPersona(env);
  const classification = (cfg && cfg.compliancePosture) || 'commercial';
  const enclaveId = (cfg && cfg.enclaveId) || '';
  const teamSlug = (cfg && cfg.teamSlug) || 'default';
  const primaryPlatform = (cfg && Array.isArray(cfg.platforms) && cfg.platforms[0]) || '';
  const ensembleInfo = detectCrewEnsemble('cloutchaser', workspace, env);

  const blocks = [formatEnsembleRules(rules(sessionLevel, persona), ensembleInfo)];

  try {
    const digest = formatLedgerContext(workspace, env, {
      includeCrewPeers: Boolean(ensembleInfo.isEnsembleLeader),
      maxChars: MAX_CONTEXT_CHARS,
    });
    if (digest) blocks.push(digest.slice(0, MAX_CONTEXT_CHARS));
  } catch {
    // Best-effort compact store digest (<= 800 tok; never dumps raw JSON)
  }

  try {
    const rawBudget = env && Number(env.CLOUTCHASER_MEMORY_TOKENS);
    const maxTokens =
      Number.isFinite(rawBudget) && rawBudget > 0
        ? Math.min(MAX_INJECTION_TOKENS, Math.max(100, Math.trunc(rawBudget)))
        : Math.min(MAX_INJECTION_TOKENS, DEFAULT_OPENCODE_MEMORY_TOKENS);
    const selection = selectMemoriesForTurn({
      env,
      classification,
      enclaveId,
      teamSlug,
      platform: primaryPlatform,
      domain: taskPrompt || '',
      maxTokens,
    });
    const memText = formatMemoryContext(selection);
    if (memText) blocks.push(memText);
  } catch {
    // Best-effort deviation-driven $CREW_CONFIG_DIR memory slice (<= 2,000 tok)
  }

  return blocks.filter(Boolean).join('\n\n');
}

function parseFrontmatterDescription(raw, fallback) {
  const fm = raw.match(/^---\s*\n([\s\S]*?)\n---/);
  if (!fm) return fallback;
  const desc = fm[1].match(/^description:\s*(.+)$/m);
  if (!desc) return fallback;
  return desc[1].trim().replace(/^["']|["']$/g, '') || fallback;
}

export function loadBundledSkills() {
  const rootSkillsDir = path.resolve(pluginDir, '../../skills');
  try {
    return fs
      .readdirSync(rootSkillsDir, { withFileTypes: true })
      .filter((ent) => ent.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((ent) => {
        const skillPath = path.join(rootSkillsDir, ent.name, 'SKILL.md');
        if (!fs.existsSync(skillPath)) return null;
        const raw = fs.readFileSync(skillPath, 'utf8');
        return {
          id: ent.name,
          name: ent.name,
          description: parseFrontmatterDescription(raw, `CloutChaser skill (${ent.name})`),
          path: skillPath,
          content: raw.replace(/^---[\s\S]*?---\s*/, '').trim(),
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function executeMainCommand(rawText) {
  const parsed = parseCommand(`/cloutchaser ${String(rawText || '').trim()}`.trim());
  if (typeof parsed === 'string' && normalizeLevel(parsed)) {
    sessionLevel = normalizeLevel(parsed);
    return `CloutChaser level is now ${sessionLevel}.`;
  }
  if (parsed === 'on') {
    sessionLevel = sessionLevel === 'off' ? 'full' : sessionLevel;
    return `CloutChaser level is now ${sessionLevel}.`;
  }
  if (parsed && typeof parsed === 'object' && parsed.action) {
    return handleSubcommand(parsed, process.cwd(), process.env);
  }
  return '';
}

export default {
  id: 'cloutchaser',

  async setup(hostCtx) {
    const skills = loadBundledSkills();
    if (hostCtx?.skill?.transform) {
      await hostCtx.skill.transform((registry) => {
        for (const s of skills) registry.add(s);
      });
    }
    if (hostCtx?.command?.transform) {
      await hostCtx.command.transform((registry) => {
        registry.add({
          name: 'cloutchaser',
          description:
            'Manage CloutChaser (Viral Vic: Victoria/Victor) level, persona, Outbound Trust Ladder, Crisis Circuit Breaker, founder voice, $CREW_CONFIG_DIR 3-Tier Memory, telemetry, crew peers, and git sharing',
          execute: async ({ prompt }) => executeMainCommand(prompt && prompt.text),
        });

        registry.add({
          name: 'vic',
          description:
            'Alias for /cloutchaser (Viral Vic: Victoria/Victor) level, persona, trust ladder, crisis breaker, memory, and telemetry',
          execute: async ({ prompt }) => executeMainCommand(prompt && prompt.text),
        });

        registry.add({
          name: 'cloutchaser-memory',
          description:
            'Inspect, pin, edit, forget, or reset CloutChaser $CREW_CONFIG_DIR 3-Tier Memory',
          execute: async ({ prompt }) => {
            const rawText = (prompt && prompt.text) || '';
            const parsed = parseCommand(`/cloutchaser-memory ${rawText}`.trim());
            if (parsed && typeof parsed === 'object') {
              return handleSubcommand(parsed, process.cwd(), process.env);
            }
            return 'Usage: /cloutchaser-memory [inspect|list|pin <id>|edit <id> <summary>|forget <id>|reset [bucket]]';
          },
        });

        registry.add({
          name: 'cloutchaser-crisis',
          description: 'Inspect, trip, or clear the CloutChaser Crisis Circuit Breaker',
          execute: async ({ prompt }) => {
            const rawText = (prompt && prompt.text) || '';
            const parsed = parseCommand(`/cloutchaser-crisis ${rawText}`.trim());
            if (parsed && typeof parsed === 'object') {
              return handleSubcommand(parsed, process.cwd(), process.env);
            }
            return 'Usage: /cloutchaser-crisis [status|trip <reason>|clear]';
          },
        });

        registry.add({
          name: 'cloutchaser-gain',
          description: 'Show CloutChaser local voice, safety, guard, memory, VIBES, and Crew Spark telemetry',
          execute: async () => handleSubcommand({ action: 'gain' }, process.cwd(), process.env),
        });
      });
    }
    const appendSystemContext = (evt) => {
      const payload = assembleContextPayload(process.cwd(), process.env);
      if (payload && Array.isArray(evt?.system)) {
        evt.system.push({ type: 'text', text: payload });
      }
    };
    if (hostCtx?.session?.hook) {
      await hostCtx.session.hook('context', appendSystemContext);
      await hostCtx.session.hook('compaction', appendSystemContext);
    }
  },

  async server() {
    return {
      config: async (cfg) => {
        cfg.skills = cfg.skills || {};
        cfg.skills.paths = cfg.skills.paths || [];
        const rootSkillsDir = path.resolve(pluginDir, '../../skills');
        if (!cfg.skills.paths.includes(rootSkillsDir)) {
          cfg.skills.paths.push(rootSkillsDir);
        }
      },
      'experimental.chat.system.transform': async (_req, res) => {
        const payload = assembleContextPayload(process.cwd(), process.env);
        if (!payload) return;
        if (Array.isArray(res?.system)) {
          if (res.system.length > 0) {
            res.system[res.system.length - 1] += `\n\n${payload}`;
          } else {
            res.system.push(payload);
          }
        }
      },
    };
  },
};
