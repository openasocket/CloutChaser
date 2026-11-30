'use strict';
// Zero-dependency helper for reversible Antigravity 1x skills vs. 4x custom-agents mode.
// Avoids Antigravity CLI >= 1.5.17's 4x custom-agent quota multiplier by defaulting to
// 1x skills mode while keeping `--antigravity-mode=agents` reversible anytime.

const fs = require('fs');
const os = require('os');
const path = require('path');

const SKILLS_ALIASES = new Set(['skills', 'skill', '1x', 'off', 'disabled', 'false', '0']);
const AGENTS_ALIASES = new Set(['agents', 'agent', 'custom', '4x', 'on', 'enabled', 'true', '1']);

const RULE_BLOCK_START = '<!-- crew-antigravity-1x:start -->';
const RULE_BLOCK_END = '<!-- crew-antigravity-1x:end -->';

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

function assertNotSymlinkIfExists(targetPath, label, expectedType = null) {
  let st;
  try {
    st = fs.lstatSync(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing to operate on symlinked ${label}: ${targetPath}`);
  }
  if (expectedType === 'dir' && !st.isDirectory()) {
    throw new Error(`Expected directory for ${label}: ${targetPath}`);
  }
  if (expectedType === 'file' && !st.isFile()) {
    throw new Error(`Expected regular file for ${label}: ${targetPath}`);
  }
  return st;
}

function applyAntigravityPluginMode(pluginDir, mode = 'skills') {
  if (typeof pluginDir !== 'string' || !pluginDir.trim()) {
    throw new Error('Invalid pluginDir: expected non-empty path');
  }
  const normalizedMode = normalizeAntigravityMode(mode, 'mode');
  const agentsDir = path.join(pluginDir, 'agents');
  const disabledDir = path.join(pluginDir, 'agents.disabled');

  const pluginStat = assertNotSymlinkIfExists(pluginDir, 'Antigravity pluginDir', 'dir');
  const agentsStat = assertNotSymlinkIfExists(agentsDir, 'Antigravity agents directory');
  const disabledStat = assertNotSymlinkIfExists(disabledDir, 'Antigravity agents.disabled directory');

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

  let changed = false;
  if (normalizedMode === 'skills') {
    if (agentsStat && agentsStat.isDirectory()) {
      fs.cpSync(agentsDir, disabledDir, { recursive: true, force: true, dereference: false });
      fs.rmSync(agentsDir, { recursive: true, force: true });
      changed = true;
    }
  } else if (normalizedMode === 'agents') {
    if (disabledStat && disabledStat.isDirectory()) {
      fs.cpSync(disabledDir, agentsDir, { recursive: true, force: true, dereference: false });
      fs.rmSync(disabledDir, { recursive: true, force: true });
      changed = true;
    }
  }

  return {
    pluginDir,
    mode: normalizedMode,
    changed,
    exists: true,
    activeAgentsDir: fs.existsSync(agentsDir),
    disabledAgentsDir: fs.existsSync(disabledDir),
  };
}

function atomicWriteFile(filePath, content) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const tmpPath = path.join(
    dir,
    `.${base}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`
  );
  try {
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o644 });
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup error
    }
    throw err;
  }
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
    const beforeTrimmed = before.replace(/[ \t]*(?:\r?\n)+$/, '');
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
  if (typeof resolvedHome !== 'string' || !resolvedHome.trim()) {
    throw new Error('Invalid home directory for Antigravity global rule');
  }
  const normalizedMode = normalizeAntigravityMode(mode, 'mode');
  const geminiDir = path.join(resolvedHome, '.gemini');
  const geminiMdPath = path.join(geminiDir, 'GEMINI.md');

  assertNotSymlinkIfExists(geminiDir, '.gemini directory', 'dir');
  const fileStat = assertNotSymlinkIfExists(geminiMdPath, 'GEMINI.md', 'file');

  if (normalizedMode === 'agents') {
    if (!fileStat) {
      return { path: geminiMdPath, mode: normalizedMode, changed: false, existed: false };
    }
    const existing = fs.readFileSync(geminiMdPath, 'utf8');
    const { content: nextContent, removed } = removeFencedBlock(existing);
    if (!removed || nextContent === existing) {
      return { path: geminiMdPath, mode: normalizedMode, changed: false, existed: true };
    }
    atomicWriteFile(geminiMdPath, nextContent);
    return { path: geminiMdPath, mode: normalizedMode, changed: true, existed: true };
  }

  fs.mkdirSync(geminiDir, { recursive: true });
  const existing = fileStat ? fs.readFileSync(geminiMdPath, 'utf8') : '';
  const nextContent = upsertFencedBlock(existing, buildAntigravity1xRuleBlock());
  if (fileStat && nextContent === existing) {
    return { path: geminiMdPath, mode: normalizedMode, changed: false, existed: true };
  }
  atomicWriteFile(geminiMdPath, nextContent);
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
