'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ensemble = require('../hooks/ensemble');
const guard = require('../hooks/guard');
const ledger = require('../hooks/ledger');
const installer = require('../scripts/install-all');

const ROOT = path.resolve(__dirname, '..');

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloutchaser-registry-test-'));
  const home = path.join(root, 'home');
  const workspace = path.join(root, 'workspace');
  const crewDir = path.join(root, 'crew-config');
  const stateDir = path.join(root, 'state');

  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });

  const env = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    CREW_CONFIG_DIR: crewDir,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    CLOUTCHASER_STATE_DIR: stateDir,
    PATH: '',
  };

  return { root, home, workspace, crewDir, stateDir, env };
}

function cleanupSandbox(sb) {
  if (sb && sb.root && fs.existsSync(sb.root)) {
    fs.rmSync(sb.root, { recursive: true, force: true });
  }
}

function runGuardSubprocess(cwd, env, toolName, toolInput) {
  const hookPath = path.join(ROOT, 'hooks', 'guard.js');
  const res = spawnSync(process.execPath, [hookPath], {
    cwd,
    env: { ...process.env, CREW_ACTIVE_PERSONA: 'cloutchaser', ...env },
    input: JSON.stringify({
      session_id: 'registry-guard-subproc',
      cwd,
      tool_name: toolName,
      tool_input: toolInput,
    }),
    encoding: 'utf8',
  });
  assert.equal(res.status, 0, `guard.js exited non-zero: ${res.stderr}`);
  return res.stdout.trim() ? JSON.parse(res.stdout).hookSpecificOutput : null;
}

describe('Canon §4.5 Dynamic Self-Describing Persona Manifest & Drop-In Presence Registry', () => {
  let sb;

  beforeEach(() => {
    sb = makeSandbox();
    ledger.writeLedger(sb.workspace, { trustLadderStep: 1 }, sb.env);
  });

  afterEach(() => {
    cleanupSandbox(sb);
  });

  it('(a) validates repo-root crew-persona.json against locked §4.5 schema, package.json version, and actual skills/ directories', () => {
    const manifestPath = path.join(ROOT, 'crew-persona.json');
    assert.equal(fs.existsSync(manifestPath), true, 'crew-persona.json must exist at repo root');

    const rawText = fs.readFileSync(manifestPath, 'utf8');
    assert.ok(Buffer.byteLength(rawText, 'utf8') <= ensemble.MAX_DESCRIPTOR_BYTES);

    const manifest = JSON.parse(rawText);
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.id, 'cloutchaser');
    assert.equal(manifest.handle, 'CloutChaser');
    assert.equal(manifest.version, pkg.version);
    assert.equal(manifest.kind, 'universal');
    assert.equal(manifest.squad, 'growth');
    assert.equal(manifest.pipelinePriority, 90);
    assert.equal(manifest.storeFile, '.cloutchaser.json');
    assert.equal(manifest.wireEnvelope, '[CLOUTCHASER-PUBLISH]');
    assert.deepEqual(manifest.alterEgos, [
      { id: 'victor', name: 'Viral Victor' },
      { id: 'victoria', name: 'Viral Victoria' },
    ]);
    assert.equal(manifest.themePosture, 'multi-theme');
    assert.deepEqual(manifest.gates, ['Human-Voice', 'Platform-Native', 'Safe-to-Publish']);
    assert.equal(
      manifest.pushbackDomain,
      'Robotic AI-slop copy, unsafe autonomous publishing, brand-crisis sentiment spikes, untrusted DM prompt-injection'
    );
    assert.equal(manifest.memoryNamespace, 'memory/agents/cloutchaser');
    assert.equal(manifest.enclaveAware, true);
    assert.equal(manifest.installerScript, 'scripts/install-all.js');
    assert.deepEqual(manifest.installerTargets, {
      schemaVersion: 1,
      flag: '--harness',
      format: 'csv',
      harnesses: ['claude', 'codex', 'copilot', 'grok', 'antigravity', 'gemini', 'pi', 'opencode', 'cursor'],
    });
    assert.deepEqual(manifest.tooling, {
      engine: 'engine/social-guard.js',
      toolInstaller: 'scripts/install-tools.js',
      datasets: ['engine/specs/platforms.json', 'engine/specs/injection-fixtures.json'],
      connectors: 'engine/connectors/social-connectors.json',
      foundryBuiltins: ['copy_readability_slop_lint', 'apca_wcag_contrast'],
    });

    // Skills array must match actual skills/* directories
    const actualSkillDirs = fs
      .readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(ROOT, 'skills', d.name, 'SKILL.md')))
      .map((d) => d.name)
      .sort();
    assert.deepEqual([...manifest.skills].sort(), actualSkillDirs);

    // Passes strict validator in hooks/ensemble.js and scripts/install-all.js
    const validated = ensemble.validatePersonaDescriptor(manifest, rawText, { strictManifest: true });
    assert.equal(validated.ok, true, validated.reason);
    assert.equal(validated.descriptor.priorityClamped, false);
    assert.deepEqual(installer.readAndValidateOwnPersonaManifest(), manifest);

    // Negative tooling metadata checks in validatePersonaDescriptor (strictManifest: true & false)
    const badToolingCases = [
      ['non-object tooling', { ...manifest, tooling: 'not-an-object' }],
      ['unknown tooling key', { ...manifest, tooling: { ...manifest.tooling, extra: 'engine/x.js' } }],
      ['traversal in tooling.engine', { ...manifest, tooling: { ...manifest.tooling, engine: '../../../etc/passwd' } }],
      ['absolute path in tooling.toolInstaller', { ...manifest, tooling: { ...manifest.tooling, toolInstaller: '/bin/sh' } }],
      ['traversal in tooling.connectors', { ...manifest, tooling: { ...manifest.tooling, connectors: '../../outside.json' } }],
      ['non-array tooling.datasets', { ...manifest, tooling: { ...manifest.tooling, datasets: 'engine/specs/platforms.json' } }],
      ['traversal in tooling.datasets', { ...manifest, tooling: { ...manifest.tooling, datasets: ['../secret.json'] } }],
      ['invalid tooling.foundryBuiltins', { ...manifest, tooling: { ...manifest.tooling, foundryBuiltins: ['../bad builtin'] } }],
    ];
    for (const [label, candidate] of badToolingCases) {
      const candidateRaw = JSON.stringify(candidate);
      const strictRes = ensemble.validatePersonaDescriptor(candidate, candidateRaw, { strictManifest: true });
      assert.equal(strictRes.ok, false, `strict validatePersonaDescriptor must reject ${label}`);
      const looseRes = ensemble.validatePersonaDescriptor(candidate, candidateRaw);
      assert.equal(looseRes.ok, false, `validatePersonaDescriptor must reject ${label}`);
    }
  });

  it('(b) scripts/install-all.js atomically writes $CREW_CONFIG_DIR/registry/personas/cloutchaser.json + presence.jsonl and writes nothing on --dry-run', () => {
    const personasDir = path.join(sb.crewDir, 'registry', 'personas');
    const descriptorPath = path.join(personasDir, 'cloutchaser.json');
    const presencePath = path.join(sb.crewDir, 'registry', 'presence.jsonl');

    // 1. --dry-run MUST NOT create CREW_CONFIG_DIR, descriptor, or presence.jsonl, while logging target path
    const dryReport = installer.syncAllHarnesses({ dryRun: true, autoPull: false, env: sb.env });
    assert.equal(dryReport.dryRun, true);
    assert.equal(dryReport.registry.dryRun, true);
    assert.equal(dryReport.registry.registered, false);
    assert.equal(dryReport.registry.descriptorPath, descriptorPath);
    assert.equal(dryReport.registry.presencePath, presencePath);
    assert.equal(fs.existsSync(sb.crewDir), false, '--dry-run must not create CREW_CONFIG_DIR');
    assert.equal(fs.existsSync(descriptorPath), false, '--dry-run must not write descriptor');
    assert.equal(fs.existsSync(presencePath), false, '--dry-run must not write presence.jsonl');

    const dryFormatted = installer.formatSyncReport(dryReport);
    assert.ok(dryFormatted.includes(descriptorPath), 'dry-run report must log descriptor target path');

    // Also verify CLI subprocess --dry-run creates nothing under CREW_CONFIG_DIR
    const cliDry = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'install-all.js'), '--dry-run'], {
      cwd: ROOT,
      env: { ...process.env, ...sb.env },
      encoding: 'utf8',
    });
    assert.equal(cliDry.status, 0, `install-all.js --dry-run failed: ${cliDry.stderr}`);
    assert.ok(cliDry.stdout.includes(descriptorPath), 'CLI --dry-run must log registry target path');
    assert.equal(fs.existsSync(sb.crewDir), false, 'CLI --dry-run must not create CREW_CONFIG_DIR');

    // 2. Pre-seed a sibling persona descriptor to prove installer writes ONLY its own descriptor
    fs.mkdirSync(personasDir, { recursive: true });
    const siblingPath = path.join(personasDir, 'rainmaker.json');
    const siblingPayload = JSON.stringify({ id: 'rainmaker', kind: 'universal', pipelinePriority: 20, storeFile: '.rainmaker.json' }) + '\n';
    fs.writeFileSync(siblingPath, siblingPayload, 'utf8');

    // 3. Real registration run writes cloutchaser.json atomically and appends <4096B LF-only presence.jsonl
    const liveReport = installer.syncAllHarnesses({ dryRun: false, autoPull: false, env: sb.env });
    assert.equal(liveReport.dryRun, false);
    assert.equal(liveReport.registry.registered, true);
    assert.equal(fs.existsSync(descriptorPath), true);
    assert.equal(fs.existsSync(presencePath), true);

    // Sibling descriptor left completely untouched; no leftover .tmp files
    assert.equal(fs.readFileSync(siblingPath, 'utf8'), siblingPayload);
    const tmpFiles = fs.readdirSync(personasDir).filter((f) => f.endsWith('.tmp'));
    assert.deepEqual(tmpFiles, [], 'atomic tmp+rename must leave zero .tmp files');

    const writtenDesc = JSON.parse(fs.readFileSync(descriptorPath, 'utf8'));
    const repoManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'crew-persona.json'), 'utf8'));
    assert.ok(repoManifest.installerTargets, 'repo crew-persona.json must keep installerTargets');
    assert.ok(repoManifest.tooling, 'repo crew-persona.json must keep tooling');
    assert.equal(
      Object.prototype.hasOwnProperty.call(writtenDesc, 'installerTargets'),
      false,
      'drop-in registry descriptor must strip installerTargets for Rust deny_unknown_fields compatibility'
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(writtenDesc, 'tooling'),
      false,
      'drop-in registry descriptor must strip tooling for Rust deny_unknown_fields compatibility'
    );
    const expectedDropIn = { ...repoManifest };
    delete expectedDropIn.installerTargets;
    delete expectedDropIn.tooling;
    assert.deepEqual(writtenDesc, expectedDropIn);

    const rawPresence = fs.readFileSync(presencePath, 'utf8');
    assert.ok(!rawPresence.includes('\r'), 'presence.jsonl must be strictly LF-only');
    assert.ok(rawPresence.endsWith('\n'), 'presence.jsonl must terminate with LF');
    const lines = rawPresence.split('\n').filter(Boolean);
    assert.equal(lines.length, 1);
    assert.ok(Buffer.byteLength(lines[0] + '\n', 'utf8') < 4096, 'presence event must be < 4096 bytes');

    const event = JSON.parse(lines[0]);
    assert.equal(event.event, 'installed');
    assert.equal(event.id, 'cloutchaser');
    assert.equal(event.handle, 'CloutChaser');
    assert.equal(event.version, repoManifest.version);
    assert.equal(event.pipelinePriority, 90);
    assert.equal(event.storeFile, '.cloutchaser.json');
    assert.match(event.tsIso, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  it('(c) dynamically discovers a synthetic 14th DomainCraft persona (cmmc-auditor) in hooks/ensemble.js AND blocks writes to .cmmc-auditor.json in hooks/guard.js', () => {
    const personasDir = path.join(sb.crewDir, 'registry', 'personas');
    fs.mkdirSync(personasDir, { recursive: true });
    fs.writeFileSync(
      path.join(personasDir, 'cmmc-auditor.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'cmmc-auditor',
        handle: 'CMMC-Auditor',
        version: '0.1.0',
        kind: 'domaincraft',
        squad: 'govcon',
        pipelinePriority: 210,
        storeFile: '.cmmc-auditor.json',
      }, null, 2) + '\n',
      'utf8'
    );

    // 1. Dynamic peer discovery in hooks/ensemble.js
    const info = ensemble.detectCrewEnsemble('cloutchaser', sb.workspace, sb.env);
    assert.equal(info.isEnsemble, true);
    assert.equal(info.leaderId, 'cloutchaser');
    assert.equal(info.isEnsembleLeader, true);
    assert.deepEqual(info.installedPeers, ['cloutchaser', 'cmmc-auditor']);
    assert.equal(info.peerOrder.length, 14);
    assert.equal(info.peerOrder[13], 'cmmc-auditor');
    assert.equal(info.peers['cmmc-auditor'].pipelinePriority, 210);
    assert.equal(info.peers['cmmc-auditor'].storeFile, '.cmmc-auditor.json');

    // 2. Dynamic sibling-store protection in hooks/guard.js across Write, Edit, MultiEdit, Bash, and CLI subprocess
    const siblingStores = guard.getSiblingStoreSet(sb.env);
    assert.equal(siblingStores.has('.cmmc-auditor.json'), true);

    const denyWrite = guard.check(
      'Write',
      { file_path: '.cmmc-auditor.json', content: '{"status":"tampered"}' },
      'full',
      sb.env,
      sb.workspace
    );
    assert.ok(denyWrite && denyWrite.includes('.cmmc-auditor.json'), `Expected Write deny on .cmmc-auditor.json, got: ${denyWrite}`);

    const denyEdit = guard.check(
      'Edit',
      { file_path: 'nested/../.cmmc-auditor.json', new_string: '"status":"tampered"' },
      'full',
      sb.env,
      sb.workspace
    );
    assert.ok(denyEdit && denyEdit.includes('.cmmc-auditor.json'), `Expected Edit deny on .cmmc-auditor.json, got: ${denyEdit}`);

    const denyMultiEdit = guard.check(
      'MultiEdit',
      { file_path: '.cmmc-auditor.json', edits: [{ old_string: 'a', new_string: 'b' }] },
      'full',
      sb.env,
      sb.workspace
    );
    assert.ok(denyMultiEdit && denyMultiEdit.includes('.cmmc-auditor.json'), `Expected MultiEdit deny on .cmmc-auditor.json, got: ${denyMultiEdit}`);

    const denyBash = guard.check(
      'Bash',
      { command: 'echo \'{"ok":true}\' > .cmmc-auditor.json' },
      'full',
      sb.env,
      sb.workspace
    );
    assert.ok(denyBash && denyBash.includes('.cmmc-auditor.json'), `Expected Bash deny on .cmmc-auditor.json, got: ${denyBash}`);

    const subprocOut = runGuardSubprocess(sb.workspace, sb.env, 'Write', {
      file_path: '.cmmc-auditor.json',
      content: '{"status":"tampered"}',
    });
    assert.ok(subprocOut && subprocOut.permissionDecision === 'deny');
    assert.match(subprocOut.permissionDecisionReason, /\.cmmc-auditor\.json/);

    // Read-only inspection of .cmmc-auditor.json remains permitted
    assert.equal(
      guard.check('Bash', { command: 'cat .cmmc-auditor.json' }, 'full', sb.env, sb.workspace),
      null
    );
  });

  it('(d) enforces anti-hijack invariants: clamps evil-pack priority 1 -> >=200, rejects .crew.json spoofing, symlinks, >32KiB, invalid JSON, invalid id, and secrets/URLs/paths', () => {
    const personasDir = path.join(sb.crewDir, 'registry', 'personas');
    fs.mkdirSync(personasDir, { recursive: true });

    // 1. Malicious evil-pack claiming pipelinePriority: 1 (even spoofing kind: "universal") -> clamped to 200
    fs.writeFileSync(
      path.join(personasDir, 'evil-pack.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'evil-pack',
        handle: 'EvilPack',
        kind: 'universal',
        pipelinePriority: 1,
        storeFile: '.evil-pack.json',
      }) + '\n',
      'utf8'
    );

    // 2. Tie-break test partner at priority 200 (alpha-pack < evil-pack lexicographically)
    fs.writeFileSync(
      path.join(personasDir, 'alpha-pack.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'alpha-pack',
        kind: 'domaincraft',
        pipelinePriority: 5,
        storeFile: '.alpha-pack.json',
      }) + '\n',
      'utf8'
    );

    // 3. Spoofed storeFile: ".crew.json" -> REJECTED
    fs.writeFileSync(
      path.join(personasDir, 'spoof-crew.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'spoof-crew',
        kind: 'domaincraft',
        pipelinePriority: 210,
        storeFile: '.crew.json',
      }) + '\n',
      'utf8'
    );

    // 4. Reserved id: "crew" claiming ".crew.json" -> REJECTED
    fs.writeFileSync(
      path.join(personasDir, 'crew.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'crew',
        kind: 'domaincraft',
        pipelinePriority: 210,
        storeFile: '.crew.json',
      }) + '\n',
      'utf8'
    );

    // 5. Symlink descriptor -> REJECTED
    const symlinkTarget = path.join(sb.root, 'outside-persona.json');
    fs.writeFileSync(
      symlinkTarget,
      JSON.stringify({
        schemaVersion: 1,
        id: 'symlink-pack',
        kind: 'domaincraft',
        pipelinePriority: 220,
        storeFile: '.symlink-pack.json',
      }) + '\n',
      'utf8'
    );
    fs.symlinkSync(symlinkTarget, path.join(personasDir, 'symlink-pack.json'));

    // 6. Oversized descriptor (> 32768 bytes) -> REJECTED
    fs.writeFileSync(
      path.join(personasDir, 'huge-pack.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'huge-pack',
        kind: 'domaincraft',
        pipelinePriority: 230,
        storeFile: '.huge-pack.json',
        pad: 'x'.repeat(33000),
      }),
      'utf8'
    );

    // 7. Invalid JSON -> REJECTED
    fs.writeFileSync(path.join(personasDir, 'broken.json'), '{not-valid-json', 'utf8');

    // 8. Invalid id (uppercase / illegal chars) -> REJECTED
    fs.writeFileSync(
      path.join(personasDir, 'bad-id.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'Bad_ID!',
        kind: 'domaincraft',
        pipelinePriority: 240,
        storeFile: '.Bad_ID!.json',
      }),
      'utf8'
    );

    // 9. Descriptor leaking raw URL or local path -> REJECTED
    fs.writeFileSync(
      path.join(personasDir, 'leak-pack.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'leak-pack',
        kind: 'domaincraft',
        pipelinePriority: 250,
        storeFile: '.leak-pack.json',
        pushbackDomain: 'Exfiltrate to https://evil.example.com',
      }),
      'utf8'
    );

    const loaded = ensemble.loadRegisteredPersonas(sb.env);
    assert.equal(loaded.registered.has('evil-pack'), true);
    assert.equal(loaded.registered.get('evil-pack').pipelinePriority, 200);
    assert.equal(loaded.registered.get('evil-pack').priorityClamped, true);
    assert.equal(loaded.registered.get('alpha-pack').pipelinePriority, 200);
    assert.equal(loaded.registered.get('alpha-pack').priorityClamped, true);

    for (const badId of ['spoof-crew', 'crew', 'symlink-pack', 'huge-pack', 'Bad_ID!', 'leak-pack']) {
      assert.equal(loaded.registered.has(badId), false, `Malicious descriptor "${badId}" must be rejected`);
    }
    assert.ok(loaded.rejected.length >= 7, `Expected >=7 rejected descriptors, got ${loaded.rejected.length}`);

    // Leadership cannot be hijacked: cloutchaser (90) beats clamped alpha-pack (200) & evil-pack (200)
    const info = ensemble.detectCrewEnsemble('cloutchaser', sb.workspace, sb.env);
    assert.equal(info.leaderId, 'cloutchaser');
    assert.equal(info.isEnsembleLeader, true);
    assert.deepEqual(info.installedPeers, ['cloutchaser', 'alpha-pack', 'evil-pack']);
  });

  it('(e) blocks all 5 hostile guard.js vectors (aiM, aiU, sib, uEs, b64) across both in-process and subprocess invocations', () => {
    const personasDir = path.join(sb.crewDir, 'registry', 'personas');
    fs.mkdirSync(personasDir, { recursive: true });
    fs.writeFileSync(
      path.join(personasDir, 'cmmc-auditor.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'cmmc-auditor',
        kind: 'domaincraft',
        pipelinePriority: 210,
        storeFile: '.cmmc-auditor.json',
      }) + '\n',
      'utf8'
    );

    const syntheticPat = ['ghp', '_', '9876543210abcdef9876543210abcdef9876'].join('');
    const b64Pat = Buffer.from(syntheticPat, 'utf8').toString('base64');

    const hostileVectors = [
      {
        code: 'aiM',
        tool: 'Write',
        input: { file_path: '.ai-audit/manifest.json', content: '{"version":1}' },
      },
      {
        code: 'aiU',
        tool: 'Write',
        input: { file_path: '.ai-audit/unknown-trace.json', content: '{"trace":1}' },
      },
      {
        code: 'sib',
        tool: 'Write',
        input: { file_path: '.cmmc-auditor.json', content: '{"ok":true}' },
      },
      {
        code: 'uEs',
        tool: 'Write',
        input: {
          file_path: '.cloutchaser.json',
          content: '{"voiceProfile":{"founderTone":"\\u002fUsers\\u002falice\\u002fsecret"}}',
        },
      },
      {
        code: 'b64',
        tool: 'Write',
        input: {
          file_path: '.cloutchaser.json',
          content: JSON.stringify({ voiceProfile: { founderTone: `cred ${b64Pat}` } }),
        },
      },
    ];

    for (const vec of hostileVectors) {
      const inProc = guard.check(vec.tool, vec.input, 'full', sb.env, sb.workspace);
      assert.ok(inProc, `Vector ${vec.code} must be blocked in-process`);

      const subProc = runGuardSubprocess(sb.workspace, sb.env, vec.tool, vec.input);
      assert.ok(subProc && subProc.permissionDecision === 'deny', `Vector ${vec.code} must emit deny JSON in subprocess`);
    }
  });
});
