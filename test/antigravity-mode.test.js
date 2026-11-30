'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const installer = require('../scripts/install-all');
const agyMode = require('../scripts/antigravity-mode');

const ROOT = path.resolve(__dirname, '..');
const INSTALLER_PATH = path.join(ROOT, 'scripts', 'install-all.js');

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloutchaser-agy-mode-'));
  const home = path.join(root, 'home');
  const xdgConfig = path.join(home, '.config');
  const crewDir = path.join(root, 'crew-config');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(xdgConfig, { recursive: true });
  const env = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: xdgConfig,
    CREW_CONFIG_DIR: crewDir,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    CURSOR_CONFIG_DIR: path.join(home, '.cursor'),
    PATH: '',
  };
  return { root, home, xdgConfig, crewDir, env };
}

function cleanupSandbox(sb) {
  if (sb && sb.root && fs.existsSync(sb.root)) {
    fs.rmSync(sb.root, { recursive: true, force: true });
  }
}

describe('Antigravity 1x Skills / 4x Agents Mode (--antigravity-mode)', () => {
  let sb;

  beforeEach(() => {
    sb = makeSandbox();
  });

  afterEach(() => {
    cleanupSandbox(sb);
  });

  it('normalizes aliases, resolves CLI > CREW_ANTIGRAVITY_MODE > skills default, and rejects invalid values', () => {
    assert.equal(agyMode.normalizeAntigravityMode(undefined), 'skills');
    assert.equal(agyMode.normalizeAntigravityMode(null), 'skills');
    assert.equal(agyMode.normalizeAntigravityMode(''), 'skills');

    for (const alias of ['skills', 'skill', '1x', 'off', 'disabled', 'false', '0', '  SKILLS  ']) {
      assert.equal(agyMode.normalizeAntigravityMode(alias), 'skills');
    }
    for (const alias of ['agents', 'agent', 'custom', '4x', 'on', 'enabled', 'true', '1', '  4X  ']) {
      assert.equal(agyMode.normalizeAntigravityMode(alias), 'agents');
    }

    assert.throws(
      () => agyMode.normalizeAntigravityMode('', '--antigravity-mode', { requireValue: true }),
      /Invalid --antigravity-mode: expected skills or agents/
    );
    assert.throws(
      () => agyMode.normalizeAntigravityMode(undefined, '--antigravity-mode', { requireValue: true }),
      /Invalid --antigravity-mode: expected skills or agents/
    );
    assert.throws(
      () => agyMode.normalizeAntigravityMode('2x', '--antigravity-mode'),
      /Invalid --antigravity-mode: expected skills or agents/
    );

    // Resolution precedence: CLI > CREW_ANTIGRAVITY_MODE > default 'skills'
    assert.equal(agyMode.resolveAntigravityMode({}, {}), 'skills');
    assert.equal(agyMode.resolveAntigravityMode({}, { CREW_ANTIGRAVITY_MODE: 'agents' }), 'agents');
    assert.equal(agyMode.resolveAntigravityMode({}, { CREW_ANTIGRAVITY_MODE: '4x' }), 'agents');
    assert.equal(
      agyMode.resolveAntigravityMode({ antigravityMode: '1x' }, { CREW_ANTIGRAVITY_MODE: 'agents' }),
      'skills'
    );
    assert.throws(
      () => agyMode.resolveAntigravityMode({}, { CREW_ANTIGRAVITY_MODE: 'bogus' }),
      /Invalid CREW_ANTIGRAVITY_MODE: expected skills or agents/
    );

    // installer exports match helper functions
    assert.equal(installer.normalizeAntigravityMode, agyMode.normalizeAntigravityMode);
    assert.equal(installer.resolveAntigravityMode, agyMode.resolveAntigravityMode);
    assert.equal(installer.applyAntigravityPluginMode, agyMode.applyAntigravityPluginMode);
    assert.equal(installer.syncAntigravityGlobalRule, agyMode.syncAntigravityGlobalRule);
  });

  it('parses CLI flags (--antigravity-mode, --antigravity-skills, --antigravity-agents) and documents them in help', () => {
    assert.equal(installer.parseCliArgs([]).antigravityMode, undefined);
    assert.equal(installer.parseCliArgs(['--antigravity-mode=skills']).antigravityMode, 'skills');
    assert.equal(installer.parseCliArgs(['--antigravity-mode=agents']).antigravityMode, 'agents');
    assert.equal(installer.parseCliArgs(['--antigravity-mode=1x']).antigravityMode, 'skills');
    assert.equal(installer.parseCliArgs(['--antigravity-mode=4x']).antigravityMode, 'agents');
    assert.equal(installer.parseCliArgs(['--antigravity-skills']).antigravityMode, 'skills');
    assert.equal(installer.parseCliArgs(['--antigravity-agents']).antigravityMode, 'agents');

    for (const badArgv of [
      ['--antigravity-mode'],
      ['--antigravity-mode='],
      ['--antigravity-mode=bogus'],
    ]) {
      assert.throws(() => installer.parseCliArgs(badArgv), /Invalid --antigravity-mode: expected skills or agents/);
    }

    const help = installer.formatCliHelp();
    assert.ok(help.includes('--antigravity-mode=<skills|agents>'));
    assert.ok(help.includes('--antigravity-skills'));
    assert.ok(help.includes('--antigravity-agents'));

    // Subprocess CLI dry-run and invalid-flag exit check
    const dryCli = spawnSync(
      process.execPath,
      [INSTALLER_PATH, '--dry-run', '--json', '--antigravity-agents'],
      { cwd: ROOT, env: sb.env, encoding: 'utf8', shell: false }
    );
    assert.equal(dryCli.status, 0, `CLI dry-run failed: ${dryCli.stderr}`);
    const dryReport = JSON.parse(dryCli.stdout);
    assert.equal(dryReport.antigravityMode, 'agents');

    const badCli = spawnSync(
      process.execPath,
      [INSTALLER_PATH, '--dry-run', '--antigravity-mode=invalid'],
      { cwd: ROOT, env: sb.env, encoding: 'utf8', shell: false }
    );
    assert.notEqual(badCli.status, 0);
    assert.match(badCli.stderr, /Invalid --antigravity-mode: expected skills or agents/);
  });

  it('keeps dry-run side-effect-free and skips GEMINI.md when Antigravity is not installed', () => {
    const agyPluginsRoot = path.join(sb.home, '.gemini', 'config', 'plugins');
    fs.mkdirSync(agyPluginsRoot, { recursive: true });

    const dryReport = installer.syncAllHarnesses({ dryRun: true, env: sb.env });
    assert.equal(dryReport.antigravityMode, 'skills');
    const agyDry = dryReport.results.find((r) => r.harness === 'Antigravity CLI');
    assert.equal(agyDry.detected, true);
    assert.ok(agyDry.action.includes('mode=skills'));
    assert.ok(installer.formatSyncReport(dryReport).includes('Antigravity mode  : skills'));
    assert.equal(fs.existsSync(path.join(agyPluginsRoot, 'cloutchaser')), false);
    assert.equal(fs.existsSync(path.join(sb.home, '.gemini', 'GEMINI.md')), false);

    // When Antigravity is NOT installed, real sync must NOT create GEMINI.md
    const noAgySb = makeSandbox();
    try {
      const noAgyReport = installer.syncAllHarnesses({ dryRun: false, autoPull: false, env: noAgySb.env });
      const agyRes = noAgyReport.results.find((r) => r.harness === 'Antigravity CLI');
      assert.equal(agyRes.detected, false);
      assert.equal(fs.existsSync(path.join(noAgySb.home, '.gemini', 'GEMINI.md')), false);
    } finally {
      cleanupSandbox(noAgySb);
    }
  });

  it('performs standalone syncAllHarnesses round-trip (skills -> agents) in temp HOME without altering repo or sibling harnesses', () => {
    const agyPluginsRoot = path.join(sb.home, '.gemini', 'config', 'plugins');
    const agyPluginDir = path.join(agyPluginsRoot, 'cloutchaser');
    const geminiDir = path.join(sb.home, '.gemini');
    const geminiMd = path.join(geminiDir, 'GEMINI.md');
    const claudeDir = path.join(sb.home, '.claude');
    const cursorDir = path.join(sb.home, '.cursor');

    fs.mkdirSync(agyPluginsRoot, { recursive: true });
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.mkdirSync(cursorDir, { recursive: true });

    const existingRules = '# User Custom Rules\n\nAlways keep this paragraph intact.\n';
    fs.writeFileSync(geminiMd, existingRules, 'utf8');

    // 1. Default sync -> 'skills' (1x)
    const skillsReport = installer.syncAllHarnesses({ dryRun: false, autoPull: false, env: sb.env });
    assert.equal(skillsReport.antigravityMode, 'skills');
    const agySkillsRes = skillsReport.results.find((r) => r.harness === 'Antigravity CLI');
    assert.equal(agySkillsRes.detected, true);
    assert.ok(agySkillsRes.action.includes('mode=skills'));

    // Antigravity plugin moved agents/ -> agents.disabled/
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents')), false);
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents.disabled', 'cloutchaser.md')), true);
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents.disabled', 'cloutchaser-reviewer.md')), true);

    // GEMINI.md has fenced 1x rule block while preserving existing user rules
    const mdAfterSkills = fs.readFileSync(geminiMd, 'utf8');
    assert.ok(mdAfterSkills.includes('# User Custom Rules'));
    assert.ok(mdAfterSkills.includes('Always keep this paragraph intact.'));
    assert.ok(mdAfterSkills.includes(agyMode.RULE_BLOCK_START));
    assert.ok(mdAfterSkills.includes(agyMode.RULE_BLOCK_END));
    assert.ok(mdAfterSkills.includes('define_subagent'));
    assert.ok(mdAfterSkills.includes('agents.disabled'));
    assert.ok(mdAfterSkills.includes('--antigravity-mode=agents'));

    // Repo's own agents/*.md and other harnesses (Claude Code, Cursor) remain completely untouched
    assert.equal(fs.existsSync(path.join(ROOT, 'agents', 'cloutchaser.md')), true);
    assert.equal(fs.existsSync(path.join(ROOT, 'agents', 'cloutchaser-reviewer.md')), true);
    assert.equal(
      fs.existsSync(
        path.join(claudeDir, 'plugins', 'cache', 'cloutchaser', 'cloutchaser', skillsReport.version, 'agents', 'cloutchaser.md')
      ),
      true
    );
    assert.equal(fs.existsSync(path.join(cursorDir, 'agents', 'cloutchaser.md')), true);

    // 2. Round-trip switch -> 'agents' (4x) via env override
    const agentsReport = installer.syncAllHarnesses({
      dryRun: false,
      autoPull: false,
      env: { ...sb.env, CREW_ANTIGRAVITY_MODE: 'agents' },
    });
    assert.equal(agentsReport.antigravityMode, 'agents');
    const agyAgentsRes = agentsReport.results.find((r) => r.harness === 'Antigravity CLI');
    assert.ok(agyAgentsRes.action.includes('mode=agents'));

    // agents.disabled/ restored to agents/ and agents.disabled/ removed
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents.disabled')), false);
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents', 'cloutchaser.md')), true);
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents', 'cloutchaser-reviewer.md')), true);

    // Only the fenced block is removed from GEMINI.md; user content preserved cleanly
    const mdAfterAgents = fs.readFileSync(geminiMd, 'utf8');
    assert.equal(mdAfterAgents.includes(agyMode.RULE_BLOCK_START), false);
    assert.equal(mdAfterAgents.includes(agyMode.RULE_BLOCK_END), false);
    assert.equal(mdAfterAgents, existingRules);
  });

  it('rejects symlinks fail-closed on pluginDir, agents, agents.disabled, .gemini, and GEMINI.md', () => {
    const decoysDir = path.join(sb.root, 'decoys');
    fs.mkdirSync(decoysDir, { recursive: true });
    const decoyTargetDir = path.join(decoysDir, 'target-dir');
    fs.mkdirSync(decoyTargetDir, { recursive: true });
    const decoyTargetFile = path.join(decoysDir, 'target.md');
    fs.writeFileSync(decoyTargetFile, '# Decoy\n', 'utf8');

    // 1. Symlinked agents directory
    const pluginWithSymlinkAgents = path.join(sb.root, 'plugin-sym-agents');
    fs.mkdirSync(pluginWithSymlinkAgents, { recursive: true });
    fs.symlinkSync(decoyTargetDir, path.join(pluginWithSymlinkAgents, 'agents'));
    assert.throws(
      () => agyMode.applyAntigravityPluginMode(pluginWithSymlinkAgents, 'skills'),
      /Refusing to operate on symlinked/
    );

    // 2. Symlinked agents.disabled directory
    const pluginWithSymlinkDisabled = path.join(sb.root, 'plugin-sym-disabled');
    fs.mkdirSync(pluginWithSymlinkDisabled, { recursive: true });
    fs.symlinkSync(decoyTargetDir, path.join(pluginWithSymlinkDisabled, 'agents.disabled'));
    assert.throws(
      () => agyMode.applyAntigravityPluginMode(pluginWithSymlinkDisabled, 'agents'),
      /Refusing to operate on symlinked/
    );

    // 3. Symlinked pluginDir
    const symlinkPluginDir = path.join(sb.root, 'plugin-sym-root');
    fs.symlinkSync(decoyTargetDir, symlinkPluginDir);
    assert.throws(
      () => agyMode.applyAntigravityPluginMode(symlinkPluginDir, 'skills'),
      /Refusing to operate on symlinked/
    );

    // 4. Symlinked GEMINI.md
    const homeSymMd = path.join(sb.root, 'home-sym-md');
    fs.mkdirSync(path.join(homeSymMd, '.gemini'), { recursive: true });
    fs.symlinkSync(decoyTargetFile, path.join(homeSymMd, '.gemini', 'GEMINI.md'));
    assert.throws(
      () => agyMode.syncAntigravityGlobalRule(homeSymMd, 'skills'),
      /Refusing to operate on symlinked/
    );
    assert.equal(fs.readFileSync(decoyTargetFile, 'utf8'), '# Decoy\n');

    // 5. Symlinked .gemini directory
    const homeSymGemini = path.join(sb.root, 'home-sym-gemini');
    fs.mkdirSync(homeSymGemini, { recursive: true });
    fs.symlinkSync(decoyTargetDir, path.join(homeSymGemini, '.gemini'));
    assert.throws(
      () => agyMode.syncAntigravityGlobalRule(homeSymGemini, 'skills'),
      /Refusing to operate on symlinked/
    );
  });
});
