'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const installer = require('../scripts/install-all');
const cursorSync = require('../scripts/cursor-sync');
const codexConfig = require('../scripts/codex-config');
const { copyTreeSafe } = require('../lib/fs-safe');

const ROOT = path.resolve(__dirname, '..');
const INSTALLER_PATH = path.join(ROOT, 'scripts', 'install-all.js');

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloutchaser-hardening-'));
  const home = path.join(root, 'home');
  const xdgConfig = path.join(home, '.config');
  const crewDir = path.join(root, 'crew-config');
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(xdgConfig, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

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

  return { root, home, xdgConfig, crewDir, binDir, env };
}

function cleanupSandbox(sb) {
  if (sb && sb.root && fs.existsSync(sb.root)) {
    fs.rmSync(sb.root, { recursive: true, force: true });
  }
}

function makeFakeExecutable(binDir, name, exitCode = 0) {
  fs.mkdirSync(binDir, { recursive: true });
  const isWin = process.platform === 'win32';
  const filePath = path.join(binDir, isWin ? `${name}.cmd` : name);
  const body = isWin
    ? `@echo off\r\nexit /b ${exitCode}\r\n`
    : `#!/bin/sh\nexit ${exitCode}\n`;
  fs.writeFileSync(filePath, body, { encoding: 'utf8', mode: 0o755 });
  if (!isWin) {
    fs.chmodSync(filePath, 0o755);
  }
  return filePath;
}

describe('Installer Hardening Regression Suite (Classes 1, 2, 4, 5, 6, 7 & --mirror-skills)', () => {
  let sb;

  beforeEach(() => {
    sb = makeSandbox();
  });

  afterEach(() => {
    cleanupSandbox(sb);
  });

  // -------------------------------------------------------------------------
  // Class 1: Nested destination symlink escape, SYNC_ITEMS scope, bounded reads
  // -------------------------------------------------------------------------
  describe('Class 1 — Symlink Escape Protection, SYNC_ITEMS & Bounded O_NOFOLLOW Reads', () => {
    it('SYNC_ITEMS includes lib, engine, scripts/install-tools.js, and selective .crew/.github entries while excluding .crew/flashmob and .github/workflows', () => {
      assert.ok(installer.SYNC_ITEMS.includes('lib'), 'SYNC_ITEMS must include lib');
      assert.ok(installer.SYNC_ITEMS.includes('engine'), 'SYNC_ITEMS must include engine');
      assert.ok(installer.SYNC_ITEMS.includes('scripts/install-tools.js'), 'SYNC_ITEMS must include scripts/install-tools.js');
      assert.ok(installer.SYNC_ITEMS.includes('.crew/sparks.example.yaml'));
      assert.ok(installer.SYNC_ITEMS.includes('.github/copilot-instructions.md'));
      assert.ok(installer.SYNC_ITEMS.includes('.github/plugin'));
      assert.equal(installer.SYNC_ITEMS.includes('.crew'), false, 'SYNC_ITEMS must not sync entire .crew directory');
      assert.equal(installer.SYNC_ITEMS.includes('.github'), false, 'SYNC_ITEMS must not sync entire .github directory');
      assert.ok(cursorSync.CURSOR_SYNC_ITEMS.includes('lib'), 'CURSOR_SYNC_ITEMS must include lib');
      assert.ok(cursorSync.CURSOR_SYNC_ITEMS.includes('engine'), 'CURSOR_SYNC_ITEMS must include engine');
      assert.ok(cursorSync.CURSOR_SYNC_ITEMS.includes('scripts/install-tools.js'), 'CURSOR_SYNC_ITEMS must include scripts/install-tools.js');

      // Copy into staging target and verify lib/engine/install-tools are present and .github/workflows + .crew/flashmob are absent
      const dest = path.join(sb.root, 'staged-plugin');
      copyTreeSafe(ROOT, dest, installer.SYNC_ITEMS, 'test plugin');
      assert.equal(fs.existsSync(path.join(dest, 'lib', 'fs-safe.js')), true);
      assert.equal(fs.existsSync(path.join(dest, 'engine', 'social-guard.js')), true);
      assert.equal(fs.existsSync(path.join(dest, 'engine', 'connectors', 'social-connectors.json')), true);
      assert.equal(fs.existsSync(path.join(dest, 'scripts', 'install-tools.js')), true);
      assert.equal(fs.existsSync(path.join(dest, '.crew', 'sparks.example.yaml')), true);
      assert.equal(fs.existsSync(path.join(dest, '.github', 'copilot-instructions.md')), true);
      assert.equal(fs.existsSync(path.join(dest, '.github', 'plugin', 'plugin.json')), true);
      assert.equal(fs.existsSync(path.join(dest, '.crew', 'flashmob')), false);
      assert.equal(fs.existsSync(path.join(dest, '.github', 'workflows')), false);
    });

    it('blocks nested destination symlink escape in copyTreeSafe, syncClaudeCode, syncCursorHarness, and syncOpenCode without modifying external target', { skip: process.platform === 'win32' }, () => {
      const victimDir = path.join(sb.root, 'external-victim');
      fs.mkdirSync(victimDir, { recursive: true });
      const victimFile = path.join(victimDir, 'sentinel.txt');
      fs.writeFileSync(victimFile, 'DO-NOT-TOUCH\n', 'utf8');

      // 1. Direct copyTreeSafe nested symlink escape
      const destTree = path.join(sb.root, 'dest-tree');
      fs.mkdirSync(path.join(destTree, 'hooks'), { recursive: true });
      fs.symlinkSync(victimDir, path.join(destTree, 'hooks', 'escaped'));
      assert.throws(() => copyTreeSafe(ROOT, destTree, installer.SYNC_ITEMS, 'dest tree'), /symlink/i);
      assert.equal(fs.readFileSync(victimFile, 'utf8'), 'DO-NOT-TOUCH\n');

      // 2. syncClaudeCode nested symlink inside marketplace dir fails closed (recorded as harness error)
      const claudeMpHooks = path.join(sb.home, '.claude', 'plugins', 'marketplaces', 'cloutchaser', 'hooks');
      fs.mkdirSync(claudeMpHooks, { recursive: true });
      fs.symlinkSync(victimDir, path.join(claudeMpHooks, 'escape-link'));

      // 3. syncCursorHarness nested symlink inside plugin dir fails closed
      const cursorPlugHooks = path.join(sb.home, '.cursor', 'plugins', 'cloutchaser', 'hooks');
      fs.mkdirSync(cursorPlugHooks, { recursive: true });
      fs.symlinkSync(victimDir, path.join(cursorPlugHooks, 'escape-link'));

      // 4. syncOpenCode destination symlink fails closed
      const ocPluginsDir = path.join(sb.xdgConfig, 'opencode', 'plugins');
      fs.mkdirSync(ocPluginsDir, { recursive: true });
      fs.symlinkSync(victimFile, path.join(ocPluginsDir, 'cloutchaser.mjs'));

      const report = installer.syncAllHarnesses({
        dryRun: false,
        autoPull: false,
        harnesses: ['claude', 'cursor', 'opencode'],
        env: sb.env,
      });

      for (const id of ['claude', 'cursor', 'opencode']) {
        const res = report.results.find((r) => r.id === id);
        assert.equal(res.status, 'error', `Expected ${id} to fail closed on symlink escape`);
        assert.match(res.error, /symlink/i);
      }
      assert.equal(fs.readFileSync(victimFile, 'utf8'), 'DO-NOT-TOUCH\n');
    });

    it('rejects symlinked or oversized (>1 MiB) settings.json, config.toml, and hooks.json', () => {
      const oversize = ' '.repeat(1024 * 1024 + 64);

      // Oversized Claude settings.json
      const claudeRoot = path.join(sb.home, '.claude');
      fs.mkdirSync(claudeRoot, { recursive: true });
      fs.writeFileSync(path.join(claudeRoot, 'settings.json'), `{${oversize}}`, 'utf8');

      // Oversized Codex config.toml
      const codexRoot = path.join(sb.home, '.codex');
      fs.mkdirSync(codexRoot, { recursive: true });
      fs.writeFileSync(path.join(codexRoot, 'config.toml'), `# ${oversize}\n`, 'utf8');

      // Oversized Grok config.toml
      const grokRoot = path.join(sb.home, '.grok');
      fs.mkdirSync(grokRoot, { recursive: true });
      fs.writeFileSync(path.join(grokRoot, 'config.toml'), `# ${oversize}\n`, 'utf8');

      // Oversized Cursor hooks.json
      const cursorRoot = path.join(sb.home, '.cursor');
      fs.mkdirSync(cursorRoot, { recursive: true });
      fs.writeFileSync(path.join(cursorRoot, 'hooks.json'), `{${oversize}}`, 'utf8');

      const report = installer.syncAllHarnesses({
        dryRun: false,
        autoPull: false,
        harnesses: ['claude', 'codex', 'grok', 'cursor'],
        env: sb.env,
      });

      for (const id of ['claude', 'codex', 'grok', 'cursor']) {
        const res = report.results.find((r) => r.id === id);
        assert.equal(res.status, 'error', `Expected oversized config in ${id} to fail closed`);
        assert.match(res.error, /exceeds/i);
      }

      // Symlinked settings.json / config.toml / hooks.json on POSIX
      if (process.platform !== 'win32') {
        const externalTarget = path.join(sb.root, 'ext-target.txt');
        fs.writeFileSync(externalTarget, '{}\n', 'utf8');
        fs.unlinkSync(path.join(claudeRoot, 'settings.json'));
        fs.symlinkSync(externalTarget, path.join(claudeRoot, 'settings.json'));
        fs.unlinkSync(path.join(codexRoot, 'config.toml'));
        fs.symlinkSync(externalTarget, path.join(codexRoot, 'config.toml'));
        fs.unlinkSync(path.join(grokRoot, 'config.toml'));
        fs.symlinkSync(externalTarget, path.join(grokRoot, 'config.toml'));
        fs.unlinkSync(path.join(cursorRoot, 'hooks.json'));
        fs.symlinkSync(externalTarget, path.join(cursorRoot, 'hooks.json'));

        const symReport = installer.syncAllHarnesses({
          dryRun: false,
          autoPull: false,
          harnesses: ['claude', 'codex', 'grok', 'cursor'],
          env: sb.env,
        });
        for (const id of ['claude', 'codex', 'grok', 'cursor']) {
          const res = symReport.results.find((r) => r.id === id);
          assert.equal(res.status, 'error', `Expected symlinked config in ${id} to fail closed`);
          assert.match(res.error, /symlink/i);
        }
        assert.equal(fs.readFileSync(externalTarget, 'utf8'), '{}\n');
      }
    });
  });

  // -------------------------------------------------------------------------
  // Class 2: Strict state-machine TOML parser (Grok & Codex)
  // -------------------------------------------------------------------------
  describe('Class 2 — Strict State-Machine TOML Parsing (Grok & Codex)', () => {
    it('mergeGrokEnabledPluginsToml parses multiline arrays, spaced headers, comments, sibling IDs with _ . -, and deduplicates', () => {
      const toml = [
        'model = "grok-4"',
        '',
        '[ plugins ] # spaced table header',
        'enabled = [',
        '  "a",',
        '  "my_plugin.v2-beta", # sibling with underscore, dot, hyphen',
        '  "b",',
        '  "cloutchaser", # already present -> deduplicate',
        ']',
        '',
      ].join('\n');

      const merged = installer.mergeGrokEnabledPluginsToml(toml, 'cloutchaser');
      assert.ok(merged.includes('enabled = ["a", "my_plugin.v2-beta", "b", "cloutchaser"]'));
      assert.equal(merged.match(/cloutchaser/g).length, 1, 'pluginId must be deduplicated');
    });

    it('mergeGrokEnabledPluginsToml ignores [plugins] inside triple-quoted basic and literal strings', () => {
      const toml = [
        '[notes]',
        'basic_doc = """',
        '[plugins]',
        'enabled = ["fake-basic"]',
        '"""',
        "literal_doc = '''",
        '[plugins]',
        'enabled = ["fake-literal"]',
        "'''",
        '',
      ].join('\n');

      const merged = installer.mergeGrokEnabledPluginsToml(toml, 'cloutchaser');
      assert.ok(merged.includes('enabled = ["fake-basic"]'), 'multiline basic string must remain untouched');
      assert.ok(merged.includes('enabled = ["fake-literal"]'), 'multiline literal string must remain untouched');
      assert.ok(merged.endsWith('[plugins]\nenabled = ["cloutchaser"]\n'));
    });

    it('mergeGrokEnabledPluginsToml handles standalone dotted plugins.enabled and rejects conflicting dotted + [plugins]', () => {
      const dottedOnly = 'model = "grok-4"\nplugins.enabled = [\n  "alpha",\n  "beta"\n]\n';
      const merged = installer.mergeGrokEnabledPluginsToml(dottedOnly, 'cloutchaser');
      assert.ok(merged.includes('plugins.enabled = ["alpha", "beta", "cloutchaser"]'));
      assert.equal(merged.includes('[plugins]'), false);

      const conflicting = 'plugins.enabled = ["alpha"]\n\n[plugins]\nenabled = ["beta"]\n';
      assert.throws(() => installer.mergeGrokEnabledPluginsToml(conflicting, 'cloutchaser'), /Conflicting/i);
    });

    it('mergeGrokEnabledPluginsToml fails closed on unclosed [, unclosed quote, non-array enabled, and missing commas without writing config.toml', () => {
      const badInputs = [
        '[plugins]\nenabled = [\n  "a",\n  "b"\n',
        '[plugins]\nenabled = ["a", "b]\n',
        '[plugins]\nenabled = "foo"\n',
        '[plugins]\nenabled = true\n',
        '[plugins]\nenabled = ["a" "b"]\n',
        '[plugins]\nenabled = ["a", , "b"]\n',
        '[plugins]\nenabled = ["a", 42]\n',
        'plugins.enabled = "foo"\n',
      ];

      const grokRoot = path.join(sb.home, '.grok');
      fs.mkdirSync(grokRoot, { recursive: true });
      const cfgPath = path.join(grokRoot, 'config.toml');

      for (const bad of badInputs) {
        assert.throws(() => installer.mergeGrokEnabledPluginsToml(bad, 'cloutchaser'));

        fs.writeFileSync(cfgPath, bad, 'utf8');
        const report = installer.syncAllHarnesses({
          dryRun: false,
          autoPull: false,
          harnesses: ['grok'],
          env: sb.env,
        });
        const grokRes = report.results.find((r) => r.id === 'grok');
        assert.equal(grokRes.status, 'error', `Malformed Grok TOML must fail closed: ${JSON.stringify(bad)}`);
        assert.equal(fs.readFileSync(cfgPath, 'utf8'), bad, 'Malformed Grok config.toml must NEVER be overwritten');
      }
    });

    it('mergeCodexConfigToml ignores comments and multiline strings, updates spaced/single-quoted enabled = false -> true, and fails closed on invalid TOML', () => {
      const withDecoys = [
        '# [marketplaces.cloutchaser]',
        '# [plugins."cloutchaser@cloutchaser"]',
        '[notes]',
        'memo = """',
        '[marketplaces.cloutchaser]',
        '[plugins."cloutchaser@cloutchaser"]',
        'enabled = false',
        '"""',
        '',
      ].join('\n');

      const mergedDecoys = installer.mergeCodexConfigToml(withDecoys, 'cloutchaser');
      assert.ok(mergedDecoys.includes('memo = """\n[marketplaces.cloutchaser]'), 'multiline string untouched');
      assert.ok(mergedDecoys.includes('[marketplaces.cloutchaser]\nsource_type = "git"'));
      assert.ok(mergedDecoys.includes('[plugins."cloutchaser@cloutchaser"]\nenabled = true'));

      // Spaced & single-quoted header with enabled = false -> updated to true without duplicating
      const disabledSingleQuote = [
        "[ marketplaces . 'cloutchaser' ]",
        'source_type = "git"',
        'source = "https://github.com/openasocket/CloutChaser.git"',
        '',
        "[ plugins . 'cloutchaser@cloutchaser' ] # comment",
        'enabled = false # flip me',
        '',
      ].join('\n');

      const enabledMerged = installer.mergeCodexConfigToml(disabledSingleQuote, 'cloutchaser');
      assert.ok(enabledMerged.includes('enabled = true # flip me'));
      assert.equal(enabledMerged.includes('enabled = false'), false);
      assert.equal((enabledMerged.match(/marketplaces/g) || []).length, 1);

      // Header present without enabled key -> inserts enabled = true
      const missingEnabledKey = '[marketplaces.cloutchaser]\nsource_type = "git"\n\n[plugins."cloutchaser@cloutchaser"]\n';
      const inserted = installer.mergeCodexConfigToml(missingEnabledKey, 'cloutchaser');
      assert.ok(inserted.includes('[plugins."cloutchaser@cloutchaser"]\nenabled = true\n'));

      // Non-boolean enabled or unclosed string fails closed and never overwrites Codex config.toml
      const codexRoot = path.join(sb.home, '.codex');
      fs.mkdirSync(codexRoot, { recursive: true });
      const badCodex = '[plugins."cloutchaser@cloutchaser"]\nenabled = "yes"\n';
      fs.writeFileSync(path.join(codexRoot, 'config.toml'), badCodex, 'utf8');
      const report = installer.syncAllHarnesses({
        dryRun: false,
        autoPull: false,
        harnesses: ['codex'],
        env: sb.env,
      });
      assert.equal(report.results.find((r) => r.id === 'codex').status, 'error');
      assert.equal(fs.readFileSync(path.join(codexRoot, 'config.toml'), 'utf8'), badCodex);
    });

    it('mergeCodexConfigToml fails closed on inline tables, array-of-tables, subtables, and duplicate/conflicting dotted keys', () => {
      const codexConflicts = [
        'plugins."cloutchaser@cloutchaser" = { enabled = false }\n',
        '[plugins]\n"cloutchaser@cloutchaser" = { enabled = false }\n',
        'plugins = { "cloutchaser@cloutchaser" = { enabled = false } }\n',
        'marketplaces = { cloutchaser = { source_type = "git" } }\n',
        '[[marketplaces]]\nname = "other"\n',
        '[[marketplaces.cloutchaser]]\nsource_type = "git"\n',
        '[[plugins]]\nname = "other"\n',
        '[[plugins."cloutchaser@cloutchaser"]]\nenabled = true\n',
        '[plugins."cloutchaser@cloutchaser".enabled]\nvalue = true\n',
        'plugins."cloutchaser@cloutchaser".enabled = false\nplugins."cloutchaser@cloutchaser".enabled = true\n',
        'plugins."cloutchaser@cloutchaser".enabled = false\n\n[plugins]\n"cloutchaser@cloutchaser".enabled = false\n',
        '[plugins]\n"cloutchaser@cloutchaser".enabled = false\n"cloutchaser@cloutchaser".enabled = true\n',
      ];

      for (const bad of codexConflicts) {
        assert.throws(
          () => installer.mergeCodexConfigToml(bad, 'cloutchaser'),
          /Conflicting/i,
          `Expected Codex mergeCodexConfigToml to fail closed on: ${JSON.stringify(bad)}`
        );
      }

      // Single valid dotted key (root or nested under [plugins]) still flips enabled = false -> true cleanly
      const rootDotted = 'plugins."cloutchaser@cloutchaser".enabled = false\n\n[marketplaces.cloutchaser]\nsource_type = "git"\n';
      const rootMerged = installer.mergeCodexConfigToml(rootDotted, 'cloutchaser');
      assert.ok(rootMerged.includes('plugins."cloutchaser@cloutchaser".enabled = true'));
      assert.equal(rootMerged.includes('[plugins."cloutchaser@cloutchaser"]'), false);

      const nestedDotted = '[marketplaces.cloutchaser]\nsource_type = "git"\n\n[plugins]\n"cloutchaser@cloutchaser".enabled = false\n';
      const nestedMerged = installer.mergeCodexConfigToml(nestedDotted, 'cloutchaser');
      assert.ok(nestedMerged.includes('"cloutchaser@cloutchaser".enabled = true'));
      assert.equal(nestedMerged.includes('[plugins."cloutchaser@cloutchaser"]'), false);
    });

    it('mergeGrokEnabledPluginsToml fails closed on [[plugins]] array-of-tables and [plugins.enabled] subtable without writing config.toml', () => {
      const grokConflicts = [
        '[[plugins]]\nname = "other"\n',
        '[plugins.enabled]\ncloutchaser = true\n',
        '[[plugins.enabled]]\nname = "cloutchaser"\n',
      ];

      const grokRoot = path.join(sb.home, '.grok');
      fs.mkdirSync(grokRoot, { recursive: true });
      const cfgPath = path.join(grokRoot, 'config.toml');

      for (const bad of grokConflicts) {
        assert.throws(
          () => installer.mergeGrokEnabledPluginsToml(bad, 'cloutchaser'),
          /Conflicting/i,
          `Expected Grok mergeGrokEnabledPluginsToml to fail closed on: ${JSON.stringify(bad)}`
        );

        fs.writeFileSync(cfgPath, bad, 'utf8');
        const report = installer.syncAllHarnesses({
          dryRun: false,
          autoPull: false,
          harnesses: ['grok'],
          env: sb.env,
        });
        assert.equal(report.results.find((r) => r.id === 'grok').status, 'error');
        assert.equal(fs.readFileSync(cfgPath, 'utf8'), bad, 'Conflicting Grok config.toml must not be overwritten');
      }
    });
  });

  // -------------------------------------------------------------------------
  // Class 4: Windows/POSIX quoting & shim resolution
  // -------------------------------------------------------------------------
  describe('Class 4 — Unsafe Quoting, SAFE_WIN_PATHEXT & Codex Shim Checks', () => {
    it('validateCursorHookPath rejects unsafe chars on POSIX and win32 while accepting valid paths', () => {
      assert.equal(cursorSync.validateCursorHookPath('/tmp/cursor/plugins/cloutchaser', 'linux'), '/tmp/cursor/plugins/cloutchaser');
      assert.equal(
        cursorSync.validateCursorHookPath('C:\\Users\\demo\\.cursor\\plugins\\cloutchaser', 'win32'),
        'C:\\Users\\demo\\.cursor\\plugins\\cloutchaser'
      );

      const alwaysBad = [
        '/tmp/has"quote',
        '/tmp/has\rcr',
        '/tmp/has\nlf',
        '/tmp/has\0nul',
        '/tmp/has%TEMP%',
        '/tmp/has$HOME',
        '/tmp/has`id`',
        '/tmp/trailing\\',
        'C:\\Users\\demo\\trailing\\',
        '',
      ];
      for (const bad of alwaysBad) {
        assert.throws(() => cursorSync.validateCursorHookPath(bad, 'linux'), `Expected POSIX reject: ${JSON.stringify(bad)}`);
        assert.throws(() => cursorSync.validateCursorHookPath(bad, 'win32'), `Expected win32 reject: ${JSON.stringify(bad)}`);
      }

      // Embedded backslash rejected on POSIX
      assert.throws(() => cursorSync.validateCursorHookPath('/tmp/foo\\bar', 'darwin'), /backslash/i);
      assert.throws(() => cursorSync.validateCursorHookPath('/tmp/foo\\bar', 'linux'), /backslash/i);

      // mergeCursorHooksJson fails closed on unsafe pluginDir
      assert.throws(() => cursorSync.mergeCursorHooksJson({}, 'cloutchaser', '/tmp/evil"$(id)'), /Invalid Cursor hook path/);
    });

    it('SAFE_WIN_PATHEXT strictly excludes .ps1 and only permits .exe, .cmd, .bat', () => {
      assert.equal(installer.SAFE_WIN_PATHEXT.has('.ps1'), false);
      assert.equal(installer.SAFE_WIN_PATHEXT.has('.vbs'), false);
      assert.equal(installer.SAFE_WIN_PATHEXT.has('.exe'), true);
      assert.equal(installer.SAFE_WIN_PATHEXT.has('.cmd'), true);
      assert.equal(installer.SAFE_WIN_PATHEXT.has('.bat'), true);
      assert.equal(installer.SAFE_WIN_PATHEXT.size, 3);
    });

    it('codex-config resolveCodexSpawnSpec rejects trailing dots/spaces, control chars, and symlinked/escaping entries', () => {
      assert.throws(() => codexConfig.resolveCodexSpawnSpec('/tmp/codex.cmd.'), /trailing/i);
      assert.throws(() => codexConfig.resolveCodexSpawnSpec('/tmp/codex.cmd '), /trailing/i);
      assert.throws(() => codexConfig.resolveCodexSpawnSpec('/tmp/codex\n.cmd'), /control/i);
      assert.throws(() => codexConfig.resolveCodexSpawnSpec('/tmp/codex\0.cmd'), /control/i);

      // Valid contained .cmd npm shim resolves to process.execPath + real entry
      const npmBin = path.join(sb.root, 'codex-npm-bin');
      const codexEntryDir = path.join(npmBin, 'node_modules', '@openai', 'codex', 'bin');
      fs.mkdirSync(codexEntryDir, { recursive: true });
      const codexJs = path.join(codexEntryDir, 'codex.js');
      fs.writeFileSync(codexJs, 'console.log("ok");\n', 'utf8');
      const cmdPath = path.join(npmBin, 'codex.cmd');
      fs.writeFileSync(cmdPath, '@echo off\r\n', 'utf8');

      const spec = codexConfig.resolveCodexSpawnSpec(cmdPath);
      assert.equal(spec.shim, true);
      assert.equal(spec.command, process.execPath);
      assert.equal(spec.entry, fs.realpathSync(codexJs));

      // Symlinked codex.js entry rejected fail-closed
      if (process.platform !== 'win32') {
        const outsideJs = path.join(sb.root, 'outside-codex.js');
        fs.writeFileSync(outsideJs, 'console.log("evil");\n', 'utf8');
        fs.unlinkSync(codexJs);
        fs.symlinkSync(outsideJs, codexJs);
        assert.throws(() => codexConfig.resolveCodexSpawnSpec(cmdPath), /symlink|regular/i);
      }
    });
  });

  // -------------------------------------------------------------------------
  // Class 5: Fresh-install activation & per-harness error isolation
  // -------------------------------------------------------------------------
  describe('Class 5 — Fresh-Install Activation, Plain-Object JSON & Per-Harness Isolation', () => {
    it('fresh-install activates all 9 harnesses when binaries exist on PATH and config dirs do not yet exist', () => {
      for (const binName of ['claude', 'codex', 'grok', 'agy', 'gemini', 'copilot', 'pi', 'opencode', 'cursor']) {
        // Exit code 1 simulates an offline/uninitialized CLI so we also verify CLI failure does NOT report 'CLI updated'
        makeFakeExecutable(sb.binDir, binName, 1);
      }
      const freshEnv = { ...sb.env, PATH: sb.binDir };

      // Confirm none of the harness roots exist yet
      assert.equal(fs.existsSync(path.join(sb.home, '.claude')), false);
      assert.equal(fs.existsSync(path.join(sb.home, '.codex')), false);
      assert.equal(fs.existsSync(path.join(sb.home, '.grok')), false);
      assert.equal(fs.existsSync(path.join(sb.home, '.gemini')), false);
      assert.equal(fs.existsSync(path.join(sb.home, '.copilot')), false);
      assert.equal(fs.existsSync(path.join(sb.home, '.pi')), false);
      assert.equal(fs.existsSync(path.join(sb.xdgConfig, 'opencode')), false);
      assert.equal(fs.existsSync(path.join(sb.home, '.cursor')), false);

      const report = installer.syncAllHarnesses({ dryRun: false, autoPull: false, env: freshEnv });
      assert.equal(report.results.length, 9);
      for (const r of report.results) {
        assert.equal(r.detected, true, `Expected ${r.id} detected via PATH binary`);
        assert.equal(r.status, 'synced', `Expected ${r.id} synced cleanly, got: ${r.action}`);
        assert.equal(r.action.includes('CLI updated'), false, `Failing CLI for ${r.id} must NOT report 'CLI updated'`);
      }

      // Claude Code fresh activation
      const claudeSettings = JSON.parse(fs.readFileSync(path.join(sb.home, '.claude', 'settings.json'), 'utf8'));
      assert.equal(claudeSettings.enabledPlugins['cloutchaser@cloutchaser'], true);
      assert.ok(claudeSettings.extraKnownMarketplaces.cloutchaser);
      assert.equal(fs.existsSync(path.join(sb.home, '.claude', 'plugins', 'known_marketplaces.json')), true);
      assert.equal(fs.existsSync(path.join(sb.home, '.claude', 'plugins', 'installed_plugins.json')), true);
      assert.equal(
        fs.existsSync(path.join(sb.home, '.claude', 'plugins', 'cache', 'cloutchaser', 'cloutchaser', report.version, 'lib', 'fs-safe.js')),
        true
      );

      // Codex fresh activation
      const codexToml = fs.readFileSync(path.join(sb.home, '.codex', 'config.toml'), 'utf8');
      assert.ok(codexToml.includes('[marketplaces.cloutchaser]'));
      assert.ok(codexToml.includes('[plugins."cloutchaser@cloutchaser"]\nenabled = true'));

      // Grok fresh activation
      const grokToml = fs.readFileSync(path.join(sb.home, '.grok', 'config.toml'), 'utf8');
      assert.ok(grokToml.includes('enabled = ["cloutchaser"]'));
      assert.equal(fs.existsSync(path.join(sb.home, '.grok', 'installed-plugins', 'registry.json')), true);

      // Antigravity, Gemini, Copilot, Pi, OpenCode, Cursor fresh activation
      assert.equal(fs.existsSync(path.join(sb.home, '.gemini', 'config', 'plugins', 'cloutchaser', 'AGENTS.md')), true);
      assert.equal(fs.existsSync(path.join(sb.home, '.gemini', 'GEMINI.md')), true);
      assert.equal(fs.existsSync(path.join(sb.home, '.gemini', 'extensions', 'cloutchaser', 'AGENTS.md')), true);
      assert.equal(fs.existsSync(path.join(sb.home, '.copilot', 'plugins', 'cloutchaser', 'AGENTS.md')), true);
      assert.equal(fs.existsSync(path.join(sb.home, '.pi', 'agent', 'extensions', 'cloutchaser', 'pi-extension', 'index.js')), true);
      assert.equal(fs.existsSync(path.join(sb.xdgConfig, 'opencode', 'plugins', 'cloutchaser.mjs')), true);
      assert.equal(fs.existsSync(path.join(sb.home, '.cursor', 'plugins', 'cloutchaser', 'lib', 'fs-safe.js')), true);
      assert.equal(fs.existsSync(path.join(sb.home, '.cursor', 'hooks.json')), true);
    });

    it('rejects non-object/corrupt JSON fail-closed without clobbering AND isolates errors so sibling harnesses, registry, and tooling still complete', () => {
      const payloads = ['[]', 'null', '"str"', '{broken-json'];
      for (const payload of payloads) {
        const localSb = makeSandbox();
        try {
          fs.mkdirSync(path.join(localSb.home, '.claude'), { recursive: true });
          fs.mkdirSync(path.join(localSb.home, '.cursor'), { recursive: true });
          fs.mkdirSync(path.join(localSb.home, '.codex'), { recursive: true });
          fs.mkdirSync(path.join(localSb.home, '.grok'), { recursive: true });

          const claudeSettingsPath = path.join(localSb.home, '.claude', 'settings.json');
          const cursorHooksPath = path.join(localSb.home, '.cursor', 'hooks.json');
          fs.writeFileSync(claudeSettingsPath, payload, 'utf8');
          fs.writeFileSync(cursorHooksPath, payload, 'utf8');

          const report = installer.syncAllHarnesses({
            dryRun: false,
            autoPull: false,
            env: localSb.env,
          });

          const claudeRes = report.results.find((r) => r.id === 'claude');
          const cursorRes = report.results.find((r) => r.id === 'cursor');
          const codexRes = report.results.find((r) => r.id === 'codex');
          const grokRes = report.results.find((r) => r.id === 'grok');

          // Corrupt harnesses failed closed without clobbering user files
          assert.equal(claudeRes.status, 'error', `Claude must fail closed on ${payload}`);
          assert.equal(cursorRes.status, 'error', `Cursor must fail closed on ${payload}`);
          assert.equal(fs.readFileSync(claudeSettingsPath, 'utf8'), payload, 'Corrupt Claude settings.json must not be clobbered');
          assert.equal(fs.readFileSync(cursorHooksPath, 'utf8'), payload, 'Corrupt Cursor hooks.json must not be clobbered');

          // Remaining harnesses, Crew registry, and persisted tooling config STILL succeeded!
          assert.equal(codexRes.status, 'synced', 'Codex must still sync despite Claude/Cursor errors');
          assert.equal(grokRes.status, 'synced', 'Grok must still sync despite Claude/Cursor errors');
          assert.equal(report.registry.registered, true, 'Crew registry must still register despite harness error');
          assert.equal(report.toolingConfig.persisted, true, 'Persisted tooling config must still write despite harness error');
        } finally {
          cleanupSandbox(localSb);
        }
      }
    });
  });

  // -------------------------------------------------------------------------
  // Class 6: Atomic writes, .tmp cleanup & zero Math.random
  // -------------------------------------------------------------------------
  describe('Class 6 — Atomic Writes, .tmp Cleanup & Zero Math.random', () => {
    it('scripts/install-all.js and scripts/cursor-sync.js have zero Math.random and zero raw write/append/copy calls', () => {
      for (const rel of ['scripts/install-all.js', 'scripts/cursor-sync.js']) {
        const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        assert.equal(src.includes('Math.random'), false, `${rel} must not use Math.random`);
        assert.equal(src.includes('fs.writeFileSync'), false, `${rel} must use writeAtomicNoFollow instead of fs.writeFileSync`);
        assert.equal(src.includes('fs.appendFileSync'), false, `${rel} must use appendFileNoFollow instead of fs.appendFileSync`);
        assert.equal(src.includes('fs.copyFileSync'), false, `${rel} must use bounded read + writeAtomicNoFollow instead of fs.copyFileSync`);
        assert.equal(src.includes('fs.cpSync'), false, `${rel} must use copyTreeSafe instead of fs.cpSync`);
      }
    });

    it('leaves zero leftover .tmp or staging directories across synced harnesses', () => {
      for (const dir of ['.claude', '.codex', '.grok', '.cursor']) {
        fs.mkdirSync(path.join(sb.home, dir), { recursive: true });
      }
      installer.syncAllHarnesses({ dryRun: false, autoPull: false, env: sb.env });

      const walk = (dir) => {
        const leftover = [];
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, ent.name);
          if (ent.name.endsWith('.tmp') || ent.name.startsWith('.cloutchaser-stage-') || ent.name.startsWith('.cloutchaser-backup-')) {
            leftover.push(full);
          }
          if (ent.isDirectory()) leftover.push(...walk(full));
        }
        return leftover;
      };
      assert.deepEqual(walk(sb.home), []);
      assert.deepEqual(walk(sb.crewDir), []);
    });
  });

  // -------------------------------------------------------------------------
  // Class 7: autoPull guard & default-off + findBinaryOnPath POSIX X_OK
  // -------------------------------------------------------------------------
  describe('Class 7 — autoPull Guard & Default-Off + POSIX X_OK Binary Detection', () => {
    it('defaults autoPull to OFF in CLI and API and supports --pull / --no-pull', () => {
      const defaults = installer.parseCliArgs([]);
      assert.equal(defaults.pull, false);
      assert.equal(defaults.noPull, false);
      assert.equal(defaults.mirrorSkills, false);

      assert.equal(installer.parseCliArgs(['--pull']).pull, true);
      assert.equal(installer.parseCliArgs(['--pull', '--no-pull']).pull, false);
      assert.equal(installer.parseCliArgs(['--no-pull', '--pull']).pull, true);
      assert.equal(installer.parseCliArgs(['--mirror-skills']).mirrorSkills, true);

      const report = installer.syncAllHarnesses({ env: sb.env });
      assert.equal(report.pullStatus.attempted, false);
      assert.equal(report.pullStatus.status, 'disabled');
    });

    it('maybeAutoPullRepo skips non-main branch, missing origin, dirty tree, and reports non-zero pull exit code', () => {
      const fakeRepo = path.join(sb.root, 'fake-repo');
      fs.mkdirSync(path.join(fakeRepo, '.git'), { recursive: true });

      // 1. Non-main branch
      const nonMain = installer.maybeAutoPullRepo(fakeRepo, {
        gitBin: '/usr/bin/git',
        env: sb.env,
        runCli: (_bin, args) => {
          if (args.includes('rev-parse')) return { ok: true, status: 0, stdout: 'feature/x', stderr: '' };
          throw new Error(`Unexpected git call on non-main branch: ${args.join(' ')}`);
        },
      });
      assert.equal(nonMain.attempted, false);
      assert.equal(nonMain.status, 'skipped');
      assert.match(nonMain.reason, /feature\/x/);

      // 2. Missing origin remote
      const noOrigin = installer.maybeAutoPullRepo(fakeRepo, {
        gitBin: '/usr/bin/git',
        env: sb.env,
        runCli: (_bin, args) => {
          if (args.includes('rev-parse')) return { ok: true, status: 0, stdout: 'main', stderr: '' };
          if (args.includes('get-url')) return { ok: false, status: 2, stdout: '', stderr: 'No such remote' };
          throw new Error(`Unexpected git call without origin: ${args.join(' ')}`);
        },
      });
      assert.equal(noOrigin.attempted, false);
      assert.equal(noOrigin.status, 'skipped');
      assert.match(noOrigin.reason, /origin/i);

      // 3. Dirty working tree
      const dirty = installer.maybeAutoPullRepo(fakeRepo, {
        gitBin: '/usr/bin/git',
        env: sb.env,
        runCli: (_bin, args) => {
          if (args.includes('rev-parse')) return { ok: true, status: 0, stdout: 'main', stderr: '' };
          if (args.includes('get-url')) return { ok: true, status: 0, stdout: 'https://example.com/repo.git', stderr: '' };
          if (args.includes('status')) return { ok: true, status: 0, stdout: ' M README.md', stderr: '' };
          throw new Error(`Unexpected git pull on dirty tree: ${args.join(' ')}`);
        },
      });
      assert.equal(dirty.attempted, false);
      assert.equal(dirty.status, 'skipped');
      assert.match(dirty.reason, /dirty/i);

      // 4. Non-zero pull exit code reported cleanly without throwing
      const failedPull = installer.maybeAutoPullRepo(fakeRepo, {
        gitBin: '/usr/bin/git',
        env: sb.env,
        runCli: (_bin, args) => {
          if (args.includes('rev-parse')) return { ok: true, status: 0, stdout: 'main', stderr: '' };
          if (args.includes('get-url')) return { ok: true, status: 0, stdout: 'https://example.com/repo.git', stderr: '' };
          if (args.includes('status')) return { ok: true, status: 0, stdout: '', stderr: '' };
          if (args.includes('pull')) return { ok: false, status: 128, stdout: '', stderr: 'fatal: not possible to fast-forward' };
          throw new Error(`Unexpected git call: ${args.join(' ')}`);
        },
      });
      assert.equal(failedPull.attempted, true);
      assert.equal(failedPull.ok, false);
      assert.equal(failedPull.status, 'failed');
      assert.equal(failedPull.exitCode, 128);
    });

    it('findBinaryOnPath and findCursorBinary skip non-executable 0644 files on POSIX and find real 0755 executable later in PATH', { skip: process.platform === 'win32' }, () => {
      const firstDir = path.join(sb.root, 'path-first');
      const secondDir = path.join(sb.root, 'path-second');
      fs.mkdirSync(firstDir, { recursive: true });
      fs.mkdirSync(secondDir, { recursive: true });

      // Non-executable 0644 decoys in firstDir
      const decoyClaude = path.join(firstDir, 'claude');
      const decoyCursor = path.join(firstDir, 'cursor');
      fs.writeFileSync(decoyClaude, '#!/bin/sh\necho nope\n', { mode: 0o644 });
      fs.chmodSync(decoyClaude, 0o644);
      fs.writeFileSync(decoyCursor, '#!/bin/sh\necho nope\n', { mode: 0o644 });
      fs.chmodSync(decoyCursor, 0o644);

      // Real 0755 executables in secondDir
      const realClaude = makeFakeExecutable(secondDir, 'claude', 0);
      const realCursor = makeFakeExecutable(secondDir, 'cursor', 0);

      const pathEnv = { ...sb.env, PATH: `${firstDir}:${secondDir}` };
      assert.equal(installer.findBinaryOnPath('claude', pathEnv), realClaude);
      assert.equal(cursorSync.findCursorBinary(pathEnv), realCursor);

      // Explicit empty PATH returns null for both (no fallback to hardcoded system dirs)
      assert.equal(installer.findBinaryOnPath('claude', { ...sb.env, PATH: '' }), null);
      assert.equal(cursorSync.findCursorBinary({ ...sb.env, PATH: '' }), null);
    });
  });

  // -------------------------------------------------------------------------
  // --mirror-skills default pruning vs explicit opt-in mirroring
  // -------------------------------------------------------------------------
  describe('--mirror-skills Default Standalone-Skill Pruning vs Opt-In Mirroring', () => {
    it('prunes duplicate standalone cloutchaser skills by default across Claude, Codex, Grok, and Cursor while preserving user skills, and mirrors when --mirror-skills is passed', () => {
      const roots = [
        path.join(sb.home, '.claude'),
        path.join(sb.home, '.codex'),
        path.join(sb.home, '.grok'),
        path.join(sb.home, '.cursor'),
      ];

      for (const r of roots) {
        fs.mkdirSync(path.join(r, 'skills', 'cloutchaser'), { recursive: true });
        fs.writeFileSync(path.join(r, 'skills', 'cloutchaser', 'SKILL.md'), '# dup\n', 'utf8');
        fs.mkdirSync(path.join(r, 'skills', 'my-custom-skill'), { recursive: true });
        fs.writeFileSync(path.join(r, 'skills', 'my-custom-skill', 'SKILL.md'), '# keep me\n', 'utf8');
      }

      // 1. Default run (mirrorSkills: false) prunes duplicate cloutchaser skill dirs and keeps user skills
      const prunedReport = installer.syncAllHarnesses({
        dryRun: false,
        autoPull: false,
        harnesses: ['claude', 'codex', 'grok', 'cursor'],
        env: sb.env,
      });
      assert.equal(prunedReport.mirrorSkills, false);
      for (const r of roots) {
        assert.equal(fs.existsSync(path.join(r, 'skills', 'cloutchaser')), false, `Expected duplicate skill pruned in ${r}`);
        assert.equal(fs.existsSync(path.join(r, 'skills', 'my-custom-skill', 'SKILL.md')), true, `User skill must be preserved in ${r}`);
      }

      // 2. CLI --mirror-skills mirrors skills/cloutchaser/SKILL.md across Claude, Codex, Grok, and Cursor
      const cliRes = spawnSync(
        process.execPath,
        [INSTALLER_PATH, '--harness=claude,codex,grok,cursor', '--mirror-skills', '--json'],
        { cwd: ROOT, env: sb.env, encoding: 'utf8', shell: false }
      );
      assert.equal(cliRes.status, 0, `CLI --mirror-skills failed: ${cliRes.stderr}`);
      const cliReport = JSON.parse(cliRes.stdout);
      assert.equal(cliReport.mirrorSkills, true);
      for (const r of roots) {
        assert.equal(fs.existsSync(path.join(r, 'skills', 'cloutchaser', 'SKILL.md')), true, `Expected mirrored skill in ${r}`);
      }
    });
  });
});
