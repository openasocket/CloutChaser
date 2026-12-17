'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const MAX_MICROSPARK_BULLET_BYTES = 480;
const MAX_TOOLING_SECTION_BYTES = 1230;
const MAX_SKILL_DESCRIPTION_BYTES = 140;
const MAX_SKILL_FILE_BYTES = 24 * 1024;
const COMPACT_PRIMARY_SKILL_BYTES = 4880; // matches 1220 tok * 4 B/tok session-start budget

function readUtf8(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function parseFrontmatter(raw) {
  const m = String(raw || '').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return m ? m[1] : null;
}

function stripFrontmatter(raw) {
  return String(raw || '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n(?:\r?\n)?/, '');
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

function extractSection(markdown, heading) {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`## ${escaped}\\n([\\s\\S]*?)(?=\\n## |$)`);
  const match = String(markdown || '').match(re);
  return match ? match[1].trim() : null;
}

function extractMicroSparkLine(markdown) {
  const section = extractSection(markdown, 'Tooling & Graph Navigation (Standalone Lazy-Load)');
  assert.ok(section, 'Expected "## Tooling & Graph Navigation (Standalone Lazy-Load)" section');
  const lines = section.split('\n').filter((l) => l.trim().length > 0);
  const line = lines.find((l) => l.startsWith('- **Micro-Spark:**'));
  assert.ok(line, 'Expected "- **Micro-Spark:**" bullet inside Tooling & Graph Navigation section');
  return { section, lines, line };
}

describe('CloutChaser Standalone Micro-Spark Regression Suite', () => {
  it('(a) enforces gate and zero-bloat skip conditions (CREW_MICROSPARK, CREW_MICROSPARK_STANDALONE, microspark.json, 0-byte standby)', () => {
    const skillRaw = readUtf8('skills/cloutchaser/SKILL.md');
    const agentsRaw = readUtf8('AGENTS.md');
    const { line: skillLine } = extractMicroSparkLine(skillRaw);
    const { line: agentsLine } = extractMicroSparkLine(agentsRaw);

    assert.equal(skillLine, agentsLine, 'SKILL.md and AGENTS.md Micro-Spark bullets must remain byte-identical');

    for (const token of [
      'Skip 0t if off/trivial/absent',
      'CREW_MICROSPARK',
      'CREW_MICROSPARK_STANDALONE',
      '!=off/0/false',
      '$CREW_CONFIG_DIR/microspark.json',
      'personas.cloutchaser',
    ]) {
      assert.ok(skillLine.includes(token), `Micro-Spark gate/skip contract missing required token: ${token}`);
    }

    // Ensure no eager full Micro-Spark/Brainstorm spec bloat leaked into standby prompt files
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
    const eagerMicroSparkBloatMarkers = [
      'BRAINSTORM-MICROSPARK-CONTRACT.md',
      'IDEA | id=IDEA-##',
      'BUILD_ON | target=IDEA-##',
      'SHARPEN | target=IDEA-##',
      'QUESTION | id=Q-##',
      'DEFAULT_MICROSPARK_CONFIG',
      'FORBIDDEN_WAVE1_DIVERGERS',
    ];
    for (const rel of promptFiles) {
      const content = readUtf8(rel);
      for (const marker of eagerMicroSparkBloatMarkers) {
        assert.ok(
          !content.includes(marker),
          `Eager Micro-Spark/Brainstorm bloat marker "${marker}" must not appear in ${rel}`
        );
      }
    }

    // Standby hooks must still emit exact 0 bytes on stdout even when Micro-Spark env vars are present
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cloutchaser-microspark-standby-'));
    try {
      const home = path.join(tmpRoot, 'home');
      const workspace = path.join(tmpRoot, 'workspace');
      const crewDir = path.join(home, '.config', 'crew');
      const stateDir = path.join(tmpRoot, 'state');
      fs.mkdirSync(home, { recursive: true });
      fs.mkdirSync(workspace, { recursive: true });
      fs.mkdirSync(crewDir, { recursive: true });
      fs.mkdirSync(stateDir, { recursive: true });

      const env = {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        XDG_CONFIG_HOME: path.join(home, '.config'),
        CREW_CONFIG_DIR: crewDir,
        CLOUTCHASER_STATE_DIR: stateDir,
        CREW_MICROSPARK: 'on',
        CREW_MICROSPARK_STANDALONE: '1',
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

      const ssRes = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'session-start.js')], {
        input: JSON.stringify({ session_id: 'ms-standby', cwd: workspace, source: 'startup' }),
        encoding: 'utf8',
        env,
        timeout: 8000,
        shell: false,
      });
      assert.equal(ssRes.status, 0, `session-start.js failed: ${ssRes.stderr}`);
      assert.equal(Buffer.byteLength(ssRes.stdout, 'utf8'), 0, 'Standby session-start.js must emit exact 0 bytes');

      const prRes = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'prompt.js')], {
        input: JSON.stringify({ session_id: 'ms-standby', cwd: workspace, prompt: 'Draft a changelog bullet' }),
        encoding: 'utf8',
        env,
        timeout: 8000,
        shell: false,
      });
      assert.equal(prRes.status, 0, `prompt.js failed: ${prRes.stderr}`);
      assert.equal(Buffer.byteLength(prRes.stdout, 'utf8'), 0, 'Standby prompt.js must emit exact 0 bytes');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('(b) declares CloutChaser-specific standalone triggers (WHEN to use) and first-principles distribution lens', () => {
    const { line } = extractMicroSparkLine(readUtf8('skills/cloutchaser/SKILL.md'));

    assert.ok(line.includes('When:'), 'Micro-Spark hook must declare explicit "When:" trigger clause');
    for (const trigger of ['growth/distribution', 'viral/artifact loops', 'adoption bottlenecks']) {
      assert.ok(line.includes(trigger), `Micro-Spark WHEN clause missing CloutChaser trigger: ${trigger}`);
    }
    assert.match(
      line,
      /byproduct->(?:0|zero)-spend adoption\?/,
      'Micro-Spark hook must preserve CloutChaser first-principles lens (byproduct -> zero-spend adoption)'
    );
  });

  it('(c) enforces canonical SPARK_HYPOTHESIS | wire format, zero-tool assumption check, and toggle command (HOW to use)', () => {
    const { line } = extractMicroSparkLine(readUtf8('skills/cloutchaser/SKILL.md'));

    assert.ok(line.includes('How:'), 'Micro-Spark hook must declare explicit "How:" execution clause');
    assert.ok(line.includes('1 zero-tool check'), 'Micro-Spark HOW clause must specify 1 zero-tool check');
    assert.ok(line.includes('1-3 '), 'Micro-Spark HOW clause must cap output to 1-3 hypotheses');

    const canonicalTemplate =
      'SPARK_HYPOTHESIS | id=SPK-## | breaks=A#|none | target= | hypothesis= | check=';
    assert.ok(
      line.includes(canonicalTemplate),
      `Micro-Spark HOW clause must embed exact canonical wire format: ${canonicalTemplate}`
    );

    // Validate canonical O(N) pipe-delimited keys (fields separated by " | ")
    const pipeSegments = canonicalTemplate.split(' | ').map((s) => s.trim());
    assert.equal(pipeSegments[0], 'SPARK_HYPOTHESIS');
    const keys = pipeSegments.slice(1).map((seg) => seg.slice(0, seg.indexOf('=')));
    assert.deepEqual(keys, ['id', 'breaks', 'target', 'hypothesis', 'check']);

    // Validate toggle and persona-contract CLI command targeting cloutchaser
    assert.ok(
      line.includes('crew-flashmob microspark persona-contract|toggle --persona cloutchaser'),
      'Micro-Spark hook must include crew-flashmob microspark persona-contract|toggle --persona cloutchaser'
    );
  });

  it('(d) encodes CloutChaser Wave 1 & Wave 2 eligibility (Wave 1 eligible, Wave 2 excluded per contract)', () => {
    const skillRaw = readUtf8('skills/cloutchaser/SKILL.md');
    const agentsRaw = readUtf8('AGENTS.md');
    const { line: skillLine } = extractMicroSparkLine(skillRaw);
    const { line: agentsLine } = extractMicroSparkLine(agentsRaw);

    for (const [label, line] of [
      ['skills/cloutchaser/SKILL.md', skillLine],
      ['AGENTS.md', agentsLine],
    ]) {
      assert.ok(
        line.includes('Wave 1 only; !Wave 2'),
        `${label} Micro-Spark hook must explicitly encode Wave 1 eligibility and Wave 2 exclusion ("Wave 1 only; !Wave 2")`
      );
      assert.equal(
        /\bWave 1\s*(?:&|and|\+|\/)\s*Wave 2\b/i.test(line),
        false,
        `${label} must NOT claim Wave 2 eligibility (CloutChaser is Wave 1 = true, Wave 2 = false)`
      );
      assert.equal(
        line.includes('SHARPEN |'),
        false,
        `${label} must NOT emit Wave 2 SHARPEN markers`
      );
    }
  });

  it('(e) enforces SKILL.md byte budget, body parity, disable-model-invocation: true, and description <= 140 UTF-8 bytes', () => {
    const skillPath = path.join(ROOT, 'skills', 'cloutchaser', 'SKILL.md');
    const skillRaw = fs.readFileSync(skillPath, 'utf8');
    const agentsRaw = readUtf8('AGENTS.md');
    const { section, lines, line } = extractMicroSparkLine(skillRaw);

    // Byte budgets
    const bulletBytes = Buffer.byteLength(line, 'utf8');
    assert.ok(
      bulletBytes <= MAX_MICROSPARK_BULLET_BYTES,
      `Micro-Spark bullet is ${bulletBytes} bytes (max ${MAX_MICROSPARK_BULLET_BYTES} B)`
    );

    const sectionBytes = Buffer.byteLength(section, 'utf8');
    assert.ok(
      sectionBytes <= MAX_TOOLING_SECTION_BYTES,
      `Tooling & Graph Navigation section is ${sectionBytes} bytes (max ${MAX_TOOLING_SECTION_BYTES} B)`
    );
    assert.ok(
      lines.length <= 4,
      `Tooling & Graph Navigation section must stay compact (<= 4 lines), got ${lines.length}`
    );

    const skillBytes = Buffer.byteLength(skillRaw, 'utf8');
    assert.ok(
      skillBytes <= MAX_SKILL_FILE_BYTES,
      `skills/cloutchaser/SKILL.md is ${skillBytes} bytes (max ${MAX_SKILL_FILE_BYTES} B / 24 KiB)`
    );
    assert.ok(
      skillBytes <= COMPACT_PRIMARY_SKILL_BYTES,
      `skills/cloutchaser/SKILL.md exceeded compact primary budget (${skillBytes} > ${COMPACT_PRIMARY_SKILL_BYTES} B)`
    );

    // Body parity with AGENTS.md
    assert.equal(
      stripFrontmatter(skillRaw),
      agentsRaw,
      'skills/cloutchaser/SKILL.md body must stay byte-identical to AGENTS.md'
    );

    // Frontmatter disable-model-invocation: true & description <= 140 UTF-8 bytes
    const fm = parseFrontmatter(skillRaw);
    assert.ok(fm, 'skills/cloutchaser/SKILL.md must have YAML frontmatter');
    assert.match(
      fm,
      /^disable-model-invocation:\s*true\s*$/m,
      'skills/cloutchaser/SKILL.md must declare disable-model-invocation: true'
    );

    const descMatch = fm.match(/^description:\s*(.+)$/m);
    assert.ok(descMatch, 'skills/cloutchaser/SKILL.md must declare description');
    const unquotedDesc = unquoteYamlScalar(descMatch[1]);
    assert.ok(unquotedDesc.length > 0, 'skills/cloutchaser/SKILL.md description must be non-empty');
    assert.equal(/[\r\n]/.test(unquotedDesc), false, 'skills/cloutchaser/SKILL.md description must be single-line');

    const descBytes = Buffer.byteLength(unquotedDesc, 'utf8');
    assert.ok(
      descBytes <= MAX_SKILL_DESCRIPTION_BYTES,
      `skills/cloutchaser/SKILL.md description is ${descBytes} UTF-8 bytes (max ${MAX_SKILL_DESCRIPTION_BYTES} B)`
    );

    // Sibling openai.yaml parity check
    const openaiYaml = readUtf8('skills/cloutchaser/agents/openai.yaml');
    assert.match(
      openaiYaml,
      /allow_implicit_invocation:\s*false\s*$/m,
      'skills/cloutchaser/agents/openai.yaml must set allow_implicit_invocation: false'
    );
  });
});
