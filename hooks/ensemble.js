'use strict';
// Crew Universe Singleton vs. Multi-Peer Ensemble Coexistence Helper (`hooks/ensemble.js`)
//
// 1. Singleton / Solo Persona (1 persona detected, or CREW_SOLO_PERSONA=cloutchaser):
//    - Emits the full solo CloutChaser ruleset and mandatory 3-line footer unchanged.
// 2. Multi-Peer Ensemble (2+ Crew personas installed or active in workspace):
//    - Elects a single deterministic Ensemble Leader using the canonical 13-persona order:
//      headhoncho -> rainmaker -> propellerhead -> neckbeard -> hipster -> edgelord ->
//      infrasmith -> storyteller -> cloutchaser -> userchamp -> redline -> measureup -> dealmaker
//    - Adapts "End every reply with ..." to domain-routed Ensemble mode so multiple
//      installed Crew plugins never stack competing reply footers at once.
//    - Gates the "[13-Character Crew Ensemble Active: ...]" header and shared peer
//      summary to `isEnsembleLeader === true` so it emits once per session.

const fs = require('fs');
const os = require('os');
const path = require('path');

const CREW_PIPELINE_ORDER = [
  'headhoncho',
  'rainmaker',
  'propellerhead',
  'neckbeard',
  'hipster',
  'edgelord',
  'infrasmith',
  'storyteller',
  'cloutchaser',
  'userchamp',
  'redline',
  'measureup',
  'dealmaker',
];

const CREW_STORE_FILES = {
  headhoncho: '.headhoncho.json',
  rainmaker: '.rainmaker.json',
  propellerhead: '.propellerhead.json',
  neckbeard: '.neckbeard.json',
  hipster: '.hipster.json',
  edgelord: '.edgelord.json',
  infrasmith: '.infrasmith.json',
  storyteller: '.storyteller.json',
  cloutchaser: '.cloutchaser.json',
  userchamp: '.userchamp.json',
  redline: '.redline.json',
  measureup: '.measureup.json',
  dealmaker: '.dealmaker.json',
};

function getHomeDir(env = process.env) {
  return env.HOME || env.USERPROFILE || os.homedir();
}

function detectCrewEnsemble(selfId, cwd = process.cwd(), env = process.env) {
  const normalizedSelf = String(selfId || '').toLowerCase().trim();

  if (env.CREW_SOLO_PERSONA && String(env.CREW_SOLO_PERSONA).toLowerCase().trim() === normalizedSelf) {
    return {
      selfId: normalizedSelf,
      installedPeers: [normalizedSelf],
      isEnsemble: false,
      isEnsembleLeader: true,
      leaderId: normalizedSelf,
    };
  }

  const home = getHomeDir(env);
  const claudeRoot = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const xdgConfig = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const detected = new Set();

  if (CREW_PIPELINE_ORDER.includes(normalizedSelf)) {
    detected.add(normalizedSelf);
  }

  let claudeEnabled = null;
  const claudeSettingsPath = path.join(claudeRoot, 'settings.json');
  if (fs.existsSync(claudeSettingsPath)) {
    try {
      const s = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8'));
      if (s && s.enabledPlugins && typeof s.enabledPlugins === 'object') {
        claudeEnabled = s.enabledPlugins;
      }
    } catch { /* ignore malformed settings */ }
  }

  let grokEntries = null;
  const grokInstalledDir = path.join(home, '.grok', 'installed-plugins');
  if (fs.existsSync(grokInstalledDir)) {
    try {
      grokEntries = fs.readdirSync(grokInstalledDir).map((e) => e.toLowerCase());
    } catch { /* ignore unreadable dir */ }
  }

  for (const id of CREW_PIPELINE_ORDER) {
    if (claudeEnabled && claudeEnabled[`${id}@${id}`] === true) {
      detected.add(id);
      continue;
    }
    if (
      fs.existsSync(path.join(claudeRoot, 'plugins', 'marketplaces', id)) ||
      fs.existsSync(path.join(claudeRoot, 'plugins', 'cache', id))
    ) {
      if (!claudeEnabled || claudeEnabled[`${id}@${id}`] !== false) {
        detected.add(id);
        continue;
      }
    }
    if (fs.existsSync(path.join(home, '.codex', 'plugins', 'cache', id))) {
      detected.add(id);
      continue;
    }
    if (fs.existsSync(path.join(home, '.gemini', 'config', 'plugins', id))) {
      detected.add(id);
      continue;
    }
    if (fs.existsSync(path.join(home, '.gemini', 'extensions', id))) {
      detected.add(id);
      continue;
    }
    if (
      fs.existsSync(path.join(home, '.config', 'opencode', 'plugins', `${id}.mjs`)) ||
      fs.existsSync(path.join(xdgConfig, 'opencode', 'plugins', `${id}.mjs`))
    ) {
      detected.add(id);
      continue;
    }
    if (grokEntries && grokEntries.some((e) => e === id || e.startsWith(`${id}-`))) {
      detected.add(id);
      continue;
    }
    if (cwd && fs.existsSync(path.join(cwd, CREW_STORE_FILES[id]))) {
      detected.add(id);
    }
  }

  const installedPeers = CREW_PIPELINE_ORDER.filter((id) => detected.has(id));
  const leaderId = installedPeers[0] || normalizedSelf;
  const isEnsemble = installedPeers.length >= 2;
  const isEnsembleLeader = leaderId === normalizedSelf;

  return {
    selfId: normalizedSelf,
    installedPeers,
    isEnsemble,
    isEnsembleLeader,
    leaderId,
  };
}

function formatEnsembleRules(rawRulesText, ensembleInfo, options = {}) {
  const text = String(rawRulesText || '');
  if (!ensembleInfo || !ensembleInfo.isEnsemble) {
    return text;
  }

  const adapted = text.replace(
    /End every reply with ([^.\n]+)\./i,
    'When acting as the lead specialist for this domain (or when invoked directly via its slash command / subagent), end your reply with $1.'
  );

  if (ensembleInfo.isEnsembleLeader) {
    const peerSummaryLine = options && options.peerSummary
      ? `\n${String(options.peerSummary).trim()}`
      : '';
    const header =
      `[13-Character Crew Ensemble Active: ${ensembleInfo.installedPeers.join(' -> ')}]\n` +
      'Multiple Crew Universe personas are active in unison on this harness. Route each domain to its specialist Gates ' +
      '(HeadHoncho governance, RainMaker scope/cutline/ROI, PropellerHead DAG/root-cause, NeckBeard Safe/Fast@Load/Done, ' +
      'Hipster <5s UX/DX & live-glass, EdgeLord red-team/chaos, InfraSmith CloudOps/SRE/FinOps, StoryTeller narrative/ICP, ' +
      'CloutChaser founder-voiced social/community/crisis, UserChamp support/churn, RedLine legal/privacy/policy, ' +
      'MeasureUp analytics/attribution, DealMaker sales/pipeline). ' +
      'Use only the 3-line footer of the persona owning the primary task domain rather than stacking competing footers.' +
      `${peerSummaryLine}\n\n`;
    return header + adapted;
  }

  return adapted;
}

module.exports = {
  CREW_PIPELINE_ORDER,
  CREW_STORE_FILES,
  detectCrewEnsemble,
  formatEnsembleRules,
};
