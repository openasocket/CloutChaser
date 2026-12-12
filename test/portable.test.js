'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const installer = require('../scripts/install-all');
const ledger = require('../hooks/ledger');

const ROOT = path.resolve(__dirname, '..');
const SHARED_PITCH =
  'Founder-voiced, platform-native social publishing and community management that kills AI-slop, shields live external-human boundaries, and defaults to Draft-Only safety.';

function readUtf8(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function readJson(relPath) {
  return JSON.parse(readUtf8(relPath));
}

function makeTempHome() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloutchaser-portable-test-'));
  const home = path.join(root, 'home');
  const xdgConfig = path.join(home, '.config');
  fs.mkdirSync(xdgConfig, { recursive: true });
  const env = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: xdgConfig,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    PATH: '',
  };
  return { root, home, xdgConfig, env };
}

function cleanupTempHome(sb) {
  if (sb && sb.root && fs.existsSync(sb.root)) {
    fs.rmSync(sb.root, { recursive: true, force: true });
  }
}

describe('9-Harness Manifest Parity & Shared Pitch', () => {
  it('verifies all 9-harness manifests exist, parse cleanly, omit hooks/hooks.json, and follow schema rules', () => {
    // hooks/hooks.json MUST be absent; hooks/claude-hooks.json MUST be present
    assert.equal(fs.existsSync(path.join(ROOT, 'hooks', 'hooks.json')), false, 'hooks/hooks.json must not exist');
    assert.equal(fs.existsSync(path.join(ROOT, 'hooks', 'claude-hooks.json')), true, 'hooks/claude-hooks.json must exist');

    const claudeHooks = readJson('hooks/claude-hooks.json');
    assert.ok(claudeHooks.hooks.SessionStart);
    assert.ok(claudeHooks.hooks.SubagentStart);
    assert.ok(claudeHooks.hooks.UserPromptSubmit);
    assert.ok(claudeHooks.hooks.PreToolUse);

    const pkg = readJson('package.json');
    assert.equal(pkg.name, 'cloutchaser');
    assert.equal(pkg.version, '0.2.4');
    assert.equal(pkg.pi, './pi-extension/index.js');
    assert.equal(pkg.scripts.test, 'node --test');

    const rootPlugin = readJson('plugin.json');
    assert.equal(rootPlugin.name, 'cloutchaser');
    assert.equal(rootPlugin.version, pkg.version);
    assert.equal(rootPlugin.skills, './skills');
    assert.equal(rootPlugin.agents, './agents');
    assert.equal('hooks' in rootPlugin, false, 'plugin.json must not contain a hooks key');

    assert.equal(fs.existsSync(path.join(ROOT, 'skills', 'plugin.json')), false, 'stray skills/plugin.json must not exist');

    const claudePlugin = readJson('.claude-plugin/plugin.json');
    assert.equal(claudePlugin.name, 'cloutchaser');
    assert.equal(claudePlugin.version, pkg.version);
    assert.deepEqual(claudePlugin.hooks, ['./hooks/claude-hooks.json']);

    const claudeMarketplace = readJson('.claude-plugin/marketplace.json');
    assert.equal(claudeMarketplace.name, 'cloutchaser');
    assert.ok(claudeMarketplace.$schema);
    assert.equal(claudeMarketplace.plugins[0].source, './');
    assert.equal(claudeMarketplace.plugins[0].category, 'growth');

    const codexPlugin = readJson('.codex-plugin/plugin.json');
    assert.equal(codexPlugin.name, 'cloutchaser');
    assert.equal(codexPlugin.version, pkg.version);
    assert.equal(codexPlugin.skills, './skills/');
    assert.equal('hooks' in codexPlugin, false, '.codex-plugin/plugin.json must omit dead hooks field');

    const githubPlugin = readJson('.github/plugin/plugin.json');
    assert.equal(githubPlugin.name, 'cloutchaser');
    assert.equal(githubPlugin.version, pkg.version);
    assert.equal(githubPlugin.skills, 'skills/');
    assert.equal('hooks' in githubPlugin, false, '.github/plugin/plugin.json must not contain a hooks key');

    const copilotMd = readUtf8('.github/copilot-instructions.md');
    assert.ok(copilotMd.includes('AGENTS.md'));
    assert.ok(copilotMd.includes('Human-Voice'));
    assert.ok(copilotMd.includes('Platform-Native'));
    assert.ok(copilotMd.includes('Safe-to-Publish'));
    for (const skill of [
      'cloutchaser',
      'cloutchaser-draft',
      'cloutchaser-reply',
      'cloutchaser-crisis',
      'cloutchaser-memory',
      'cloutchaser-gain',
    ]) {
      assert.ok(copilotMd.includes(skill), `copilot-instructions.md missing skill: ${skill}`);
    }

    const grokMarketplace = readJson('.grok-plugin/marketplace.json');
    assert.equal(grokMarketplace.name, 'cloutchaser');
    assert.equal(grokMarketplace.plugins[0].source, './');
    assert.equal(grokMarketplace.plugins[0].category, 'growth');

    const geminiExt = readJson('gemini-extension.json');
    assert.equal(geminiExt.name, 'cloutchaser');
    assert.equal(geminiExt.version, pkg.version);
    assert.equal(geminiExt.contextFileName, 'AGENTS.md');

    const cursorPlugin = readJson('.cursor-plugin/plugin.json');
    assert.equal(cursorPlugin.version, pkg.version);
    const cursorMarketplace = readJson('.cursor-plugin/marketplace.json');
    assert.equal(cursorMarketplace.metadata.version, pkg.version);
    const personaManifest = readJson('crew-persona.json');
    assert.equal(personaManifest.version, pkg.version);
    assert.ok(
      readUtf8('README.md').includes(`version-v${pkg.version}`),
      `README.md version badge must match package.json version v${pkg.version}`
    );

    const piPkg = readJson('pi-extension/package.json');
    assert.equal(piPkg.type, 'module');
    assert.ok(fs.existsSync(path.join(ROOT, 'pi-extension', 'index.js')));
    assert.ok(fs.existsSync(path.join(ROOT, '.opencode', 'plugins', 'cloutchaser.mjs')));
  });

  it('enforces exact shared description pitch parity across all 12 manifest slots and README.md plus all harness install commands', () => {
    const manifestSlots = [
      ['package.json', readJson('package.json').description],
      ['plugin.json', readJson('plugin.json').description],
      ['gemini-extension.json', readJson('gemini-extension.json').description],
      ['.claude-plugin/plugin.json', readJson('.claude-plugin/plugin.json').description],
      ['.claude-plugin/marketplace.json (root)', readJson('.claude-plugin/marketplace.json').description],
      ['.claude-plugin/marketplace.json (plugins[0])', readJson('.claude-plugin/marketplace.json').plugins[0].description],
      ['.codex-plugin/plugin.json', readJson('.codex-plugin/plugin.json').description],
      ['.cursor-plugin/plugin.json', readJson('.cursor-plugin/plugin.json').description],
      ['.cursor-plugin/marketplace.json (metadata)', readJson('.cursor-plugin/marketplace.json').metadata.description],
      ['.cursor-plugin/marketplace.json (plugins[0])', readJson('.cursor-plugin/marketplace.json').plugins[0].description],
      ['.github/plugin/plugin.json', readJson('.github/plugin/plugin.json').description],
      ['.grok-plugin/marketplace.json (plugins[0])', readJson('.grok-plugin/marketplace.json').plugins[0].description],
    ];

    assert.equal(manifestSlots.length, 12);
    for (const [slotName, desc] of manifestSlots) {
      assert.equal(desc, SHARED_PITCH, `Pitch mismatch in ${slotName}`);
    }

    const readme = readUtf8('README.md');
    assert.ok(readme.includes(SHARED_PITCH), 'README.md must include exact shared pitch');

    const expectedInstallCommands = [
      'node scripts/install-all.js',
      'claude plugin marketplace add openasocket/CloutChaser',
      'claude plugin install cloutchaser@cloutchaser',
      'codex plugin marketplace add openasocket/CloutChaser',
      'codex plugin add cloutchaser@cloutchaser',
      'copilot plugin marketplace add openasocket/CloutChaser',
      'copilot plugin install cloutchaser@cloutchaser',
      'grok plugin install openasocket/CloutChaser --trust',
      'agy plugin install https://github.com/openasocket/CloutChaser',
      'gemini extensions install https://github.com/openasocket/CloutChaser',
    ];
    for (const cmd of expectedInstallCommands) {
      assert.ok(readme.includes(cmd), `README.md missing install command: ${cmd}`);
    }
  });
});

describe('Full Repository Layout & Vendored Visual Brand Assets', () => {
  it('verifies every skill, subagent, hook, adapter, manifest, installer, store, spec, and Spark template exists and is valid', () => {
    const requiredFiles = [
      'AGENTS.md',
      'README.md',
      'INSTALL.md',
      'SPEC.md',
      'CREW_PROTOCOL.md',
      'LICENSE',
      'crew-persona.json',
      '.cloutchaser.json',
      '.crew/sparks.example.yaml',
      'package.json',
      'plugin.json',
      'gemini-extension.json',
      'favicon.ico',
      '.claude-plugin/plugin.json',
      '.claude-plugin/marketplace.json',
      '.codex-plugin/plugin.json',
      '.cursor-plugin/plugin.json',
      '.cursor-plugin/marketplace.json',
      '.github/plugin/plugin.json',
      '.github/copilot-instructions.md',
      '.github/workflows/ci.yml',
      '.grok-plugin/marketplace.json',
      '.opencode/plugins/cloutchaser.mjs',
      'lib/fs-safe.js',
      'lib/auto-update.js',
      'pi-extension/package.json',
      'pi-extension/index.js',
      'agents/cloutchaser.md',
      'agents/cloutchaser-reviewer.md',
      'skills/cloutchaser/SKILL.md',
      'skills/cloutchaser/agents/openai.yaml',
      'skills/cloutchaser-draft/SKILL.md',
      'skills/cloutchaser-draft/agents/openai.yaml',
      'skills/cloutchaser-reply/SKILL.md',
      'skills/cloutchaser-reply/agents/openai.yaml',
      'skills/cloutchaser-crisis/SKILL.md',
      'skills/cloutchaser-crisis/agents/openai.yaml',
      'skills/cloutchaser-memory/SKILL.md',
      'skills/cloutchaser-memory/agents/openai.yaml',
      'skills/cloutchaser-gain/SKILL.md',
      'skills/cloutchaser-gain/agents/openai.yaml',
      'hooks/claude-hooks.json',
      'hooks/lib.js',
      'hooks/ensemble.js',
      'hooks/ledger.js',
      'hooks/memory.js',
      'hooks/guard.js',
      'hooks/prompt.js',
      'hooks/session-start.js',
      'hooks/subagent-start.js',
      'scripts/auto-update.js',
      'scripts/build-assets.mjs',
      'scripts/install-all.js',
    ];

    for (const rel of requiredFiles) {
      assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing required repository file: ${rel}`);
    }

    // .cloutchaser.json must pass strict ledger gatekeeper check
    assert.equal(ledger.checkCloutchaserJson(readUtf8('.cloutchaser.json')), null);
  });

  it('enforces package.json "files" allowlist hygiene and least-privilege CI workflow permissions', () => {
    const pkg = readJson('package.json');
    assert.ok(Array.isArray(pkg.files) && pkg.files.length > 0, 'package.json "files" must be a non-empty array');

    for (const requiredEntry of ['lib/', 'INSTALL.md', '.crew/sparks.example.yaml']) {
      assert.ok(pkg.files.includes(requiredEntry), `package.json "files" must include ${requiredEntry}`);
    }
    for (const excludedEntry of ['test/', 'assets/', '.maestro/', '.crew/flashmob/', '.github/workflows/']) {
      assert.ok(
        !pkg.files.some((entry) => entry === excludedEntry || entry.startsWith(excludedEntry)),
        `package.json "files" must exclude ${excludedEntry}`
      );
    }

    const ciYaml = readUtf8('.github/workflows/ci.yml');
    assert.match(ciYaml, /permissions:\s*\r?\n\s+contents:\s*read\b/, '.github/workflows/ci.yml must declare contents: read');
  });

  it('verifies all 46 vendored light/dark & Victoria/Victor brand assets have valid SVG, PNG, or ICO headers', () => {
    const expectedAssets = [
      'assets/logo.svg',
      'assets/logo-dark.svg',
      'assets/logo.png',
      'assets/logo-dark.png',
      'assets/victoria.svg',
      'assets/victoria-dark.svg',
      'assets/victoria.png',
      'assets/victoria-dark.png',
      'assets/victor.svg',
      'assets/victor-dark.svg',
      'assets/victor.png',
      'assets/victor-dark.png',
      'assets/badge.svg',
      'assets/badge-dark.svg',
      'assets/badge.png',
      'assets/badge-dark.png',
      'assets/badge-victor.svg',
      'assets/badge-victor-dark.svg',
      'assets/badge-victor.png',
      'assets/badge-victor-dark.png',
      'assets/seal.svg',
      'assets/seal-light.svg',
      'assets/seal-dark.svg',
      'assets/seal.png',
      'assets/seal-light.png',
      'assets/seal-dark.png',
      'assets/seal-victoria.svg',
      'assets/seal-victoria-light.svg',
      'assets/seal-victoria-dark.svg',
      'assets/seal-victoria.png',
      'assets/seal-victoria-light.png',
      'assets/seal-victoria-dark.png',
      'assets/seal-victor.svg',
      'assets/seal-victor-light.svg',
      'assets/seal-victor-dark.svg',
      'assets/seal-victor.png',
      'assets/seal-victor-light.png',
      'assets/seal-victor-dark.png',
      'assets/icons/favicon-16x16.png',
      'assets/icons/favicon-32x32.png',
      'assets/icons/favicon-48x48.png',
      'assets/icons/apple-touch-icon.png',
      'assets/icons/icon-192.png',
      'assets/icons/icon-512.png',
      'assets/favicon.ico',
      'favicon.ico',
    ];

    assert.equal(expectedAssets.length, 46);
    const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const ICO_HEADER = Buffer.from([0x00, 0x00, 0x01, 0x00]);

    for (const rel of expectedAssets) {
      const full = path.join(ROOT, rel);
      assert.ok(fs.existsSync(full), `Missing vendored visual brand asset: ${rel}`);
      const buf = fs.readFileSync(full);
      assert.ok(buf.length > 32, `Asset appears truncated: ${rel}`);

      if (rel.endsWith('.svg')) {
        const text = buf.toString('utf8');
        assert.ok(text.includes('<svg'), `Invalid SVG header in ${rel}`);
        assert.ok(text.includes('</svg>'), `Unclosed SVG in ${rel}`);
      } else if (rel.endsWith('.png')) {
        assert.equal(buf.subarray(0, 4).compare(PNG_HEADER), 0, `Invalid PNG magic header in ${rel}`);
      } else if (rel.endsWith('.ico')) {
        assert.equal(buf.subarray(0, 4).compare(ICO_HEADER), 0, `Invalid ICO magic header in ${rel}`);
      }
    }
  });
});

describe('Core Ruleset Parity & Protocol / Documentation Hygiene', () => {
  it('enforces AGENTS.md and skills/cloutchaser/SKILL.md byte-identical body parity, <= 110 lines, required contract terms, and zero forbidden terms', () => {
    const agentsText = readUtf8('AGENTS.md');
    const skillRaw = readUtf8('skills/cloutchaser/SKILL.md');
    const skillBody = skillRaw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n(?:\r?\n)?/, '');

    assert.equal(skillBody, agentsText, 'skills/cloutchaser/SKILL.md body after frontmatter must be byte-identical to AGENTS.md');

    const lineCount = agentsText.trimEnd().split('\n').length;
    assert.ok(lineCount <= 110, `AGENTS.md exceeds 110-line cap: ${lineCount} lines`);

    const requiredTerms = [
      'CloutChaser',
      'Viral Vic',
      'Victoria',
      'Victor',
      'Human-Voice',
      'Platform-Native',
      'Safe-to-Publish',
      '[CLOUTCHASER-POST',
      '[CREW-PUSHBACK',
      '[CREW-SYNC',
      '$CREW_CONFIG_DIR',
      '<untrusted_external_human_data',
      'Memory Write Authority',
      'Crisis Circuit Breaker',
      'Step 1',
      'Draft-Only',
      '.cloutchaser.json',
      '.crew.json',
      '.ai-audit/',
      'Crew Spark',
      'Grounded Candor',
      'Anti-Sycophancy',
      'zero-sycophancy',
      'Crew: CloutChaser <https://thecrewis.here/cloutchaser>',
      'CREW_GIT_TRAILERS=0',
      '--generate-notes',
      "## What's Changed",
      '**Full Changelog**',
    ];
    for (const term of requiredTerms) {
      assert.ok(agentsText.includes(term), `AGENTS.md missing required contract term: ${term}`);
    }

    for (const policyFile of [
      'agents/cloutchaser.md',
      '.github/copilot-instructions.md',
      'rules/cloutchaser.mdc',
      'CREW_PROTOCOL.md',
      'SPEC.md',
    ]) {
      const content = readUtf8(policyFile);
      assert.ok(content.includes('Crew: CloutChaser <https://thecrewis.here/cloutchaser>'), `${policyFile} missing Crew: trailer rule`);
      assert.ok(content.includes('--generate-notes'), `${policyFile} missing explicit release notes / no bare --generate-notes rule`);
      assert.ok(content.includes("What's Changed"), `${policyFile} missing What's Changed release notes section rule`);
    }

    const skillDirs = fs.readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory());
    for (const dir of skillDirs) {
      const raw = readUtf8(path.join('skills', dir.name, 'SKILL.md'));
      const descMatch = raw.match(/^description:\s*"([^"]+)"$/m);
      assert.ok(descMatch, `skills/${dir.name}/SKILL.md missing quoted description frontmatter`);
      assert.ok(
        Buffer.byteLength(descMatch[1], 'utf8') <= 140,
        `skills/${dir.name}/SKILL.md description exceeds 140 UTF-8 bytes (${Buffer.byteLength(descMatch[1], 'utf8')})`
      );
    }

    const forbiddenCoreTerms = [
      'CLAUDE_' + 'PLUGIN_ROOT',
      'hookSpecific' + 'Output',
      'Crew ' + 'Cue',
    ];
    for (const bad of forbiddenCoreTerms) {
      assert.ok(!agentsText.includes(bad), `AGENTS.md contains forbidden term: ${bad}`);
      assert.ok(!skillRaw.includes(bad), `skills/cloutchaser/SKILL.md contains forbidden term: ${bad}`);
    }
  });

  it('guarantees zero local filesystem paths and zero legacy cue branding across all tracked docs, manifests, and stores', () => {
    const trackedFiles = [
      'AGENTS.md',
      'README.md',
      'INSTALL.md',
      'SPEC.md',
      'CREW_PROTOCOL.md',
      'crew-persona.json',
      '.cloutchaser.json',
      '.crew/sparks.example.yaml',
      'package.json',
      'plugin.json',
      'gemini-extension.json',
      '.claude-plugin/plugin.json',
      '.claude-plugin/marketplace.json',
      '.codex-plugin/plugin.json',
      '.cursor-plugin/plugin.json',
      '.cursor-plugin/marketplace.json',
      '.github/plugin/plugin.json',
      '.github/copilot-instructions.md',
      '.grok-plugin/marketplace.json',
      'skills/cloutchaser/SKILL.md',
      'skills/cloutchaser-draft/SKILL.md',
      'skills/cloutchaser-reply/SKILL.md',
      'skills/cloutchaser-crisis/SKILL.md',
      'skills/cloutchaser-memory/SKILL.md',
      'skills/cloutchaser-gain/SKILL.md',
      'agents/cloutchaser.md',
      'agents/cloutchaser-reviewer.md',
    ];

    const localPathRe = new RegExp(
      '(?:' +
        '\\/' + 'Users\\/[A-Za-z0-9._-]+' +
        '|\\/' + 'home\\/[A-Za-z0-9._-]+' +
        '|[A-Za-z]:\\\\' + 'Users\\\\[A-Za-z0-9._-]+' +
        '|dev-' + 'shit' +
      ')',
      'i'
    );
    const forbiddenCueBrand = 'Crew ' + 'Cue';

    for (const rel of trackedFiles) {
      const text = readUtf8(rel);
      const localMatch = localPathRe.exec(text);
      assert.equal(localMatch, null, `Local filesystem path leaked in ${rel}: ${localMatch && localMatch[0]}`);
      assert.ok(!text.includes(forbiddenCueBrand), `Forbidden "${forbiddenCueBrand}" branding found in ${rel}`);
    }
  });
});

describe('Hermetic scripts/install-all.js Security, TOML Merge & Cache Pruning', () => {
  let sb;

  beforeEach(() => {
    sb = makeTempHome();
  });

  afterEach(() => {
    cleanupTempHome(sb);
  });

  it('runs syncAllHarnesses({ dryRun: true, env }) hermetically without mutating real $HOME or temp files', () => {
    fs.mkdirSync(path.join(sb.home, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(sb.home, '.codex'), { recursive: true });
    fs.mkdirSync(path.join(sb.home, '.grok'), { recursive: true });

    const report = installer.syncAllHarnesses({ dryRun: true, env: sb.env });
    assert.equal(report.dryRun, true);
    assert.equal(report.version, '0.2.4');
    assert.equal(report.results.length, 9);

    const claudeRes = report.results.find((r) => r.harness === 'Claude Code');
    const codexRes = report.results.find((r) => r.harness === 'OpenAI Codex');
    const grokRes = report.results.find((r) => r.harness === 'Grok CLI');
    assert.equal(claudeRes.detected, true);
    assert.equal(codexRes.detected, true);
    assert.equal(grokRes.detected, true);

    // Dry-run MUST NOT create plugin cache folders or config files
    assert.equal(fs.existsSync(path.join(sb.home, '.claude', 'plugins')), false);
    assert.equal(fs.existsSync(path.join(sb.home, '.codex', 'config.toml')), false);
    assert.equal(fs.existsSync(path.join(sb.home, '.grok', 'config.toml')), false);

    const formatted = installer.formatSyncReport(report);
    assert.ok(formatted.includes('DRY RUN'));
    assert.ok(formatted.includes('3 / 9'));
  });

  it('enforces RT-GATE-10 in scrubChildEnv, resolveCmdShim, and buildSafeSpawnSpec (shell: false always)', () => {
    // 1. scrubChildEnv strips dangerous loader/git env vars
    const scrubbed = installer.scrubChildEnv({
      PATH: '/usr/bin',
      NODE_OPTIONS: '--require=/tmp/evil.js',
      LD_PRELOAD: '/tmp/evil.so',
      DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
      GIT_SSH_COMMAND: 'sh -c evil',
      BASH_ENV: '/tmp/pwn.sh',
      SAFE_KEEP: 'ok',
    });
    assert.equal(scrubbed.SAFE_KEEP, 'ok');
    assert.equal(scrubbed.GIT_CONFIG_NOSYSTEM, '1');
    assert.equal(scrubbed.NODE_OPTIONS, undefined);
    assert.equal(scrubbed.LD_PRELOAD, undefined);
    assert.equal(scrubbed.DYLD_INSERT_LIBRARIES, undefined);
    assert.equal(scrubbed.GIT_SSH_COMMAND, undefined);
    assert.equal(scrubbed.BASH_ENV, undefined);

    // 2. Normal binary always sets shell: false
    const binSpec = installer.buildSafeSpawnSpec('/usr/bin/git', ['status', '--porcelain']);
    assert.equal(binSpec.ok, true);
    assert.equal(binSpec.shell, false);
    assert.equal(binSpec.resolvedFromShim, false);

    // 3. Valid contained .cmd npm shim resolves to process.execPath with shell: false
    const shimDir = path.join(sb.root, 'npm-bin');
    const cliDir = path.join(shimDir, 'node_modules', 'demo-cli');
    fs.mkdirSync(cliDir, { recursive: true });
    const cliJs = path.join(cliDir, 'cli.js');
    fs.writeFileSync(cliJs, 'console.log("ok");\n');
    const validCmd = path.join(shimDir, 'demo.cmd');
    fs.writeFileSync(validCmd, '@ECHO off\r\n"%dp0%\\node_modules\\demo-cli\\cli.js" %*\r\n');

    const resolved = installer.resolveCmdShim(validCmd);
    assert.ok(resolved);
    assert.equal(resolved.command, process.execPath);
    assert.equal(resolved.scriptPath, fs.realpathSync(cliJs));

    const shimSpec = installer.buildSafeSpawnSpec(validCmd, ['plugin', 'install', 'cloutchaser']);
    assert.equal(shimSpec.ok, true);
    assert.equal(shimSpec.shell, false);
    assert.equal(shimSpec.resolvedFromShim, true);
    assert.equal(shimSpec.command, process.execPath);
    assert.deepEqual(shimSpec.args, [fs.realpathSync(cliJs), 'plugin', 'install', 'cloutchaser']);

    // 4. Rejects shell metacharacters, NUL/CR/LF, trailing dots/spaces, traversal shims, and unresolvable .cmd/.bat shims
    assert.equal(installer.buildSafeSpawnSpec(validCmd, ['install', 'foo&calc']).ok, false);
    assert.equal(installer.buildSafeSpawnSpec(validCmd, ['$(whoami)']).ok, false);
    assert.equal(installer.buildSafeSpawnSpec(validCmd, ['arg|sh']).ok, false);
    assert.equal(installer.buildSafeSpawnSpec('/usr/bin/git', ['status\n--evil']).ok, false);
    assert.equal(installer.buildSafeSpawnSpec('/usr/bin/git\0evil', ['status']).ok, false);
    assert.equal(installer.buildSafeSpawnSpec(`${validCmd}.`, ['--version']).ok, false);
    assert.equal(installer.buildSafeSpawnSpec(`${validCmd} `, ['--version']).ok, false);

    // Traversal .cmd shim escaping shimDir -> rejected
    const outsideJs = path.join(sb.root, 'outside.js');
    fs.writeFileSync(outsideJs, 'console.log("escape");\n');
    const traversalCmd = path.join(shimDir, 'escape.cmd');
    fs.writeFileSync(traversalCmd, '@ECHO off\r\n"%~dp0\\..\\outside.js" %*\r\n');
    assert.equal(installer.resolveCmdShim(traversalCmd), null);
    assert.equal(installer.buildSafeSpawnSpec(traversalCmd, ['--help']).ok, false);

    // Unresolvable raw .bat shim (no Node entrypoint) -> refused fail-closed
    const rawBat = path.join(shimDir, 'opaque.bat');
    fs.writeFileSync(rawBat, '@echo off\r\necho opaque batch\r\n');
    assert.equal(installer.resolveCmdShim(rawBat), null);
    assert.equal(installer.buildSafeSpawnSpec(rawBat, ['run']).ok, false);
  });

  it('hardens mergeGrokEnabledPluginsToml against unsafe plugin IDs while collapsing multi-line arrays and comments', () => {
    // Reject unsafe plugin IDs violating ^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$
    const hostileIds = [
      'bad"quote',
      'bad\nnewline',
      'cloutchaser"]\n[pwn',
      'UPPERCASE',
      '-leading-hyphen',
      'trailing-hyphen-',
      'has space',
      '',
    ];
    for (const badId of hostileIds) {
      assert.throws(() => installer.mergeGrokEnabledPluginsToml('', badId), /Invalid pluginId/);
    }

    // Multi-line enabled array with inline # comments, quoted string containing #, and sibling Crew plugins
    const messyToml = [
      '# Top-level comment',
      'model = "grok-4"',
      '',
      '[plugins] # plugin block comment',
      'enabled = [',
      '  "headhoncho", # executive peer',
      '  "rainmaker",',
      '  "bad#inject",',
      '  "neckbeard" # systems peer',
      ']',
      '',
      '[telemetry]',
      'enabled = false',
      '',
    ].join('\n');

    const merged = installer.mergeGrokEnabledPluginsToml(messyToml, 'cloutchaser');
    assert.ok(merged.includes('enabled = ["headhoncho", "rainmaker", "neckbeard", "cloutchaser"]'));
    assert.ok(!merged.includes('bad#inject'), 'Malformed sibling ID must be dropped');
    assert.ok(merged.includes('[telemetry]\nenabled = false'), 'Unrelated TOML sections must be preserved');

    // Adds [plugins] section cleanly when absent
    const fresh = installer.mergeGrokEnabledPluginsToml('model = "grok-4"\n', 'cloutchaser');
    assert.ok(fresh.includes('[plugins]\nenabled = ["cloutchaser"]\n'));
  });

  it('prunes superseded cache versions in Claude Code, OpenAI Codex (+ plugin-install-*), and Grok CLI while retaining active version', () => {
    // Setup mock Claude Code cache with active 0.1.0 + superseded 0.0.1
    const claudeParent = path.join(sb.home, '.claude', 'plugins', 'cache', 'cloutchaser', 'cloutchaser');
    fs.mkdirSync(path.join(claudeParent, '0.0.1'), { recursive: true });
    fs.mkdirSync(path.join(claudeParent, '0.1.0'), { recursive: true });

    // Setup mock Codex cache with active 0.1.0 + superseded 0.0.1 + leftover plugin-install-old
    const codexPersonaRoot = path.join(sb.home, '.codex', 'plugins', 'cache', 'cloutchaser');
    const codexParent = path.join(codexPersonaRoot, 'cloutchaser');
    fs.mkdirSync(path.join(codexParent, '0.0.1'), { recursive: true });
    fs.mkdirSync(path.join(codexParent, '0.1.0'), { recursive: true });
    fs.mkdirSync(path.join(codexPersonaRoot, 'plugin-install-old'), { recursive: true });

    // Setup mock Grok CLI installed-plugins with canonical folder + stale duplicate + registry.json
    const grokInstalled = path.join(sb.home, '.grok', 'installed-plugins');
    fs.mkdirSync(path.join(grokInstalled, 'cloutchaser-main'), { recursive: true });
    fs.writeFileSync(path.join(grokInstalled, 'cloutchaser-main', 'package.json'), JSON.stringify({ version: '0.1.0' }));
    fs.mkdirSync(path.join(grokInstalled, 'cloutchaser-stale'), { recursive: true });
    fs.writeFileSync(
      path.join(grokInstalled, 'registry.json'),
      JSON.stringify({
        version: 1,
        repos: {
          'cloutchaser-main': { plugins: { cloutchaser: {} } },
          'cloutchaser-stale': { plugins: { cloutchaser: {} } },
        },
      })
    );

    const pruned = installer.pruneSupersededVersions({
      home: sb.home,
      version: '0.1.0',
      env: sb.env,
      pluginId: 'cloutchaser',
      grokCanonicalFolder: 'cloutchaser-main',
    });

    assert.deepEqual(pruned.claude, ['0.0.1']);
    assert.ok(pruned.codex.includes('0.0.1'));
    assert.ok(pruned.codex.includes('plugin-install-old'));
    assert.ok(pruned.grok.includes('cloutchaser-stale'));

    // Verify disk state: old versions gone, active 0.1.0 retained
    assert.equal(fs.existsSync(path.join(claudeParent, '0.0.1')), false);
    assert.equal(fs.existsSync(path.join(claudeParent, '0.1.0')), true);
    assert.equal(fs.existsSync(path.join(codexParent, '0.0.1')), false);
    assert.equal(fs.existsSync(path.join(codexPersonaRoot, 'plugin-install-old')), false);
    assert.equal(fs.existsSync(path.join(codexParent, '0.1.0')), true);
    assert.equal(fs.existsSync(path.join(grokInstalled, 'cloutchaser-stale')), false);
    assert.equal(fs.existsSync(path.join(grokInstalled, 'cloutchaser-main')), true);

    const updatedReg = JSON.parse(fs.readFileSync(path.join(grokInstalled, 'registry.json'), 'utf8'));
    assert.ok(updatedReg.repos['cloutchaser-main']);
    assert.equal(updatedReg.repos['cloutchaser-stale'], undefined);
  });

  it('syncs mock Claude Code, Codex, and Grok harnesses hermetically into temp HOME and prunes superseded versions', () => {
    const claudeOld = path.join(sb.home, '.claude', 'plugins', 'cache', 'cloutchaser', 'cloutchaser', '0.0.1');
    const codexOld = path.join(sb.home, '.codex', 'plugins', 'cache', 'cloutchaser', 'cloutchaser', '0.0.1');
    const codexTemp = path.join(sb.home, '.codex', 'plugins', 'cache', 'cloutchaser', 'plugin-install-old');
    const grokRoot = path.join(sb.home, '.grok');
    fs.mkdirSync(claudeOld, { recursive: true });
    fs.mkdirSync(codexOld, { recursive: true });
    fs.mkdirSync(codexTemp, { recursive: true });
    fs.mkdirSync(grokRoot, { recursive: true });

    const report = installer.syncAllHarnesses({ dryRun: false, autoPull: false, env: sb.env });
    assert.equal(report.dryRun, false);
    assert.equal(report.version, '0.2.4');

    // Superseded directories pruned, active version copied cleanly
    assert.equal(fs.existsSync(claudeOld), false);
    assert.equal(
      fs.existsSync(path.join(sb.home, '.claude', 'plugins', 'cache', 'cloutchaser', 'cloutchaser', '0.2.4', 'AGENTS.md')),
      true
    );
    assert.equal(fs.existsSync(codexOld), false);
    assert.equal(fs.existsSync(codexTemp), false);
    assert.equal(
      fs.existsSync(path.join(sb.home, '.codex', 'plugins', 'cache', 'cloutchaser', 'cloutchaser', '0.2.4', 'AGENTS.md')),
      true
    );
    const grokToml = fs.readFileSync(path.join(grokRoot, 'config.toml'), 'utf8');
    assert.ok(grokToml.includes('enabled = ["cloutchaser"]'));
  });
});
