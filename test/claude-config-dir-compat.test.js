'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const installer = require('../scripts/install-all');
const ensemble = require('../hooks/ensemble');
const hookLib = require('../hooks/lib');

const ROOT = path.resolve(__dirname, '..');
const INSTALLER_PATH = path.join(ROOT, 'scripts', 'install-all.js');

function makeSandbox() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cloutchaser-claude-compat-')));
  const home = path.join(root, 'home');
  const workspace = path.join(root, 'workspace');
  const xdgConfig = path.join(home, '.config');
  const crewDir = path.join(root, 'crew-config');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(xdgConfig, { recursive: true });

  const env = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: xdgConfig,
    CREW_CONFIG_DIR: crewDir,
    PATH: '',
  };

  return { root, home, workspace, xdgConfig, crewDir, env };
}

function cleanupSandbox(sb) {
  if (sb && sb.root && fs.existsSync(sb.root)) {
    fs.rmSync(sb.root, { recursive: true, force: true });
  }
}

describe('Claude Code 2.1.356+ Multi-Profile & CLAUDE_CONFIG_DIR Compatibility', () => {
  let sb;

  beforeEach(() => {
    sb = makeSandbox();
  });

  afterEach(() => {
    cleanupSandbox(sb);
  });

  it('1. discovers and syncs all valid non-symlink sibling ~/.claude-* profiles alongside ~/.claude when CLAUDE_CONFIG_DIR is unset', () => {
    const defaultRoot = path.join(sb.home, '.claude');
    const fycRoot = path.join(sb.home, '.claude-fyc');
    const iquintRoot = path.join(sb.home, '.claude-iquint');
    const emptyNonProfile = path.join(sb.home, '.claude-empty');

    fs.mkdirSync(defaultRoot, { recursive: true });
    fs.mkdirSync(fycRoot, { recursive: true });
    fs.mkdirSync(path.join(iquintRoot, 'projects'), { recursive: true });
    fs.mkdirSync(emptyNonProfile, { recursive: true });

    fs.writeFileSync(path.join(defaultRoot, 'settings.json'), '{}\n', 'utf8');
    fs.writeFileSync(path.join(fycRoot, 'settings.json'), '{}\n', 'utf8');

    // Seed superseded caches in both primary and secondary profiles
    const oldPrimary = path.join(defaultRoot, 'plugins', 'cache', 'cloutchaser', 'cloutchaser', '0.0.1');
    const oldFyc = path.join(fycRoot, 'plugins', 'cache', 'cloutchaser', 'cloutchaser', '0.0.2');
    fs.mkdirSync(oldPrimary, { recursive: true });
    fs.mkdirSync(oldFyc, { recursive: true });

    const discovered = installer.discoverClaudeConfigRoots(sb.home, sb.env, null);
    assert.deepEqual(discovered, [defaultRoot, fycRoot, iquintRoot]);

    // Dry-run reports all 3 profiles without mutating disk
    const dryReport = installer.syncAllHarnesses({
      dryRun: true,
      autoPull: false,
      harnesses: ['claude'],
      env: sb.env,
    });
    const dryClaude = dryReport.results.find((r) => r.id === 'claude');
    assert.equal(dryClaude.detected, true);
    assert.deepEqual(dryClaude.profiles, ['.claude', '.claude-fyc', '.claude-iquint']);
    assert.ok(dryClaude.action.includes('3 profiles'));
    assert.equal(fs.existsSync(oldFyc), true, 'dry-run must not prune caches');

    // Real sync updates all 3 profiles and prunes superseded versions in each
    const report = installer.syncAllHarnesses({
      dryRun: false,
      autoPull: false,
      harnesses: ['claude'],
      env: sb.env,
    });
    const claudeRes = report.results.find((r) => r.id === 'claude');
    assert.equal(claudeRes.status, 'synced');
    assert.deepEqual(claudeRes.profiles, ['.claude', '.claude-fyc', '.claude-iquint']);
    assert.ok(claudeRes.action.includes('across 3 profiles'));

    for (const root of [defaultRoot, fycRoot, iquintRoot]) {
      const cacheManifest = path.join(root, 'plugins', 'cache', 'cloutchaser', 'cloutchaser', report.version, 'AGENTS.md');
      assert.equal(fs.existsSync(cacheManifest), true, `cache synced in ${path.basename(root)}`);
      const settings = JSON.parse(fs.readFileSync(path.join(root, 'settings.json'), 'utf8'));
      assert.equal(settings.enabledPlugins['cloutchaser@cloutchaser'], true);
      const installed = JSON.parse(fs.readFileSync(path.join(root, 'plugins', 'installed_plugins.json'), 'utf8'));
      assert.equal(installed.plugins['cloutchaser@cloutchaser'][0].version, report.version);
    }

    assert.equal(fs.existsSync(oldPrimary), false, 'superseded cache pruned in ~/.claude');
    assert.equal(fs.existsSync(oldFyc), false, 'superseded cache pruned in ~/.claude-fyc');
    assert.equal(fs.existsSync(path.join(emptyNonProfile, 'plugins')), false, 'non-profile dir untouched');
  });

  it('2. syncs ONLY the explicit CLAUDE_CONFIG_DIR root when CLAUDE_CONFIG_DIR is set', () => {
    const defaultRoot = path.join(sb.home, '.claude');
    const fycRoot = path.join(sb.home, '.claude-fyc');
    const iquintRoot = path.join(sb.home, '.claude-iquint');

    for (const r of [defaultRoot, fycRoot, iquintRoot]) {
      fs.mkdirSync(r, { recursive: true });
      fs.writeFileSync(path.join(r, 'settings.json'), '{}\n', 'utf8');
    }

    const targetedEnv = { ...sb.env, CLAUDE_CONFIG_DIR: fycRoot };
    assert.deepEqual(installer.discoverClaudeConfigRoots(sb.home, targetedEnv, null), [fycRoot]);

    const report = installer.syncAllHarnesses({
      dryRun: false,
      autoPull: false,
      harnesses: ['claude'],
      env: targetedEnv,
    });
    const claudeRes = report.results.find((r) => r.id === 'claude');
    assert.equal(claudeRes.status, 'synced');
    assert.deepEqual(claudeRes.profiles, ['.claude-fyc']);

    // Targeted root synced
    assert.equal(
      fs.existsSync(path.join(fycRoot, 'plugins', 'cache', 'cloutchaser', 'cloutchaser', report.version, 'AGENTS.md')),
      true
    );
    // Sibling roots completely untouched
    assert.equal(fs.existsSync(path.join(defaultRoot, 'plugins')), false);
    assert.equal(fs.existsSync(path.join(iquintRoot, 'plugins')), false);
    assert.equal(fs.readFileSync(path.join(defaultRoot, 'settings.json'), 'utf8'), '{}\n');
    assert.equal(fs.readFileSync(path.join(iquintRoot, 'settings.json'), 'utf8'), '{}\n');
  });

  it('3. rejects symlinked sibling profiles, explicit CLAUDE_CONFIG_DIR symlinks, and symlinked CLAUDE.md fail-closed', { skip: process.platform === 'win32' }, () => {
    const defaultRoot = path.join(sb.home, '.claude');
    const fycRoot = path.join(sb.home, '.claude-fyc');
    const externalDir = path.join(sb.root, 'external-secret-dir');
    const externalMd = path.join(sb.root, 'external-claude.md');

    fs.mkdirSync(defaultRoot, { recursive: true });
    fs.mkdirSync(fycRoot, { recursive: true });
    fs.mkdirSync(externalDir, { recursive: true });
    fs.writeFileSync(path.join(defaultRoot, 'settings.json'), '{}\n', 'utf8');
    fs.writeFileSync(path.join(fycRoot, 'settings.json'), '{}\n', 'utf8');
    fs.writeFileSync(path.join(externalDir, 'settings.json'), '{"sentinel":true}\n', 'utf8');
    fs.writeFileSync(externalMd, 'DO-NOT-TOUCH\n', 'utf8');

    // A) Symlinked sibling ~/.claude-evil is ignored during discovery and never touched
    const evilSibling = path.join(sb.home, '.claude-evil');
    fs.symlinkSync(externalDir, evilSibling);

    assert.equal(installer.isClaudeProfileDirectory(evilSibling), false);
    const roots = installer.discoverClaudeConfigRoots(sb.home, sb.env, null);
    assert.deepEqual(roots, [defaultRoot, fycRoot]);

    const multiReport = installer.syncAllHarnesses({
      dryRun: false,
      autoPull: false,
      harnesses: ['claude'],
      env: sb.env,
    });
    assert.equal(multiReport.results.find((r) => r.id === 'claude').status, 'synced');
    assert.equal(fs.readFileSync(path.join(externalDir, 'settings.json'), 'utf8'), '{"sentinel":true}\n');
    assert.equal(fs.existsSync(path.join(externalDir, 'plugins')), false);

    // B) Symlinked explicit CLAUDE_CONFIG_DIR fails closed
    const explicitSymReport = installer.syncAllHarnesses({
      dryRun: false,
      autoPull: false,
      harnesses: ['claude'],
      env: { ...sb.env, CLAUDE_CONFIG_DIR: evilSibling },
    });
    const explicitRes = explicitSymReport.results.find((r) => r.id === 'claude');
    assert.equal(explicitRes.status, 'error');
    assert.match(explicitRes.error, /symlink/i);
    assert.equal(fs.readFileSync(path.join(externalDir, 'settings.json'), 'utf8'), '{"sentinel":true}\n');

    // C) Symlinked secondary CLAUDE.md fails closed without modifying target
    fs.writeFileSync(path.join(defaultRoot, 'CLAUDE.md'), '## Global Rules\nBe concise.\n', 'utf8');
    fs.symlinkSync(externalMd, path.join(fycRoot, 'CLAUDE.md'));
    assert.throws(
      () => installer.syncSecondaryClaudeMdImport(fycRoot, sb.home, { env: sb.env }),
      /symlink/i
    );
    assert.equal(fs.readFileSync(externalMd, 'utf8'), 'DO-NOT-TOUCH\n');
    fs.unlinkSync(path.join(fycRoot, 'CLAUDE.md'));

    // D) Symlinked primary ~/.claude/CLAUDE.md is never followed
    fs.unlinkSync(path.join(defaultRoot, 'CLAUDE.md'));
    fs.symlinkSync(externalMd, path.join(defaultRoot, 'CLAUDE.md'));
    const safeRes = installer.syncSecondaryClaudeMdImport(fycRoot, sb.home, { env: sb.env });
    assert.equal(safeRes.changed, false);
    assert.equal(safeRes.inheritedDefaultClaudeMd, false);
    assert.equal(fs.existsSync(path.join(fycRoot, 'CLAUDE.md')), false);
    assert.equal(fs.readFileSync(externalMd, 'utf8'), 'DO-NOT-TOUCH\n');
  });

  it('4. links @~/.claude/CLAUDE.md on secondary profiles, strips duplicate managed blocks for zero token bloat, is idempotent, and honors CREW_CLAUDE_NO_IMPORT=1', () => {
    const defaultRoot = path.join(sb.home, '.claude');
    const fycRoot = path.join(sb.home, '.claude-fyc');
    const isoRoot = path.join(sb.home, '.claude-iso');
    for (const r of [defaultRoot, fycRoot, isoRoot]) {
      fs.mkdirSync(r, { recursive: true });
      fs.writeFileSync(path.join(r, 'settings.json'), '{}\n', 'utf8');
    }

    // Without primary ~/.claude/CLAUDE.md, secondary profiles stay clean (no dangling @import)
    const noPrimaryRes = installer.syncSecondaryClaudeMdImport(fycRoot, sb.home, { env: sb.env });
    assert.equal(noPrimaryRes.changed, false);
    assert.equal(fs.existsSync(path.join(fycRoot, 'CLAUDE.md')), false);

    // Seed primary ~/.claude/CLAUDE.md with user rules + Crew standby bridge
    const primaryOriginal = [
      '## Global User Rule',
      'Keep responses concise.',
      '',
      installer.CLAUDE_BRIDGE_START,
      '# Crew Standby Bridge',
      installer.CLAUDE_BRIDGE_END,
      '',
    ].join('\n');
    fs.writeFileSync(path.join(defaultRoot, 'CLAUDE.md'), primaryOriginal, 'utf8');

    // Seed secondary ~/.claude-fyc/CLAUDE.md with profile note + duplicate bridge
    fs.writeFileSync(
      path.join(fycRoot, 'CLAUDE.md'),
      `Profile note for FYC.\n\n${installer.CLAUDE_BRIDGE_START}\nstale duplicate bridge\n${installer.CLAUDE_BRIDGE_END}\n`,
      'utf8'
    );

    // Full multi-profile sync deduplicates secondary CLAUDE.md without bloating primary
    const report = installer.syncAllHarnesses({
      dryRun: false,
      autoPull: false,
      harnesses: ['claude'],
      env: sb.env,
    });
    assert.equal(report.results.find((r) => r.id === 'claude').status, 'synced');

    // Primary CLAUDE.md untouched byte-for-byte
    assert.equal(fs.readFileSync(path.join(defaultRoot, 'CLAUDE.md'), 'utf8'), primaryOriginal);

    // Secondary FYC profile imports @~/.claude/CLAUDE.md, keeps profile note, strips duplicate bridge
    const fycMd = fs.readFileSync(path.join(fycRoot, 'CLAUDE.md'), 'utf8');
    assert.ok(fycMd.startsWith(`${installer.CLAUDE_DEFAULT_IMPORT_LINE}\n`));
    assert.ok(fycMd.includes('Profile note for FYC.'));
    assert.equal(fycMd.includes(installer.CLAUDE_BRIDGE_START), false, 'duplicate Crew bridge must be stripped');

    // Secondary ISO profile (empty before sync) gets single clean @import line
    const isoMd = fs.readFileSync(path.join(isoRoot, 'CLAUDE.md'), 'utf8');
    assert.equal(isoMd.trim(), installer.CLAUDE_DEFAULT_IMPORT_LINE);

    // Second run is strictly idempotent
    const idem = installer.syncSecondaryClaudeMdImport(fycRoot, sb.home, { env: sb.env });
    assert.equal(idem.changed, false);
    assert.equal(idem.inheritedDefaultClaudeMd, true);

    // Explicit opt-out via CREW_CLAUDE_NO_IMPORT=1 preserves self-contained secondary CLAUDE.md
    const optOutRoot = path.join(sb.home, '.claude-optout');
    fs.mkdirSync(optOutRoot, { recursive: true });
    fs.writeFileSync(path.join(optOutRoot, 'settings.json'), '{}\n', 'utf8');
    const selfContained = `${installer.CLAUDE_BRIDGE_START}\nself-contained\n${installer.CLAUDE_BRIDGE_END}\n`;
    fs.writeFileSync(path.join(optOutRoot, 'CLAUDE.md'), selfContained, 'utf8');

    const optOutRes = installer.syncSecondaryClaudeMdImport(optOutRoot, sb.home, {
      env: { ...sb.env, CREW_CLAUDE_NO_IMPORT: '1' },
    });
    assert.equal(optOutRes.changed, false);
    assert.equal(optOutRes.inheritedDefaultClaudeMd, false);
    assert.equal(fs.readFileSync(path.join(optOutRoot, 'CLAUDE.md'), 'utf8'), selfContained);
  });

  it('5. honors --no-hooks and CREW_MANAGED_INSTALL=1 without re-enabling eager hooks or breaking disable-model-invocation', () => {
    const defaultRoot = path.join(sb.home, '.claude');
    const fycRoot = path.join(sb.home, '.claude-fyc');
    const cursorRoot = path.join(sb.home, '.cursor');
    fs.mkdirSync(defaultRoot, { recursive: true });
    fs.mkdirSync(fycRoot, { recursive: true });
    fs.mkdirSync(cursorRoot, { recursive: true });
    fs.writeFileSync(path.join(defaultRoot, 'settings.json'), '{}\n', 'utf8');
    fs.writeFileSync(path.join(fycRoot, 'settings.json'), '{}\n', 'utf8');

    // Seed a CrewFlashMob-managed command skill mirror in ~/.claude/skills/cloutchaser
    const managedSkillDir = path.join(defaultRoot, 'skills', 'cloutchaser');
    fs.mkdirSync(managedSkillDir, { recursive: true });
    fs.writeFileSync(path.join(managedSkillDir, 'SKILL.md'), 'managed-mirror\n', 'utf8');

    // CLI --no-hooks parsing
    assert.equal(installer.parseCliArgs(['--no-hooks']).noHooks, true);
    assert.ok(installer.formatCliHelp().includes('--no-hooks'));

    // Run CLI with --no-hooks --harness claude,cursor
    const cliRes = spawnSync(
      process.execPath,
      [INSTALLER_PATH, '--no-pull', '--no-hooks', '--harness', 'claude,cursor', '--json'],
      { cwd: ROOT, env: sb.env, encoding: 'utf8', shell: false }
    );
    assert.equal(cliRes.status, 0, `CLI --no-hooks failed: ${cliRes.stderr}`);

    for (const r of [defaultRoot, fycRoot]) {
      const settings = JSON.parse(fs.readFileSync(path.join(r, 'settings.json'), 'utf8'));
      assert.equal(settings.enabledPlugins['cloutchaser@cloutchaser'], false);
    }
    assert.equal(fs.existsSync(path.join(managedSkillDir, 'SKILL.md')), true, 'managed command skill preserved');
    assert.equal(fs.existsSync(path.join(cursorRoot, 'hooks.json')), false, 'Cursor hooks.json skipped under --no-hooks');

    // CREW_MANAGED_INSTALL=1 produces identical managed behavior via programmatic API
    const envReport = installer.syncAllHarnesses({
      dryRun: false,
      autoPull: false,
      harnesses: ['claude', 'cursor'],
      env: { ...sb.env, CREW_MANAGED_INSTALL: '1' },
    });
    assert.equal(envReport.results.find((r) => r.id === 'claude').status, 'synced');
    const settingsAfterEnv = JSON.parse(fs.readFileSync(path.join(defaultRoot, 'settings.json'), 'utf8'));
    assert.equal(settingsAfterEnv.enabledPlugins['cloutchaser@cloutchaser'], false);
    assert.equal(fs.existsSync(path.join(cursorRoot, 'hooks.json')), false);

    // Every SKILL.md preserves disable-model-invocation: true
    for (const ent of fs.readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const skillMd = fs.readFileSync(path.join(ROOT, 'skills', ent.name, 'SKILL.md'), 'utf8');
      assert.match(skillMd, /^disable-model-invocation:\s*true$/m, `skills/${ent.name}/SKILL.md must keep disable-model-invocation: true`);
    }
  });

  it('6. hooks/lib.js and hooks/ensemble.js resolve CLAUDE_CONFIG_DIR first with safe read-only fallback to ~/.claude', () => {
    const defaultRoot = path.join(sb.home, '.claude');
    const secondaryRoot = path.join(sb.home, '.claude-iquint');
    fs.mkdirSync(path.join(defaultRoot, 'plugins', 'cache', 'headhoncho'), { recursive: true });
    fs.mkdirSync(path.join(defaultRoot, 'plugins', 'cache', 'neckbeard'), { recursive: true });
    fs.mkdirSync(path.join(secondaryRoot, 'plugins', 'cache', 'edgelord'), { recursive: true });

    // Active secondary profile explicitly disables neckbeard -> must override fallback
    fs.writeFileSync(
      path.join(secondaryRoot, 'settings.json'),
      JSON.stringify({ enabledPlugins: { 'neckbeard@neckbeard': false } }, null, 2),
      'utf8'
    );

    const secEnv = {
      ...sb.env,
      CLAUDE_CONFIG_DIR: secondaryRoot,
      CREW_HARNESS: 'claude',
    };

    assert.deepEqual(hookLib.claudeFallbackDirs(secEnv), [secondaryRoot, defaultRoot]);
    assert.deepEqual(hookLib.claudeFallbackDirs(sb.env), [defaultRoot]);

    const info = ensemble.detectCrewEnsemble('cloutchaser', sb.workspace, secEnv);
    assert.ok(info.installedPeers.includes('edgelord'), 'secondary profile peer detected');
    assert.ok(info.installedPeers.includes('headhoncho'), 'missing peer falls back read-only to ~/.claude');
    assert.equal(
      info.installedPeers.includes('neckbeard'),
      false,
      'explicit disable in active CLAUDE_CONFIG_DIR overrides ~/.claude fallback'
    );

    // Symlinked cache entry in ~/.claude fallback must be ignored fail-closed
    if (process.platform !== 'win32') {
      const outside = path.join(sb.root, 'outside-peer');
      fs.mkdirSync(outside, { recursive: true });
      fs.symlinkSync(outside, path.join(defaultRoot, 'plugins', 'cache', 'rainmaker'));
      const symInfo = ensemble.detectCrewEnsemble('cloutchaser', sb.workspace, secEnv);
      assert.equal(symInfo.installedPeers.includes('rainmaker'), false, 'symlinked fallback peer ignored fail-closed');
    }
  });
});
