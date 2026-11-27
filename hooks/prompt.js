'use strict';
const _act = require('./activation');
// UserPromptSubmit command router for CloutChaser (Viral Vic — Victoria / Victor):
//   - "/cloutchaser <level>", "/vic <level>", "$cloutchaser <level>", "@cloutchaser <level>",
//     "stop cloutchaser", "vic off" switch per-session scrutiny level (lite|full|paranoid|off; ultra -> paranoid).
//   - "/cloutchaser persona [victoria|victor]" (or "/victoria", "/victor") toggles Viral Vic persona.
//   - "/cloutchaser trust [1|2|3]" views or updates the Outbound Trust Ladder (refusing >1 while crisis tripped).
//   - "/cloutchaser crisis [status|trip <reason>|clear]" (or "/cloutchaser-crisis ...") manages the Crisis Circuit Breaker.
//   - "/cloutchaser voice [tone text]" views or updates voiceProfile.founderTone in .cloutchaser.json.
//   - "/cloutchaser memory [inspect|list|pin|edit|forget|reset]" (or "/cloutchaser-memory ...") invokes unified
//     $CREW_CONFIG_DIR Memory Inspector across all 5 canonical verbs.
//   - "/cloutchaser gain" (or "/cloutchaser-gain") reports local guard, queue, memory, VIBES, and Spark telemetry.
//   - "/cloutchaser crew" reports active 13-persona Crew peer stores and .rainmaker-inbox.jsonl pending count.
//   - "/cloutchaser share [on|off]" toggles Git sharing vs. local storage (~/.config/cloutchaser/projects/).
// Zero external dependencies, Node >= 18.

const {
  readInput,
  readLevel,
  writeLevel,
  readGuardStats,
  defaultPersona,
  normalizeLevel,
  normalizePersona,
  personaLabel,
  emitContext,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
  stateDir,
  defaultLevel,
} = require('./lib');
const {
  readLedger,
  writeLedger,
  setTrustLadderStep,
  tripCrisisBreaker,
  clearCrisisBreaker,
  readCrewPeerStores,
  readVibesAuditSummary,
  readSparkConfigSummary,
  formatCrewContext,
  formatLedgerContext,
} = require('./ledger');
const {
  inspectMemories,
  pinMemory,
  editMemory,
  forgetMemory,
  resetMemory,
} = require('./memory');

function parseCrisisArgs(argsStr) {
  const rest = String(argsStr || '').trim();
  if (!rest) return { action: 'crisis', subaction: 'status', reason: '' };
  const tokens = rest.split(/\s+/);
  const sub = tokens[0].toLowerCase();
  if (sub === 'status') return { action: 'crisis', subaction: 'status', reason: '' };
  if (sub === 'clear') return { action: 'crisis', subaction: 'clear', reason: '' };
  if (sub === 'trip') {
    const reason = rest.slice(tokens[0].length).trim();
    return { action: 'crisis', subaction: 'trip', reason };
  }
  return 'unknown';
}

function parseMemoryArgs(argsStr) {
  const rest = String(argsStr || '').trim();
  if (!rest) return { action: 'memory', subaction: 'inspect', id: '', value: '' };
  const tokens = rest.split(/\s+/);
  const sub = tokens[0].toLowerCase();

  if (sub === 'inspect' || sub === 'list') {
    return { action: 'memory', subaction: sub, id: '', value: '' };
  }
  if (sub === 'pin' || sub === 'unpin') {
    return {
      action: 'memory',
      subaction: sub,
      id: tokens[1] || '',
      value: '',
    };
  }
  if (sub === 'forget') {
    return {
      action: 'memory',
      subaction: 'forget',
      id: tokens[1] || '',
      value: '',
    };
  }
  if (sub === 'edit') {
    const id = tokens[1] || '';
    const afterSub = rest.slice(tokens[0].length).trim();
    const summary = id ? afterSub.slice(id.length).trim() : '';
    return {
      action: 'memory',
      subaction: 'edit',
      id,
      value: summary,
    };
  }
  if (sub === 'reset') {
    return {
      action: 'memory',
      subaction: 'reset',
      id: '',
      value: tokens[1] || '',
    };
  }
  return 'unknown';
}

function parseCommand(prompt) {
  const raw = String(prompt || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  if (/^(?:stop\s+(?:cloutchaser|vic)|cloutchaser\s+off|vic\s+off)\b/.test(lower)) {
    return 'off';
  }

  // Dedicated branch-skill command shortcuts
  const memMatch = raw.match(/^[/@$](?:cloutchaser(?::cloutchaser)?|vic)-memory(?:\s+([\s\S]+))?$/i);
  if (memMatch) return parseMemoryArgs(memMatch[1] || '');

  const gainMatch = raw.match(/^[/@$](?:cloutchaser(?::cloutchaser)?|vic)-gain(?:\s+[\s\S]+)?$/i);
  if (gainMatch) return { action: 'gain' };

  const crisisMatch = raw.match(/^[/@$](?:cloutchaser(?::cloutchaser)?|vic)-crisis(?:\s+([\s\S]+))?$/i);
  if (crisisMatch) return parseCrisisArgs(crisisMatch[1] || '');

  // Bare alter-ego toggle shortcuts
  if (/^[/@$]victoria(?:\s*)$/i.test(raw)) return { action: 'persona', value: 'victoria' };
  if (/^[/@$]victor(?:\s*)$/i.test(raw)) return { action: 'persona', value: 'victor' };

  const m = raw.match(/^[/@$](?:cloutchaser(?::cloutchaser)?|vic|victoria|victor)(?:\s+([\s\S]+))?$/i);
  if (!m) return null;
  if (!m[1]) return 'on';

  const rest = m[1].trim();
  const tokens = rest.split(/\s+/);
  const sub = tokens[0].toLowerCase();

  if (tokens.length === 1) {
    if (sub === 'on' || sub === 'enable') return 'on';
    if (sub === 'disable') return 'off';
    if (sub === 'status') return { action: 'status' };
    const lvl = normalizeLevel(sub);
    if (lvl) return lvl;
    if (sub === 'victoria' || sub === 'victor') return { action: 'persona', value: sub };
    if (sub === 'persona') return { action: 'persona', value: '' };
    if (sub === 'trust') return { action: 'trust', value: '' };
    if (sub === 'crisis') return { action: 'crisis', subaction: 'status', reason: '' };
    if (sub === 'voice') return { action: 'voice', value: '' };
    if (sub === 'memory') return { action: 'memory', subaction: 'inspect', id: '', value: '' };
    if (sub === 'gain') return { action: 'gain' };
    if (sub === 'crew') return { action: 'crew' };
    if (sub === 'share') return { action: 'share', value: '' };
    return 'unknown';
  }

  const tail = rest.slice(tokens[0].length).trim();

  if (sub === 'persona') {
    const target = tokens[1].toLowerCase();
    if (target === 'victoria' || target === 'victor') {
      return { action: 'persona', value: target };
    }
    return 'unknown';
  }
  if (sub === 'trust') {
    return /^[123]$/.test(tokens[1]) ? { action: 'trust', value: tokens[1] } : 'unknown';
  }
  if (sub === 'crisis') return parseCrisisArgs(tail);
  if (sub === 'voice') return { action: 'voice', value: tail };
  if (sub === 'memory') return parseMemoryArgs(tail);
  if (sub === 'gain') return { action: 'gain' };
  if (sub === 'crew') return { action: 'crew' };
  if (sub === 'share') {
    const mode = tokens[1].toLowerCase();
    return mode === 'on' || mode === 'off' ? { action: 'share', value: mode } : 'unknown';
  }
  const _lvlHead = normalizeLevel(sub);
  if (_lvlHead && _lvlHead !== 'off' && tokens.length >= 2) {
    return { action: 'oneshot', level: _lvlHead, prompt: rest.slice(tokens[0].length).trim() };
  }
  if (tokens.length >= 2) {
    return { action: 'oneshot', prompt: rest };
  }
  return 'unknown';
}

function memoryOptionsFromWorkspace(cwd, env = process.env) {
  const cfg = readLedger(cwd, env);
  return {
    env,
    classification: (cfg && cfg.compliancePosture) || 'commercial',
    enclaveId: (cfg && cfg.enclaveId) || '',
    teamSlug: (cfg && cfg.teamSlug) || 'default',
  };
}

function trustStepName(step) {
  if (step === 2) return 'Step 2 (Supervised Auto-Reply)';
  if (step === 3) return 'Step 3 (Autonomous w/ Crisis Circuit Breaker)';
  return 'Step 1 (Draft-Only)';
}

function handleSubcommand(cmd, cwd = process.cwd(), env = process.env) {
  if (!cmd || typeof cmd !== 'object' || !cmd.action) return '';

  if (cmd.action === 'persona') {
    const cfg = readLedger(cwd, env);
    if (!cmd.value) {
      const cur = (cfg && cfg.persona) || defaultPersona(env);
      return `CLOUTCHASER persona is currently ${personaLabel(cur)}. Toggle with /cloutchaser persona victoria|victor. Confirm in one short line.`;
    }
    const per = normalizePersona(cmd.value) || 'victoria';
    const saved = writeLedger(cwd, { persona: per }, env);
    return (
      `CLOUTCHASER persona switched to ${personaLabel(saved.persona)} (${saved.shared ? '.cloutchaser.json, shared' : 'local'}). Confirm in one short line.\n\n` +
      formatLedgerContext(cwd, env, { includeCrewPeers: false })
    );
  }

  if (cmd.action === 'trust') {
    const cfg = readLedger(cwd, env);
    if (!cmd.value) {
      const step = cfg ? cfg.trustLadderStep : 1;
      const crisisState = cfg && cfg.crisisBreaker && cfg.crisisBreaker.tripped ? 'TRIPPED' : 'armed';
      return (
        `CLOUTCHASER Outbound Trust Ladder: ${trustStepName(step)} (Crisis Circuit Breaker: ${crisisState}). ` +
        'Set with /cloutchaser trust 1|2|3 (Step 1 Draft-Only is default). Confirm in one short line.'
      );
    }
    const res = setTrustLadderStep(cwd, Number(cmd.value), { env });
    if (!res.ok) {
      return (
        `CLOUTCHASER REFUSED trust step change to ${cmd.value}: ${res.reason}. ` +
        'Clear the breaker explicitly via /cloutchaser crisis clear first. Confirm in one short line.'
      );
    }
    return (
      `CLOUTCHASER Outbound Trust Ladder set to ${trustStepName(res.trustLadderStep)} (${res.ledger.shared ? '.cloutchaser.json, shared' : 'local'}). Confirm in one short line.\n\n` +
      formatLedgerContext(cwd, env, { includeCrewPeers: false })
    );
  }

  if (cmd.action === 'crisis') {
    const sub = cmd.subaction || 'status';
    if (sub === 'status') {
      const cfg = readLedger(cwd, env);
      const cb = (cfg && cfg.crisisBreaker) || { armed: true, tripped: false, reason: '', trippedAt: '' };
      const held = cfg && Array.isArray(cfg.draftQueue)
        ? cfg.draftQueue.filter((d) => d.status === 'held_crisis').length
        : 0;
      const step = cfg ? cfg.trustLadderStep : 1;
      return (
        `CLOUTCHASER Crisis Circuit Breaker: ${cb.tripped ? 'TRIPPED' : 'ARMED (clear)'} · ` +
        `Trust: ${trustStepName(step)} · Held drafts: ${held}` +
        `${cb.tripped && cb.reason ? ` · Reason: ${cb.reason}` : ''}` +
        `${cb.trippedAt ? ` · Since: ${cb.trippedAt}` : ''}.\n` +
        'Use /cloutchaser crisis trip <reason> or /cloutchaser crisis clear.'
      );
    }
    if (sub === 'trip') {
      const res = tripCrisisBreaker(cwd, cmd.reason || 'Manual crisis hold triggered', { env });
      return (
        `CLOUTCHASER Crisis Circuit Breaker TRIPPED: reverted to Step 1 (Draft-Only), marked ${res.heldCount} queued draft(s) held_crisis, and logged to .rainmaker-inbox.jsonl.\n\n` +
        `${res.pushback}`
      );
    }
    if (sub === 'clear') {
      clearCrisisBreaker(cwd, { env });
      return (
        'CLOUTCHASER Crisis Circuit Breaker CLEARED (re-armed). Outbound Trust Ladder remains at Step 1 (Draft-Only) until explicitly raised via /cloutchaser trust 2|3. Confirm in one short line.\n\n' +
        formatLedgerContext(cwd, env, { includeCrewPeers: false })
      );
    }
    return 'CLOUTCHASER: unknown crisis subcommand. Use /cloutchaser crisis status|trip <reason>|clear.';
  }

  if (cmd.action === 'voice') {
    const cfg = readLedger(cwd, env);
    if (!cmd.value) {
      const tone = (cfg && cfg.voiceProfile && cfg.voiceProfile.founderTone) || 'direct, technical, zero-fluff builder voice';
      const banned = (cfg && cfg.voiceProfile && cfg.voiceProfile.bannedCliches) || [];
      return `CLOUTCHASER voiceProfile.founderTone: "${tone}" (banned clichés: ${banned.slice(0, 6).join(', ') || 'none'}). Update with /cloutchaser voice <tone>. Confirm in one short line.`;
    }
    const saved = writeLedger(cwd, { voiceProfile: { founderTone: cmd.value } }, env);
    return (
      `CLOUTCHASER voiceProfile.founderTone updated (${saved.shared ? '.cloutchaser.json, shared' : 'local'}): "${saved.voiceProfile.founderTone}". Confirm in one short line.\n\n` +
      formatLedgerContext(cwd, env, { includeCrewPeers: false })
    );
  }

  if (cmd.action === 'memory') {
    const memOpts = memoryOptionsFromWorkspace(cwd, env);
    const sub = cmd.subaction || 'inspect';

    if (sub === 'inspect' || sub === 'list') {
      const snap = inspectMemories(memOpts);
      const lines = [
        `CLOUTCHASER Memory Inspector (scope=${snap.scope} · team=${snap.teamSlug}):`,
        `Buckets: preferences=${snap.counts.preferences}/${snap.caps.preferences} · insights=${snap.counts.insights}/${snap.caps.insights} · learned-skills=${snap.counts.learnedSkills}/${snap.caps['learned-skills']} · dead-ends=${snap.counts.deadEnds}/${snap.caps['dead-ends']} · causal-graph=${snap.counts.causalGraph} · grpo-signals=${snap.counts.grpoSignals}`,
      ];
      const allEntries = [
        ...snap.buckets.preferences,
        ...snap.buckets.insights,
        ...snap.buckets.learnedSkills,
        ...snap.buckets.deadEnds,
      ];
      if (allEntries.length === 0) {
        lines.push('- (no memories recorded in this compartment yet)');
      } else {
        for (const r of allEntries.slice(0, 12)) {
          lines.push(
            `- [${r.bucket}/${r.id} conf=${r.effectiveConfidence} grpo=${r.grpoScore}${r.pinned ? ' pinned' : ''}] ${r.summary}`
          );
        }
        if (allEntries.length > 12) {
          lines.push(`- ...and ${allEntries.length - 12} more item(s)`);
        }
      }
      lines.push('Commands: inspect | list | pin <id> | edit <id> <summary> | forget <id> | reset [bucket]');
      return lines.join('\n');
    }

    if (sub === 'pin' || sub === 'unpin') {
      if (!cmd.id) {
        return `CLOUTCHASER Memory Inspector: missing memory id. Usage: /cloutchaser memory ${sub} <id>.`;
      }
      const res = pinMemory(cmd.id, { ...memOpts, pinned: sub === 'pin' });
      if (!res.ok) return `CLOUTCHASER Memory Inspector: ${res.reason}.`;
      return `CLOUTCHASER Memory Inspector: ${res.pinned ? 'pinned' : 'unpinned'} ${res.id} in ${res.bucket} (${memOpts.enclaveId ? `enclave:${memOpts.enclaveId}` : 'commercial'}). Confirm in one short line.`;
    }

    if (sub === 'edit') {
      if (!cmd.id || !cmd.value) {
        return 'CLOUTCHASER Memory Inspector: missing id or summary. Usage: /cloutchaser memory edit <id> <new summary>.';
      }
      const res = editMemory(cmd.id, cmd.value, { ...memOpts, sourceTrust: 'verified_human' });
      if (!res.ok) return `CLOUTCHASER Memory Inspector: ${res.reason}.`;
      return `CLOUTCHASER Memory Inspector: updated ${res.id} in ${res.bucket} -> "${res.record.summary}". Confirm in one short line.`;
    }

    if (sub === 'forget') {
      if (!cmd.id) {
        return 'CLOUTCHASER Memory Inspector: missing memory id. Usage: /cloutchaser memory forget <id>.';
      }
      const res = forgetMemory(cmd.id, memOpts);
      if (!res.ok) return `CLOUTCHASER Memory Inspector: ${res.reason}.`;
      return `CLOUTCHASER Memory Inspector: forgot ${res.id} from ${res.bucket}. Confirm in one short line.`;
    }

    if (sub === 'reset') {
      const res = resetMemory(cmd.value || null, memOpts);
      if (!res.ok) return `CLOUTCHASER Memory Inspector: ${res.reason}.`;
      return `CLOUTCHASER Memory Inspector: reset [${res.clearedBuckets.join(', ')}] in scope=${res.scope}. Confirm in one short line.`;
    }

    return 'CLOUTCHASER Memory Inspector: unknown verb. Use inspect, list, pin <id>, edit <id> <summary>, forget <id>, or reset [bucket].';
  }

  if (cmd.action === 'gain') {
    const cfg = readLedger(cwd, env);
    const stats = readGuardStats(env);
    const mem = inspectMemories(memoryOptionsFromWorkspace(cwd, env));
    const vibes = readVibesAuditSummary(cwd);
    const spark = readSparkConfigSummary(cwd);

    const queue = (cfg && Array.isArray(cfg.draftQueue)) ? cfg.draftQueue : [];
    const draftCount = queue.filter((d) => d.status === 'draft').length;
    const heldCount = queue.filter((d) => d.status === 'held_crisis').length;
    const pubCount = queue.filter((d) => d.status === 'published').length;
    const step = cfg ? cfg.trustLadderStep : 1;
    const crisisState = cfg && cfg.crisisBreaker && cfg.crisisBreaker.tripped ? 'TRIPPED' : 'armed';
    const byKindStr = Object.keys(stats.byKind).length
      ? Object.entries(stats.byKind).map(([k, v]) => `${k}=${v}`).join(', ')
      : 'none';

    const vibesLine = vibes.present
      ? `VIBES (.ai-audit/ read-only): annotations=${vibes.annotationsCount} (verified=${vibes.verifiedCount}) · incidents=${vibes.incidentsCount} (open=${vibes.openIncidentsCount}) · prismDelta=${vibes.prismRiskDelta} · tokens=${vibes.tokensTotal} ($${vibes.costUsd.toFixed(4)})`
      : 'VIBES (.ai-audit/ read-only): not initialized';

    const sparkLine = spark.present
      ? `Crew Spark: ${spark.source}${spark.compatFallback ? ' (compat fallback)' : ''} · publishLocked=${spark.publishLocked ? 'YES' : 'NO'} · shield=${spark.untrustedEventShield ? 'ON' : 'OFF'} · circuitBreaker=${spark.circuitBreaker || 'unset'}`
      : 'Crew Spark: no .crew/sparks.yaml (or compat .maestro/cue.yaml) detected';

    return [
      `CLOUTCHASER Telemetry (${personaLabel((cfg && cfg.persona) || defaultPersona(env))} · ${trustStepName(step)} · crisis=${crisisState}):`,
      `Guard Blocks: total=${stats.total} (${byKindStr})`,
      `Draft Queue: total=${queue.length} (draft=${draftCount} · held_crisis=${heldCount} · published=${pubCount})`,
      `Memory (${mem.scope}): prefs=${mem.counts.preferences}/32 · insights=${mem.counts.insights}/64 · skills=${mem.counts.learnedSkills}/16 · dead-ends=${mem.counts.deadEnds}/64 · grpo=${mem.counts.grpoSignals}`,
      vibesLine,
      sparkLine,
    ].join('\n');
  }

  if (cmd.action === 'crew') {
    const peerData = readCrewPeerStores(cwd, env);
    const crewSummary =
      formatCrewContext(cwd, env) ||
      'No sibling 13-persona Crew stores (.headhoncho.json .. .dealmaker.json) initialized in this workspace yet.';
    const inboxLine = `Shared PM Inbox (.rainmaker-inbox.jsonl): ${peerData.inboxPending} pending (${peerData.inboxTotal} total)`;
    return [
      'CLOUTCHASER (Viral Vic) 13-Persona Crew Universe Status:',
      crewSummary,
      inboxLine,
      '',
      formatLedgerContext(cwd, env, { includeCrewPeers: false }),
    ].join('\n');
  }

  if (cmd.action === 'share') {
    if (!cmd.value) {
      const cfg = readLedger(cwd, env);
      const shared = !cfg || cfg.shared !== false;
      return (
        `CLOUTCHASER sharing is currently ${shared ? 'ON (stored in .cloutchaser.json for git commit)' : 'OFF (stored locally in ~/.config/cloutchaser/projects/ and excluded via .git/info/exclude)'}. ` +
        'Toggle with /cloutchaser share on|off. Confirm in one short line.'
      );
    }
    const shared = cmd.value === 'on';
    writeLedger(cwd, { shared }, env);
    return shared
      ? `CLOUTCHASER sharing enabled: sanitized store written to .cloutchaser.json (ready to commit to git). Confirm in one short line.\n\n${formatLedgerContext(cwd, env, { includeCrewPeers: false })}`
      : 'CLOUTCHASER sharing disabled: .cloutchaser.json moved to local storage (~/.config/cloutchaser/projects/) and added to .git/info/exclude. Confirm in one short line.';
  }

  return '';
}


function _buildActivationFullContext(input, env, ensembleInfo, level) {
  try {
    const ss = require('./session-start');
    if (typeof ss.buildFullContext === 'function') {
      const out = ss.buildFullContext(input, env, ensembleInfo, level);
      if (out) return typeof out === 'string' ? out : (typeof out.text === 'string' ? out.text : '');
    }
    if (typeof ss.buildSessionStartContext === 'function') {
      const out = ss.buildSessionStartContext(input, { ...(env || process.env), CLOUTCHASER_LEVEL: level });
      if (out) return typeof out === 'string' ? out : (typeof out.text === 'string' ? out.text : '');
    }
    if (typeof ss.buildSessionContext === 'function') {
      const out = ss.buildSessionContext(input, { ...(env || process.env), CLOUTCHASER_LEVEL: level });
      if (out) return typeof out === 'string' ? out : (typeof out.text === 'string' ? out.text : '');
    }
  } catch { /* fallback to rules */ }
  try {
    return typeof formatEnsembleRules === 'function'
      ? formatEnsembleRules(rules(level), ensembleInfo)
      : rules(level);
  } catch {
    return '';
  }
}

function _handleActivatedPrompt(input, env = process.env) {
  const safeInput = input && typeof input === 'object' ? input : {};
  const safeEnv = env || process.env;
  const promptText = String(safeInput.prompt || '');
  const sessionId = safeInput.session_id || safeInput.sessionId || '';
  const cwd = safeInput.cwd || process.cwd();
  const sDir = typeof stateDir === 'function' ? stateDir(safeEnv) : null;
  const ensembleInfo = detectCrewEnsemble('cloutchaser', cwd, safeEnv);
  const isLeader = Boolean(ensembleInfo.isEnsembleLeader || !ensembleInfo.installedPeers || ensembleInfo.installedPeers.length <= 1);
  const defLvl = (typeof defaultLevel === 'function' && defaultLevel(safeEnv) !== 'off') ? defaultLevel(safeEnv) : 'full';

  // 1. Global /crew on | /crew off | /crew status toggle
  const crewCmd = _act.parseCrewCommand(promptText);
  if (crewCmd) {
    if (crewCmd.crewAction === 'on') {
      _act.writeCrewSessionState(sessionId, { enabled: true, level: crewCmd.level || defLvl }, safeEnv);
      _act.writePersonaSessionState('cloutchaser', sessionId, { enabled: null, oneShot: false, oneShotLevel: null }, safeEnv, sDir);
      _act.clearHydrated('cloutchaser', sessionId, sDir);
      return isLeader ? _act.formatCrewRosterBanner(ensembleInfo, crewCmd.level || defLvl) : '';
    }
    if (crewCmd.crewAction === 'off') {
      _act.writeCrewSessionState(sessionId, { enabled: false }, safeEnv);
      _act.writePersonaSessionState('cloutchaser', sessionId, { enabled: false, level: 'off', oneShot: false }, safeEnv, sDir);
      _act.clearHydrated('cloutchaser', sessionId, sDir);
      return isLeader
        ? 'CREW MODE OFF for this session. All personas returned to standby (use /<persona> <prompt> for one-shot tasks, /<persona> on to enable one persona, or /crew on to re-enable Crew). Confirm in one short line.'
        : '';
    }
    if (crewCmd.crewAction === 'status') {
      return isLeader ? _act.formatCrewStatusBanner(ensembleInfo, sessionId, safeEnv) : '';
    }
  }

  const cmd = parseCommand(promptText);
  const actBefore = _act.resolveActivation('cloutchaser', sessionId, safeEnv, {
    personaStateDir: sDir,
    defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
  });

  // 2. Ordinary prompt (no /<persona> command)
  if (!cmd) {
    if (_act.isPersonaBranchSlash('cloutchaser', ["vic","victoria","victor","viral"], promptText)) {
      _act.writePersonaSessionState('cloutchaser', sessionId, { oneShot: true, oneShotLevel: actBefore.active ? actBefore.level : defLvl }, safeEnv, sDir);
      return '';
    }
    _act.clearPersonaOneShot('cloutchaser', sessionId, safeEnv, sDir);
    const act = _act.resolveActivation('cloutchaser', sessionId, safeEnv, {
      personaStateDir: sDir,
      defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
    });
    if (!act.active) return '';
    if ((act.mode === 'crew' || act.mode === 'persona') && !_act.isHydrated('cloutchaser', sessionId, sDir) && _act.matchesPersonaRelevance('cloutchaser', promptText)) {
      _act.markHydrated('cloutchaser', sessionId, sDir);
      return _buildActivationFullContext(safeInput, safeEnv, ensembleInfo, act.level);
    }
    return '';
  }

  // 3. One-shot ("onesie-twosie") task invocation: /<id> <prompt>
  if (typeof cmd === 'object' && cmd.action === 'oneshot') {
    const oneLevel = cmd.level || (actBefore.active ? actBefore.level : defLvl);
    _act.writePersonaSessionState('cloutchaser', sessionId, { oneShot: true, oneShotLevel: oneLevel }, safeEnv, sDir);
    const fullCtx = _buildActivationFullContext(safeInput, safeEnv, ensembleInfo, oneLevel);
    return _act.formatOneShotHeader('CloutChaser', 'cloutchaser', oneLevel) + (fullCtx ? '\n\n' + fullCtx : '');
  }

  // 4. Status query: /<id> status
  if (typeof cmd === 'object' && cmd.action === 'status') {
    return _act.formatPersonaStatusLine('CloutChaser', 'cloutchaser', actBefore);
  }

  // 5. Known subcommands (map, load, memory, triage, verify, persona, share, etc.)
  if (typeof cmd === 'object' && cmd.action) {
    return null; // delegate to native main() subcommand handler
  }

  // 6. Explicit enable / disable / level switch
  if (cmd === 'off') {
    _act.writePersonaSessionState('cloutchaser', sessionId, { enabled: false, level: 'off', oneShot: false }, safeEnv, sDir);
    _act.clearHydrated('cloutchaser', sessionId, sDir);
    try { writeLevel(sessionId, 'off', safeEnv); } catch { /* best-effort */ }
    return 'CLOUTCHASER MODE OFF for this session (returned to standby). Confirm in one short line.';
  }
  if (cmd === 'on' || cmd === 'lite' || cmd === 'full' || cmd === 'paranoid') {
    const curLvl = actBefore.active ? actBefore.level : defLvl;
    const next = cmd === 'on' ? curLvl : cmd;
    _act.writePersonaSessionState('cloutchaser', sessionId, { enabled: true, level: next, oneShot: false }, safeEnv, sDir);
    _act.markHydrated('cloutchaser', sessionId, sDir);
    try { writeLevel(sessionId, next, safeEnv); } catch { /* best-effort */ }
    return null; // delegate to native main() to emit persona-flavored level confirmation + rules
  }

  return null;
}

async function main() {
  const input = await readInput();
  const _activatedOut = _handleActivatedPrompt(input, process.env);
  if (_activatedOut !== null) {
    if (_activatedOut) emitContext('UserPromptSubmit', _activatedOut);
    return;
  }
  const cmd = parseCommand(input.prompt);
  if (!cmd) return;

  const id = input.session_id;
  const cwd = input.cwd || process.cwd();
  const current = readLevel(id);
  const cfg = readLedger(cwd);
  const persona = (cfg && cfg.persona) || defaultPersona();

  if (typeof cmd === 'object' && cmd.action) {
    emitContext('UserPromptSubmit', handleSubcommand(cmd, cwd));
    return;
  }

  if (cmd === 'unknown') {
    emitContext(
      'UserPromptSubmit',
      `CLOUTCHASER: unknown command or level. Use lite, full, paranoid, off, persona victoria|victor, trust 1|2|3, crisis status|trip <reason>|clear, voice <tone>, memory inspect|pin|edit|forget|reset, gain, crew, or share on|off. Level stays ${current}.`
    );
    return;
  }

  const next = cmd === 'on' ? (current === 'off' ? 'full' : current) : cmd;
  writeLevel(id, next);
  if (next === 'off') {
    emitContext('UserPromptSubmit', 'CLOUTCHASER MODE OFF for this session. Confirm in one short line.');
    return;
  }

  const ensembleInfo = detectCrewEnsemble('cloutchaser', cwd, process.env);
  const adapted = formatEnsembleRules(rules(next, persona), ensembleInfo);
  emitContext(
    'UserPromptSubmit',
    `CLOUTCHASER level is now ${next}. Confirm in one short line.\n\n${adapted}`
  );
}

module.exports = { parseCommand, handleSubcommand };

if (require.main === module) {
  main().finally(() => setTimeout(() => process.exit(0), 0));
}
