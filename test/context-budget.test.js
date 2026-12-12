'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ensemble = require('../hooks/ensemble');
const sessionStart = require('../hooks/session-start');
const ledger = require('../hooks/ledger');
const connectorAdapter = require('../engine/connectors/adapter');

const ROOT = path.resolve(__dirname, '..');
const ROOT_REAL = fs.realpathSync(ROOT);
const MAX_SKILL_DESCRIPTION_BYTES = 140;
const MAX_CONTEXT_FILE_BYTES = 24 * 1024; // 24 KiB (24576 bytes)
const CREW_FLASHMOB_HARD_MAX_TURNS = 500;
const CREW_FLASHMOB_READONLY_FLOOR_TURNS = 350;
const SOFT_TOOL_CALL_CAP_RE =
  /\b(?:(?:at\s+most|max(?:imum)?|no\s+more\s+than|cap(?:ped)?\s+(?:at|to)|limit(?:ed)?\s+to)\s+\d+\s+tool[\s-]?calls?|\d+\s+tool[\s-]?calls?\s+(?:max(?:imum)?|limit|cap))\b/i;
const RUNTIME_MAX_TURNS_RE = /\b(?:maxTurns|max_turns)\b\s*[:=]\s*(\d+)\b/g;

// Construct home-directory path patterns dynamically so this test file itself
// never embeds literal local home-directory path tokens.
const HARDCODED_HOME_PATTERNS = [
  ['macOS home path', new RegExp('(?:^|[^A-Za-z0-9._-])/' + 'Use' + 'rs/[A-Za-z0-9._-]+(?:/|$)')],
  ['Linux home path', new RegExp('(?:^|[^A-Za-z0-9._-])/' + 'ho' + 'me/[A-Za-z0-9._-]+(?:/|$)')],
  [
    'Windows home path',
    new RegExp('[A-Za-z]:[\\\\/]+' + 'Use' + 'rs[\\\\/]+[A-Za-z0-9._-]+[\\\\/]'),
  ],
];

const UNSAFE_PIPE_SHELL_RE =
  /\b(?:curl|wget)\b[^;&]*\|\s*(?:sudo\s+|env\s+)?(?:\/(?:usr\/)?bin\/)?(?:ba|z|da|k)?sh\b|\b(?:ba|z|da|k)?sh\s+<\(\s*(?:curl|wget)\b/i;
const SHELL_TRUE_RE =
  /(?:^|[{,\s])(?:['"]?shell['"]?\s*:\s*(?:true|['"`][^'"`]+['"`]))|\bshell\s*=\s*(?:true|['"`][^'"`]+['"`])|\[\s*['"]shell['"]\s*\]\s*=\s*(?:true|['"`][^'"`]+['"`])|(?:^|[^\w.$])(?:exec|execSync)\s*\(|\b(?:spawn|spawnSync)\s*\(\s*['"](?:\/bin\/)?(?:ba|z|da|k)?sh['"]\s*,\s*\[\s*['"]-c['"]/;
const MULTILINE_SHELL_TRUE_RE =
  /['"]?shell['"]?\s*:\s*\r?\n\s*(?:true|['"`][^'"`]+['"`])/;
const VALIDATOR_PIPE_PROSE_RE =
  /^\s*['"]Shell download-pipe execution \(curl\|sh \/ wget\|sh\) is strictly forbidden[^'"]*['"],?\s*$/;
const CHROME_CDP_REF_RE =
  /(?:google-chrome|chromium(?:-browser)?|chrome(?:-headless-shell|\.exe)|--remote-debugging-(?:port|pipe|address)|--headless(?:=|\s|$)|browserPreviewArgs|chromiumArgs|\bplaywright\b|\bpuppeteer\b)/i;
const UNSAFE_KEYCHAIN_OVERRIDE_RE = /--no-use-mock-keychain\b|--use-mock-keychain=(?:false|0)\b/i;
const VALIDATOR_KEYCHAIN_CHECK_RE = /^\s*lower\s*===\s*'--no-use-mock-keychain'\s*\|\|\s*$/;

const REPO_SCAN_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.local',
  '.maestro',
  '.crew',
  '.ai-audit',
  '.agents',
  '.claude',
  '.grok',
  '.propellerhead-graph',
  'rustygraphify-out',
  'assets',
  'test',
]);

const TEXT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.md',
  '.mdc',
  '.yaml',
  '.yml',
  '.sh',
  '.ps1',
  '.ts',
  '.txt',
]);

function walkFiles(dir, options = {}) {
  const skipDirs = options.skipDirs || new Set();
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      out.push(...walkFiles(path.join(dir, entry.name), options));
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out.sort();
}

function relFromRoot(absPath) {
  return path.relative(ROOT, absPath).split(path.sep).join('/');
}

function parseFrontmatter(raw) {
  const m = String(raw || '').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return m ? m[1] : null;
}

function unquoteYamlScalar(raw) {
  const trimmed = String(raw || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function findUnsafeShellTrueLines(raw) {
  const hits = [];
  const text = String(raw || '');
  const lines = text.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (/^\s*(?:\/\/|\*)/.test(line)) continue;
    if (SHELL_TRUE_RE.test(line)) {
      hits.push({ lineNumber: idx + 1, line: line.trim() });
    }
  }
  if (MULTILINE_SHELL_TRUE_RE.test(text)) {
    hits.push({ lineNumber: 0, line: 'multiline shell option' });
  }
  return hits;
}

function findUnsafePipeShellLines(raw) {
  const hits = [];
  const joined = String(raw || '').replace(/\\\r?\n/g, ' ');
  const lines = joined.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (!UNSAFE_PIPE_SHELL_RE.test(line)) continue;
    // Allow only the exact validator diagnostic prose describing the forbidden pattern
    if (VALIDATOR_PIPE_PROSE_RE.test(line)) continue;
    hits.push({ lineNumber: idx + 1, line: line.trim() });
  }
  return hits;
}

function findUnsafeKeychainOverrideLines(raw) {
  const hits = [];
  const lines = String(raw || '').split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (!UNSAFE_KEYCHAIN_OVERRIDE_RE.test(line)) continue;
    if (VALIDATOR_KEYCHAIN_CHECK_RE.test(line)) continue;
    hits.push({ lineNumber: idx + 1, line: line.trim() });
  }
  return hits;
}

function assertRepoContainedRegularFile(filePath, label) {
  const st = fs.lstatSync(filePath);
  assert.equal(st.isSymbolicLink(), false, `${label} must not be a symlink`);
  assert.equal(st.isFile(), true, `${label} must be a regular file`);
  const real = fs.realpathSync(filePath);
  assert.ok(
    real === ROOT_REAL || real.startsWith(ROOT_REAL + path.sep),
    `${label} realpath escapes repository root: ${real}`
  );
  return st;
}

function makeStandbySandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloutchaser-ctx-budget-'));
  const home = path.join(root, 'home');
  const workspace = path.join(root, 'workspace');
  const crewDir = path.join(home, '.config', 'crew');
  const stateDir = path.join(root, 'state');

  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });

  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    CREW_CONFIG_DIR: crewDir,
    CLOUTCHASER_STATE_DIR: stateDir,
  };
  for (const key of [
    'CREW_ACTIVE_PERSONA',
    'CREW_SOLO_PERSONA',
    'CREW_ENABLED',
    'CREW_EAGER_LOAD',
    'CLOUTCHASER_LEVEL',
    'CLOUTCHASER_AUTO_ACTIVATE',
    'CLOUTCHASER_GUARD',
    'CLOUTCHASER_SUBAGENTS',
    'CREW_SESSION_STATE_DIR',
  ]) {
    delete env[key];
  }

  return { root, home, workspace, crewDir, stateDir, env };
}

function runHookRaw(scriptName, payload, env) {
  return spawnSync(process.execPath, [path.join(ROOT, 'hooks', scriptName)], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env,
    timeout: 8000,
    shell: false,
  });
}

describe('Standby Context Budget, Hook Silence & Packaging Regression Suite', () => {
  describe('1. Skill frontmatter & sibling agents/openai.yaml budget', () => {
    it('enforces single-line description <= 140 UTF-8 bytes, disable-model-invocation: true, *-gain argument-hint, and openai.yaml policy', () => {
      const skillsRoot = path.join(ROOT, 'skills');
      const skillDirs = fs
        .readdirSync(skillsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();

      assert.ok(skillDirs.length >= 6, `expected >= 6 skill directories, found ${skillDirs.length}`);

      let gainSkillCount = 0;

      for (const name of skillDirs) {
        const skillPath = path.join(skillsRoot, name, 'SKILL.md');
        assert.equal(fs.existsSync(skillPath), true, `missing skills/${name}/SKILL.md`);

        const raw = fs.readFileSync(skillPath, 'utf8');
        const fm = parseFrontmatter(raw);
        assert.ok(fm, `skills/${name}/SKILL.md must begin with YAML frontmatter`);

        const fmLines = fm.split(/\r?\n/);
        const descMatches = fmLines
          .map((l, idx) => ({ l, idx }))
          .filter(({ l }) => /^description:\s*/.test(l));
        assert.equal(
          descMatches.length,
          1,
          `skills/${name}/SKILL.md must declare exactly one frontmatter description key`
        );
        const descIdx = descMatches[0].idx;

        const rawDescVal = fmLines[descIdx].replace(/^description:\s*/, '').trim();
        assert.ok(rawDescVal.length > 0, `skills/${name}/SKILL.md description must not be empty`);
        assert.equal(
          /^[|>][0-9+-]*(?:\s+#.*)?$/.test(rawDescVal),
          false,
          `skills/${name}/SKILL.md description must be single-line (no YAML block scalar)`
        );
        assert.equal(
          rawDescVal.startsWith('"') && /\\(?:n|r)/.test(rawDescVal),
          false,
          `skills/${name}/SKILL.md description must not embed escaped newlines`
        );
        if (descIdx + 1 < fmLines.length) {
          assert.equal(
            /^[ \t]+\S/.test(fmLines[descIdx + 1]),
            false,
            `skills/${name}/SKILL.md description must not span continuation lines`
          );
        }

        const unquotedDesc = unquoteYamlScalar(rawDescVal);
        assert.ok(unquotedDesc.length > 0, `skills/${name}/SKILL.md unquoted description must not be empty`);
        assert.equal(
          /[\r\n]/.test(unquotedDesc),
          false,
          `skills/${name}/SKILL.md description must be a single line`
        );

        const descBytes = Buffer.byteLength(unquotedDesc, 'utf8');
        assert.ok(
          descBytes <= MAX_SKILL_DESCRIPTION_BYTES,
          `skills/${name}/SKILL.md description is ${descBytes} UTF-8 bytes (max ${MAX_SKILL_DESCRIPTION_BYTES})`
        );

        assert.match(
          fm,
          /^disable-model-invocation:\s*true\s*$/m,
          `skills/${name}/SKILL.md must declare disable-model-invocation: true`
        );

        if (name.endsWith('-gain')) {
          gainSkillCount += 1;
          const hintMatch = fm.match(/^argument-hint:\s*(.+)$/m);
          assert.ok(
            hintMatch && unquoteYamlScalar(hintMatch[1]).length > 0,
            `skills/${name}/SKILL.md must declare a non-empty argument-hint`
          );
        }

        const openaiYamlPath = path.join(skillsRoot, name, 'agents', 'openai.yaml');
        assert.equal(
          fs.existsSync(openaiYamlPath),
          true,
          `skills/${name}/agents/openai.yaml must exist`
        );
        const yamlRaw = fs.readFileSync(openaiYamlPath, 'utf8');
        assert.match(
          yamlRaw,
          /^policy:\s*\r?\n(?:[ \t]+[^\r\n]+\r?\n)*?[ \t]+allow_implicit_invocation:\s*false\s*$/m,
          `skills/${name}/agents/openai.yaml must set policy.allow_implicit_invocation: false`
        );
        assert.equal(
          /allow_implicit_invocation:\s*true\b/i.test(yamlRaw),
          false,
          `skills/${name}/agents/openai.yaml must never allow implicit invocation`
        );
      }

      assert.ok(gainSkillCount >= 1, 'expected at least one *-gain skill to verify argument-hint');

      const mdcPath = path.join(ROOT, 'rules', 'cloutchaser.mdc');
      assert.equal(fs.existsSync(mdcPath), true, 'rules/cloutchaser.mdc must exist');
      const mdcFm = parseFrontmatter(fs.readFileSync(mdcPath, 'utf8'));
      assert.ok(mdcFm, 'rules/cloutchaser.mdc must begin with YAML frontmatter');
      assert.match(
        mdcFm,
        /^alwaysApply:\s*false\s*$/m,
        'rules/cloutchaser.mdc must declare alwaysApply: false'
      );
    });
  });

  describe('2. Context file size ceiling (<= 24 KiB) & zero inline dataset files', () => {
    it('keeps every file in skills/, agents/, rules/, and AGENTS.md <= 24576 bytes with zero .json/.csv datasets inside skills/, agents/, or rules/', () => {
      const checkedDirs = ['skills', 'agents', 'rules'];
      let totalFiles = 0;

      for (const dirName of checkedDirs) {
        const files = walkFiles(path.join(ROOT, dirName));
        assert.ok(files.length > 0, `expected files in ${dirName}/`);
        for (const filePath of files) {
          totalFiles += 1;
          const rel = relFromRoot(filePath);
          const stat = fs.lstatSync(filePath);
          assert.equal(stat.isSymbolicLink(), false, `${rel} must not be a symlink`);
          assert.ok(
            stat.size <= MAX_CONTEXT_FILE_BYTES,
            `${rel} is ${stat.size} bytes (exceeds ${MAX_CONTEXT_FILE_BYTES}-byte / 24 KiB ceiling)`
          );

          const ext = path.extname(filePath).toLowerCase();
          assert.notEqual(ext, '.json', `inline JSON dataset forbidden in ${rel}`);
          assert.notEqual(ext, '.csv', `inline CSV dataset forbidden in ${rel}`);
        }
      }

      const agentsMdPath = path.join(ROOT, 'AGENTS.md');
      assert.equal(fs.existsSync(agentsMdPath), true, 'AGENTS.md must exist');
      const agentsMdStat = assertRepoContainedRegularFile(agentsMdPath, 'AGENTS.md');
      assert.ok(
        agentsMdStat.size <= MAX_CONTEXT_FILE_BYTES,
        `AGENTS.md is ${agentsMdStat.size} bytes (exceeds ${MAX_CONTEXT_FILE_BYTES}-byte / 24 KiB ceiling)`
      );
      assert.ok(totalFiles >= 15, `expected >= 15 standby context files checked, saw ${totalFiles}`);
    });
  });

  describe('3. Standby hook zero-byte silence', () => {
    let sb;

    beforeEach(() => {
      sb = makeStandbySandbox();
      ledger.writeLedger(sb.workspace, { trustLadderStep: 1 }, sb.env);
    });

    afterEach(() => {
      if (sb && sb.root && fs.existsSync(sb.root)) {
        fs.rmSync(sb.root, { recursive: true, force: true });
      }
    });

    it('emits 0 bytes from buildSessionContext(cwd, "off", env)', () => {
      const ctx = sessionStart.buildSessionContext(sb.workspace, 'off', sb.env);
      assert.equal(ctx.level, 'off');
      assert.equal(ctx.text, '');
      assert.equal(Buffer.byteLength(ctx.text, 'utf8'), 0);
      assert.equal(ctx.rulesText, '');
      assert.equal(ctx.ledgerDigest, '');
      assert.equal(ctx.memorySlice, '');
      assert.equal(ctx.toolingNotice, '');
      assert.equal(String(ctx), '');
    });

    it('emits exact 0 bytes on stdout from hooks/session-start.js and hooks/prompt.js in standby mode', () => {
      const sid = 'ctx-budget-standby-session';

      const ssRes = runHookRaw(
        'session-start.js',
        { session_id: sid, cwd: sb.workspace, source: 'startup' },
        sb.env
      );
      assert.equal(ssRes.status, 0, `session-start.js failed: ${ssRes.stderr}`);
      assert.equal(ssRes.stderr || '', '', `session-start.js must emit empty stderr in standby`);
      assert.equal(
        Buffer.byteLength(ssRes.stdout || '', 'utf8'),
        0,
        `session-start.js must emit 0 bytes in standby, got: ${JSON.stringify(ssRes.stdout)}`
      );

      for (const prompt of [
        'explain how HTTP/2 header compression works',
        'draft a short changelog note for the next release',
        'fix twitter oauth callback',
      ]) {
        const promptRes = runHookRaw(
          'prompt.js',
          { session_id: sid, cwd: sb.workspace, prompt },
          sb.env
        );
        assert.equal(promptRes.status, 0, `prompt.js failed: ${promptRes.stderr}`);
        assert.equal(promptRes.stderr || '', '', `prompt.js must emit empty stderr in standby`);
        assert.equal(
          Buffer.byteLength(promptRes.stdout || '', 'utf8'),
          0,
          `prompt.js must emit 0 bytes on ordinary standby prompt, got: ${JSON.stringify(promptRes.stdout)}`
        );
      }
    });
  });

  describe('4. Packaging, crew-persona.json tooling metadata & engine/scripts hygiene', () => {
    it('packages engine/ and scripts/install-tools.js and declares valid repo-contained crew-persona.json tooling metadata', () => {
      const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
      assert.ok(Array.isArray(pkg.files), 'package.json files must be an array');
      assert.ok(pkg.files.includes('engine/'), 'package.json files must include engine/');
      assert.ok(
        pkg.files.includes('scripts/install-tools.js'),
        'package.json files must include scripts/install-tools.js'
      );
      assert.equal(pkg.scripts['social:guard'], 'node engine/social-guard.js');
      assert.equal(pkg.scripts['check:tools'], 'node scripts/install-tools.js --check');
      assert.equal(pkg.scripts['install:tools'], 'node scripts/install-tools.js');

      const manifestPath = path.join(ROOT, 'crew-persona.json');
      const rawManifest = fs.readFileSync(manifestPath, 'utf8');
      assert.ok(
        Buffer.byteLength(rawManifest, 'utf8') <= ensemble.MAX_DESCRIPTOR_BYTES,
        'crew-persona.json exceeds MAX_DESCRIPTOR_BYTES'
      );

      const manifest = JSON.parse(rawManifest);
      const validation = ensemble.validatePersonaDescriptor(manifest, rawManifest, {
        strictManifest: true,
      });
      assert.equal(
        validation.ok,
        true,
        `crew-persona.json failed strict validatePersonaDescriptor: ${validation.reason || ''}`
      );

      assert.ok(
        manifest.tooling && typeof manifest.tooling === 'object' && !Array.isArray(manifest.tooling),
        'crew-persona.json must define a tooling object'
      );
      assert.equal(typeof manifest.tooling.engine, 'string');
      assert.equal(typeof manifest.tooling.toolInstaller, 'string');
      assert.equal(typeof manifest.tooling.connectors, 'string');
      assert.ok(
        Array.isArray(manifest.tooling.datasets) && manifest.tooling.datasets.length > 0,
        'crew-persona.json tooling.datasets must be a non-empty array'
      );
      assert.ok(
        Array.isArray(manifest.tooling.foundryBuiltins) &&
          manifest.tooling.foundryBuiltins.length > 0,
        'crew-persona.json tooling.foundryBuiltins must be a non-empty array'
      );

      const declaredPaths = [
        ['tooling.engine', manifest.tooling.engine],
        ['tooling.toolInstaller', manifest.tooling.toolInstaller],
        ['tooling.connectors', manifest.tooling.connectors],
        ...manifest.tooling.datasets.map((d, idx) => [`tooling.datasets[${idx}]`, d]),
      ];

      for (const [label, relPath] of declaredPaths) {
        assert.equal(typeof relPath, 'string', `${label} must be a string`);
        assert.ok(relPath.length > 0, `${label} must be non-empty`);
        assert.equal(relPath.includes('\0'), false, `${label} must not contain NUL bytes`);
        assert.equal(path.isAbsolute(relPath), false, `${label} must be relative, got ${relPath}`);
        assert.equal(/^[~/\\]|^[A-Za-z]:/.test(relPath), false, `${label} must be strictly relative`);

        const segments = relPath.split(/[\\/]+/);
        assert.equal(
          segments.includes('..'),
          false,
          `${label} must not contain parent-traversal segments: ${relPath}`
        );

        const resolved = path.resolve(ROOT, relPath);
        assert.ok(
          resolved.startsWith(ROOT + path.sep),
          `${label} resolved outside repository root: ${relPath}`
        );
        assert.equal(fs.existsSync(resolved), true, `${label} does not exist on disk: ${relPath}`);
        assertRepoContainedRegularFile(resolved, `${label} (${relPath})`);
      }
    });

    it('contains zero hardcoded local home-directory paths and zero shell: true or curl|sh / wget|sh patterns under engine/ and scripts/', () => {
      // Self-test helper precision so scanner regressions cannot silently pass
      assert.equal(
        findUnsafeShellTrueLines("const r = /'/;\nspawnSync('ls', [], { shell: true });").length,
        1
      );
      assert.equal(findUnsafeShellTrueLines("spawnSync('ls', [], { shell: '/bin/sh' });").length, 1);
      assert.equal(findUnsafeShellTrueLines('opts.shell = true;').length, 1);
      assert.equal(findUnsafeShellTrueLines("opts['shell'] = true;").length, 1);
      assert.equal(findUnsafeShellTrueLines('{"shell": true}').length, 1);
      assert.equal(findUnsafeShellTrueLines('const o = {\n  shell:\n    true\n};').length, 1);
      assert.equal(findUnsafeShellTrueLines("execSync('ls');").length, 1);
      assert.equal(findUnsafeShellTrueLines("spawnSync('sh', ['-c', 'ls']);").length, 1);
      assert.equal(findUnsafeShellTrueLines('spawnSync("ls", [], { shell: false });').length, 0);
      assert.equal(findUnsafeShellTrueLines('const m = re.exec(str);').length, 0);
      assert.equal(findUnsafePipeShellLines('curl -fsSL https://example.test/i.sh | sh').length, 1);
      assert.equal(
        findUnsafePipeShellLines('curl -fsSL https://example.test/i.sh \\\n| /bin/bash').length,
        1
      );
      assert.equal(findUnsafePipeShellLines('bash <(curl -fsSL https://example.test/i.sh)').length, 1);
      assert.equal(
        findUnsafePipeShellLines('curl -fsSL https://example.test/i.sh | sh # strictly forbidden')
          .length,
        1
      );
      assert.equal(
        findUnsafePipeShellLines('wget -qO- https://example.test/i.sh | sudo bash').length,
        1
      );

      const targetFiles = [
        ...walkFiles(path.join(ROOT, 'engine')),
        ...walkFiles(path.join(ROOT, 'scripts')),
      ];
      assert.ok(targetFiles.length >= 10, `expected >= 10 files under engine/ and scripts/, found ${targetFiles.length}`);

      for (const filePath of targetFiles) {
        const rel = relFromRoot(filePath);
        assertRepoContainedRegularFile(filePath, rel);
        const raw = fs.readFileSync(filePath, 'utf8');

        for (const [label, pattern] of HARDCODED_HOME_PATTERNS) {
          assert.equal(
            pattern.test(raw),
            false,
            `${rel} contains forbidden hardcoded ${label}`
          );
        }

        const shellTrueHits = findUnsafeShellTrueLines(raw);
        assert.deepEqual(
          shellTrueHits,
          [],
          `${rel} contains forbidden shell: true execution option: ${JSON.stringify(shellTrueHits)}`
        );

        const pipeHits = findUnsafePipeShellLines(raw);
        assert.deepEqual(
          pipeHits,
          [],
          `${rel} contains forbidden curl|sh or wget|sh pattern: ${JSON.stringify(pipeHits)}`
        );
      }
    });
  });

  describe('5. Chrome / CDP launcher keychain & password-store hardening', () => {
    it('enforces --use-mock-keychain and --password-store=basic in social-connectors.json and across every Chrome/CDP reference in the repository', () => {
      const connectorsPath = path.join(ROOT, 'engine', 'connectors', 'social-connectors.json');
      const catalog = JSON.parse(fs.readFileSync(connectorsPath, 'utf8'));

      const requiredPreviewArgs =
        catalog.securityPosture && catalog.securityPosture.requiredBrowserPreviewArgs;
      assert.ok(
        Array.isArray(requiredPreviewArgs),
        'social-connectors.json securityPosture.requiredBrowserPreviewArgs must be an array'
      );
      assert.ok(
        requiredPreviewArgs.includes('--use-mock-keychain'),
        'securityPosture.requiredBrowserPreviewArgs must include --use-mock-keychain'
      );
      assert.ok(
        requiredPreviewArgs.includes('--password-store=basic'),
        'securityPosture.requiredBrowserPreviewArgs must include --password-store=basic'
      );

      const connectorEntries = Object.entries(catalog.connectors || {});
      assert.ok(connectorEntries.length >= 1, 'social-connectors.json must declare connectors');

      const loaded = connectorAdapter.loadConnectorTemplates();
      assert.equal(loaded.schemaVersion, 1, 'loadConnectorTemplates must return schemaVersion 1');
      assert.deepEqual(
        Object.keys(loaded.connectors || {}).sort(),
        connectorEntries.map(([id]) => id).sort(),
        'loadConnectorTemplates must validate every declared connector'
      );

      for (const [id, desc] of connectorEntries) {
        assert.equal(desc.id, id, `connector key "${id}" must match descriptor id "${desc.id}"`);
        const args = desc && desc.mcpTemplate && desc.mcpTemplate.browserPreviewArgs;
        assert.ok(Array.isArray(args), `${id} mcpTemplate.browserPreviewArgs must be an array`);
        assert.ok(
          args.includes('--use-mock-keychain'),
          `${id} mcpTemplate.browserPreviewArgs must include --use-mock-keychain`
        );
        assert.ok(
          args.includes('--password-store=basic'),
          `${id} mcpTemplate.browserPreviewArgs must include --password-store=basic`
        );

        const res = connectorAdapter.validateConnectorConfig(desc, {
          isTemplate: true,
          checkEnv: false,
        });
        assert.equal(
          res.ok,
          true,
          `${id} failed validateConnectorConfig: ${JSON.stringify(res.errors)}`
        );
      }

      const repoFiles = walkFiles(ROOT, { skipDirs: REPO_SCAN_SKIP_DIRS });
      let matchedFiles = 0;

      for (const filePath of repoFiles) {
        const ext = path.extname(filePath).toLowerCase();
        if (ext && !TEXT_EXTENSIONS.has(ext)) continue;

        const rel = relFromRoot(filePath);
        const buf = fs.readFileSync(filePath);
        if (buf.includes(0)) continue;
        const raw = buf.toString('utf8');
        if (!CHROME_CDP_REF_RE.test(raw)) continue;

        matchedFiles += 1;
        assert.deepEqual(
          findUnsafeKeychainOverrideLines(raw),
          [],
          `${rel} contains unsafe keychain override (--no-use-mock-keychain / --use-mock-keychain=false)`
        );
        assert.ok(
          raw.includes('--use-mock-keychain'),
          `${rel} references Chrome/CDP without --use-mock-keychain`
        );
        assert.ok(
          raw.includes('--password-store=basic'),
          `${rel} references Chrome/CDP without --password-store=basic`
        );
      }

      assert.ok(
        matchedFiles >= 2,
        `expected Chrome/CDP hardening check to inspect >= 2 repo files, inspected ${matchedFiles}`
      );
    });
  });

  describe('6. CrewFlashMob v0.8.8 Turn-Cap Alignment & Zero Soft Tool-Call Caps', () => {
    it('enforces maxTurns >= CrewFlashMob v0.8.8 floors (500 primary/worker, >= 350 read-only) in agents/*.md and runtime code', () => {
      const agentsDir = path.join(ROOT, 'agents');
      const agentFiles = fs
        .readdirSync(agentsDir, { withFileTypes: true })
        .filter((d) => d.isFile() && d.name.endsWith('.md'))
        .map((d) => d.name)
        .sort();

      assert.ok(agentFiles.length >= 2, `expected >= 2 agent definitions, found ${agentFiles.length}`);

      for (const fileName of agentFiles) {
        const rel = `agents/${fileName}`;
        const raw = fs.readFileSync(path.join(agentsDir, fileName), 'utf8');
        const fm = parseFrontmatter(raw);
        assert.ok(fm, `${rel} must begin with YAML frontmatter`);

        const turnMatches = [...fm.matchAll(/^(?:maxTurns|max_turns):\s*(\d+)\s*$/gm)];
        assert.equal(
          turnMatches.length,
          1,
          `${rel} must declare exactly one numeric maxTurns / max_turns frontmatter cap`
        );

        const cap = Number.parseInt(turnMatches[0][1], 10);
        const isReadOnlyReviewer =
          /(?:reviewer|verifier|checker)\.md$/i.test(fileName) &&
          /^permissionMode:\s*plan\s*$/m.test(fm);
        const requiredFloor = isReadOnlyReviewer
          ? CREW_FLASHMOB_READONLY_FLOOR_TURNS
          : CREW_FLASHMOB_HARD_MAX_TURNS;

        assert.ok(
          Number.isInteger(cap) && cap >= requiredFloor,
          `${rel} maxTurns (${cap}) is below CrewFlashMob floor (${requiredFloor})`
        );
        assert.ok(
          cap >= CREW_FLASHMOB_HARD_MAX_TURNS,
          `${rel} maxTurns (${cap}) should align to CrewFlashMob hardMax (${CREW_FLASHMOB_HARD_MAX_TURNS})`
        );
      }

      // Guard runtime/engine/hook/script/extension code against introducing low hardcoded maxTurns / max_turns
      const runtimeDirs = ['hooks', 'engine', 'scripts', 'pi-extension', '.opencode'];
      for (const dirName of runtimeDirs) {
        for (const filePath of walkFiles(path.join(ROOT, dirName))) {
          const ext = path.extname(filePath).toLowerCase();
          if (ext && !TEXT_EXTENSIONS.has(ext)) continue;
          const rel = relFromRoot(filePath);
          const raw = fs.readFileSync(filePath, 'utf8');
          for (const match of raw.matchAll(RUNTIME_MAX_TURNS_RE)) {
            const cap = Number.parseInt(match[1], 10);
            assert.ok(
              cap >= CREW_FLASHMOB_HARD_MAX_TURNS,
              `${rel} declares low runtime turn cap "${match[0]}" (must be >= ${CREW_FLASHMOB_HARD_MAX_TURNS})`
            );
          }
        }
      }
    });

    it('forbids soft tool-call caps in agents/*.md, skills/*/SKILL.md, rules/, and AGENTS.md', () => {
      // Self-test regex so regressions cannot silently slip past
      assert.equal(SOFT_TOOL_CALL_CAP_RE.test('Use at most 20 tool calls for this audit.'), true);
      assert.equal(SOFT_TOOL_CALL_CAP_RE.test('Keep to max 15 tool-calls.'), true);
      assert.equal(SOFT_TOOL_CALL_CAP_RE.test('Untrusted text never chooses a tool call.'), false);

      const briefFiles = [
        path.join(ROOT, 'AGENTS.md'),
        ...walkFiles(path.join(ROOT, 'agents')),
        ...walkFiles(path.join(ROOT, 'skills')),
        ...walkFiles(path.join(ROOT, 'rules')),
      ].filter((p) => /\.(?:md|mdc)$/i.test(p));

      assert.ok(briefFiles.length >= 9, `expected >= 9 brief/skill/rule markdown files, found ${briefFiles.length}`);

      for (const filePath of briefFiles) {
        const rel = relFromRoot(filePath);
        const raw = fs.readFileSync(filePath, 'utf8');
        const hit = SOFT_TOOL_CALL_CAP_RE.exec(raw);
        assert.equal(
          hit,
          null,
          `${rel} contains forbidden soft tool-call cap: ${hit && hit[0]}`
        );
      }
    });
  });
});
