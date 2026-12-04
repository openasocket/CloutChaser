'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ensemble = require('../hooks/ensemble');
const tooling = require('../hooks/tooling');
const activation = require('../hooks/activation');
const lib = require('../hooks/lib');
const memory = require('../hooks/memory');
const ledger = require('../hooks/ledger');

const ROOT = path.resolve(__dirname, '..');

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloutchaser-fs-hardening-'));
  const home = path.join(root, 'home');
  const workspace = path.join(root, 'workspace');
  const configHome = path.join(home, '.config');
  const crewDir = path.join(configHome, 'crew');
  const claudeDir = path.join(home, '.claude');
  const stateDir = path.join(root, 'state');

  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(configHome, { recursive: true });
  fs.mkdirSync(crewDir, { recursive: true });
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });

  const env = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: configHome,
    CREW_CONFIG_DIR: crewDir,
    CLAUDE_CONFIG_DIR: claudeDir,
    CLOUTCHASER_STATE_DIR: stateDir,
    CREW_HARNESS: 'claude',
    PATH: '',
  };

  return { root, home, workspace, configHome, crewDir, claudeDir, stateDir, env };
}

function cleanupSandbox(sb) {
  if (sb && sb.root && fs.existsSync(sb.root)) {
    fs.rmSync(sb.root, { recursive: true, force: true });
  }
}

function listTmpFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
}

describe('Hooks filesystem & JSON hardening (Class 1 / Class 5 / Class 6)', () => {
  let sb;

  beforeEach(() => {
    sb = makeSandbox();
  });

  afterEach(() => {
    cleanupSandbox(sb);
  });

  it('hooks/ensemble.js ignores symlinked, array, and oversized ~/.claude/settings.json safely', () => {
    const settingsPath = path.join(sb.claudeDir, 'settings.json');
    const outsideTarget = path.join(sb.root, 'outside-claude-settings.json');
    fs.writeFileSync(
      outsideTarget,
      JSON.stringify({ enabledPlugins: { 'headhoncho@headhoncho': true } }),
      'utf8'
    );

    // 1. Symlinked settings.json must be ignored
    fs.symlinkSync(outsideTarget, settingsPath);
    let info = ensemble.detectCrewEnsemble('cloutchaser', sb.workspace, sb.env);
    assert.deepEqual(info.installedPeers, ['cloutchaser']);
    fs.unlinkSync(settingsPath);

    // 2. Top-level array JSON must be ignored
    fs.writeFileSync(settingsPath, JSON.stringify(['headhoncho@headhoncho']), 'utf8');
    info = ensemble.detectCrewEnsemble('cloutchaser', sb.workspace, sb.env);
    assert.deepEqual(info.installedPeers, ['cloutchaser']);

    // 3. enabledPlugins as array JSON must be ignored
    fs.writeFileSync(settingsPath, JSON.stringify({ enabledPlugins: ['headhoncho@headhoncho'] }), 'utf8');
    info = ensemble.detectCrewEnsemble('cloutchaser', sb.workspace, sb.env);
    assert.deepEqual(info.installedPeers, ['cloutchaser']);

    // 4. Oversized (>1 MiB) settings.json must be ignored
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({
        enabledPlugins: { 'headhoncho@headhoncho': true },
        padding: 'x'.repeat(1024 * 1024 + 64),
      }),
      'utf8'
    );
    info = ensemble.detectCrewEnsemble('cloutchaser', sb.workspace, sb.env);
    assert.deepEqual(info.installedPeers, ['cloutchaser']);

    // 5. Valid plain-object settings.json still works
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ enabledPlugins: { 'headhoncho@headhoncho': true } }),
      'utf8'
    );
    info = ensemble.detectCrewEnsemble('cloutchaser', sb.workspace, sb.env);
    assert.deepEqual(info.installedPeers, ['headhoncho', 'cloutchaser']);
  });

  it('hooks/tooling.js rejects array/symlinked JSON, writes atomically without .tmp leaks, and uses zero Math.random', () => {
    const toolingSource = fs.readFileSync(path.join(ROOT, 'hooks', 'tooling.js'), 'utf8');
    assert.equal(/\bMath\.random\b/.test(toolingSource), false, 'hooks/tooling.js must not use Math.random()');

    const cfgPath = tooling.cloutchaserConfigPath(sb.env);
    const cfgDir = path.dirname(cfgPath);
    fs.mkdirSync(cfgDir, { recursive: true });

    // Array JSON in config.json and registry.json must be rejected cleanly
    fs.writeFileSync(cfgPath, JSON.stringify(['not-an-object']), 'utf8');
    assert.equal(tooling.readPersistedToolingConfig(sb.env), null);

    fs.writeFileSync(cfgPath, JSON.stringify({ tooling: ['array-tooling'] }), 'utf8');
    assert.equal(tooling.readPersistedToolingConfig(sb.env), null);

    const regPath = path.join(sb.crewDir, 'registry.json');
    fs.writeFileSync(regPath, JSON.stringify(['not-an-object']), 'utf8');
    assert.equal(tooling.readCrewRegistryTooling(sb.env), null);

    fs.writeFileSync(regPath, JSON.stringify({ executiveModel: ['bad'] }), 'utf8');
    assert.equal(tooling.readCrewRegistryTooling(sb.env), null);

    fs.writeFileSync(
      regPath,
      JSON.stringify({ executiveModel: { toolingIntegration: ['bad'] } }),
      'utf8'
    );
    const regResult = tooling.readCrewRegistryTooling(sb.env);
    assert.deepEqual(regResult, {
      sloptimize: null,
      graphNavigation: null,
      sloptimizePromptPath: null,
      graphNavigationPromptPath: null,
    });

    // Symlinked config.json must fail closed on write and leave target untouched + zero .tmp files
    fs.unlinkSync(cfgPath);
    const victim = path.join(sb.root, 'victim-tooling-config.json');
    fs.writeFileSync(victim, '{"untouched":true}\n', 'utf8');
    fs.symlinkSync(victim, cfgPath);

    assert.equal(tooling.readPersistedToolingConfig(sb.env), null);
    assert.throws(
      () => tooling.writePersistedToolingConfig({ sloptimize: 'enabled', graphNavigation: 'disabled' }, { env: sb.env }),
      /symlink/i
    );
    assert.equal(fs.readFileSync(victim, 'utf8'), '{"untouched":true}\n');
    assert.deepEqual(listTmpFiles(cfgDir), []);

    // Normal atomic write succeeds with zero .tmp leftovers
    fs.unlinkSync(cfgPath);
    const writeRes = tooling.writePersistedToolingConfig(
      { sloptimize: 'enabled', graphNavigation: 'disabled' },
      { env: sb.env }
    );
    assert.equal(writeRes.persisted, true);
    assert.deepEqual(listTmpFiles(cfgDir), []);
    const readBack = tooling.readPersistedToolingConfig(sb.env);
    assert.equal(readBack.sloptimize, 'enabled');
    assert.equal(readBack.graphNavigation, 'disabled');
  });

  it('hooks/activation.js rejects array/symlinked state files and writes atomically without .tmp leaks', () => {
    const activationSource = fs.readFileSync(path.join(ROOT, 'hooks', 'activation.js'), 'utf8');
    assert.equal(/\bMath\.random\b/.test(activationSource), false, 'hooks/activation.js must not use Math.random()');

    const sessId = 'act-hardening-sess';
    const actEnv = { ...sb.env, CREW_SESSION_STATE_DIR: sb.stateDir };

    // Write valid state, verify zero .tmp files
    activation.writeCrewSessionState(sessId, { enabled: true, level: 'full' }, actEnv);
    activation.writePersonaSessionState('cloutchaser', sessId, { enabled: true, level: 'paranoid' }, actEnv, sb.stateDir);
    activation.markHydrated('cloutchaser', sessId, sb.stateDir);
    assert.deepEqual(listTmpFiles(sb.stateDir), []);
    assert.equal(activation.isHydrated('cloutchaser', sessId, sb.stateDir), true);

    const stateFiles = fs.readdirSync(sb.stateDir);
    const crewFile = path.join(sb.stateDir, stateFiles.find((f) => f.endsWith('.crew.json')));
    const personaFile = path.join(sb.stateDir, stateFiles.find((f) => f.endsWith('.cloutchaser.activation.json')));
    const hydratedFile = path.join(sb.stateDir, stateFiles.find((f) => f.endsWith('.cloutchaser.hydrated')));

    // Array JSON must be rejected by readCrewSessionState / readPersonaSessionState
    fs.writeFileSync(crewFile, JSON.stringify([{ enabled: true }]), 'utf8');
    fs.writeFileSync(personaFile, JSON.stringify([{ enabled: true }]), 'utf8');
    assert.equal(activation.readCrewSessionState(sessId, actEnv), null);
    assert.equal(activation.readPersonaSessionState('cloutchaser', sessId, actEnv, sb.stateDir), null);

    // Symlinked state files must be refused on read AND must not overwrite symlink target on write
    const victimCrew = path.join(sb.root, 'victim-crew.json');
    const victimHydrated = path.join(sb.root, 'victim-hydrated');
    fs.writeFileSync(victimCrew, '{"enabled":true,"sentinel":"untouched"}\n', 'utf8');
    fs.writeFileSync(victimHydrated, 'untouched', 'utf8');

    fs.unlinkSync(crewFile);
    fs.symlinkSync(victimCrew, crewFile);
    fs.unlinkSync(hydratedFile);
    fs.symlinkSync(victimHydrated, hydratedFile);

    assert.equal(activation.readCrewSessionState(sessId, actEnv), null);
    assert.equal(activation.isHydrated('cloutchaser', sessId, sb.stateDir), false);

    activation.writeCrewSessionState(sessId, { enabled: false }, actEnv);
    activation.markHydrated('cloutchaser', sessId, sb.stateDir);

    assert.equal(fs.readFileSync(victimCrew, 'utf8'), '{"enabled":true,"sentinel":"untouched"}\n');
    assert.equal(fs.readFileSync(victimHydrated, 'utf8'), 'untouched');
    assert.deepEqual(listTmpFiles(sb.stateDir), []);
  });

  it('hooks/lib.js rejects symlinks/arrays in config, level, and guard stats, leaves zero .tmp files, and readInput normalizes non-objects', () => {
    const sessId = 'lib-hardening-sess';
    const levelFile = lib.statePath(sessId, sb.env);
    const statsFile = lib.guardStatsPath(sb.env);
    const cfgFile = path.join(sb.configHome, 'cloutchaser', 'config.json');

    // Array JSON in config.json falls back cleanly to defaults
    fs.mkdirSync(path.dirname(cfgFile), { recursive: true });
    fs.writeFileSync(cfgFile, JSON.stringify(['paranoid']), 'utf8');
    assert.equal(lib.defaultLevel(sb.env), 'full');
    assert.equal(lib.defaultPersona(sb.env), 'victoria');

    // Symlinked session level file: readLevel ignores symlink, writeLevel throws and leaves target untouched + zero .tmp
    const victimLevel = path.join(sb.root, 'victim-level');
    fs.writeFileSync(victimLevel, 'paranoid', 'utf8');
    fs.symlinkSync(victimLevel, levelFile);

    assert.equal(lib.readLevel(sessId, sb.env), 'full');
    assert.throws(() => lib.writeLevel(sessId, 'lite', sb.env), /symlink/i);
    assert.equal(fs.readFileSync(victimLevel, 'utf8'), 'paranoid');
    assert.deepEqual(listTmpFiles(sb.stateDir), []);

    // Symlinked guard-stats.json: recordGuardBlock & readGuardStats refuse symlink without clobbering target or leaking .tmp
    const victimStats = path.join(sb.root, 'victim-stats.json');
    fs.writeFileSync(victimStats, '{"total":99}\n', 'utf8');
    fs.symlinkSync(victimStats, statsFile);

    assert.equal(lib.readGuardStats(sb.env).total, 0);
    lib.recordGuardBlock(sessId, 'unsafe-publish', sb.workspace, sb.env);
    assert.equal(fs.readFileSync(victimStats, 'utf8'), '{"total":99}\n');
    assert.deepEqual(listTmpFiles(sb.stateDir), []);

    // Normal writes succeed with zero .tmp files
    fs.unlinkSync(levelFile);
    fs.unlinkSync(statsFile);
    lib.writeLevel(sessId, 'paranoid', sb.env);
    lib.recordGuardBlock(sessId, 'unsafe-publish', sb.workspace, sb.env);
    assert.equal(lib.readLevel(sessId, sb.env), 'paranoid');
    assert.equal(lib.readGuardStats(sb.env).total, 1);
    assert.deepEqual(listTmpFiles(sb.stateDir), []);

    // readInput must return {} for non-object JSON payloads (null, [], "str", 123) and preserve plain objects
    const script = `
      const { readInput } = require(${JSON.stringify(path.join(ROOT, 'hooks', 'lib.js'))});
      readInput(1000).then((v) => process.stdout.write(JSON.stringify(v)));
    `;
    for (const badPayload of ['null', '[]', '"str"', '123', 'true']) {
      const res = spawnSync(process.execPath, ['-e', script], {
        input: badPayload,
        encoding: 'utf8',
      });
      assert.equal(res.status, 0, `readInput subprocess failed for ${badPayload}: ${res.stderr}`);
      assert.deepEqual(JSON.parse(res.stdout), {}, `Expected {} for stdin ${badPayload}`);
    }
    const okRes = spawnSync(process.execPath, ['-e', script], {
      input: JSON.stringify({ session_id: 'abc', tool_name: 'Write' }),
      encoding: 'utf8',
    });
    assert.equal(okRes.status, 0);
    assert.deepEqual(JSON.parse(okRes.stdout), { session_id: 'abc', tool_name: 'Write' });
  });

  it('hooks/memory.js rejects symlink targets and writes atomically without .tmp leaks', () => {
    const paths = memory.resolveMemoryPaths({ env: sb.env });
    fs.mkdirSync(paths.agentDir, { recursive: true });
    fs.mkdirSync(paths.learnedSkillsDir, { recursive: true });
    fs.mkdirSync(paths.teamDir, { recursive: true });

    // 1. Symlinked preferences.jsonl -> read returns empty, write throws and leaves target untouched + zero .tmp
    const victimPrefs = path.join(sb.root, 'victim-prefs.jsonl');
    const fakePrefLine = JSON.stringify({ id: 'PREF-VICTIM', bucket: 'preferences', summary: 'Untouched' }) + '\n';
    fs.writeFileSync(victimPrefs, fakePrefLine, 'utf8');
    fs.symlinkSync(victimPrefs, paths.preferencesFile);

    assert.deepEqual(memory.readCompartmentMemories({ env: sb.env }).preferences, []);
    assert.throws(
      () => memory.writeMemoryEntry('preferences', { summary: 'Direct builder voice' }, { env: sb.env }),
      /symlink/i
    );
    assert.equal(fs.readFileSync(victimPrefs, 'utf8'), fakePrefLine);
    assert.deepEqual(listTmpFiles(paths.agentDir), []);

    // 2. Symlinked learned-skill markdown file -> skipped on read, write throws and leaves target untouched + zero .tmp
    const victimSkill = path.join(sb.root, 'victim-skill.md');
    fs.writeFileSync(victimSkill, '---\nid: "SKL-VICTIM"\nsummary: "Untouched"\n---\nBody\n', 'utf8');
    const skillLink = path.join(paths.learnedSkillsDir, 'safe-hook.md');
    fs.symlinkSync(victimSkill, skillLink);

    assert.deepEqual(memory.readCompartmentMemories({ env: sb.env }).learnedSkills, []);
    assert.throws(
      () => memory.writeMemoryEntry('learned-skills', { slug: 'safe-hook', summary: 'Lead with proof' }, { env: sb.env }),
      /symlink/i
    );
    assert.equal(fs.readFileSync(victimSkill, 'utf8'), '---\nid: "SKL-VICTIM"\nsummary: "Untouched"\n---\nBody\n');
    assert.deepEqual(listTmpFiles(paths.learnedSkillsDir), []);

    // 3. Symlinked team canon-truth.json -> ignored on read, write throws and leaves target untouched + zero .tmp
    const victimCanon = path.join(sb.root, 'victim-canon.json');
    fs.writeFileSync(victimCanon, '{"positioning":"untouched"}\n', 'utf8');
    fs.symlinkSync(victimCanon, paths.canonTruthFile);

    assert.equal(memory.readTeamMemory({ env: sb.env }).canonTruth, null);
    assert.throws(
      () => memory.writeTeamCanonTruth({ positioning: 'New positioning' }, { env: sb.env }),
      /symlink/i
    );
    assert.equal(fs.readFileSync(victimCanon, 'utf8'), '{"positioning":"untouched"}\n');
    assert.deepEqual(listTmpFiles(paths.teamDir), []);

    // 4. Clean writes, pin, edit, and GRPO scoring succeed with zero .tmp leaks
    fs.unlinkSync(paths.preferencesFile);
    fs.unlinkSync(skillLink);
    fs.unlinkSync(paths.canonTruthFile);

    const pRes = memory.writeMemoryEntry('preferences', { id: 'PREF-01', summary: 'Direct builder voice' }, { env: sb.env });
    assert.equal(pRes.ok, true);
    const sRes = memory.writeMemoryEntry('learned-skills', { id: 'SKL-01', slug: 'safe-hook', summary: 'Lead with proof' }, { env: sb.env });
    assert.equal(sRes.ok, true);
    assert.equal(memory.pinMemory('SKL-01', { env: sb.env }).ok, true);
    assert.equal(memory.editMemory('SKL-01', { summary: 'Lead with diff proof' }, { env: sb.env }).ok, true);
    assert.equal(memory.scoreMemoryPassive({ id: 'SKL-01', signal: { draftApproved: true }, env: sb.env }).ok, true);
    assert.equal(memory.writeTeamCanonTruth({ positioning: 'Builder-first distribution' }, { env: sb.env }).ok, true);

    assert.deepEqual(listTmpFiles(paths.agentDir), []);
    assert.deepEqual(listTmpFiles(paths.learnedSkillsDir), []);
    assert.deepEqual(listTmpFiles(paths.teamDir), []);
  });

  it('hooks/ledger.js rejects symlink targets and writes atomically without .tmp leaks', () => {
    const sharedFile = ledger.sharedLedgerFile(sb.workspace);
    const inboxFile = path.join(sb.workspace, ledger.RAINMAKER_INBOX_FILE);
    const peerFile = path.join(sb.workspace, '.rainmaker.json');

    // 1. Symlinked .cloutchaser.json: readLedger returns null, writeLedger refuses to overwrite target + zero .tmp
    const victimLedger = path.join(sb.root, 'victim-ledger.json');
    fs.writeFileSync(victimLedger, '{"persona":"victor","trustLadderStep":2}\n', 'utf8');
    fs.symlinkSync(victimLedger, sharedFile);

    assert.equal(ledger.readLedger(sb.workspace, sb.env), null);
    assert.throws(() => ledger.writeLedger(sb.workspace, { persona: 'victoria' }, sb.env), /symlink/i);
    assert.equal(fs.readFileSync(victimLedger, 'utf8'), '{"persona":"victor","trustLadderStep":2}\n');
    assert.deepEqual(listTmpFiles(sb.workspace), []);

    // 2. Symlinked peer store and .rainmaker-inbox.jsonl are ignored on read and rejected on append
    const victimPeer = path.join(sb.root, 'victim-peer.json');
    fs.writeFileSync(victimPeer, '{"northStar":"secret"}\n', 'utf8');
    fs.symlinkSync(victimPeer, peerFile);

    const victimInbox = path.join(sb.root, 'victim-inbox.jsonl');
    fs.writeFileSync(victimInbox, '{"id":"victim","summary":"untouched"}\n', 'utf8');
    fs.symlinkSync(victimInbox, inboxFile);

    const peerSummary = ledger.readCrewPeerStores(sb.workspace, sb.env);
    assert.equal(peerSummary.peers.rainmaker, undefined);
    assert.equal(peerSummary.inboxTotal, 0);
    assert.throws(
      () => ledger.appendRainmakerInbox(sb.workspace, { summary: 'Test proposal' }),
      /symlink|ELOOP/i
    );
    assert.equal(fs.readFileSync(victimInbox, 'utf8'), '{"id":"victim","summary":"untouched"}\n');

    // 3. Symlinked .git/info/exclude is never overwritten by local-mode writeLedger
    const gitInfoDir = path.join(sb.workspace, '.git', 'info');
    fs.mkdirSync(gitInfoDir, { recursive: true });
    const victimExclude = path.join(sb.root, 'victim-exclude');
    fs.writeFileSync(victimExclude, '# untouched\n', 'utf8');
    fs.symlinkSync(victimExclude, path.join(gitInfoDir, 'exclude'));

    fs.unlinkSync(sharedFile);
    const localWritten = ledger.writeLedger(sb.workspace, { shared: false, persona: 'victor' }, sb.env);
    assert.equal(localWritten.shared, false);
    assert.equal(fs.readFileSync(victimExclude, 'utf8'), '# untouched\n');
    assert.deepEqual(listTmpFiles(gitInfoDir), []);
    assert.deepEqual(listTmpFiles(path.dirname(ledger.localLedgerFile(sb.workspace, sb.env))), []);

    // 4. Array JSON in .cloutchaser.json is ignored cleanly
    fs.unlinkSync(ledger.localLedgerFile(sb.workspace, sb.env));
    fs.writeFileSync(sharedFile, JSON.stringify(['not-an-object']), 'utf8');
    assert.equal(ledger.readLedger(sb.workspace, sb.env), null);

    // 5. Normal shared write leaves zero .tmp files
    fs.unlinkSync(sharedFile);
    const sharedWritten = ledger.writeLedger(sb.workspace, { shared: true, persona: 'victoria' }, sb.env);
    assert.equal(sharedWritten.persona, 'victoria');
    assert.deepEqual(listTmpFiles(sb.workspace), []);
  });

  it('hooks/memory.js resetMemory refuses symlinked learned-skills/ dir and symlinked preferences.jsonl without deleting targets', () => {
    const paths = memory.resolveMemoryPaths({ env: sb.env });
    fs.mkdirSync(paths.agentDir, { recursive: true });

    // 1. Symlinked learned-skills/ directory pointing to external dir with .md files
    const externalDir = path.join(sb.root, 'external-skills-dir');
    fs.mkdirSync(externalDir, { recursive: true });
    const externalMd = path.join(externalDir, 'keep-me.md');
    fs.writeFileSync(externalMd, '# Do not delete\n', 'utf8');
    fs.symlinkSync(externalDir, paths.learnedSkillsDir);

    assert.throws(
      () => memory.resetMemory('learned-skills', { env: sb.env }),
      /symlink/i
    );
    assert.throws(
      () => memory.resetMemory('all', { env: sb.env }),
      /symlink/i
    );
    assert.equal(fs.existsSync(externalMd), true, 'External .md file must not be deleted through symlinked learned-skills dir');
    assert.equal(fs.readFileSync(externalMd, 'utf8'), '# Do not delete\n');
    assert.equal(fs.lstatSync(paths.learnedSkillsDir).isSymbolicLink(), true, 'Symlinked learned-skills dir itself must not be removed');

    // Clean up learned-skills symlink and test symlinked .md inside real learned-skills dir
    fs.unlinkSync(paths.learnedSkillsDir);
    fs.mkdirSync(paths.learnedSkillsDir, { recursive: true });
    const symlinkMd = path.join(paths.learnedSkillsDir, 'linked.md');
    fs.symlinkSync(externalMd, symlinkMd);
    assert.throws(
      () => memory.resetMemory('learned-skills', { env: sb.env }),
      /symlink/i
    );
    assert.equal(fs.existsSync(externalMd), true);
    assert.equal(fs.lstatSync(symlinkMd).isSymbolicLink(), true);
    fs.unlinkSync(symlinkMd);

    // 2. Symlinked preferences.jsonl must be refused without deleting target or symlink
    const externalPrefs = path.join(sb.root, 'external-prefs.jsonl');
    const externalPrefsBody = '{"id":"PREF-KEEP","summary":"Keep"}\n';
    fs.writeFileSync(externalPrefs, externalPrefsBody, 'utf8');
    fs.symlinkSync(externalPrefs, paths.preferencesFile);

    assert.throws(
      () => memory.resetMemory('preferences', { env: sb.env }),
      /symlink/i
    );
    assert.throws(
      () => memory.resetMemory('all', { env: sb.env }),
      /symlink/i
    );
    assert.equal(fs.readFileSync(externalPrefs, 'utf8'), externalPrefsBody);
    assert.equal(fs.lstatSync(paths.preferencesFile).isSymbolicLink(), true);
  });

  it('hooks/ledger.js setGitExclude never truncates oversized (>2 MiB) exclude and never creates blank exclude on shared:true', () => {
    const gitInfoDir = path.join(sb.workspace, '.git', 'info');
    const excludeFile = path.join(gitInfoDir, 'exclude');
    fs.mkdirSync(gitInfoDir, { recursive: true });

    // 1. Absent .git/info/exclude + shared: true must NOT create a blank exclude file
    assert.equal(fs.existsSync(excludeFile), false);
    const sharedRes = ledger.writeLedger(sb.workspace, { shared: true, persona: 'victoria' }, sb.env);
    assert.equal(sharedRes.shared, true);
    assert.equal(fs.existsSync(excludeFile), false, 'writeLedger({ shared: true }) must not create empty .git/info/exclude');
    assert.deepEqual(listTmpFiles(gitInfoDir), []);

    // 2. Oversized (> 2 MiB) .git/info/exclude + shared: false must NOT overwrite or truncate exclude
    const oversizedPayload = '# preserve\n' + 'x'.repeat(2 * 1024 * 1024 + 128) + '\n';
    fs.writeFileSync(excludeFile, oversizedPayload, 'utf8');
    const originalSize = fs.statSync(excludeFile).size;

    const localRes = ledger.writeLedger(sb.workspace, { shared: false, persona: 'victor' }, sb.env);
    assert.equal(localRes.shared, false);
    assert.equal(fs.statSync(excludeFile).size, originalSize, 'Oversized .git/info/exclude must not be overwritten or truncated');
    assert.equal(fs.readFileSync(excludeFile, 'utf8'), oversizedPayload);
    assert.deepEqual(listTmpFiles(gitInfoDir), []);
  });

  it('hooks/tooling.js writePersistedToolingConfig refuses to clobber symlinked, corrupt, non-object, or oversized config.json', () => {
    const cfgPath = tooling.cloutchaserConfigPath(sb.env);
    const cfgDir = path.dirname(cfgPath);
    fs.mkdirSync(cfgDir, { recursive: true });

    // 1. Symlinked config.json -> throws and leaves target untouched
    const victim = path.join(sb.root, 'victim-config-r2.json');
    fs.writeFileSync(victim, '{"keep":true}\n', 'utf8');
    fs.symlinkSync(victim, cfgPath);
    assert.throws(
      () => tooling.writePersistedToolingConfig({ sloptimize: 'enabled', graphNavigation: 'auto' }, { env: sb.env }),
      /symlink/i
    );
    assert.equal(fs.readFileSync(victim, 'utf8'), '{"keep":true}\n');
    assert.deepEqual(listTmpFiles(cfgDir), []);
    fs.unlinkSync(cfgPath);

    // 2. Corrupt JSON config.json -> throws and does not wipe file
    const corruptBody = '{ "defaultLevel": "paranoid", broken';
    fs.writeFileSync(cfgPath, corruptBody, 'utf8');
    assert.throws(
      () => tooling.writePersistedToolingConfig({ sloptimize: 'enabled', graphNavigation: 'disabled' }, { env: sb.env }),
      /corrupt/i
    );
    assert.equal(fs.readFileSync(cfgPath, 'utf8'), corruptBody);
    assert.deepEqual(listTmpFiles(cfgDir), []);

    // 3. Non-object (array) JSON config.json -> throws and does not wipe file
    const arrayBody = '["keep-me"]\n';
    fs.writeFileSync(cfgPath, arrayBody, 'utf8');
    assert.throws(
      () => tooling.writePersistedToolingConfig({ sloptimize: 'enabled', graphNavigation: 'disabled' }, { env: sb.env }),
      /non-object/i
    );
    assert.equal(fs.readFileSync(cfgPath, 'utf8'), arrayBody);
    assert.deepEqual(listTmpFiles(cfgDir), []);

    // 4. Oversized (> 64 KiB) config.json -> throws and does not wipe file
    const oversizedBody = JSON.stringify({ pad: 'a'.repeat(70 * 1024) });
    fs.writeFileSync(cfgPath, oversizedBody, 'utf8');
    assert.throws(
      () => tooling.writePersistedToolingConfig({ sloptimize: 'enabled', graphNavigation: 'disabled' }, { env: sb.env }),
      /exceeds/i
    );
    assert.equal(fs.readFileSync(cfgPath, 'utf8'), oversizedBody);
    assert.deepEqual(listTmpFiles(cfgDir), []);
  });
});
