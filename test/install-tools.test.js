'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const installer = require('../scripts/install-tools');
const { findSecret } = require('../hooks/guard');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT_PATH = path.join(ROOT, 'scripts', 'install-tools.js');
const EXPECTED_TOOL_IDS = ['jq', 'svgo', 'resvg', 'ffmpeg', 'sharp'];

function runCli(args, extraEnv = {}) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    shell: false,
    timeout: 15000,
  });
}

function withTempDir(fn, prefix = 'cloutchaser-install-tools-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// 1. CLI --check --json & --dry-run --json Across darwin / linux / win32
// ---------------------------------------------------------------------------

describe('install-tools CLI --check and --dry-run across darwin, linux, win32', () => {
  const platforms = ['darwin', 'linux', 'win32'];

  for (const platform of platforms) {
    it(`--check --json --platform ${platform} exits 0, returns valid compact JSON <= 8 KiB, and leaks no env vars`, () => {
      const canary = 'CLOUTCHASER_SUPER_SECRET_CANARY_VALUE_987654321';
      const res = runCli(['--check', '--json', '--platform', platform], {
        CLOUTCHASER_TEST_CANARY: canary,
      });

      assert.equal(res.error, undefined);
      assert.equal(res.status, 0, `stderr: ${res.stderr}`);

      const outBytes = Buffer.byteLength(res.stdout, 'utf8');
      assert.ok(outBytes > 0 && outBytes <= 8192, `JSON output must be <= 8 KiB (got ${outBytes}B)`);
      assert.ok(!res.stdout.includes(canary), 'JSON output must never leak environment variables');
      assert.ok(!res.stderr.includes(canary), 'stderr must never leak environment variables');

      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.platform, platform);
      assert.equal(parsed.mode, 'check');
      assert.equal(parsed.checkOnly, true);
      assert.equal(parsed.dryRun, true);
      assert.equal(parsed.summary.total, EXPECTED_TOOL_IDS.length);
      assert.equal(parsed.summary.installed, 0, '--check must never install anything');
      assert.deepEqual(
        parsed.results.map((r) => r.id),
        EXPECTED_TOOL_IDS
      );
      for (const rec of parsed.results) {
        assert.notEqual(rec.status, 'installed', '--check must never execute mutating installs');
      }
    });

    it(`--dry-run --category all --platform ${platform} --json exits 0 and returns valid compact JSON <= 8 KiB`, () => {
      const res = runCli(['--dry-run', '--category', 'all', '--platform', platform, '--json']);

      assert.equal(res.error, undefined);
      assert.equal(res.status, 0, `stderr: ${res.stderr}`);

      const outBytes = Buffer.byteLength(res.stdout, 'utf8');
      assert.ok(outBytes > 0 && outBytes <= 8192, `JSON output must be <= 8 KiB (got ${outBytes}B)`);

      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.platform, platform);
      assert.equal(parsed.mode, 'dry-run');
      assert.equal(parsed.dryRun, true);
      assert.equal(parsed.summary.total, EXPECTED_TOOL_IDS.length);
      assert.equal(parsed.summary.installed, 0, '--dry-run must never execute installs');
      assert.deepEqual(
        parsed.results.map((r) => r.id),
        EXPECTED_TOOL_IDS
      );
    });
  }

  it('--list --json alias matches --check --json behavior and -h/--help exits 0', () => {
    const listRes = runCli(['--list', '--json', '--platform', 'darwin']);
    assert.equal(listRes.status, 0);
    const parsed = JSON.parse(listRes.stdout);
    assert.equal(parsed.mode, 'check');
    assert.equal(parsed.checkOnly, true);

    const helpRes = runCli(['--help']);
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /CloutChaser Cross-Platform Local CLI Tool Installer/);
    assert.match(helpRes.stdout, /--no-sudo/);
  });

  it('executeInstallPlan never invokes spawnFn during checkOnly or dryRun', () => {
    const plan = installer.buildInstallPlan({
      platform: 'darwin',
      managers: { brew: '/opt/homebrew/bin/brew', npm: '/usr/local/bin/npm' },
      skipDetectInstalled: true,
    });

    let spawnCalls = 0;
    const spySpawn = () => {
      spawnCalls += 1;
      return { status: 0, stdout: '', stderr: '' };
    };

    const dryReport = installer.executeInstallPlan(plan, { dryRun: true, spawnFn: spySpawn });
    assert.equal(spawnCalls, 0, 'dryRun must never invoke spawnFn');
    assert.equal(dryReport.mode, 'dry-run');
    assert.equal(dryReport.summary.wouldInstall, EXPECTED_TOOL_IDS.length);

    const checkReport = installer.executeInstallPlan(plan, { checkOnly: true, spawnFn: spySpawn });
    assert.equal(spawnCalls, 0, 'checkOnly must never invoke spawnFn');
    assert.equal(checkReport.mode, 'check');
  });

  it('executeInstallPlan invokes spawnFn with shell: false and scrubbed env in simulated install mode', () => {
    const plan = installer.buildInstallPlan({
      platform: 'darwin',
      tools: ['jq', 'sharp'],
      managers: { brew: '/opt/homebrew/bin/brew', npm: '/usr/local/bin/npm' },
      skipDetectInstalled: true,
    });

    const recorded = [];
    const mockSpawn = (binary, args, spawnOpts) => {
      recorded.push({ binary, args, spawnOpts });
      return { status: 0, stdout: 'ok', stderr: '' };
    };

    const report = installer.executeInstallPlan(plan, {
      dryRun: false,
      spawnFn: mockSpawn,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: '/tmp/fake-home',
        NODE_OPTIONS: '--require=/tmp/evil.js',
        LD_PRELOAD: '/tmp/evil.so',
        DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
      },
    });

    assert.equal(report.summary.installed, 2);
    assert.equal(report.summary.failed, 0);
    assert.equal(recorded.length, 2);

    // jq uses brew install jq; sharp uses npm install --no-save sharp (no package.json mutation)
    assert.deepEqual(recorded[0].args, ['install', 'jq']);
    assert.deepEqual(recorded[1].args, ['install', '--no-save', 'sharp']);

    for (const call of recorded) {
      assert.equal(call.spawnOpts.shell, false, 'Every spawn call MUST set shell: false');
      assert.equal(call.spawnOpts.env.NODE_OPTIONS, undefined);
      assert.equal(call.spawnOpts.env.LD_PRELOAD, undefined);
      assert.equal(call.spawnOpts.env.DYLD_INSERT_LIBRARIES, undefined);
      assert.equal(call.spawnOpts.env.PATH, '/usr/bin:/bin');
    }
  });
});

// ---------------------------------------------------------------------------
// 2. --no-sudo Exclusion of Linux Root Package Managers (apt / dnf / pacman)
// ---------------------------------------------------------------------------

describe('--no-sudo excludes Linux root package manager strategies', () => {
  it('excludes apt, dnf, and pacman on Linux when noSudo is true', () => {
    const rootOnlyManagers = {
      apt: '/usr/bin/apt-get',
      dnf: '/usr/bin/dnf',
      pacman: '/usr/bin/pacman',
      sudo: '/usr/bin/sudo',
    };

    // Baseline without --no-sudo uses sudo + apt/pacman for jq, resvg, ffmpeg
    const withSudo = installer.buildInstallPlan({
      platform: 'linux',
      managers: rootOnlyManagers,
      noSudo: false,
      isRoot: false,
      skipDetectInstalled: true,
    });
    const jqWithSudo = withSudo.items.find((i) => i.id === 'jq');
    const ffmpegWithSudo = withSudo.items.find((i) => i.id === 'ffmpeg');
    const resvgWithSudo = withSudo.items.find((i) => i.id === 'resvg');
    assert.equal(jqWithSudo.manager, 'apt');
    assert.equal(jqWithSudo.binary, '/usr/bin/sudo');
    assert.equal(ffmpegWithSudo.manager, 'apt');
    assert.equal(resvgWithSudo.manager, 'pacman');

    // With --no-sudo, apt / dnf / pacman MUST NEVER be chosen or suggested
    const withoutSudo = installer.buildInstallPlan({
      platform: 'linux',
      managers: rootOnlyManagers,
      noSudo: true,
      isRoot: false,
      skipDetectInstalled: true,
    });
    assert.equal(withoutSudo.noSudo, true);

    const forbiddenRootManagers = new Set(['apt', 'dnf', 'pacman', 'sudo']);
    for (const item of withoutSudo.items) {
      assert.ok(
        !forbiddenRootManagers.has(item.manager),
        `--no-sudo must exclude root manager "${item.manager}" for ${item.id}`
      );
      assert.equal(item.action, 'manual-required');
      assert.equal(item.binary, null);
      for (const suggested of item.suggestedManagers) {
        assert.ok(
          !forbiddenRootManagers.has(suggested),
          `--no-sudo suggestedManagers for ${item.id} must not include "${suggested}"`
        );
      }
    }

    // When non-root managers (brew/cargo/npm) coexist with apt/dnf/pacman, --no-sudo selects non-root
    const mixedManagers = {
      ...rootOnlyManagers,
      brew: '/home/linuxbrew/.linuxbrew/bin/brew',
      cargo: '/home/user/.cargo/bin/cargo',
      npm: '/usr/local/bin/npm',
    };
    const mixedNoSudo = installer.buildInstallPlan({
      platform: 'linux',
      managers: mixedManagers,
      noSudo: true,
      isRoot: false,
      skipDetectInstalled: true,
    });
    for (const item of mixedNoSudo.items) {
      assert.equal(item.action, 'install');
      assert.ok(
        !forbiddenRootManagers.has(item.manager),
        `Expected non-root manager for ${item.id}, got ${item.manager}`
      );
      assert.ok(!String(item.command || '').includes('sudo'));
    }
  });

  it('CLI --dry-run --platform linux --no-sudo --json exits 0 and excludes apt/dnf/pacman/sudo', () => {
    const res = runCli([
      '--dry-run',
      '--category',
      'all',
      '--platform',
      'linux',
      '--no-sudo',
      '--json',
    ]);
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    assert.ok(Buffer.byteLength(res.stdout, 'utf8') <= 8192);

    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.platform, 'linux');
    assert.equal(parsed.noSudo, true);
    for (const rec of parsed.results) {
      assert.ok(!['apt', 'dnf', 'pacman'].includes(rec.manager));
      assert.ok(!String(rec.command || '').startsWith('sudo '));
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Child Environment Scrubbing (`scrubChildEnv`)
// ---------------------------------------------------------------------------

describe('scrubChildEnv security hardening', () => {
  it('strips all required injection keys and dynamic-linker / bash-func prefixes while preserving safe env', () => {
    const dirtyEnv = {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      HOME: '/tmp/test-home',
      LANG: 'en_US.UTF-8',
      NODE_OPTIONS: '--require=/tmp/preload.js',
      LD_PRELOAD: '/tmp/evil.so',
      LD_LIBRARY_PATH: '/tmp/evil-libs',
      LD_AUDIT: '/tmp/audit.so',
      LD_CUSTOM_VAR: '1',
      DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
      DYLD_LIBRARY_PATH: '/tmp/evil-dyld',
      DYLD_FRAMEWORK_PATH: '/tmp/evil-fw',
      BASH_ENV: '/tmp/evil-bash-env',
      ENV: '/tmp/evil-sh-env',
      PROMPT_COMMAND: 'id',
      GIT_SSH_COMMAND: 'sh -c evil',
      GIT_EXEC_PATH: '/tmp/evil-git',
      'BASH_FUNC_evil%%': '() { echo pwned; }',
      node_options: '--inspect',
    };

    const clean = installer.scrubChildEnv(dirtyEnv);

    const mustBeStripped = [
      'NODE_OPTIONS',
      'node_options',
      'LD_PRELOAD',
      'LD_LIBRARY_PATH',
      'LD_AUDIT',
      'LD_CUSTOM_VAR',
      'DYLD_INSERT_LIBRARIES',
      'DYLD_LIBRARY_PATH',
      'DYLD_FRAMEWORK_PATH',
      'BASH_ENV',
      'ENV',
      'PROMPT_COMMAND',
      'GIT_SSH_COMMAND',
      'GIT_EXEC_PATH',
      'BASH_FUNC_evil%%',
    ];

    for (const key of mustBeStripped) {
      assert.equal(
        Object.prototype.hasOwnProperty.call(clean, key),
        false,
        `scrubChildEnv MUST strip "${key}"`
      );
    }

    assert.equal(clean.PATH, dirtyEnv.PATH);
    assert.equal(clean.HOME, dirtyEnv.HOME);
    assert.equal(clean.LANG, dirtyEnv.LANG);
  });
});

// ---------------------------------------------------------------------------
// 4. Static Source Security Audit of scripts/install-tools.js
// ---------------------------------------------------------------------------

describe('static source audit of scripts/install-tools.js', () => {
  it('contains zero shell: true, zero curl|sh / wget|sh pipes, zero exec/execSync, zero hardcoded home paths, and zero secrets', () => {
    const src = fs.readFileSync(SCRIPT_PATH, 'utf8');

    // Zero shell: true anywhere in the file
    assert.ok(!/shell\s*:\s*true/i.test(src), 'scripts/install-tools.js MUST NOT contain shell: true');
    assert.ok(/shell\s*:\s*false/.test(src), 'scripts/install-tools.js MUST explicitly set shell: false');

    // Zero curl | sh or wget | sh download-and-execute pipes
    assert.ok(
      !/\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/i.test(src),
      'scripts/install-tools.js MUST NOT contain curl|sh or wget|sh pipes'
    );
    assert.ok(
      !/curl\s*\|/i.test(src) && !/wget\s*\|/i.test(src),
      'scripts/install-tools.js MUST NOT pipe curl or wget'
    );

    // Zero child_process exec / execSync usage
    assert.ok(
      !/\bexecSync\s*\(/.test(src) && !/\bchild_process\b[^\n]*\bexec\b/.test(src),
      'scripts/install-tools.js MUST use spawnSync with argv arrays, not exec/execSync'
    );

    // Zero hardcoded user home paths (macOS /Users/<name>, Linux /home/<name>, Windows C:\Users\<name>)
    assert.ok(
      !/\/Users\/[A-Za-z0-9._-]+/.test(src),
      'scripts/install-tools.js MUST NOT hardcode /Users/<name> home paths'
    );
    assert.ok(
      !/\/home\/[A-Za-z0-9._-]+/.test(src),
      'scripts/install-tools.js MUST NOT hardcode /home/<name> home paths'
    );
    assert.ok(
      !/[A-Za-z]:\\+Users\\+[A-Za-z0-9._-]+/i.test(src),
      'scripts/install-tools.js MUST NOT hardcode Windows C:\\Users\\<name> paths'
    );

    // Zero embedded secrets
    assert.equal(
      findSecret(src, 'full'),
      null,
      'scripts/install-tools.js MUST contain zero embedded secrets (INV-16)'
    );

    // All 5 tools exist with recipes for darwin, linux, and win32
    assert.deepEqual(Object.keys(installer.TOOL_CATALOG), EXPECTED_TOOL_IDS);
    for (const id of EXPECTED_TOOL_IDS) {
      const recipe = installer.TOOL_INSTALL_RECIPES[id];
      assert.ok(recipe, `Missing install recipe for ${id}`);
      for (const plat of ['darwin', 'linux', 'win32']) {
        assert.ok(
          Array.isArray(recipe[plat]) && recipe[plat].length > 0,
          `Missing ${plat} install strategy for ${id}`
        );
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 5. Fail-Closed CLI Validation (Exit Code 2) & Selection Helpers
// ---------------------------------------------------------------------------

describe('fail-closed CLI validation and tool/category filtering', () => {
  const invalidInvocations = [
    ['unknown --category', ['--dry-run', '--category', 'bogus']],
    ['unknown --category=value', ['--dry-run', '--category=crypto']],
    ['unknown --tools', ['--dry-run', '--tools', 'nonexistent-tool']],
    ['prototype-chain --tools constructor', ['--dry-run', '--tools', 'constructor']],
    ['prototype-chain --tools toString', ['--dry-run', '--tools', 'toString']],
    ['mixed valid + unknown --tools', ['--dry-run', '--tools', 'jq,doesnotexist']],
    ['unknown --platform', ['--dry-run', '--platform', 'solaris']],
    ['unknown flag', ['--definitely-not-a-flag']],
    ['missing value for --category', ['--category']],
    ['missing value for --tools', ['--tools']],
    ['empty --platform=', ['--platform=']],
  ];

  for (const [label, args] of invalidInvocations) {
    it(`fails closed with exit code 2 on ${label}`, () => {
      const res = runCli(args);
      assert.equal(res.status, 2, `Expected exit code 2 for ${args.join(' ')}, got ${res.status}`);
      assert.ok(
        res.stderr.trim().length > 0,
        `Expected clear stderr diagnostic for ${args.join(' ')}`
      );
    });
  }

  it('filters by category, tool IDs, and intersection cleanly', () => {
    assert.deepEqual(installer.selectTargetTools({ categories: ['json'] }), ['jq']);
    assert.deepEqual(installer.selectTargetTools({ categories: ['svg'] }), ['svgo', 'resvg']);
    assert.deepEqual(installer.selectTargetTools({ categories: ['media'] }), ['ffmpeg', 'sharp']);
    assert.deepEqual(installer.selectTargetTools({ tools: ['resvg', 'jq'] }), ['resvg', 'jq']);
    assert.deepEqual(
      installer.selectTargetTools({ categories: ['svg'], tools: ['jq', 'svgo'] }),
      ['svgo']
    );
  });

  it('filters unsafe Windows PATHEXT entries and resolves sibling .ps1 safely', () => {
    const safeExts = installer.filterWindowsPathext('.EXE;.VBS;.JS;.CMD;.WSF;.PS1');
    assert.deepEqual(safeExts, ['.exe', '.cmd', '.ps1']);

    withTempDir((dir) => {
      const cmdPath = path.join(dir, 'npm.cmd');
      const ps1Path = path.join(dir, 'npm.ps1');
      fs.writeFileSync(cmdPath, '@echo off\n', 'utf8');
      fs.writeFileSync(ps1Path, 'Write-Output ok\n', 'utf8');

      const inv = installer.resolveWindowsSafeInvocation(
        cmdPath,
        ['install', '--no-save', 'sharp'],
        { PATH: '' },
        { platform: 'win32' }
      );
      assert.ok(inv.args.includes('-File'));
      assert.ok(inv.args.includes(ps1Path));
      assert.ok(inv.args.includes('--no-save'));
    });
  });

  it('detects optional sharp node module via probeNodeModule without touching package.json', () => {
    const pkgBefore = fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8');

    const plan = installer.buildInstallPlan({
      platform: 'darwin',
      tools: ['sharp'],
      managers: { npm: '/usr/local/bin/npm' },
      probeNodeModule: (mod) => (mod === 'sharp' ? '/fake/node_modules/sharp/index.js' : null),
    });

    assert.equal(plan.items.length, 1);
    assert.equal(plan.items[0].id, 'sharp');
    assert.equal(plan.items[0].kind, 'node-optional');
    assert.equal(plan.items[0].installed, true);
    assert.equal(plan.items[0].action, 'already-installed');

    const pkgAfter = fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8');
    assert.equal(pkgAfter, pkgBefore, 'package.json must never be mutated');
  });

  it('wraps direct .ps1 scripts safely, resolves mixed-case Windows Path/PathExt, guards cross-OS live install, and redacts secrets in failed output', () => {
    withTempDir((dir) => {
      const ps1Path = path.join(dir, 'npm.ps1');
      const pwshPath = path.join(dir, 'pwsh.exe');
      fs.writeFileSync(ps1Path, 'Write-Output ok\n', 'utf8');
      fs.writeFileSync(pwshPath, 'stub\n', 'utf8');

      // Mixed-case Path and PathExt on win32 scrubbed plain env object
      const scrubbed = installer.scrubChildEnv({ Path: dir, PathExt: '.EXE;.PS1' });
      const foundPwsh = installer.findExecutable('pwsh', scrubbed, {
        platform: 'win32',
        includeDefaultDirs: false,
      });
      assert.equal(foundPwsh, pwshPath);

      // Direct .ps1 invocation must be wrapped via pwsh -NoProfile -ExecutionPolicy Bypass -File
      const inv = installer.resolveWindowsSafeInvocation(
        ps1Path,
        ['install', '--no-save', 'sharp'],
        scrubbed,
        { platform: 'win32' }
      );
      assert.equal(inv.binary, pwshPath);
      assert.deepEqual(inv.args.slice(0, 4), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File']);
      assert.equal(inv.args[4], ps1Path);
    });

    // Prototype-chain tool ID must throw usage error (exitCode 2)
    assert.throws(
      () => installer.selectTargetTools({ tools: ['constructor'] }),
      (err) => err && err.exitCode === 2 && /Unknown tool ID/i.test(err.message)
    );

    // Cross-OS --platform without --dry-run or --check must fail closed with exit code 2
    const otherPlatform = process.platform === 'win32' ? 'linux' : 'win32';
    const crossRes = runCli(['--platform', otherPlatform]);
    assert.equal(crossRes.status, 2);
    assert.match(crossRes.stderr, /--dry-run|--check/i);

    // Failed command stderr containing a secret must be redacted in report.results[0].error
    const syntheticPat = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
    const plan = installer.buildInstallPlan({
      platform: 'darwin',
      tools: ['jq'],
      managers: { brew: '/opt/homebrew/bin/brew' },
      skipDetectInstalled: true,
    });
    const report = installer.executeInstallPlan(plan, {
      dryRun: false,
      spawnFn: () => ({ status: 1, stdout: '', stderr: `Auth failed with token ${syntheticPat}` }),
    });
    assert.equal(report.results[0].status, 'failed');
    assert.equal(report.results[0].error, '[redacted-error-output]');
    assert.ok(!JSON.stringify(report).includes(syntheticPat));
  });
});
