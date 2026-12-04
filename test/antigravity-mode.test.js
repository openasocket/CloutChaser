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

    // Antigravity plugin moved agents/ -> agents.disabled/ and stripped dangling "agents" manifest refs
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents')), false);
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents.disabled', 'cloutchaser.md')), true);
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents.disabled', 'cloutchaser-reviewer.md')), true);
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents.disabled', '.manifest-agents.json')), true);

    const agyRootManifestSkills = JSON.parse(fs.readFileSync(path.join(agyPluginDir, 'plugin.json'), 'utf8'));
    const agyCursorManifestSkills = JSON.parse(
      fs.readFileSync(path.join(agyPluginDir, '.cursor-plugin', 'plugin.json'), 'utf8')
    );
    const agyClaudeManifestSkills = JSON.parse(
      fs.readFileSync(path.join(agyPluginDir, '.claude-plugin', 'plugin.json'), 'utf8')
    );
    assert.equal('agents' in agyRootManifestSkills, false);
    assert.equal('agents' in agyCursorManifestSkills, false);
    assert.equal('agents' in agyClaudeManifestSkills, false);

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

    // agents.disabled/ restored to agents/, .manifest-agents.json removed, and agents.disabled/ deleted
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents.disabled')), false);
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents', 'cloutchaser.md')), true);
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents', 'cloutchaser-reviewer.md')), true);
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents', '.manifest-agents.json')), false);

    const agyRootManifestAgents = JSON.parse(fs.readFileSync(path.join(agyPluginDir, 'plugin.json'), 'utf8'));
    const agyCursorManifestAgents = JSON.parse(
      fs.readFileSync(path.join(agyPluginDir, '.cursor-plugin', 'plugin.json'), 'utf8')
    );
    const agyClaudeManifestAgents = JSON.parse(
      fs.readFileSync(path.join(agyPluginDir, '.claude-plugin', 'plugin.json'), 'utf8')
    );
    assert.equal(agyRootManifestAgents.agents, './agents');
    assert.equal(agyCursorManifestAgents.agents, './agents');
    assert.equal('agents' in agyClaudeManifestAgents, false);

    // Only the fenced block is removed from GEMINI.md; user content preserved cleanly
    const mdAfterAgents = fs.readFileSync(geminiMd, 'utf8');
    assert.equal(mdAfterAgents.includes(agyMode.RULE_BLOCK_START), false);
    assert.equal(mdAfterAgents.includes(agyMode.RULE_BLOCK_END), false);
    assert.equal(mdAfterAgents, existingRules);
  });

  it('syncs and restores manifest "agents" fields idempotently across skills <-> agents modes without touching .claude-plugin/plugin.json', () => {
    const pluginDir = path.join(sb.root, 'plugin-manifest-sync');
    fs.mkdirSync(path.join(pluginDir, 'agents'), { recursive: true });
    fs.mkdirSync(path.join(pluginDir, '.cursor-plugin'), { recursive: true });
    fs.mkdirSync(path.join(pluginDir, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'agents', 'role.md'), '# Role\n', 'utf8');

    const rootManifestPath = path.join(pluginDir, 'plugin.json');
    const cursorManifestPath = path.join(pluginDir, '.cursor-plugin', 'plugin.json');
    const claudeManifestPath = path.join(pluginDir, '.claude-plugin', 'plugin.json');
    const claudeOriginal = JSON.stringify({ name: 'cloutchaser', hooks: ['./hooks/claude-hooks.json'] }, null, 2) + '\n';

    fs.writeFileSync(rootManifestPath, JSON.stringify({ name: 'cloutchaser', skills: './skills', agents: './agents' }, null, 2) + '\n', 'utf8');
    fs.writeFileSync(cursorManifestPath, JSON.stringify({ name: 'cloutchaser', skills: './skills', agents: './agents' }, null, 2) + '\n', 'utf8');
    fs.writeFileSync(claudeManifestPath, claudeOriginal, 'utf8');

    // 1. Switch to 'skills' mode
    const res1 = agyMode.applyAntigravityPluginMode(pluginDir, 'skills');
    assert.equal(res1.changed, true);
    assert.equal(res1.activeAgentsDir, false);
    assert.equal(res1.disabledAgentsDir, true);

    assert.equal('agents' in JSON.parse(fs.readFileSync(rootManifestPath, 'utf8')), false);
    assert.equal('agents' in JSON.parse(fs.readFileSync(cursorManifestPath, 'utf8')), false);
    assert.equal(fs.readFileSync(claudeManifestPath, 'utf8'), claudeOriginal);

    const statePath = path.join(pluginDir, 'agents.disabled', '.manifest-agents.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(statePath, 'utf8')), {
      'plugin.json': './agents',
      '.cursor-plugin/plugin.json': './agents',
    });

    // 2. Repeated 'skills' sync stays idempotent and preserves saved metadata
    const res2 = agyMode.applyAntigravityPluginMode(pluginDir, 'skills');
    assert.equal(res2.changed, false);
    assert.equal(res2.activeAgentsDir, false);
    assert.equal(res2.disabledAgentsDir, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(statePath, 'utf8')), {
      'plugin.json': './agents',
      '.cursor-plugin/plugin.json': './agents',
    });
    assert.equal(fs.readFileSync(claudeManifestPath, 'utf8'), claudeOriginal);

    // 3. Switch back to 'agents' mode
    const res3 = agyMode.applyAntigravityPluginMode(pluginDir, 'agents');
    assert.equal(res3.changed, true);
    assert.equal(res3.activeAgentsDir, true);
    assert.equal(res3.disabledAgentsDir, false);

    assert.equal(JSON.parse(fs.readFileSync(rootManifestPath, 'utf8')).agents, './agents');
    assert.equal(JSON.parse(fs.readFileSync(cursorManifestPath, 'utf8')).agents, './agents');
    assert.equal(fs.existsSync(path.join(pluginDir, 'agents', '.manifest-agents.json')), false);
    assert.equal('agents' in JSON.parse(fs.readFileSync(claudeManifestPath, 'utf8')), false);
    assert.equal(fs.readFileSync(claudeManifestPath, 'utf8'), claudeOriginal);

    // 4. Fallback restore on partially migrated plugin without .manifest-agents.json
    fs.writeFileSync(rootManifestPath, JSON.stringify({ name: 'cloutchaser', skills: './skills' }, null, 2) + '\n', 'utf8');
    fs.writeFileSync(cursorManifestPath, JSON.stringify({ name: 'cloutchaser', skills: './skills' }, null, 2) + '\n', 'utf8');
    const res4 = agyMode.applyAntigravityPluginMode(pluginDir, 'agents');
    assert.equal(res4.changed, true);
    assert.equal(JSON.parse(fs.readFileSync(rootManifestPath, 'utf8')).agents, './agents');
    assert.equal(JSON.parse(fs.readFileSync(cursorManifestPath, 'utf8')).agents, './agents');
    assert.equal('agents' in JSON.parse(fs.readFileSync(claudeManifestPath, 'utf8')), false);
  });

  it('rejects symlinks (root, nested, manifests, GEMINI.md), oversized GEMINI.md, and leaves zero .tmp files on failure', () => {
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
      /Refusing.*symlink/i
    );

    // 2. Symlinked agents.disabled directory
    const pluginWithSymlinkDisabled = path.join(sb.root, 'plugin-sym-disabled');
    fs.mkdirSync(pluginWithSymlinkDisabled, { recursive: true });
    fs.symlinkSync(decoyTargetDir, path.join(pluginWithSymlinkDisabled, 'agents.disabled'));
    assert.throws(
      () => agyMode.applyAntigravityPluginMode(pluginWithSymlinkDisabled, 'agents'),
      /Refusing.*symlink/i
    );

    // 3. Nested symlink inside agents/
    const pluginWithNestedSymAgents = path.join(sb.root, 'plugin-nested-sym-agents');
    fs.mkdirSync(path.join(pluginWithNestedSymAgents, 'agents', 'sub'), { recursive: true });
    fs.symlinkSync(decoyTargetFile, path.join(pluginWithNestedSymAgents, 'agents', 'sub', 'evil.md'));
    assert.throws(
      () => agyMode.applyAntigravityPluginMode(pluginWithNestedSymAgents, 'skills'),
      /Refusing nested symlink/i
    );
    assert.equal(fs.existsSync(path.join(pluginWithNestedSymAgents, 'agents.disabled')), false);

    // 4. Nested symlink inside agents.disabled/
    const pluginWithNestedSymDisabled = path.join(sb.root, 'plugin-nested-sym-disabled');
    fs.mkdirSync(path.join(pluginWithNestedSymDisabled, 'agents.disabled', 'sub'), { recursive: true });
    fs.symlinkSync(decoyTargetFile, path.join(pluginWithNestedSymDisabled, 'agents.disabled', 'sub', 'evil.md'));
    assert.throws(
      () => agyMode.applyAntigravityPluginMode(pluginWithNestedSymDisabled, 'agents'),
      /Refusing nested symlink/i
    );
    assert.equal(fs.existsSync(path.join(pluginWithNestedSymDisabled, 'agents')), false);

    // 5. Symlinked plugin.json
    const pluginWithSymManifest = path.join(sb.root, 'plugin-sym-manifest');
    fs.mkdirSync(path.join(pluginWithSymManifest, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(pluginWithSymManifest, 'agents', 'role.md'), '# Role\n', 'utf8');
    fs.symlinkSync(decoyTargetFile, path.join(pluginWithSymManifest, 'plugin.json'));
    assert.throws(
      () => agyMode.applyAntigravityPluginMode(pluginWithSymManifest, 'skills'),
      /Refusing.*symlink/i
    );
    // Fail-closed before mutating agents/ and zero .tmp leftovers
    assert.equal(fs.existsSync(path.join(pluginWithSymManifest, 'agents')), true);
    assert.equal(fs.existsSync(path.join(pluginWithSymManifest, 'agents.disabled')), false);
    assert.deepEqual(
      fs.readdirSync(pluginWithSymManifest).filter((name) => name.endsWith('.tmp')),
      []
    );

    // 6. Symlinked pluginDir
    const symlinkPluginDir = path.join(sb.root, 'plugin-sym-root');
    fs.symlinkSync(decoyTargetDir, symlinkPluginDir);
    assert.throws(
      () => agyMode.applyAntigravityPluginMode(symlinkPluginDir, 'skills'),
      /Refusing.*symlink/i
    );

    // 7. Symlinked GEMINI.md
    const homeSymMd = path.join(sb.root, 'home-sym-md');
    fs.mkdirSync(path.join(homeSymMd, '.gemini'), { recursive: true });
    fs.symlinkSync(decoyTargetFile, path.join(homeSymMd, '.gemini', 'GEMINI.md'));
    assert.throws(
      () => agyMode.syncAntigravityGlobalRule(homeSymMd, 'skills'),
      /Refusing.*symlink/i
    );
    assert.equal(fs.readFileSync(decoyTargetFile, 'utf8'), '# Decoy\n');
    assert.deepEqual(
      fs.readdirSync(path.join(homeSymMd, '.gemini')).filter((name) => name.endsWith('.tmp')),
      []
    );

    // 8. Symlinked .gemini directory
    const homeSymGemini = path.join(sb.root, 'home-sym-gemini');
    fs.mkdirSync(homeSymGemini, { recursive: true });
    fs.symlinkSync(decoyTargetDir, path.join(homeSymGemini, '.gemini'));
    assert.throws(
      () => agyMode.syncAntigravityGlobalRule(homeSymGemini, 'skills'),
      /Refusing.*symlink/i
    );

    // 9. Oversized GEMINI.md (> 2 MiB) rejected fail-closed with zero .tmp files
    const homeOversizedMd = path.join(sb.root, 'home-oversized-md');
    const oversizedGeminiDir = path.join(homeOversizedMd, '.gemini');
    fs.mkdirSync(oversizedGeminiDir, { recursive: true });
    fs.writeFileSync(path.join(oversizedGeminiDir, 'GEMINI.md'), 'A'.repeat(2 * 1024 * 1024 + 1), 'utf8');
    assert.throws(
      () => agyMode.syncAntigravityGlobalRule(homeOversizedMd, 'skills'),
      /exceeds .* byte limit/i
    );
    assert.throws(
      () => agyMode.syncAntigravityGlobalRule(homeOversizedMd, 'agents'),
      /exceeds .* byte limit/i
    );
    assert.deepEqual(
      fs.readdirSync(oversizedGeminiDir).filter((name) => name.endsWith('.tmp')),
      []
    );
  });
});
