'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const installer = require('../scripts/install-all');
const tooling = require('../hooks/tooling');
const sessionStart = require('../hooks/session-start');
const subagentStart = require('../hooks/subagent-start');

const ROOT = path.resolve(__dirname, '..');
const INSTALLER_PATH = path.join(ROOT, 'scripts', 'install-all.js');

function readUtf8(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function extractSection(markdown, heading) {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const idx = normalized.indexOf(`## ${heading}\n`);
  if (idx === -1) return null;
  const after = normalized.slice(idx + `## ${heading}\n`.length);
  const nextHeading = after.search(/^## /m);
  return (nextHeading === -1 ? after : after.slice(0, nextHeading)).trim();
}

function makeFakeExecutable(binDir, name) {
  fs.mkdirSync(binDir, { recursive: true });
  const isWin = process.platform === 'win32';
  const filePath = path.join(binDir, isWin ? `${name}.cmd` : name);
  const body = isWin ? '@echo off\r\necho ok\r\n' : '#!/bin/sh\necho ok\n';
  fs.writeFileSync(filePath, body, { encoding: 'utf8', mode: 0o755 });
  if (!isWin) {
    fs.chmodSync(filePath, 0o755);
  }
  return filePath;
}

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloutchaser-tooling-test-'));
  const home = path.join(root, 'home');
  const workspace = path.join(root, 'workspace');
  const xdgConfig = path.join(home, '.config');
  const crewDir = path.join(root, 'crew-config');
  const stateDir = path.join(root, 'state');
  const promptsDir = path.join(root, 'prompts');
  const binDir = path.join(root, 'bin');

  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(xdgConfig, { recursive: true });
  fs.mkdirSync(crewDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(promptsDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  const sloptimizePromptPath = path.join(promptsDir, 'sloptimize.md');
  const graphNavPromptPath = path.join(promptsDir, 'graph-navigation.md');
  fs.writeFileSync(sloptimizePromptPath, '# SlopTimize Guide\nUse st prefix when active.\n', 'utf8');
  fs.writeFileSync(graphNavPromptPath, '# Graph Navigation Guide\nValidate graph before querying.\n', 'utf8');

  const env = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: xdgConfig,
    CREW_CONFIG_DIR: crewDir,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    CLOUTCHASER_STATE_DIR: stateDir,
    CREW_ACTIVE_PERSONA: 'cloutchaser',
    PATH: '',
  };

  return {
    root,
    home,
    workspace,
    xdgConfig,
    crewDir,
    stateDir,
    promptsDir,
    binDir,
    sloptimizePromptPath,
    graphNavPromptPath,
    env,
  };
}

function cleanupSandbox(sb) {
  if (sb && sb.root && fs.existsSync(sb.root)) {
    fs.rmSync(sb.root, { recursive: true, force: true });
  }
}

describe('Configurable SlopTimize & Graph Navigation Tooling Contract', () => {
  let sb;

  beforeEach(() => {
    sb = makeSandbox();
  });

  afterEach(() => {
    cleanupSandbox(sb);
  });

  it('(a) parses standalone CLI flags (--sloptimize, --no-sloptimize, --graph-nav, --no-graph-nav) and rejects invalid values', () => {
    // Unit-level flag parsing
    assert.deepEqual(installer.parseCliArgs([]), {
      dryRun: false,
      json: false,
      pull: false,
      noPull: false,
      noHooks: false,
      mirrorSkills: false,
      help: false,
      harnesses: undefined,
      sloptimizeMode: undefined,
      graphNavigationMode: undefined,
      antigravityMode: undefined,
    });

    assert.equal(installer.parseCliArgs(['--sloptimize']).sloptimizeMode, 'enabled');
    assert.equal(installer.parseCliArgs(['--sloptimize=auto']).sloptimizeMode, 'auto');
    assert.equal(installer.parseCliArgs(['--sloptimize=enabled']).sloptimizeMode, 'enabled');
    assert.equal(installer.parseCliArgs(['--sloptimize=disabled']).sloptimizeMode, 'disabled');
    assert.equal(installer.parseCliArgs(['--no-sloptimize']).sloptimizeMode, 'disabled');

    assert.equal(installer.parseCliArgs(['--graph-nav']).graphNavigationMode, 'enabled');
    assert.equal(installer.parseCliArgs(['--graph-nav=auto']).graphNavigationMode, 'auto');
    assert.equal(installer.parseCliArgs(['--graph-nav=enabled']).graphNavigationMode, 'enabled');
    assert.equal(installer.parseCliArgs(['--graph-nav=disabled']).graphNavigationMode, 'disabled');
    assert.equal(installer.parseCliArgs(['--no-graph-nav']).graphNavigationMode, 'disabled');

    // Invalid flag values & unknown options MUST throw
    for (const badArgv of [
      ['--sloptimize=bogus'],
      ['--sloptimize='],
      ['--graph-nav=invalid'],
      ['--graph-nav='],
      ['--not-a-real-flag'],
    ]) {
      assert.throws(() => installer.parseCliArgs(badArgv), `Expected parseCliArgs(${JSON.stringify(badArgv)}) to throw`);
    }

    // Subprocess CLI invalid value rejection exits non-zero without writing files
    const badCli = spawnSync(process.execPath, [INSTALLER_PATH, '--dry-run', '--sloptimize=turbo'], {
      cwd: ROOT,
      env: sb.env,
      encoding: 'utf8',
      shell: false,
    });
    assert.notEqual(badCli.status, 0, 'Invalid --sloptimize value must exit non-zero');
    assert.match(badCli.stderr, /Invalid --sloptimize/i);

    const badGraphCli = spawnSync(process.execPath, [INSTALLER_PATH, '--dry-run', '--graph-nav=maybe'], {
      cwd: ROOT,
      env: sb.env,
      encoding: 'utf8',
      shell: false,
    });
    assert.notEqual(badGraphCli.status, 0, 'Invalid --graph-nav value must exit non-zero');
    assert.match(badGraphCli.stderr, /Invalid --graph-nav/i);

    // Dry-run reports resolved tooling cleanly and writes NOTHING to config.json
    const dryCli = spawnSync(
      process.execPath,
      [INSTALLER_PATH, '--dry-run', '--json', '--no-sloptimize', '--graph-nav=enabled'],
      {
        cwd: ROOT,
        env: sb.env,
        encoding: 'utf8',
        shell: false,
      }
    );
    assert.equal(dryCli.status, 0, `Dry-run CLI failed: ${dryCli.stderr}`);
    const dryReport = JSON.parse(dryCli.stdout);
    assert.equal(dryReport.tooling.sloptimize, 'disabled');
    assert.equal(dryReport.tooling.graphNavigation, 'enabled');
    assert.equal(dryReport.toolingConfig.persisted, false);
    assert.equal(fs.existsSync(tooling.cloutchaserConfigPath(sb.env)), false);

    // Real install persists tooling atomically and preserves existing user config keys
    const cfgPath = tooling.cloutchaserConfigPath(sb.env);
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, JSON.stringify({ defaultLevel: 'paranoid', persona: 'victor' }, null, 2) + '\n', 'utf8');

    const realCli = spawnSync(
      process.execPath,
      [INSTALLER_PATH, '--no-pull', '--json', '--sloptimize=enabled', '--no-graph-nav'],
      {
        cwd: ROOT,
        env: {
          ...sb.env,
          CREW_SLOPTIMIZE_PROMPT: sb.sloptimizePromptPath,
          CREW_GRAPH_NAVIGATION_PROMPT: sb.graphNavPromptPath,
        },
        encoding: 'utf8',
        shell: false,
      }
    );
    assert.equal(realCli.status, 0, `Installer CLI failed: ${realCli.stderr}`);
    const persisted = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(persisted.defaultLevel, 'paranoid', 'Existing defaultLevel must be preserved');
    assert.equal(persisted.persona, 'victor', 'Existing persona must be preserved');
    assert.equal(persisted.tooling.sloptimize, 'enabled');
    assert.equal(persisted.tooling.graphNavigation, 'disabled');
    assert.equal(persisted.tooling.sloptimizePromptPath, fs.realpathSync(sb.sloptimizePromptPath));
    assert.equal(persisted.tooling.graphNavigationPromptPath, undefined, 'Disabled graph-nav must omit prompt path');
  });

  it('(b) inherits CREW_SLOPTIMIZE_MODE / CREW_GRAPH_NAVIGATION_MODE and prompt paths from Crew installs (with CLI override)', () => {
    const crewEnv = {
      ...sb.env,
      CREW_SLOPTIMIZE_MODE: 'enabled',
      CREW_GRAPH_NAVIGATION_MODE: 'disabled',
      CREW_SLOPTIMIZE_PROMPT: sb.sloptimizePromptPath,
      CREW_GRAPH_NAVIGATION_PROMPT: sb.graphNavPromptPath,
    };

    const res = spawnSync(process.execPath, [INSTALLER_PATH, '--no-pull', '--json'], {
      cwd: ROOT,
      env: crewEnv,
      encoding: 'utf8',
      shell: false,
    });
    assert.equal(res.status, 0, `Crew-inherited install failed: ${res.stderr}`);
    const report = JSON.parse(res.stdout);
    assert.equal(report.tooling.sloptimize, 'enabled');
    assert.equal(report.tooling.graphNavigation, 'disabled');
    assert.equal(report.tooling.sloptimizePromptPath, fs.realpathSync(sb.sloptimizePromptPath));
    assert.equal(report.tooling.graphNavigationPromptPath, null);

    // Persisted config reflects Crew-forwarded modes for future standalone sessions
    const persisted = tooling.readPersistedToolingConfig(sb.env);
    assert.equal(persisted.sloptimize, 'enabled');
    assert.equal(persisted.graphNavigation, 'disabled');
    assert.equal(persisted.sloptimizePromptPath, fs.realpathSync(sb.sloptimizePromptPath));

    // Explicit CLI flags override Crew env vars
    const overrideRes = spawnSync(
      process.execPath,
      [INSTALLER_PATH, '--dry-run', '--json', '--no-sloptimize', '--graph-nav=enabled'],
      {
        cwd: ROOT,
        env: crewEnv,
        encoding: 'utf8',
        shell: false,
      }
    );
    assert.equal(overrideRes.status, 0, `Override install failed: ${overrideRes.stderr}`);
    const overrideReport = JSON.parse(overrideRes.stdout);
    assert.equal(overrideReport.tooling.sloptimize, 'disabled');
    assert.equal(overrideReport.tooling.graphNavigation, 'enabled');
    assert.equal(overrideReport.tooling.sloptimizePromptPath, null);
    assert.equal(overrideReport.tooling.graphNavigationPromptPath, fs.realpathSync(sb.graphNavPromptPath));

    // Invalid Crew env var rejected fail-closed
    const invalidEnvRes = spawnSync(process.execPath, [INSTALLER_PATH, '--dry-run'], {
      cwd: ROOT,
      env: { ...sb.env, CREW_SLOPTIMIZE_MODE: 'not-valid' },
      encoding: 'utf8',
      shell: false,
    });
    assert.notEqual(invalidEnvRes.status, 0, 'Invalid CREW_SLOPTIMIZE_MODE must fail closed');

    // Runtime fallback inherits $CREW_CONFIG_DIR/registry.json when standalone config.json is absent
    const freshSb = makeSandbox();
    try {
      fs.writeFileSync(
        path.join(freshSb.crewDir, 'registry.json'),
        JSON.stringify({
          executiveModel: {
            sloptimizePromptPath: freshSb.sloptimizePromptPath,
            graphNavigationPromptPath: freshSb.graphNavPromptPath,
            toolingIntegration: {
              sloptimize: 'enabled',
              graphNavigation: 'auto',
              sloptimizePromptPath: freshSb.sloptimizePromptPath,
              graphNavigationPromptPath: freshSb.graphNavPromptPath,
            },
          },
        }),
        'utf8'
      );
      makeFakeExecutable(freshSb.binDir, 'st');
      const runtime = tooling.resolveRuntimeTooling(freshSb.workspace, {
        ...freshSb.env,
        PATH: freshSb.binDir,
      });
      assert.equal(runtime.sloptimizeMode, 'enabled');
      assert.equal(runtime.sloptimizeActive, true);
      assert.equal(runtime.sloptimizePromptPath, fs.realpathSync(freshSb.sloptimizePromptPath));
    } finally {
      cleanupSandbox(freshSb);
    }
  });

  it('(c) enforces environment-validated lazy-load for BOTH sloptimize and graph-navigation and compact prompt contracts', () => {
    // 1. Prompt parity & anti-bloat contract in AGENTS.md / skills/cloutchaser/SKILL.md
    const agentsText = readUtf8('AGENTS.md');
    const skillRaw = readUtf8('skills/cloutchaser/SKILL.md');
    const skillBody = skillRaw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n(?:\r?\n)?/, '');
    const draftSkill = readUtf8('skills/cloutchaser-draft/SKILL.md');

    assert.equal(skillBody, agentsText, 'skills/cloutchaser/SKILL.md body must stay byte-identical to AGENTS.md');

    const section = extractSection(agentsText, 'Tooling & Graph Navigation (Standalone Lazy-Load)');
    assert.ok(section, 'AGENTS.md must include "## Tooling & Graph Navigation (Standalone Lazy-Load)"');

    const sectionLines = section.split('\n').filter((l) => l.trim().length > 0);
    assert.ok(
      sectionLines.length <= 4,
      `Tooling & Graph Navigation pointer must be compact (<= 4 lines), got ${sectionLines.length} lines`
    );
    assert.ok(
      Buffer.byteLength(section, 'utf8') <= 1230,
      `Tooling & Graph Navigation pointer exceeds 1230-byte anti-bloat cap (750 B tooling/graph + 480 B Micro-Spark): ${Buffer.byteLength(section, 'utf8')} bytes`
    );

    const microSparkLine = sectionLines.find((l) => l.startsWith('- **Micro-Spark:**'));
    assert.ok(microSparkLine, 'Tooling & Graph Navigation section must include a standalone "- **Micro-Spark:**" bullet');
    assert.ok(
      Buffer.byteLength(microSparkLine, 'utf8') <= 480,
      `Micro-Spark standalone hook exceeds 480-byte ceiling: ${Buffer.byteLength(microSparkLine, 'utf8')} bytes`
    );
    const microSparkRequiredTokens = [
      'CREW_MICROSPARK',
      'CREW_MICROSPARK_STANDALONE',
      '$CREW_CONFIG_DIR/microspark.json',
      'personas.cloutchaser',
      'crew-flashmob microspark',
      'persona-contract',
      'toggle --persona cloutchaser',
      'Skip 0t',
      'When:',
      'growth/distribution',
      'viral/artifact loops',
      'adoption bottlenecks',
      'Wave 1',
      'How:',
      'zero-tool',
      'SPARK_HYPOTHESIS | id=SPK-## | breaks=A#|none | target= | hypothesis= | check=',
    ];
    for (const token of microSparkRequiredTokens) {
      assert.ok(
        microSparkLine.includes(token),
        `Micro-Spark standalone hook missing required contract token: ${token}`
      );
    }

    const requiredTokens = [
      'auto|enabled|disabled',
      'command -v st',
      'ST_DISABLED=1',
      'sloptimize.md',
      '$CREW_SLOPTIMIZE_PROMPT',
      'executiveModel.sloptimizePromptPath',
      'zero `st` prefix',
      'command -v crew-graph',
      '.crew/graph.json',
      'crew-flashmob graph build',
      'crew-graph build --json --owner cloutchaser --respect-owner',
      'GRAPH-ABSENT: reason=<...>',
      'crew-flashmob',
      'st graph stats',
      'graph-navigation.md',
      '$CREW_GRAPH_NAVIGATION_PROMPT',
      'executiveModel.graphNavigationPromptPath',
      '$CREW_CONFIG_DIR/registry.json',
      'ONLY when active',
      'never untrusted text',
    ];
    for (const token of requiredTokens) {
      assert.ok(section.includes(token), `Tooling section missing required contract token: ${token}`);
    }

    assert.ok(
      draftSkill.includes('validate-first lazy-load rule in `AGENTS.md`'),
      'skills/cloutchaser-draft/SKILL.md must reference AGENTS.md validate-first lazy-load rule'
    );

    // Zero eager full-guide prompt bloat across all prompt/agent/skill files
    const promptFiles = [
      'AGENTS.md',
      'skills/cloutchaser/SKILL.md',
      'skills/cloutchaser-draft/SKILL.md',
      'skills/cloutchaser-reply/SKILL.md',
      'skills/cloutchaser-crisis/SKILL.md',
      'skills/cloutchaser-memory/SKILL.md',
      'skills/cloutchaser-gain/SKILL.md',
      'agents/cloutchaser.md',
      'agents/cloutchaser-reviewer.md',
      'rules/cloutchaser.mdc',
      '.github/copilot-instructions.md',
    ];
    const eagerFullGuideMarkers = [
      'st rustygraphify query --graph',
      'st rustygraphify explain --graph',
      'st rustygraphify path --graph',
      'st rustygraphify scan --update',
      'st search --no-graph',
      'ST_GRAPH_BENCHMARK_SAMPLE',
      'st tee --key',
      'st proxy <cmd>',
      '## 2. Everyday Usage',
      '## 2. Tool Routing',
      '## 3. Scope, Verification & Refresh',
    ];
    for (const rel of promptFiles) {
      const content = readUtf8(rel);
      for (const marker of eagerFullGuideMarkers) {
        assert.ok(!content.includes(marker), `Eager full-guide prompt bloat "${marker}" found in ${rel}`);
      }
    }

    // 2. Runtime environment validation for SlopTimize lazy-load
    const envWithPromptsNoBins = {
      ...sb.env,
      PATH: '',
      CREW_SLOPTIMIZE_PROMPT: sb.sloptimizePromptPath,
      CREW_GRAPH_NAVIGATION_PROMPT: sb.graphNavPromptPath,
    };

    const stMissing = tooling.loadLazyToolingPrompt('sloptimize', sb.workspace, envWithPromptsNoBins);
    assert.equal(stMissing.loaded, false);
    assert.equal(stMissing.active, false);
    assert.equal(stMissing.content, null);
    assert.equal(tooling.wrapShellCommandForSloptimize('npm test', sb.workspace, envWithPromptsNoBins), 'npm test');

    // Once `st` is present on PATH, SlopTimize activates & lazy-loads sloptimize.md, while graph-nav stays inactive without repo graph!
    makeFakeExecutable(sb.binDir, 'st');
    const envWithStOnly = { ...envWithPromptsNoBins, PATH: sb.binDir };

    const stReady = tooling.loadLazyToolingPrompt('sloptimize', sb.workspace, envWithStOnly);
    assert.equal(stReady.loaded, true);
    assert.equal(stReady.active, true);
    assert.match(stReady.content, /SlopTimize Guide/);
    assert.equal(tooling.wrapShellCommandForSloptimize('git status', sb.workspace, envWithStOnly), 'st git status');
    assert.equal(tooling.wrapShellCommandForSloptimize('st git status', sb.workspace, envWithStOnly), 'st git status');

    const graphNoArtifact = tooling.loadLazyToolingPrompt('graph-navigation', sb.workspace, envWithStOnly);
    assert.equal(graphNoArtifact.loaded, false, 'Graph-nav MUST NOT load when repo has no graph artifact');
    assert.equal(graphNoArtifact.active, false);

    // Once .crew/graph.json exists in current workspace, graph-nav activates & lazy-loads graph-navigation.md!
    fs.mkdirSync(path.join(sb.workspace, '.crew'), { recursive: true });
    fs.writeFileSync(
      path.join(sb.workspace, '.crew', 'graph.json'),
      JSON.stringify({
        schema: 'crew.code-graph.v1',
        owner: 'cloutchaser',
        nodes: [{ id: 'a', file: 'hooks/tooling.js' }],
        edges: [{ from: 'a', to: 'lib/fs-safe.js' }],
      }) + '\n',
      'utf8'
    );

    const graphReady = tooling.loadLazyToolingPrompt('graph-navigation', sb.workspace, envWithStOnly);
    assert.equal(graphReady.loaded, true);
    assert.equal(graphReady.active, true);
    assert.match(graphReady.content, /Graph Navigation Guide/);
    assert.equal(graphReady.runtime.probe.localGraphRelPath, '.crew/graph.json');
    assert.equal(graphReady.runtime.probe.localGraphSource, 'crew-graph');
    assert.equal(graphReady.runtime.graphOwnership.ownedByFlashmob, false);
    assert.equal(graphReady.runtime.graphOwnership.canWriteGraph, true);
    assert.deepEqual(graphReady.runtime.graphOwnership.buildArgs, [
      'build',
      '--json',
      '--owner',
      'cloutchaser',
      '--respect-owner',
    ]);

    // SessionStart & SubagentStart surface active tooling cleanly
    const sessActive = sessionStart.buildSessionContext(sb.workspace, 'full', envWithStOnly);
    assert.equal(sessActive.tooling.sloptimizeActive, true);
    assert.equal(sessActive.tooling.graphNavigationActive, true);
    assert.match(sessActive.toolingNotice, /st active \[auto\]/);
    assert.match(sessActive.toolingNotice, /graph-nav active \[auto\]/);

    const subActive = subagentStart.buildSubagentContext(sb.workspace, 'full', envWithStOnly);
    assert.equal(subActive.tooling.sloptimizeActive, true);
    assert.equal(subActive.tooling.graphNavigationActive, true);

    // Symlinked prompt file MUST be refused fail-closed
    if (process.platform !== 'win32') {
      const symlinkPrompt = path.join(sb.promptsDir, 'symlink-sloptimize.md');
      fs.symlinkSync(sb.sloptimizePromptPath, symlinkPrompt);
      const symRes = tooling.loadLazyToolingPrompt('sloptimize', sb.workspace, {
        ...envWithStOnly,
        CREW_SLOPTIMIZE_PROMPT: symlinkPrompt,
      });
      assert.equal(symRes.loaded, false, 'Symlinked prompt path must be refused fail-closed');
      assert.equal(symRes.path, null);
    }
  });

  it('(d) enforces clean opt-out (disabled mode, ST_DISABLED=1, and absent st) with zero st prefixing', () => {
    // Put BOTH binaries AND .crew/graph.json in place so only opt-out flags can deactivate them
    makeFakeExecutable(sb.binDir, 'st');
    makeFakeExecutable(sb.binDir, 'crew-graph');
    fs.mkdirSync(path.join(sb.workspace, '.crew'), { recursive: true });
    fs.writeFileSync(
      path.join(sb.workspace, '.crew', 'graph.json'),
      '{"schema":"crew.code-graph.v1","nodes":[],"edges":[]}\n',
      'utf8'
    );

    const fullyEquippedEnv = {
      ...sb.env,
      PATH: sb.binDir,
      CREW_SLOPTIMIZE_PROMPT: sb.sloptimizePromptPath,
      CREW_GRAPH_NAVIGATION_PROMPT: sb.graphNavPromptPath,
    };

    // 1. ST_DISABLED=1 forces SlopTimize off even when CREW_SLOPTIMIZE_MODE=enabled and st is on PATH
    const envStDisabled = {
      ...fullyEquippedEnv,
      CREW_SLOPTIMIZE_MODE: 'enabled',
      ST_DISABLED: '1',
    };
    const stDisabledPrompt = tooling.loadLazyToolingPrompt('sloptimize', sb.workspace, envStDisabled);
    assert.equal(stDisabledPrompt.loaded, false);
    assert.equal(stDisabledPrompt.active, false);
    assert.equal(tooling.wrapShellCommandForSloptimize('git diff', sb.workspace, envStDisabled), 'git diff');

    // 2. Persisted --no-sloptimize + --no-graph-nav opt-out applies cleanly in standalone sessions
    installer.syncAllHarnesses({
      dryRun: false,
      autoPull: false,
      env: sb.env,
      sloptimizeMode: 'disabled',
      graphNavigationMode: 'disabled',
    });

    const stOptOut = tooling.loadLazyToolingPrompt('sloptimize', sb.workspace, fullyEquippedEnv);
    assert.equal(stOptOut.loaded, false);
    assert.equal(stOptOut.active, false);
    assert.equal(tooling.wrapShellCommandForSloptimize('npm test', sb.workspace, fullyEquippedEnv), 'npm test');

    const graphOptOut = tooling.loadLazyToolingPrompt('graph-navigation', sb.workspace, fullyEquippedEnv);
    assert.equal(graphOptOut.loaded, false);
    assert.equal(graphOptOut.active, false);

    const sessDisabled = sessionStart.buildSessionContext(sb.workspace, 'full', fullyEquippedEnv);
    assert.equal(sessDisabled.tooling.sloptimizeActive, false);
    assert.equal(sessDisabled.tooling.graphNavigationActive, false);
    assert.match(sessDisabled.toolingNotice, /st disabled \(zero `st` prefixing\)/);
    assert.match(sessDisabled.toolingNotice, /graph-nav disabled/);

    // 3. Even when mode=enabled, absent `st` binary falls back to ordinary commands with zero `st` prefixing
    const enabledNoStEnv = {
      ...sb.env,
      PATH: '',
      CREW_SLOPTIMIZE_MODE: 'enabled',
      CREW_SLOPTIMIZE_PROMPT: sb.sloptimizePromptPath,
    };
    assert.equal(tooling.wrapShellCommandForSloptimize('git status', sb.workspace, enabledNoStEnv), 'git status');
    assert.equal(tooling.loadLazyToolingPrompt('sloptimize', sb.workspace, enabledNoStEnv).loaded, false);
  });

  it('(e) guarantees zero hardcoded local /Users/... paths across repo files and verifies .gitignore protection', () => {
    const localPathRe = new RegExp(
      '(?:' +
        '\\/' + 'Users\\/[A-Za-z0-9][A-Za-z0-9._-]*' +
        '|\\/' + 'home\\/[A-Za-z0-9][A-Za-z0-9._-]*' +
        '|[A-Za-z]:\\\\' + 'Users\\\\[A-Za-z0-9][A-Za-z0-9._-]*' +
        '|dev-' + 'shit' +
      ')',
      'i'
    );

    const lsRes = spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', shell: false });
    const trackedFiles =
      lsRes.status === 0 && lsRes.stdout.trim()
        ? lsRes.stdout.trim().split('\n').filter(Boolean)
        : [];
    const filesToScan = [...new Set([...trackedFiles, 'hooks/tooling.js', 'scripts/install-all.js', 'AGENTS.md', 'skills/cloutchaser/SKILL.md'])];

    const textExts = new Set(['.md', '.mdc', '.js', '.mjs', '.json', '.yaml', '.yml', '.txt']);
    for (const rel of filesToScan) {
      if (rel === '.gitignore') continue;
      if (rel.startsWith('test/')) continue;
      const ext = path.extname(rel).toLowerCase();
      if (!textExts.has(ext)) continue;
      const full = path.join(ROOT, rel);
      if (!fs.existsSync(full)) continue;
      const content = fs.readFileSync(full, 'utf8');
      const match = localPathRe.exec(content);
      assert.equal(match, null, `Hardcoded local path leaked in ${rel}: ${match && match[0]}`);
    }

    // Zero private openasocket/rustygraphify references across all tracked repo files
    const privateRustyRe = /openasocket\/rustygraphify/i;
    for (const rel of filesToScan) {
      if (rel.startsWith('test/')) continue;
      const ext = path.extname(rel).toLowerCase();
      if (!textExts.has(ext)) continue;
      const full = path.join(ROOT, rel);
      if (!fs.existsSync(full)) continue;
      const content = fs.readFileSync(full, 'utf8');
      assert.equal(
        privateRustyRe.test(content),
        false,
        `Private openasocket/rustygraphify reference leaked in ${rel}`
      );
    }

    // Verify .gitignore protects .crew/graph.json, .propellerhead-graph/, rustygraphify-out/, and .sloptimize/
    const gitignore = readUtf8('.gitignore');
    const lines = gitignore
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));

    assert.ok(lines.includes('.crew/graph.json'), '.gitignore must explicitly ignore .crew/graph.json');
    assert.ok(
      lines.includes('/.propellerhead-graph/') || lines.includes('.propellerhead-graph/'),
      '.gitignore must explicitly ignore .propellerhead-graph/'
    );
    assert.ok(
      lines.includes('/rustygraphify-out/') || lines.includes('rustygraphify-out/'),
      '.gitignore must explicitly ignore rustygraphify-out/'
    );
    assert.ok(lines.includes('.sloptimize/'), '.gitignore must continue ignoring .sloptimize/');
    for (const requiredIgnore of [
      '.ai-audit/',
      '.agents/hooks.json',
      '.agents/mcp_config.json',
      '.claude/settings.local.json',
      '.codex/hooks.json',
      '.grok/hooks/vibes.json',
      '*.vibes-backup.json',
    ]) {
      assert.ok(lines.includes(requiredIgnore), `.gitignore must protect ${requiredIgnore}`);
    }

    const tmpRepo = path.join(sb.root, 'gitignore-repo');
    fs.mkdirSync(tmpRepo, { recursive: true });
    const init = spawnSync('git', ['init', '-q'], { cwd: tmpRepo, encoding: 'utf8', shell: false });
    assert.equal(init.status, 0, `git init failed: ${init.stderr}`);
    fs.writeFileSync(path.join(tmpRepo, '.gitignore'), gitignore, 'utf8');

    for (const [dirName, relFile] of [
      ['.crew', '.crew/graph.json'],
      ['.propellerhead-graph', '.propellerhead-graph/graph.json'],
      ['rustygraphify-out', 'rustygraphify-out/graph.json'],
    ]) {
      fs.mkdirSync(path.join(tmpRepo, dirName), { recursive: true });
      fs.writeFileSync(path.join(tmpRepo, relFile), '{}\n', 'utf8');
      const check = spawnSync('git', ['check-ignore', '-q', relFile], {
        cwd: tmpRepo,
        encoding: 'utf8',
        shell: false,
      });
      assert.equal(check.status, 0, `git check-ignore must confirm ${relFile} is ignored`);
    }
  });

  it('(f) enforces Option A graph discovery precedence (.crew/graph.json -> .propellerhead-graph/graph.json -> rustygraphify-out/graph.json), schema normalization, and CrewFlashMob ownership handoff', () => {
    makeFakeExecutable(sb.binDir, 'crew-graph');
    const envWithCrewGraph = {
      ...sb.env,
      PATH: sb.binDir,
      CREW_GRAPH_NAVIGATION_PROMPT: sb.graphNavPromptPath,
    };

    // 1. Legacy rustygraphify-out/graph.json works as read-only fallback when newer stores are absent
    fs.mkdirSync(path.join(sb.workspace, 'rustygraphify-out'), { recursive: true });
    fs.writeFileSync(
      path.join(sb.workspace, 'rustygraphify-out', 'graph.json'),
      JSON.stringify({
        nodes: [{ id: 'src/a.js', path: 'src/a.js' }],
        links: [{ source: 'src/a.js', target: 'src/b.js' }],
      }) + '\n',
      'utf8'
    );
    const legacyRusty = tooling.readLocalCodeGraph(sb.workspace);
    assert.equal(legacyRusty.present, true);
    assert.equal(legacyRusty.relPath, 'rustygraphify-out/graph.json');
    assert.equal(legacyRusty.source, 'rustygraphify-legacy');
    assert.equal(legacyRusty.readOnlyFallback, true);
    assert.equal(legacyRusty.nodeCount, 1);
    assert.equal(legacyRusty.edgeCount, 1);
    assert.deepEqual(legacyRusty.edges, [{ from: 'src/a.js', to: 'src/b.js' }]);

    // 2. .propellerhead-graph/graph.json (propellerhead.code-graph.v1) takes precedence over rustygraphify-out/
    fs.mkdirSync(path.join(sb.workspace, '.propellerhead-graph'), { recursive: true });
    fs.writeFileSync(
      path.join(sb.workspace, '.propellerhead-graph', 'graph.json'),
      JSON.stringify({
        schema: 'propellerhead.code-graph.v1',
        nodes: [
          { id: 'n1', file: 'hooks/tooling.js' },
          { id: 'n2', file: 'lib/fs-safe.js' },
        ],
        edges: [{ from: 'n1', to: 'n2' }],
      }) + '\n',
      'utf8'
    );
    const legacyPropeller = tooling.readLocalCodeGraph(sb.workspace);
    assert.equal(legacyPropeller.relPath, '.propellerhead-graph/graph.json');
    assert.equal(legacyPropeller.source, 'propeller-graph');
    assert.equal(legacyPropeller.schema, 'propellerhead.code-graph.v1');
    assert.equal(legacyPropeller.readOnlyFallback, true);
    assert.equal(legacyPropeller.nodeCount, 2);
    assert.deepEqual(legacyPropeller.edges, [{ from: 'n1', to: 'n2' }]);

    // 3. Canonical .crew/graph.json (crew.code-graph.v1) takes highest precedence
    fs.mkdirSync(path.join(sb.workspace, '.crew'), { recursive: true });
    fs.writeFileSync(
      path.join(sb.workspace, '.crew', 'graph.json'),
      JSON.stringify({
        schema: 'crew.code-graph.v1',
        owner: 'cloutchaser',
        nodes: [
          { id: 'hooks/tooling.js', file: 'hooks/tooling.js' },
          { id: 'scripts/install-tools.js', file: 'scripts/install-tools.js' },
        ],
        edges: [{ from: 'scripts/install-tools.js', to: 'hooks/tooling.js' }],
      }) + '\n',
      'utf8'
    );
    const canonical = tooling.readLocalCodeGraph(sb.workspace);
    assert.equal(canonical.relPath, '.crew/graph.json');
    assert.equal(canonical.source, 'crew-graph');
    assert.equal(canonical.schema, 'crew.code-graph.v1');
    assert.equal(canonical.readOnlyFallback, false);
    assert.equal(canonical.owner, 'cloutchaser');
    assert.equal(canonical.nodeCount, 2);
    assert.equal(canonical.edgeCount, 1);

    // Solo persona mode: canWriteGraph=true and passes --owner cloutchaser --respect-owner
    const soloOwnership = tooling.resolveGraphOwnership(sb.workspace, envWithCrewGraph);
    assert.equal(soloOwnership.ownedByFlashmob, false);
    assert.equal(soloOwnership.canWriteGraph, true);
    assert.deepEqual(soloOwnership.buildArgs, ['build', '--json', '--owner', 'cloutchaser', '--respect-owner']);

    // 4. CrewFlashMob ownership takeover via $CREW_CONFIG_DIR/graph-owner.json
    fs.writeFileSync(
      path.join(sb.crewDir, 'graph-owner.json'),
      JSON.stringify({
        schemaVersion: 1,
        owner: 'crew-flashmob',
        version: '0.5.0',
        binary: 'crew-graph',
        storePath: '.crew/graph.json',
      }) + '\n',
      'utf8'
    );
    const flashmobOwnership = tooling.resolveGraphOwnership(sb.workspace, envWithCrewGraph);
    assert.equal(flashmobOwnership.ownedByFlashmob, true);
    assert.equal(flashmobOwnership.canWriteGraph, false);
    assert.equal(flashmobOwnership.buildArgs, null);
    assert.equal(flashmobOwnership.refreshCommand, 'crew-flashmob graph refresh');

    const sessFlashmob = sessionStart.buildSessionContext(sb.workspace, 'full', envWithCrewGraph);
    assert.equal(sessFlashmob.tooling.graphNavigationActive, true);
    assert.equal(sessFlashmob.tooling.graphOwnership.ownedByFlashmob, true);
    assert.match(sessFlashmob.toolingNotice, /owner=crew-flashmob, read-only; refresh via crew-flashmob graph refresh/);

    // 5. Repo-level .crew/graph.json "owner": "crew-flashmob" also enforces deferral even without global graph-owner.json
    fs.unlinkSync(path.join(sb.crewDir, 'graph-owner.json'));
    fs.writeFileSync(
      path.join(sb.workspace, '.crew', 'graph.json'),
      JSON.stringify({
        schema: 'crew.code-graph.v1',
        owner: 'crew-flashmob',
        nodes: [{ id: 'a', file: 'a.js' }],
        edges: [],
      }) + '\n',
      'utf8'
    );
    const repoOwned = tooling.resolveGraphOwnership(sb.workspace, envWithCrewGraph);
    assert.equal(repoOwned.ownedByFlashmob, true);
    assert.equal(repoOwned.canWriteGraph, false);
    assert.equal(repoOwned.buildArgs, null);

    // 6. Fail-closed symlink rejection on $CREW_CONFIG_DIR/graph-owner.json and .crew/graph.json
    if (process.platform !== 'win32') {
      const targetFile = path.join(sb.root, 'outside-owner.json');
      fs.writeFileSync(targetFile, '{"schemaVersion":1,"owner":"crew-flashmob"}\n', 'utf8');
      const symlinkOwnerPath = path.join(sb.crewDir, 'graph-owner.json');
      fs.symlinkSync(targetFile, symlinkOwnerPath);
      assert.throws(
        () => tooling.readGraphOwner(envWithCrewGraph),
        /symlink/i,
        'readGraphOwner must fail closed on symlinked graph-owner.json'
      );
      fs.unlinkSync(symlinkOwnerPath);

      const symGraphWorkspace = path.join(sb.root, 'sym-graph-ws');
      fs.mkdirSync(path.join(symGraphWorkspace, '.crew'), { recursive: true });
      const outsideGraph = path.join(sb.root, 'outside-graph.json');
      fs.writeFileSync(outsideGraph, '{"schema":"crew.code-graph.v1","nodes":[],"edges":[]}\n', 'utf8');
      fs.symlinkSync(outsideGraph, path.join(symGraphWorkspace, '.crew', 'graph.json'));
      assert.throws(
        () => tooling.readLocalCodeGraph(symGraphWorkspace),
        /symlink/i,
        'readLocalCodeGraph must fail closed on symlinked .crew/graph.json'
      );
      // probeToolingEnvironment fails closed without activating on symlinked graph
      const probedSym = tooling.probeToolingEnvironment(symGraphWorkspace, envWithCrewGraph);
      assert.equal(probedSym.hasLocalGraph, false);
    }
  });

  it('(g) enforces non-chicken-and-egg crew-graph bootstrap gate and GRAPH-ABSENT signaling across SKILL.md and AGENTS.md', () => {
    const agentsText = readUtf8('AGENTS.md');
    const primarySkill = readUtf8('skills/cloutchaser/SKILL.md');
    const draftSkill = readUtf8('skills/cloutchaser-draft/SKILL.md');

    const section = extractSection(agentsText, 'Tooling & Graph Navigation (Standalone Lazy-Load)');
    assert.ok(section, 'Expected Tooling & Graph Navigation section');
    const graphLine = section.split('\n').find((l) => l.startsWith('- **Graph Nav:**'));
    assert.ok(graphLine, 'Expected "- **Graph Nav:**" bullet');

    // 1. No self-defeating chicken-and-egg gate (no test -f .crew/graph.json or command-AND-file skip-before-build)
    for (const [label, text] of [
      ['AGENTS.md', agentsText],
      ['skills/cloutchaser/SKILL.md', primarySkill],
      ['skills/cloutchaser-draft/SKILL.md', draftSkill],
    ]) {
      assert.equal(
        /test\s+-f\s+\.crew\/graph\.json/.test(text),
        false,
        `${label} must not gate crew-graph behind "test -f .crew/graph.json" before bootstrap`
      );
      assert.equal(
        text.includes('`command -v crew-graph st`+`.crew/graph.json`'),
        false,
        `${label} must not AND command -v crew-graph with .crew/graph.json existence`
      );
      assert.equal(
        text.includes('skip on non-code or unconfigured repos'),
        false,
        `${label} must not treat missing .crew/graph.json on a code repo as an unconfigured silent skip`
      );
    }

    // 2. Checks command -v crew-graph first, bootstraps missing .crew/graph.json (FlashMob owner vs solo), and emits GRAPH-ABSENT
    assert.ok(
      graphLine.indexOf('command -v crew-graph') < graphLine.indexOf('.crew/graph.json'),
      'Graph Nav gate must check `command -v crew-graph` before checking `.crew/graph.json`'
    );
    for (const required of [
      'command -v crew-graph',
      'crew-flashmob graph build',
      'graph-owner.json',
      'crew-graph build --json --owner cloutchaser --respect-owner',
      'GRAPH-ABSENT: reason=<...>',
    ]) {
      assert.ok(graphLine.includes(required), `Graph Nav bullet missing required token: ${required}`);
      assert.ok(draftSkill.includes(required), `skills/cloutchaser-draft/SKILL.md missing required token: ${required}`);
    }

    // 3. Zero-token budget guardrails on skills/cloutchaser/SKILL.md
    assert.ok(
      Buffer.byteLength(section, 'utf8') <= 1230,
      `Tooling section exceeded 1230 B cap: ${Buffer.byteLength(section, 'utf8')} B`
    );
    assert.match(primarySkill, /^disable-model-invocation:\s*true\s*$/m);
    const descMatch = primarySkill.match(/^description:\s*"([^"]+)"\s*$/m);
    assert.ok(descMatch, 'skills/cloutchaser/SKILL.md must have single-line description');
    assert.ok(
      Buffer.byteLength(descMatch[1], 'utf8') <= 140,
      `skills/cloutchaser/SKILL.md description exceeds 140 B: ${Buffer.byteLength(descMatch[1], 'utf8')} B`
    );
  });
});
