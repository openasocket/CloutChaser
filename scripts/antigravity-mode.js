'use strict';
// Zero-dependency helper for reversible Antigravity 1x skills vs. 4x custom-agents mode.
// Avoids Antigravity CLI >= 1.5.17's 4x custom-agent quota multiplier by defaulting to
// 1x skills mode while keeping `--antigravity-mode=agents` reversible anytime.

const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  isPlainObject,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readRegularFileBounded,
  writeAtomicNoFollow,
  copyTreeSafe,
} = require('../lib/fs-safe');

const SKILLS_ALIASES = new Set(['skills', 'skill', '1x', 'off', 'disabled', 'false', '0']);
const AGENTS_ALIASES = new Set(['agents', 'agent', 'custom', '4x', 'on', 'enabled', 'true', '1']);

const RULE_BLOCK_START = '<!-- crew-antigravity-1x:start -->';
const RULE_BLOCK_END = '<!-- crew-antigravity-1x:end -->';

const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_GEMINI_MD_BYTES = 2 * 1024 * 1024;
const MANIFEST_AGENTS_STATE_FILE = '.manifest-agents.json';
const MANAGED_MANIFEST_REL_PATHS = [
  'plugin.json',
  '.cursor-plugin/plugin.json',
  '.claude-plugin/plugin.json',
];
const DEFAULT_AGENTS_MANIFEST_KEYS = [
  'plugin.json',
  '.cursor-plugin/plugin.json',
];
const DEFAULT_AGENTS_VALUE = './agents';

function buildAntigravity1xRuleBlock() {
  return [
    RULE_BLOCK_START,
    '# Crew / Antigravity 1x Skills Mode (default)',
    '',
    '- Never use `define_subagent` or custom plugin agents on Antigravity (avoids the 4x custom-agent quota multiplier).',
    '- Use inline skills or built-in `research`/`self` subagents instead, and read `~/.gemini/config/plugins/<persona>/agents.disabled/<role>.md` or `skills/<skill>/SKILL.md` when role instructions are needed.',
    '- To revert to 4x custom plugin agents anytime, re-run the installer with `--antigravity-mode=agents` (or `CREW_ANTIGRAVITY_MODE=agents`).',
    RULE_BLOCK_END,
  ].join('\n');
}

function normalizeAntigravityMode(raw, flagName = '--antigravity-mode', opts = {}) {
  const requireValue = Boolean(opts && opts.requireValue);
  if (raw === undefined || raw === null) {
    if (requireValue) {
      throw new Error(`Invalid ${flagName}: expected skills or agents`);
    }
    return 'skills';
  }
  const normalized = String(raw).trim().toLowerCase();
  if (!normalized) {
    if (requireValue) {
      throw new Error(`Invalid ${flagName}: expected skills or agents`);
    }
    return 'skills';
  }
  if (SKILLS_ALIASES.has(normalized)) return 'skills';
  if (AGENTS_ALIASES.has(normalized)) return 'agents';
  throw new Error(`Invalid ${flagName}: expected skills or agents`);
}

function resolveAntigravityMode(options = {}, env = process.env) {
  const cliRaw = options && options.antigravityMode;
  if (cliRaw !== undefined && cliRaw !== null && String(cliRaw).trim() !== '') {
    return normalizeAntigravityMode(cliRaw, '--antigravity-mode', { requireValue: true });
  }
  const envRaw = env && env.CREW_ANTIGRAVITY_MODE;
  if (envRaw !== undefined && envRaw !== null && String(envRaw).trim() !== '') {
    return normalizeAntigravityMode(envRaw, 'CREW_ANTIGRAVITY_MODE', { requireValue: true });
  }
  return 'skills';
}

function resolveManifestPath(pluginDir, relKey) {
  return path.join(pluginDir, ...relKey.split('/'));
}

function serializeJson(obj) {
  return `${JSON.stringify(obj, null, 2)}\n`;
}

function toPlainRecord(nullProtoObj) {
  const out = {};
  for (const relKey of MANAGED_MANIFEST_REL_PATHS) {
    if (Object.prototype.hasOwnProperty.call(nullProtoObj, relKey)) {
      out[relKey] = nullProtoObj[relKey];
    }
  }
  return out;
}

function readPluginManifest(pluginDir, relKey) {
  const fullPath = resolveManifestPath(pluginDir, relKey);
  const label = `Antigravity manifest (${relKey})`;
  assertNoAncestorSymlinks(fullPath, label, pluginDir);
  const st = assertNotSymlinkIfExists(fullPath, label, 'file');
  if (!st) return null;

  const raw = readRegularFileBounded(fullPath, MAX_MANIFEST_BYTES, label, pluginDir);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${label}: ${err.message}`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`Invalid ${label}: expected JSON object`);
  }
  return { relKey, fullPath, data: parsed };
}

function readSavedManifestAgents(dirPath, pluginDir) {
  const statePath = path.join(dirPath, MANIFEST_AGENTS_STATE_FILE);
  const label = 'Antigravity manifest-agents state';
  assertNoAncestorSymlinks(statePath, label, pluginDir);
  const st = assertNotSymlinkIfExists(statePath, label, 'file');
  if (!st) {
    return { exists: false, statePath, values: Object.create(null) };
  }

  const raw = readRegularFileBounded(statePath, MAX_MANIFEST_BYTES, label, pluginDir);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${label}: ${err.message}`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`Invalid ${label}: expected JSON object`);
  }

  const values = Object.create(null);
  for (const relKey of MANAGED_MANIFEST_REL_PATHS) {
    if (Object.prototype.hasOwnProperty.call(parsed, relKey) && parsed[relKey] !== undefined) {
      values[relKey] = parsed[relKey];
    }
  }
  return { exists: true, statePath, values };
}

function applyAntigravityPluginMode(pluginDir, mode = 'skills') {
  if (typeof pluginDir !== 'string' || !pluginDir.trim() || pluginDir.includes('\0')) {
    throw new Error('Invalid pluginDir: expected non-empty path');
  }
  const normalizedMode = normalizeAntigravityMode(mode, 'mode');
  const resolvedPluginDir = path.resolve(pluginDir);
  const agentsDir = path.join(resolvedPluginDir, 'agents');
  const disabledDir = path.join(resolvedPluginDir, 'agents.disabled');

  assertNoAncestorSymlinks(resolvedPluginDir, 'Antigravity pluginDir');
  const pluginStat = assertNotSymlinkIfExists(resolvedPluginDir, 'Antigravity pluginDir', 'dir');

  if (!pluginStat) {
    return {
      pluginDir,
      mode: normalizedMode,
      changed: false,
      exists: false,
      activeAgentsDir: false,
      disabledAgentsDir: false,
    };
  }

  const agentsStat = assertNotSymlinkIfExists(agentsDir, 'Antigravity agents directory', 'dir');
  const disabledStat = assertNotSymlinkIfExists(disabledDir, 'Antigravity agents.disabled directory', 'dir');
  if (agentsStat) {
    assertNoSymlinksInTree(agentsDir, 'Antigravity agents directory');
  }
  if (disabledStat) {
    assertNoSymlinksInTree(disabledDir, 'Antigravity agents.disabled directory');
  }

  const manifests = new Map();
  for (const relKey of MANAGED_MANIFEST_REL_PATHS) {
    const manifest = readPluginManifest(resolvedPluginDir, relKey);
    if (manifest) {
      manifests.set(relKey, manifest);
    }
  }

  let changed = false;
  if (normalizedMode === 'skills') {
    if (agentsStat || disabledStat) {
      const prevState = disabledStat
        ? readSavedManifestAgents(disabledDir, resolvedPluginDir)
        : { exists: false, statePath: path.join(disabledDir, MANIFEST_AGENTS_STATE_FILE), values: Object.create(null) };

      const mergedSaved = Object.create(null);
      for (const relKey of MANAGED_MANIFEST_REL_PATHS) {
        if (Object.prototype.hasOwnProperty.call(prevState.values, relKey)) {
          mergedSaved[relKey] = prevState.values[relKey];
        }
      }

      const manifestsToStrip = [];
      let savedChanged = false;
      for (const relKey of MANAGED_MANIFEST_REL_PATHS) {
        const m = manifests.get(relKey);
        if (!m) continue;
        if (Object.prototype.hasOwnProperty.call(m.data, 'agents')) {
          const origVal = m.data.agents;
          if (
            !Object.prototype.hasOwnProperty.call(mergedSaved, relKey) ||
            JSON.stringify(mergedSaved[relKey]) !== JSON.stringify(origVal)
          ) {
            mergedSaved[relKey] = origVal;
            savedChanged = true;
          }
          manifestsToStrip.push(m);
        }
      }

      if (agentsStat) {
        copyTreeSafe(agentsDir, disabledDir, null, 'Antigravity agents.disabled directory', resolvedPluginDir);
        changed = true;
      }

      const savedRecord = toPlainRecord(mergedSaved);
      const hasSavedEntries = Object.keys(savedRecord).length > 0;
      const statePath = path.join(disabledDir, MANIFEST_AGENTS_STATE_FILE);
      if (hasSavedEntries && (agentsStat || savedChanged || !prevState.exists)) {
        writeAtomicNoFollow(
          statePath,
          serializeJson(savedRecord),
          'Antigravity manifest-agents state',
          0o644,
          resolvedPluginDir
        );
        changed = true;
      }

      for (const m of manifestsToStrip) {
        delete m.data.agents;
        writeAtomicNoFollow(
          m.fullPath,
          serializeJson(m.data),
          `Antigravity manifest (${m.relKey})`,
          0o644,
          resolvedPluginDir
        );
        changed = true;
      }

      if (agentsStat) {
        fs.rmSync(agentsDir, { recursive: true, force: true });
        changed = true;
      }
    }
  } else if (normalizedMode === 'agents') {
    if (disabledStat || agentsStat) {
      const disabledState = disabledStat
        ? readSavedManifestAgents(disabledDir, resolvedPluginDir)
        : { exists: false, statePath: path.join(disabledDir, MANIFEST_AGENTS_STATE_FILE), values: Object.create(null) };
      const activeState = agentsStat
        ? readSavedManifestAgents(agentsDir, resolvedPluginDir)
        : { exists: false, statePath: path.join(agentsDir, MANIFEST_AGENTS_STATE_FILE), values: Object.create(null) };

      const hasSavedFile = disabledState.exists || activeState.exists;
      const restoreMap = Object.create(null);

      if (hasSavedFile) {
        for (const relKey of MANAGED_MANIFEST_REL_PATHS) {
          if (Object.prototype.hasOwnProperty.call(activeState.values, relKey)) {
            restoreMap[relKey] = activeState.values[relKey];
          }
          if (Object.prototype.hasOwnProperty.call(disabledState.values, relKey)) {
            restoreMap[relKey] = disabledState.values[relKey];
          }
        }
      } else {
        for (const relKey of DEFAULT_AGENTS_MANIFEST_KEYS) {
          const m = manifests.get(relKey);
          if (m && !Object.prototype.hasOwnProperty.call(m.data, 'agents')) {
            restoreMap[relKey] = DEFAULT_AGENTS_VALUE;
          }
        }
      }

      if (disabledStat) {
        copyTreeSafe(disabledDir, agentsDir, null, 'Antigravity agents directory', resolvedPluginDir);
        changed = true;
      }

      const activeStatePath = path.join(agentsDir, MANIFEST_AGENTS_STATE_FILE);
      if (assertNotSymlinkIfExists(activeStatePath, 'Antigravity manifest-agents state', 'file')) {
        fs.unlinkSync(activeStatePath);
        changed = true;
      }

      for (const relKey of MANAGED_MANIFEST_REL_PATHS) {
        if (!Object.prototype.hasOwnProperty.call(restoreMap, relKey)) continue;
        const m = manifests.get(relKey);
        if (!m) continue;
        const desired = restoreMap[relKey];
        if (
          !Object.prototype.hasOwnProperty.call(m.data, 'agents') ||
          JSON.stringify(m.data.agents) !== JSON.stringify(desired)
        ) {
          m.data.agents = desired;
          writeAtomicNoFollow(
            m.fullPath,
            serializeJson(m.data),
            `Antigravity manifest (${m.relKey})`,
            0o644,
            resolvedPluginDir
          );
          changed = true;
        }
      }

      if (disabledStat) {
        fs.rmSync(disabledDir, { recursive: true, force: true });
        changed = true;
      }
    }
  }

  return {
    pluginDir,
    mode: normalizedMode,
    changed,
    exists: true,
    activeAgentsDir: Boolean(assertNotSymlinkIfExists(agentsDir, 'Antigravity agents directory', 'dir')),
    disabledAgentsDir: Boolean(assertNotSymlinkIfExists(disabledDir, 'Antigravity agents.disabled directory', 'dir')),
  };
}

function upsertFencedBlock(content, block) {
  const startIdx = content.indexOf(RULE_BLOCK_START);
  const endIdx = startIdx === -1 ? -1 : content.indexOf(RULE_BLOCK_END, startIdx + RULE_BLOCK_START.length);
  if (startIdx !== -1 && endIdx !== -1) {
    const before = content.slice(0, startIdx);
    const after = content.slice(endIdx + RULE_BLOCK_END.length);
    return `${before}${block}${after}`;
  }
  const trimmed = content.trimEnd();
  if (!trimmed) {
    return `${block}\n`;
  }
  return `${trimmed}\n\n${block}\n`;
}

function trimTrailingBlankLines(str) {
  let end = str.length;
  let sawNewline = false;
  while (end > 0 && str[end - 1] === '\n') {
    sawNewline = true;
    end -= 1;
    if (end > 0 && str[end - 1] === '\r') end -= 1;
  }
  if (sawNewline) {
    while (end > 0 && (str[end - 1] === ' ' || str[end - 1] === '\t')) end -= 1;
  }
  return str.slice(0, end);
}

function removeFencedBlock(content) {
  let updated = content;
  let removed = false;
  while (true) {
    const startIdx = updated.indexOf(RULE_BLOCK_START);
    if (startIdx === -1) break;
    const endIdx = updated.indexOf(RULE_BLOCK_END, startIdx + RULE_BLOCK_START.length);
    if (endIdx === -1) break;
    removed = true;
    const before = updated.slice(0, startIdx);
    const after = updated.slice(endIdx + RULE_BLOCK_END.length);
    const beforeTrimmed = trimTrailingBlankLines(before);
    const afterTrimmed = after.replace(/^[ \t]*(?:\r?\n)+/, '');
    if (beforeTrimmed && afterTrimmed) {
      const sep = /\r?\n\r?\n$/.test(before) || /^\r?\n\r?\n/.test(after) ? '\n\n' : '\n';
      updated = `${beforeTrimmed}${sep}${afterTrimmed}`;
    } else if (beforeTrimmed) {
      updated = `${beforeTrimmed}\n`;
    } else if (afterTrimmed) {
      updated = afterTrimmed;
    } else {
      updated = '';
    }
  }
  return { content: updated, removed };
}

function syncAntigravityGlobalRule(home, mode = 'skills') {
  const resolvedHome = home || os.homedir();
  if (typeof resolvedHome !== 'string' || !resolvedHome.trim() || resolvedHome.includes('\0')) {
    throw new Error('Invalid home directory for Antigravity global rule');
  }
  const normalizedMode = normalizeAntigravityMode(mode, 'mode');
  const geminiDir = path.join(resolvedHome, '.gemini');
  const geminiMdPath = path.join(geminiDir, 'GEMINI.md');

  assertNoAncestorSymlinks(geminiDir, '.gemini directory');
  assertNotSymlinkIfExists(geminiDir, '.gemini directory', 'dir');
  const fileStat = assertNotSymlinkIfExists(geminiMdPath, 'Antigravity GEMINI.md', 'file');

  if (normalizedMode === 'agents') {
    if (!fileStat) {
      return { path: geminiMdPath, mode: normalizedMode, changed: false, existed: false };
    }
    const existing = readRegularFileBounded(geminiMdPath, MAX_GEMINI_MD_BYTES, 'Antigravity GEMINI.md');
    const { content: nextContent, removed } = removeFencedBlock(existing);
    if (!removed || nextContent === existing) {
      return { path: geminiMdPath, mode: normalizedMode, changed: false, existed: true };
    }
    writeAtomicNoFollow(geminiMdPath, nextContent, 'Antigravity GEMINI.md', 0o644);
    return { path: geminiMdPath, mode: normalizedMode, changed: true, existed: true };
  }

  fs.mkdirSync(geminiDir, { recursive: true });
  const existing = fileStat
    ? readRegularFileBounded(geminiMdPath, MAX_GEMINI_MD_BYTES, 'Antigravity GEMINI.md')
    : '';
  const nextContent = upsertFencedBlock(existing, buildAntigravity1xRuleBlock());
  if (fileStat && nextContent === existing) {
    return { path: geminiMdPath, mode: normalizedMode, changed: false, existed: true };
  }
  writeAtomicNoFollow(geminiMdPath, nextContent, 'Antigravity GEMINI.md', 0o644);
  return { path: geminiMdPath, mode: normalizedMode, changed: true, existed: Boolean(fileStat) };
}

module.exports = {
  RULE_BLOCK_START,
  RULE_BLOCK_END,
  buildAntigravity1xRuleBlock,
  normalizeAntigravityMode,
  resolveAntigravityMode,
  applyAntigravityPluginMode,
  syncAntigravityGlobalRule,
};
