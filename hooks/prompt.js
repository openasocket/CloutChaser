'use strict';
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

async function main() {
  const input = await readInput();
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
