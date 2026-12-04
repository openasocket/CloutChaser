'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const installer = require('../scripts/install-all');

const ROOT = path.resolve(__dirname, '..');
const INSTALLER_PATH = path.join(ROOT, 'scripts', 'install-all.js');
const CANONICAL_HARNESSES = [
  'claude',
  'codex',
  'copilot',
  'grok',
  'antigravity',
  'gemini',
  'pi',
  'opencode',
];
const ALL_SUPPORTED_HARNESSES = [...CANONICAL_HARNESSES, 'cursor'];

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloutchaser-harness-target-'));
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

function seedAllHarnessDirs(sb) {
  const paths = {
    claude: path.join(sb.home, '.claude'),
    claudeOldCache: path.join(sb.home, '.claude', 'plugins', 'cache', 'cloutchaser', 'cloutchaser', '0.0.1'),
    codex: path.join(sb.home, '.codex'),
    codexOldCache: path.join(sb.home, '.codex', 'plugins', 'cache', 'cloutchaser', 'cloutchaser', '0.0.1'),
    codexTempDir: path.join(sb.home, '.codex', 'plugins', 'cache', 'cloutchaser', 'plugin-install-old'),
    grok: path.join(sb.home, '.grok'),
    grokStale: path.join(sb.home, '.grok', 'installed-plugins', 'cloutchaser-stale'),
    antigravity: path.join(sb.home, '.gemini', 'config', 'plugins'),
    gemini: path.join(sb.home, '.gemini', 'extensions'),
    copilot: path.join(sb.home, '.copilot'),
    pi: path.join(sb.home, '.pi', 'agent', 'extensions'),
    opencode: path.join(sb.xdgConfig, 'opencode'),
    cursor: path.join(sb.home, '.cursor'),
  };

  for (const dir of Object.values(paths)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return paths;
}

function cleanupSandbox(sb) {
  if (sb && sb.root && fs.existsSync(sb.root)) {
    fs.rmSync(sb.root, { recursive: true, force: true });
  }
}

describe('Crew Setup Wizard Selective Harness Targeting (installerTargets + --harness)', () => {
  let sb;

  beforeEach(() => {
    sb = makeSandbox();
  });

  afterEach(() => {
    cleanupSandbox(sb);
  });

  it('declares installerTargets in crew-persona.json with all 9 supported harnesses (including cursor)', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'crew-persona.json'), 'utf8'));
    assert.deepEqual(manifest.installerTargets, {
      schemaVersion: 1,
      flag: '--harness',
      format: 'csv',
      harnesses: ALL_SUPPORTED_HARNESSES,
    });
  });

  it('parses --harness and --harnesses (repeatable and CSV), documents --harness in --help, and fails closed on invalid or empty values', () => {
    assert.equal(installer.parseCliArgs([]).harnesses, undefined);
    assert.deepEqual(installer.parseCliArgs(['--harness', 'claude']).harnesses, ['claude']);
    assert.deepEqual(installer.parseCliArgs(['--harness=claude,codex']).harnesses, ['claude', 'codex']);
    assert.deepEqual(installer.parseCliArgs(['--harnesses', 'copilot,grok']).harnesses, ['copilot', 'grok']);
    assert.deepEqual(installer.parseCliArgs(['--harnesses=antigravity,gemini']).harnesses, ['antigravity', 'gemini']);
    assert.deepEqual(
      installer.parseCliArgs([
        '--harness',
        'claude,codex',
        '--harnesses=pi,opencode',
        '--harness',
        'cursor',
        '--harnesses',
        'claude',
      ]).harnesses,
      ['claude', 'codex', 'pi', 'opencode', 'cursor']
    );

    for (const badArgv of [
      ['--harness'],
      ['--harnesses'],
      ['--harness='],
      ['--harnesses='],
      ['--harness', ''],
      ['--harness', '   '],
      ['--harness', 'claude,'],
      ['--harness', ',claude'],
      ['--harness', 'claude,,codex'],
      ['--harness', 'bogus'],
      ['--harnesses=claude,bogus'],
      ['--harness=CLAUDE'],
    ]) {
      assert.throws(() => installer.parseCliArgs(badArgv), /Invalid --harness/);
    }

    const help = installer.formatCliHelp();
    assert.ok(help.includes('--harness <id[,id...]>'), 'help text must document --harness <id[,id...]>');
    for (const id of ALL_SUPPORTED_HARNESSES) {
      assert.ok(help.includes(id), `help text must list allowed harness ${id}`);
    }
  });

  it('provides clean display labels for all 8 canonical harnesses plus cursor (never printing undefined)', () => {
    seedAllHarnessDirs(sb);
    const report = installer.syncAllHarnesses({ dryRun: true, autoPull: false, env: sb.env });
    assert.equal(report.results.length, ALL_SUPPORTED_HARNESSES.length);

    for (const id of ALL_SUPPORTED_HARNESSES) {
      const entry = report.results.find((r) => r.id === id);
      assert.ok(entry, `Missing result entry for harness "${id}"`);
      assert.equal(entry.detected, true, `Expected harness "${id}" to be detected`);
      assert.equal(typeof entry.harness, 'string');
      assert.ok(entry.harness.trim().length > 0, `Empty display label for "${id}"`);
      assert.ok(!entry.harness.toLowerCase().includes('undefined'), `Label for "${id}" must not contain undefined`);
    }

    const formatted = installer.formatSyncReport(report);
    assert.ok(!formatted.includes('undefined'), 'Formatted report must never contain "undefined"');
    assert.ok(formatted.includes('Cursor'), 'Formatted report must include Cursor display label');
  });

  it('CLI --harness claude targets ONLY claude leaving all unselected harnesses untouched, strips installerTargets from drop-in JSON, and rejects --harness bogus', () => {
    const seeded = seedAllHarnessDirs(sb);

    // 1. Reject invalid --harness bogus fail-closed with exit code 1 and zero mutations
    const badRes = spawnSync(
      process.execPath,
      [INSTALLER_PATH, '--no-pull', '--harness', 'bogus'],
      { cwd: ROOT, env: sb.env, encoding: 'utf8', shell: false }
    );
    assert.equal(badRes.status, 1, `Expected exit 1 on --harness bogus, got ${badRes.status}`);
    assert.match(badRes.stderr, /Invalid --harness.*bogus/);
    assert.equal(fs.existsSync(sb.crewDir), false, 'Rejected invocation must not write CREW_CONFIG_DIR');

    // 2. Run --no-pull --harness claude in isolated HOME with all 9 harness dirs present
    const claudeRes = spawnSync(
      process.execPath,
      [INSTALLER_PATH, '--no-pull', '--harness', 'claude'],
      { cwd: ROOT, env: sb.env, encoding: 'utf8', shell: false }
    );
    assert.equal(claudeRes.status, 0, `Expected exit 0 on --harness claude: ${claudeRes.stderr}`);
    assert.ok(claudeRes.stdout.includes('Claude Code'));
    assert.ok(!claudeRes.stdout.includes('undefined'));

    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

    // Claude Code WAS synced and its superseded cache version WAS pruned
    assert.equal(
      fs.existsSync(path.join(seeded.claude, 'plugins', 'cache', 'cloutchaser', 'cloutchaser', pkg.version, 'AGENTS.md')),
      true,
      'Selected claude cache must be synced'
    );
    assert.equal(fs.existsSync(seeded.claudeOldCache), false, 'Selected claude old cache should be pruned');
    assert.equal(fs.existsSync(path.join(seeded.claude, 'settings.json')), true, 'Selected claude settings.json must be synced');

    // All unselected harnesses MUST be completely untouched (zero config/cache/marker/prune side effects)
    assert.equal(fs.existsSync(seeded.codexOldCache), true, 'Unselected codex old cache must remain untouched');
    assert.equal(fs.existsSync(seeded.codexTempDir), true, 'Unselected codex plugin-install-* dir must remain untouched');
    assert.equal(
      fs.existsSync(path.join(seeded.codex, 'plugins', 'cache', 'cloutchaser', 'cloutchaser', pkg.version)),
      false,
      'Unselected codex must not be synced'
    );
    assert.equal(fs.existsSync(path.join(seeded.codex, 'config.toml')), false, 'Unselected codex config.toml must not be created');

    assert.equal(fs.existsSync(seeded.grokStale), true, 'Unselected grok stale dir must remain untouched');
    assert.equal(fs.existsSync(path.join(seeded.grok, 'config.toml')), false, 'Unselected grok config.toml must not be created');
    assert.equal(
      fs.existsSync(path.join(seeded.grok, 'installed-plugins', 'registry.json')),
      false,
      'Unselected grok registry.json must not be created'
    );

    assert.equal(fs.existsSync(path.join(seeded.antigravity, 'cloutchaser')), false, 'Unselected antigravity must not be synced');
    assert.equal(fs.existsSync(path.join(sb.home, '.gemini', 'GEMINI.md')), false, 'Unselected antigravity must not touch GEMINI.md');
    assert.equal(fs.existsSync(path.join(seeded.gemini, 'cloutchaser')), false, 'Unselected gemini must not be synced');
    assert.equal(fs.existsSync(path.join(seeded.copilot, 'plugins', 'cloutchaser')), false, 'Unselected copilot must not be synced');
    assert.equal(fs.existsSync(path.join(seeded.pi, 'cloutchaser')), false, 'Unselected pi must not be synced');
    assert.equal(fs.existsSync(path.join(seeded.opencode, 'plugins', 'cloutchaser.mjs')), false, 'Unselected opencode must not be synced');
    assert.equal(fs.existsSync(path.join(seeded.cursor, 'plugins', 'cloutchaser')), false, 'Unselected cursor must not be synced');
    assert.equal(fs.existsSync(path.join(seeded.cursor, 'hooks.json')), false, 'Unselected cursor hooks.json must not be created');

    // Drop-in registry descriptor strips installerTargets while repo crew-persona.json retains it
    const dropInPath = path.join(sb.crewDir, 'registry', 'personas', 'cloutchaser.json');
    assert.equal(fs.existsSync(dropInPath), true, 'Drop-in persona descriptor must be written');
    const dropIn = JSON.parse(fs.readFileSync(dropInPath, 'utf8'));
    assert.equal(
      Object.prototype.hasOwnProperty.call(dropIn, 'installerTargets'),
      false,
      'installerTargets must be stripped from $CREW_CONFIG_DIR/registry/personas/cloutchaser.json'
    );

    const repoManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'crew-persona.json'), 'utf8'));
    assert.ok(repoManifest.installerTargets, 'Repo crew-persona.json must preserve installerTargets');
  });

  it('CLI --harnesses=cursor,pi --json targets ONLY cursor and pi with clean labels and zero unselected mutations', () => {
    const seeded = seedAllHarnessDirs(sb);

    const res = spawnSync(
      process.execPath,
      [INSTALLER_PATH, '--no-pull', '--harnesses=cursor,pi', '--json'],
      { cwd: ROOT, env: sb.env, encoding: 'utf8', shell: false }
    );
    assert.equal(res.status, 0, `Expected exit 0 on --harnesses=cursor,pi: ${res.stderr}`);
    const report = JSON.parse(res.stdout);
    assert.deepEqual(report.targetHarnesses, ['cursor', 'pi']);
    assert.deepEqual(
      report.results.map((r) => r.id).sort(),
      ['cursor', 'pi']
    );
    assert.equal(report.results.find((r) => r.id === 'cursor').harness, 'Cursor');
    assert.equal(report.results.find((r) => r.id === 'pi').harness, 'Pi / Oh My Pi');

    // Selected harnesses synced
    assert.equal(fs.existsSync(path.join(seeded.cursor, 'plugins', 'cloutchaser', 'AGENTS.md')), true);
    assert.equal(fs.existsSync(path.join(seeded.cursor, 'hooks.json')), true);
    assert.equal(fs.existsSync(path.join(seeded.pi, 'cloutchaser', 'AGENTS.md')), true);

    // Unselected harnesses untouched
    assert.equal(fs.existsSync(path.join(seeded.claude, 'settings.json')), false);
    assert.equal(fs.existsSync(path.join(seeded.codex, 'config.toml')), false);
    assert.equal(fs.existsSync(path.join(seeded.grok, 'config.toml')), false);
    assert.equal(fs.existsSync(path.join(seeded.opencode, 'plugins', 'cloutchaser.mjs')), false);
  });
});
