'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const {
  PERSONA_ID,
  DEFAULT_INTERVAL_HOURS,
  LOCK_STALE_MS,
  MAX_AUTO_UPDATE_CLI_BYTES,
  HARDENED_GIT_FLAGS,
  GITHUB_LATEST_RELEASE_URL,
  normalizeSemver,
  compareSemver,
  parseIntervalHours,
  isRunningInCliHarness,
  resolveAutoUpdatePaths,
  detectFlashMobDeferral,
  readAutoUpdateState,
  writeAutoUpdateState,
  updateAutoUpdateConfig,
  isUpdateCheckDue,
  tryAcquireUpdateLock,
  fetchJsonHttps,
  fetchLatestReleaseVersion,
  verifyClonedManifestMatchesTag,
  applyCloutChaserUpdate,
  checkAndMaybeAutoUpdate,
  maybeSpawnBackgroundUpdateCheck,
  getAutoUpdateStatusSummary,
  runAutoUpdateCli,
} = require('../lib/auto-update');
const sessionStart = require('../hooks/session-start');

const REPO_ROOT = path.resolve(__dirname, '..');

function makeTempDir(prefix = 'cloutchaser-auto-upd-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createCleanEnv(cfgDir, extra = {}) {
  const base = { ...process.env };
  for (const key of [
    'CREW_HARNESS',
    'CREW_APP',
    'CREW_RUN_ID',
    'CREW_ACTIVE_PERSONA',
    'CREW_SOLO_PERSONA',
    'CREW_ENABLED',
    'CREW_EAGER_LOAD',
    'CREW_ENCLAVE',
    'CREW_NO_NETWORK',
    'CREW_AUTO_UPDATE',
    'CREW_AUTO_UPDATE_PERSONAS',
    'CREW_AUTO_UPDATE_ALLOW_IN_TEST',
    'CLOUTCHASER_AUTO_UPDATE',
    'CLOUTCHASER_LEVEL',
    'CLAUDE_PLUGIN_ROOT',
    'CLAUDECODE',
    'CLAUDE_CODE_ENTRYPOINT',
    'CODEX_THREAD_ID',
    'CODEX_SANDBOX',
    'CODEX_CI',
    'ANTIGRAVITY_CLI',
    'AGY_SESSION_ID',
    'ANTIGRAVITY_SESSION_ID',
    'ANTIGRAVITY_CONVERSATION_ID',
    'ANTIGRAVITY_AGENT',
    'AGY_CONFIG_DIR',
    'GROK_SESSION_ID',
    'GROK_HOOK_EVENT',
    'GROK_WORKSPACE_ROOT',
    'GROK_LEADER_SOCKET',
    'CURSOR_PLUGIN_ROOT',
    'CURSOR_AGENT',
    'CURSOR_TRACE_ID',
    'GEMINI_CLI',
    'GEMINI_EXTENSION_ROOT',
    'GEMINI_EXTENSION_DIR',
    'COPILOT_CLI',
    'GITHUB_COPILOT_CLI',
    'OPENCODE',
    'OPENCODE_SESSION_ID',
    'KILO_SESSION_ID',
    'PI_CODING_AGENT',
    'PI_CODING_AGENT_DIR',
    'OMP_SESSION_ID',
  ]) {
    delete base[key];
  }
  return { ...base, CREW_CONFIG_DIR: cfgDir, ...extra };
}

function writeFakePkg(dir, version = '0.2.3') {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'cloutchaser', version }, null, 2),
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'crew-persona.json'),
    JSON.stringify({ id: 'cloutchaser', version }, null, 2),
    'utf8'
  );
}

test('1. semver comparison, 24-hour default cadence validation, and due-time math', () => {
  assert.equal(PERSONA_ID, 'cloutchaser');
  assert.equal(DEFAULT_INTERVAL_HOURS, 24);
  assert.equal(GITHUB_LATEST_RELEASE_URL, 'https://api.github.com/repos/openasocket/CloutChaser/releases/latest');

  assert.equal(normalizeSemver('v0.2.4'), '0.2.4');
  assert.equal(normalizeSemver('0.2.3'), '0.2.3');
  assert.equal(normalizeSemver('not-a-version'), null);
  assert.equal(normalizeSemver('0.2.4; rm -rf /'), null);

  assert.equal(compareSemver('0.2.4', '0.2.3'), 1);
  assert.equal(compareSemver('0.2.3', '0.2.3'), 0);
  assert.equal(compareSemver('0.2.2', '0.2.3'), -1);
  assert.equal(compareSemver('1.0.0', '0.99.99'), 1);
  assert.equal(compareSemver('0.2.4', '0.2.4-rc.1'), 1);

  assert.equal(parseIntervalHours(undefined), 24);
  assert.equal(parseIntervalHours(1), 1);
  assert.equal(parseIntervalHours(24), 24);
  assert.equal(parseIntervalHours(168), 168);
  assert.throws(() => parseIntervalHours(0), /Invalid auto-update interval/i);
  assert.throws(() => parseIntervalHours(169), /Invalid auto-update interval/i);
  assert.throws(() => parseIntervalHours(12.5), /Invalid auto-update interval/i);
  assert.throws(() => parseIntervalHours('abc'), /Invalid auto-update interval/i);

  const baseMs = Date.parse('2026-12-12T00:00:00.000Z');
  const dayMs = 24 * 60 * 60 * 1000;

  // Never checked -> due immediately
  assert.equal(isUpdateCheckDue({ enabled: true, intervalHours: 24, lastCheckedAt: null }, baseMs).due, true);

  // Checked 23h 59m ago -> NOT due
  assert.equal(
    isUpdateCheckDue(
      { enabled: true, intervalHours: 24, lastCheckedAt: new Date(baseMs).toISOString() },
      baseMs + dayMs - 60_000
    ).due,
    false
  );

  // Checked exactly 24h ago -> DUE
  assert.equal(
    isUpdateCheckDue(
      { enabled: true, intervalHours: 24, lastCheckedAt: new Date(baseMs).toISOString() },
      baseMs + dayMs
    ).due,
    true
  );

  // Disabled -> NEVER due
  assert.equal(
    isUpdateCheckDue({ enabled: false, intervalHours: 24, lastCheckedAt: null }, baseMs).due,
    false
  );
});

test('2. atomic 0o600 state persistence, symlink fail-closed checks, and env kill-switches', () => {
  const tmp = makeTempDir('cloutchaser-auto-upd-state-');
  const cfgDir = path.join(tmp, 'crew-cfg');
  const fakeRoot = path.join(tmp, 'pkg');
  writeFakePkg(fakeRoot, '0.2.3');

  try {
    const env = createCleanEnv(cfgDir, { CLAUDECODE: '1' });
    const paths = resolveAutoUpdatePaths(env);
    assert.equal(paths.statePath, path.join(cfgDir, 'auto-update', 'cloutchaser.json'));
    assert.equal(paths.lockPath, path.join(cfgDir, 'auto-update', 'cloutchaser.lock'));

    const saved = writeAutoUpdateState(
      {
        enabled: true,
        intervalHours: 48,
        latestVersion: '0.2.4',
        lastCheckStatus: 'up_to_date',
      },
      { env, rootDir: fakeRoot }
    );
    assert.equal(saved.intervalHours, 48);
    assert.equal(fs.existsSync(paths.statePath), true);
    if (process.platform !== 'win32') {
      const mode = fs.lstatSync(paths.statePath).mode & 0o777;
      assert.equal(mode, 0o600, 'auto-update state file must be written with 0o600 permissions');
    }

    // CREW_AUTO_UPDATE=0 and CLOUTCHASER_AUTO_UPDATE=0 both force enabled=false
    const killedGlobal = readAutoUpdateState({
      env: createCleanEnv(cfgDir, { CREW_AUTO_UPDATE: '0' }),
      rootDir: fakeRoot,
    });
    assert.equal(killedGlobal.enabled, false);

    const killedPersona = readAutoUpdateState({
      env: createCleanEnv(cfgDir, { CLOUTCHASER_AUTO_UPDATE: 'false' }),
      rootDir: fakeRoot,
    });
    assert.equal(killedPersona.enabled, false);

    // Symlinked state file -> fail-closed on write
    const decoy = path.join(tmp, 'decoy.json');
    fs.writeFileSync(decoy, 'do-not-overwrite\n', 'utf8');
    fs.unlinkSync(paths.statePath);
    fs.symlinkSync(decoy, paths.statePath);
    assert.throws(
      () => writeAutoUpdateState({ enabled: false }, { env, rootDir: fakeRoot }),
      /symlink/i
    );
    assert.equal(fs.readFileSync(decoy, 'utf8'), 'do-not-overwrite\n');

    // Symlinked auto-update directory -> fail-closed on write & lock
    fs.rmSync(paths.autoUpdateDir, { recursive: true, force: true });
    const decoyDir = path.join(tmp, 'decoy-dir');
    fs.mkdirSync(decoyDir, { recursive: true });
    fs.symlinkSync(decoyDir, paths.autoUpdateDir);
    assert.throws(
      () => writeAutoUpdateState({ enabled: true }, { env, rootDir: fakeRoot }),
      /symlink/i
    );
    assert.equal(tryAcquireUpdateLock(paths.lockPath, cfgDir), null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('3. CrewFlashMob deferral defers when flashmob.json exists and persona updates are enabled, and runs solo otherwise', async () => {
  const tmp = makeTempDir('cloutchaser-auto-upd-defer-');
  const cfgDir = path.join(tmp, 'crew-cfg');
  const fakeRoot = path.join(tmp, 'pkg');
  writeFakePkg(fakeRoot, '0.2.3');

  try {
    const env = createCleanEnv(cfgDir, { ANTIGRAVITY_CLI: '1' });
    const paths = resolveAutoUpdatePaths(env);
    const t0 = Date.parse('2026-12-12T10:00:00.000Z');

    // (a) No flashmob.json -> solo mode (not deferred)
    assert.equal(detectFlashMobDeferral(env).deferred, false);
    assert.equal(detectFlashMobDeferral(env).reason, 'flashmob_not_installed');

    // (b) Install flashmob.json with no auto-update.json (CrewFlashMob defaults: enabled=true, updatePersonas=true)
    fs.mkdirSync(path.dirname(paths.flashmobRegistryPath), { recursive: true });
    fs.writeFileSync(
      paths.flashmobRegistryPath,
      JSON.stringify({ id: 'flashmob', version: '0.8.9' }),
      'utf8'
    );

    const defDefault = detectFlashMobDeferral(env);
    assert.equal(defDefault.deferred, true);
    assert.equal(defDefault.reason, 'deferred_to_flashmob');

    // Both checkAndMaybeAutoUpdate and maybeSpawnBackgroundUpdateCheck must defer with 0 network / 0 spawn
    const deferredRes = await checkAndMaybeAutoUpdate({
      env,
      rootDir: fakeRoot,
      nowMs: t0,
      force: true,
      fetchLatest: async () => {
        throw new Error('fetchLatest MUST NOT be called when deferred to CrewFlashMob');
      },
      applyUpdate: async () => {
        throw new Error('applyUpdate MUST NOT be called when deferred to CrewFlashMob');
      },
    });
    assert.equal(deferredRes.ok, true);
    assert.equal(deferredRes.checked, false);
    assert.equal(deferredRes.updated, false);
    assert.equal(deferredRes.status, 'deferred_to_flashmob');
    assert.equal(deferredRes.deferredTo, 'crew-flashmob');

    const deferredSpawn = maybeSpawnBackgroundUpdateCheck({
      env,
      rootDir: fakeRoot,
      nowMs: t0,
      allowInTest: true,
      spawn: () => {
        throw new Error('spawn MUST NOT be called when deferred to CrewFlashMob');
      },
    });
    assert.equal(deferredSpawn.spawned, false);
    assert.equal(deferredSpawn.reason, 'deferred_to_flashmob');

    const summaryDef = getAutoUpdateStatusSummary({ env, rootDir: fakeRoot, nowMs: t0 });
    assert.equal(summaryDef.deferredToFlashMob, true);
    assert.equal(summaryDef.status, 'deferred_to_flashmob');
    assert.equal(summaryDef.checkDue, false);

    // (c) CrewFlashMob auto-update.json has enabled=true & updatePersonas=true -> still defers
    fs.writeFileSync(
      paths.flashmobConfigPath,
      JSON.stringify({ enabled: true, updatePersonas: true, intervalHours: 8 }),
      'utf8'
    );
    assert.equal(detectFlashMobDeferral(env).deferred, true);

    // (d) CrewFlashMob disables updatePersonas -> CloutChaser resumes solo 24h auto-update!
    fs.writeFileSync(
      paths.flashmobConfigPath,
      JSON.stringify({ enabled: true, updatePersonas: false, intervalHours: 8 }),
      'utf8'
    );
    assert.equal(detectFlashMobDeferral(env).deferred, false);
    assert.equal(detectFlashMobDeferral(env).reason, 'flashmob_personas_disabled');

    let fetchCount = 0;
    let applyCount = 0;
    const soloRes = await checkAndMaybeAutoUpdate({
      env,
      rootDir: fakeRoot,
      nowMs: t0,
      fetchLatest: async () => {
        fetchCount += 1;
        return { ok: true, version: '0.2.4', source: 'mock' };
      },
      applyUpdate: async () => {
        applyCount += 1;
        return { ok: true, method: 'mock', installedVersion: '0.2.4' };
      },
    });
    assert.equal(soloRes.ok, true);
    assert.equal(soloRes.updated, true);
    assert.equal(soloRes.status, 'updated');
    assert.equal(fetchCount, 1);
    assert.equal(applyCount, 1);

    // (e) CrewFlashMob disables enabled=false -> CloutChaser does NOT defer
    fs.writeFileSync(
      paths.flashmobConfigPath,
      JSON.stringify({ enabled: false, updatePersonas: true, intervalHours: 8 }),
      'utf8'
    );
    assert.equal(detectFlashMobDeferral(env).deferred, false);
    assert.equal(detectFlashMobDeferral(env).reason, 'flashmob_disabled');

    // (f) CREW_AUTO_UPDATE_PERSONAS=0 env disables CrewFlashMob persona updates -> does NOT defer
    fs.writeFileSync(
      paths.flashmobConfigPath,
      JSON.stringify({ enabled: true, updatePersonas: true, intervalHours: 8 }),
      'utf8'
    );
    const envNoPersonas = createCleanEnv(cfgDir, {
      ANTIGRAVITY_CLI: '1',
      CREW_AUTO_UPDATE_PERSONAS: '0',
    });
    assert.equal(detectFlashMobDeferral(envNoPersonas).deferred, false);

    // (g) Symlinked flashmob.json -> fail-closed (not trusted as CrewFlashMob registration)
    const fakeReg = path.join(tmp, 'evil-flashmob.json');
    fs.writeFileSync(fakeReg, '{}', 'utf8');
    fs.unlinkSync(paths.flashmobRegistryPath);
    fs.symlinkSync(fakeReg, paths.flashmobRegistryPath);
    assert.equal(detectFlashMobDeferral(env).deferred, false);
    assert.equal(detectFlashMobDeferral(env).reason, 'flashmob_registry_unsafe');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('4. 24h throttle, Crew Desktop (CREW_APP=1), enclave/no-network, and NODE_TEST_CONTEXT guards', async () => {
  const tmp = makeTempDir('cloutchaser-auto-upd-guards-');
  const cfgDir = path.join(tmp, 'crew-cfg');
  const fakeRoot = path.join(tmp, 'pkg');
  writeFakePkg(fakeRoot, '0.2.3');

  try {
    const t0 = Date.parse('2026-12-12T00:00:00.000Z');

    // (a) Crew Desktop (`CREW_APP=1`) -> non-CLI even if explicit harness or CLAUDECODE is set
    const desktopEnv = createCleanEnv(cfgDir, { CREW_APP: '1', CLAUDECODE: '1' });
    assert.equal(isRunningInCliHarness(desktopEnv).isCliHarness, false);
    assert.equal(isRunningInCliHarness(desktopEnv, 'claude').isCliHarness, false);
    assert.equal(isRunningInCliHarness(desktopEnv).harness, 'crew');

    let applyCalls = 0;
    const desktopRes = await checkAndMaybeAutoUpdate({
      env: desktopEnv,
      rootDir: fakeRoot,
      nowMs: t0,
      fetchLatest: async () => ({ ok: true, version: '0.2.4', source: 'mock' }),
      applyUpdate: async () => {
        applyCalls += 1;
        return { ok: true, installedVersion: '0.2.4' };
      },
    });
    assert.equal(desktopRes.ok, true);
    assert.equal(desktopRes.checked, true);
    assert.equal(desktopRes.updated, false);
    assert.equal(desktopRes.updateAvailable, true);
    assert.equal(desktopRes.status, 'skipped_non_cli');
    assert.equal(applyCalls, 0);

    // (b) 12h later in Claude Code CLI -> throttled (< 24h)
    let fetchCalls = 0;
    const claudeEnv = createCleanEnv(cfgDir, { CLAUDECODE: '1' });
    const throttledRes = await checkAndMaybeAutoUpdate({
      env: claudeEnv,
      rootDir: fakeRoot,
      nowMs: t0 + 12 * 60 * 60 * 1000,
      fetchLatest: async () => {
        fetchCalls += 1;
        return { ok: true, version: '0.2.4', source: 'mock' };
      },
      applyUpdate: async () => {
        applyCalls += 1;
        return { ok: true, installedVersion: '0.2.4' };
      },
    });
    assert.equal(throttledRes.checked, false);
    assert.equal(throttledRes.reason, 'not_due');
    assert.equal(fetchCalls, 0);
    assert.equal(applyCalls, 0);

    // (c) 24h later in Claude Code CLI -> due -> applies update automatically
    const updatedRes = await checkAndMaybeAutoUpdate({
      env: claudeEnv,
      rootDir: fakeRoot,
      nowMs: t0 + 24 * 60 * 60 * 1000,
      fetchLatest: async () => {
        fetchCalls += 1;
        return { ok: true, version: '0.2.4', source: 'mock' };
      },
      applyUpdate: async ({ latestVersion, harness }) => {
        applyCalls += 1;
        assert.equal(latestVersion, '0.2.4');
        assert.equal(harness, 'claude');
        return { ok: true, method: 'mock-install', installedVersion: '0.2.4' };
      },
    });
    assert.equal(updatedRes.ok, true);
    assert.equal(updatedRes.updated, true);
    assert.equal(updatedRes.status, 'updated');
    assert.equal(updatedRes.previousVersion, '0.2.3');
    assert.equal(updatedRes.installedVersion, '0.2.4');
    assert.equal(fetchCalls, 1);
    assert.equal(applyCalls, 1);

    // (d) Enclave & no-network hard-block even with force=true
    for (const extra of [{ CREW_ENCLAVE: '1' }, { CREW_NO_NETWORK: '1' }]) {
      const blockedEnv = createCleanEnv(cfgDir, { CLAUDECODE: '1', ...extra });
      const blocked = await checkAndMaybeAutoUpdate({
        env: blockedEnv,
        rootDir: fakeRoot,
        nowMs: t0 + 72 * 60 * 60 * 1000,
        force: true,
        fetchLatest: async () => {
          throw new Error('fetchLatest MUST NOT be called in enclave/no-network mode');
        },
      });
      assert.equal(blocked.checked, false);
      assert.equal(blocked.status, 'skipped_enclave');

      const spawnBlocked = maybeSpawnBackgroundUpdateCheck({
        env: blockedEnv,
        nowMs: t0 + 72 * 60 * 60 * 1000,
        allowInTest: true,
        spawn: () => {
          throw new Error('spawn MUST NOT be called in enclave/no-network mode');
        },
      });
      assert.equal(spawnBlocked.spawned, false);
      assert.equal(spawnBlocked.reason, 'enclave');
    }

    // (e) NODE_TEST_CONTEXT guard blocks background spawn by default
    const testCtxSpawn = maybeSpawnBackgroundUpdateCheck({
      env: createCleanEnv(cfgDir, { CLAUDECODE: '1', NODE_TEST_CONTEXT: 'child-v8' }),
      nowMs: t0 + 72 * 60 * 60 * 1000,
      spawn: () => {
        throw new Error('spawn MUST NOT run under NODE_TEST_CONTEXT');
      },
    });
    assert.equal(testCtxSpawn.spawned, false);
    assert.equal(testCtxSpawn.reason, 'test_context');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('5. HTTPS-only validation, dirty git worktree guard, hardened standalone clone flags, and lockfile stale guard', async () => {
  const tmp = makeTempDir('cloutchaser-auto-upd-git-');
  const cfgDir = path.join(tmp, 'crew-cfg');
  const repo = path.join(tmp, 'repo');
  const env = createCleanEnv(cfgDir, { CODEX_THREAD_ID: 'thr-1' });

  try {
    // (a) Non-HTTPS URLs rejected before opening any socket
    await assert.rejects(
      () => fetchJsonHttps('http://api.github.com/repos/openasocket/CloutChaser/releases/latest'),
      /Refusing non-HTTPS/i
    );
    await assert.rejects(
      () => fetchJsonHttps('file:///etc/passwd'),
      /Refusing non-HTTPS/i
    );

    // (b) fetchLatestReleaseVersion validates semver strictly and queries CloutChaser repo URL
    let capturedUrl = null;
    const okLatest = await fetchLatestReleaseVersion({
      env,
      noGitFallback: true,
      fetchJson: async (url) => {
        capturedUrl = url;
        return { tag_name: 'v0.2.4' };
      },
    });
    assert.equal(capturedUrl, GITHUB_LATEST_RELEASE_URL);
    assert.equal(okLatest.ok, true);
    assert.equal(okLatest.version, '0.2.4');

    const badTag = await fetchLatestReleaseVersion({
      env,
      noGitFallback: true,
      fetchJson: async () => ({ tag_name: 'not-semver;id' }),
    });
    assert.equal(badTag.ok, false);

    // (c) Dirty local git checkout refuses overwrite and reports update_available
    fs.mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/openasocket/CloutChaser.git'], {
      cwd: repo,
      stdio: 'ignore',
    });
    writeFakePkg(repo, '0.2.3');
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    fs.writeFileSync(path.join(repo, 'dirty.txt'), 'uncommitted\n', 'utf8');
    const dirtyApply = applyCloutChaserUpdate({ latestVersion: '0.2.4', rootDir: repo, env });
    assert.equal(dirtyApply.ok, false);
    assert.equal(dirtyApply.skippedDirtyWorktree, true);
    assert.match(dirtyApply.error, /uncommitted changes/i);

    const dirtyCheck = await checkAndMaybeAutoUpdate({
      env,
      rootDir: repo,
      force: true,
      fetchLatest: async () => ({ ok: true, version: '0.2.4', source: 'mock' }),
    });
    assert.equal(dirtyCheck.ok, true);
    assert.equal(dirtyCheck.updated, false);
    assert.equal(dirtyCheck.updateAvailable, true);
    assert.equal(dirtyCheck.status, 'update_available');
    assert.equal(fs.readFileSync(path.join(repo, 'dirty.txt'), 'utf8'), 'uncommitted\n');

    // (d) Standalone shallow-clone verifies hardened flags + manifest version match + install-all --no-pull
    assert.ok(HARDENED_GIT_FLAGS.includes('core.hooksPath=/dev/null'));
    assert.ok(HARDENED_GIT_FLAGS.includes('core.symlinks=false'));
    assert.ok(HARDENED_GIT_FLAGS.includes('protocol.file.allow=never'));

    const standaloneRoot = path.join(tmp, 'standalone-install');
    writeFakePkg(standaloneRoot, '0.2.3');
    const gitInvocations = [];
    let installRan = false;

    const standaloneOk = applyCloutChaserUpdate({
      latestVersion: '0.2.4',
      rootDir: standaloneRoot,
      env,
      runGit: (args) => {
        gitInvocations.push(args);
        const cloneDir = args[args.length - 1];
        writeFakePkg(cloneDir, '0.2.4');
        fs.mkdirSync(path.join(cloneDir, 'scripts'), { recursive: true });
        fs.writeFileSync(path.join(cloneDir, 'scripts', 'install-all.js'), '// stub\n', 'utf8');
        return { ok: true, status: 0, stdout: '', stderr: '' };
      },
      runInstall: (scriptPath) => {
        installRan = true;
        assert.match(scriptPath, /scripts[\\/]install-all\.js$/);
        return { ok: true, status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(standaloneOk.ok, true);
    assert.equal(standaloneOk.method, 'release-clone-install');
    assert.equal(standaloneOk.installedVersion, '0.2.4');
    assert.equal(installRan, true);
    assert.deepEqual(gitInvocations[0].slice(0, 5), [
      'clone',
      '--depth',
      '1',
      '--branch',
      'v0.2.4',
    ]);

    // Manifest version mismatch fails closed before running install-all.js
    const mismatchDir = path.join(tmp, 'mismatch');
    writeFakePkg(mismatchDir, '0.2.3');
    const mismatchRes = verifyClonedManifestMatchesTag(mismatchDir, '0.2.4');
    assert.equal(mismatchRes.ok, false);
    assert.match(mismatchRes.error, /version mismatch/i);

    let installCalledOnMismatch = false;
    const standaloneMismatch = applyCloutChaserUpdate({
      latestVersion: '0.2.4',
      rootDir: standaloneRoot,
      env,
      runGit: (args) => {
        const cloneDir = args[args.length - 1];
        writeFakePkg(cloneDir, '0.2.3');
        fs.mkdirSync(path.join(cloneDir, 'scripts'), { recursive: true });
        fs.writeFileSync(path.join(cloneDir, 'scripts', 'install-all.js'), '// stub\n', 'utf8');
        return { ok: true, status: 0, stdout: '', stderr: '' };
      },
      runInstall: () => {
        installCalledOnMismatch = true;
        return { ok: true, status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(standaloneMismatch.ok, false);
    assert.equal(installCalledOnMismatch, false);

    // (e) Exclusive wx lockfile blocks concurrent run, and >5m stale lock recovers cleanly
    const { lockPath } = resolveAutoUpdatePaths(env);
    const tLock = Date.now();
    const release1 = tryAcquireUpdateLock(lockPath, cfgDir, tLock);
    assert.equal(typeof release1, 'function');
    assert.equal(tryAcquireUpdateLock(lockPath, cfgDir, tLock + 1000), null);

    const lockedCheck = await checkAndMaybeAutoUpdate({
      env,
      rootDir: standaloneRoot,
      force: true,
      nowMs: tLock + 1000,
      fetchLatest: async () => {
        throw new Error('fetchLatest MUST NOT run while locked');
      },
    });
    assert.equal(lockedCheck.checked, false);
    assert.equal(lockedCheck.status, 'locked');

    // After 5m stale window, lock is reclaimed cleanly
    const releaseStale = tryAcquireUpdateLock(lockPath, cfgDir, tLock + LOCK_STALE_MS + 1000);
    assert.equal(typeof releaseStale, 'function');
    releaseStale();
    assert.equal(fs.existsSync(lockPath), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('6. SessionStart hook wiring, non-blocking background spawn, and CLI status/config/check', async () => {
  const tmp = makeTempDir('cloutchaser-auto-upd-cli-');
  const cfgDir = path.join(tmp, 'crew-cfg');
  const env = createCleanEnv(cfgDir, { ANTIGRAVITY_CLI: '1' });

  try {
    const t0 = Date.parse('2026-12-12T00:00:00.000Z');
    const spawnedCalls = [];
    let unrefCalled = false;
    const mockSpawn = (cmd, args, opts) => {
      spawnedCalls.push({ cmd, args, opts });
      return {
        unref() {
          unrefCalled = true;
        },
      };
    };

    // (a) Hook trigger spawns detached unref'd background updater when due in CLI harness
    const first = sessionStart.triggerSoloAutoUpdateCheck(
      { session_id: 's1', cwd: tmp },
      env,
      { nowMs: t0, allowInTest: true, spawn: mockSpawn }
    );
    assert.equal(first.spawned, true);
    assert.equal(first.harness, 'antigravity');
    assert.equal(unrefCalled, true);
    assert.equal(spawnedCalls.length, 1);
    assert.deepEqual(spawnedCalls[0].args.slice(-4), [
      'check',
      '--background',
      '--harness',
      'antigravity',
    ]);
    assert.equal(spawnedCalls[0].opts.detached, true);
    assert.equal(spawnedCalls[0].opts.stdio, 'ignore');
    assert.equal(spawnedCalls[0].opts.shell, false);

    // (b) After recording a recent check, 12h later does NOT spawn; 24h later DOES spawn
    writeAutoUpdateState(
      {
        enabled: true,
        intervalHours: 24,
        lastCheckedAt: new Date(t0).toISOString(),
        lastCheckStatus: 'up_to_date',
      },
      { env }
    );
    const tooSoon = sessionStart.triggerSoloAutoUpdateCheck(
      { session_id: 's1', cwd: tmp },
      env,
      { nowMs: t0 + 12 * 60 * 60 * 1000, allowInTest: true, spawn: mockSpawn }
    );
    assert.equal(tooSoon.spawned, false);
    assert.equal(tooSoon.reason, 'not_due');
    assert.equal(spawnedCalls.length, 1);

    const after24h = sessionStart.triggerSoloAutoUpdateCheck(
      { session_id: 's1', cwd: tmp },
      env,
      { nowMs: t0 + 24 * 60 * 60 * 1000, allowInTest: true, spawn: mockSpawn }
    );
    assert.equal(after24h.spawned, true);
    assert.equal(spawnedCalls.length, 2);

    // (c) Real hooks/session-start.js subprocess in standby mode emits exact 0 stdout bytes
    const hookRes = spawnSync(process.execPath, [path.join(REPO_ROOT, 'hooks', 'session-start.js')], {
      input: JSON.stringify({ session_id: 'auto-upd-zero-stdout', cwd: tmp, source: 'startup' }),
      encoding: 'utf8',
      env: { ...env, HOME: tmp, USERPROFILE: tmp },
      timeout: 8000,
      shell: false,
    });
    assert.equal(hookRes.status, 0);
    assert.equal(hookRes.stdout, '');

    // (d) CLI status, config, and check (--background emits 0 bytes)
    const st0 = await runAutoUpdateCli(['status', '--json'], { env, rootDir: REPO_ROOT });
    assert.equal(st0.ok, true);
    assert.ok(Buffer.byteLength(st0.stdout, 'utf8') <= MAX_AUTO_UPDATE_CLI_BYTES);
    const st0Data = JSON.parse(st0.stdout);
    assert.equal(st0Data.enabled, true);
    assert.equal(st0Data.intervalHours, 24);
    assert.equal(st0Data.isCliHarness, true);
    assert.equal(st0Data.deferredToFlashMob, false);

    const cfgOff = await runAutoUpdateCli(['config', '--disable', '--json'], { env, rootDir: REPO_ROOT });
    assert.equal(cfgOff.ok, true);
    assert.equal(JSON.parse(cfgOff.stdout).enabled, false);

    const cfg12 = await runAutoUpdateCli(['config', '--enable', '--interval-hours', '12', '--json'], {
      env,
      rootDir: REPO_ROOT,
    });
    assert.equal(cfg12.ok, true);
    assert.equal(JSON.parse(cfg12.stdout).enabled, true);
    assert.equal(JSON.parse(cfg12.stdout).intervalHours, 12);

    const bgCheck = await runAutoUpdateCli(['check', '--background', '--force'], {
      env,
      rootDir: REPO_ROOT,
      fetchLatest: async () => ({ ok: true, version: '0.2.3', source: 'mock' }),
    });
    assert.equal(bgCheck.ok, true);
    assert.equal(bgCheck.stdout, '');

    await assert.rejects(
      () => runAutoUpdateCli(['config', '--enable', '--disable'], { env, rootDir: REPO_ROOT }),
      /at most one/i
    );

    // (e) scripts/auto-update.js subprocess works cleanly
    const cliSub = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts', 'auto-update.js'), 'status', '--json'],
      { encoding: 'utf8', env, timeout: 8000, shell: false }
    );
    assert.equal(cliSub.status, 0, cliSub.stderr);
    const parsedSub = JSON.parse(cliSub.stdout);
    assert.equal(parsedSub.persona, 'cloutchaser');
    assert.equal(parsedSub.intervalHours, 12);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
