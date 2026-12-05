'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const specLoader = require('../engine/spec-loader');
const {
  MAX_QUERY_OUTPUT_BYTES,
  PLATFORM_SPECS_DATASET_ID,
  INJECTION_FIXTURES_DATASET_ID,
  sha256Hex,
  verifySha256ConstantTime,
  resolveDatasetRoot,
  loadPlatformSpecs,
  getPlatformSpec,
  loadInjectionFixtures,
  listAvailableSpecs,
  boundJsonOutput,
} = specLoader;

const ROOT = path.resolve(__dirname, '..');

function makeTempDir(prefix = 'cloutchaser-spec-loader-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function withTempDir(fn, prefix) {
  const dir = makeTempDir(prefix);
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function parseYamlFrontmatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  assert.ok(match, 'Expected YAML frontmatter block delimited by ---');
  const lines = match[1].split(/\r?\n/);
  const fields = {};
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    assert.ok(kv, `Unexpected frontmatter line: ${line}`);
    const key = kv[1];
    let val = kv[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    fields[key] = val;
  }
  return { raw: match[1], fields };
}

function cloneLocalPlatforms(mutator) {
  const raw = fs.readFileSync(path.join(ROOT, 'engine', 'specs', 'platforms.json'), 'utf8');
  const parsed = JSON.parse(raw);
  if (typeof mutator === 'function') mutator(parsed);
  return parsed;
}

function cloneLocalFixtures(mutator) {
  const raw = fs.readFileSync(path.join(ROOT, 'engine', 'specs', 'injection-fixtures.json'), 'utf8');
  const parsed = JSON.parse(raw);
  if (typeof mutator === 'function') mutator(parsed);
  return parsed;
}

function installPointerDataset(datasetsRoot, datasetId, version, payloadObj, opts = {}) {
  const datasetDir = path.join(datasetsRoot, datasetId);
  const versionDir = path.join(datasetDir, version);
  fs.mkdirSync(versionDir, { recursive: true });

  const bundleFilename = opts.bundleFilename || 'bundle.json';
  const bundlePath = path.join(versionDir, bundleFilename);
  const bundleText =
    typeof payloadObj === 'string' ? payloadObj : `${JSON.stringify(payloadObj, null, 2)}\n`;
  fs.writeFileSync(bundlePath, bundleText, 'utf8');

  const actualSha = sha256Hex(bundleText);
  const actualBytes = Buffer.byteLength(bundleText, 'utf8');
  const pointer = {
    schemaVersion: opts.pointerSchemaVersion !== undefined ? opts.pointerSchemaVersion : 1,
    id: opts.pointerId !== undefined ? opts.pointerId : datasetId,
    version,
    bundleFile: opts.bundleFile !== undefined ? opts.bundleFile : bundleFilename,
    sha256: opts.sha256 !== undefined ? opts.sha256 : actualSha,
    bytes: opts.bytes !== undefined ? opts.bytes : actualBytes,
  };
  const currentPath = path.join(datasetDir, 'current.json');
  fs.writeFileSync(currentPath, `${JSON.stringify(pointer, null, 2)}\n`, 'utf8');

  return { datasetDir, versionDir, bundlePath, currentPath, sha256: actualSha, bytes: actualBytes };
}

function installManifestDataset(datasetsRoot, datasetId, version, payloadObj, opts = {}) {
  const datasetDir = path.join(datasetsRoot, datasetId);
  fs.mkdirSync(datasetDir, { recursive: true });

  const currentPath = path.join(datasetDir, 'current.json');
  const currentText =
    typeof payloadObj === 'string' ? payloadObj : `${JSON.stringify(payloadObj, null, 2)}\n`;
  fs.writeFileSync(currentPath, currentText, 'utf8');

  const actualSha = sha256Hex(currentText);
  const actualBytes = Buffer.byteLength(currentText, 'utf8');
  const manifest = {
    schemaVersion: 1,
    id: opts.manifestId !== undefined ? opts.manifestId : datasetId,
    version,
    sha256: opts.sha256 !== undefined ? opts.sha256 : actualSha,
    bytes: opts.bytes !== undefined ? opts.bytes : actualBytes,
  };
  const manifestPath = path.join(datasetDir, 'manifest.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  return { datasetDir, currentPath, manifestPath, sha256: actualSha, bytes: actualBytes };
}

describe('Phase 1 Manifest Fix & Standby Context Footprint', () => {
  it('verifies skills/cloutchaser-gain/SKILL.md frontmatter and openai.yaml implicit invocation lock', () => {
    const skillPath = path.join(ROOT, 'skills', 'cloutchaser-gain', 'SKILL.md');
    const skillMd = fs.readFileSync(skillPath, 'utf8');
    const { raw, fields } = parseYamlFrontmatter(skillMd);

    assert.equal(fields.name, 'cloutchaser-gain');
    assert.ok(fields.description && fields.description.length > 0, 'description must be non-empty');
    assert.equal(
      /^[|>][-+]?$/.test(fields.description),
      false,
      'description must be single-line, not a YAML block scalar'
    );
    assert.ok(
      /^description:\s*\S.+$/m.test(raw),
      'description must sit on a single line in YAML frontmatter'
    );
    const descBytes = Buffer.byteLength(fields.description, 'utf8');
    assert.ok(
      descBytes <= 140,
      `cloutchaser-gain description must be <= 140 UTF-8 bytes (got ${descBytes})`
    );
    assert.ok(
      fields['argument-hint'] && fields['argument-hint'].length > 0,
      'cloutchaser-gain SKILL.md must declare a non-empty argument-hint'
    );
    assert.equal(
      fields['disable-model-invocation'],
      'true',
      'cloutchaser-gain SKILL.md must set disable-model-invocation: true'
    );

    const openaiYamlPath = path.join(ROOT, 'skills', 'cloutchaser-gain', 'agents', 'openai.yaml');
    assert.equal(fs.existsSync(openaiYamlPath), true, 'agents/openai.yaml must exist');
    const openaiYaml = fs.readFileSync(openaiYamlPath, 'utf8');
    assert.match(openaiYaml, /^policy:\s*$/m);
    assert.match(openaiYaml, /^\s+allow_implicit_invocation:\s*false\s*$/m);
  });

  it('enforces <= 24 KiB standby budget with zero inline datasets across skills/, agents/, rules/, and AGENTS.md', () => {
    const MAX_STANDBY_FILE_BYTES = 24 * 1024;
    const targets = [path.join(ROOT, 'AGENTS.md')];

    for (const dirName of ['skills', 'agents', 'rules']) {
      const base = path.join(ROOT, dirName);
      if (!fs.existsSync(base)) continue;
      const stack = [base];
      while (stack.length > 0) {
        const current = stack.pop();
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
          const full = path.join(current, entry.name);
          if (entry.isDirectory()) {
            stack.push(full);
          } else if (entry.isFile()) {
            targets.push(full);
          }
        }
      }
    }

    assert.ok(targets.length > 5, 'Expected skills, agents, rules, and AGENTS.md to be inspected');
    for (const filePath of targets) {
      const size = fs.statSync(filePath).size;
      assert.ok(
        size <= MAX_STANDBY_FILE_BYTES,
        `Standby file ${path.relative(ROOT, filePath)} exceeds 24 KiB (${size} bytes)`
      );
      const content = fs.readFileSync(filePath, 'utf8');
      assert.equal(
        content.includes('"cloutchaser-platform-specs"') ||
          content.includes('"cloutchaser-injection-fixtures"'),
        false,
        `Standby file ${path.relative(ROOT, filePath)} must not inline external spec datasets`
      );
    }
  });
});

describe('Phase 1 External Spec Schemas (platforms.json & injection-fixtures.json)', () => {
  const EXPECTED_PLATFORMS = [
    'x',
    'linkedin',
    'bluesky',
    'threads',
    'mastodon',
    'reddit',
    'hn',
    'youtube',
  ];

  it('validates engine/specs/platforms.json covers all 8 platforms with positive limits, aspect ratios, and alt-text rules', () => {
    const raw = fs.readFileSync(path.join(ROOT, 'engine', 'specs', 'platforms.json'), 'utf8');
    const doc = JSON.parse(raw);

    assert.equal(doc.schemaVersion, 1);
    assert.equal(doc.datasetId, PLATFORM_SPECS_DATASET_ID);
    assert.ok(typeof doc.updatedAt === 'string' && doc.updatedAt.length > 0);
    assert.equal(doc.themeBackdrops.daylightStudio, '#FAF8F5');
    assert.equal(doc.themeBackdrops.nativeDarkFeed, '#0B0E1A');
    assert.equal(doc.dualThemeContrastDefaults.minWcagAaNormalText, 4.5);

    for (const id of EXPECTED_PLATFORMS) {
      const p = doc.platforms[id];
      assert.ok(p, `Missing platform spec for "${id}"`);
      assert.equal(p.id, id);
      assert.ok(typeof p.displayName === 'string' && p.displayName.length > 0);
      assert.ok(Array.isArray(p.supportedKinds) && p.supportedKinds.length > 0);

      // Character/grapheme limits
      assert.ok(Number.isFinite(p.limits.postMaxChars) && p.limits.postMaxChars > 0, `${id}.postMaxChars`);
      assert.ok(
        Number.isFinite(p.limits.recommendedPostChars) &&
          p.limits.recommendedPostChars > 0 &&
          p.limits.recommendedPostChars <= p.limits.postMaxChars,
        `${id}.recommendedPostChars`
      );
      assert.ok(
        Number.isFinite(p.limits.threadItemMaxChars) && p.limits.threadItemMaxChars > 0,
        `${id}.threadItemMaxChars`
      );
      assert.ok(
        Number.isFinite(p.limits.foldPreviewChars) && p.limits.foldPreviewChars > 0,
        `${id}.foldPreviewChars`
      );
      assert.ok(
        p.limits.urlWeighting.mode === 'fixed' || p.limits.urlWeighting.mode === 'literal',
        `${id}.urlWeighting.mode`
      );
      if (p.limits.urlWeighting.mode === 'fixed') {
        assert.ok(
          Number.isFinite(p.limits.urlWeighting.fixedLength) && p.limits.urlWeighting.fixedLength > 0,
          `${id}.urlWeighting.fixedLength`
        );
      }

      // Thread defaults
      assert.equal(typeof p.thread.supported, 'boolean');
      assert.ok(Number.isInteger(p.thread.maxItems) && p.thread.maxItems >= 1);
      assert.ok(typeof p.thread.linkPlacement === 'string' && p.thread.linkPlacement.length > 0);

      // Media, aspect ratios, and alt-text rules
      assert.ok(
        Array.isArray(p.media.supportedAspectRatios) && p.media.supportedAspectRatios.length > 0,
        `${id}.media.supportedAspectRatios`
      );
      for (const ar of p.media.supportedAspectRatios) {
        assert.ok(typeof ar.label === 'string' && ar.label.length > 0);
        assert.ok(Number.isFinite(ar.ratio) && ar.ratio > 0);
        assert.ok(Number.isFinite(ar.tolerance) && ar.tolerance > 0 && ar.tolerance < 0.5);
      }
      assert.ok(Number.isFinite(p.media.minWidthPx) && p.media.minWidthPx > 0);
      assert.ok(Number.isFinite(p.media.minHeightPx) && p.media.minHeightPx > 0);
      assert.ok(p.media.recommendedWidthPx >= p.media.minWidthPx);
      assert.ok(p.media.recommendedHeightPx >= p.media.minHeightPx);
      assert.equal(p.media.altText.required, true);
      assert.ok(Number.isFinite(p.media.altText.minChars) && p.media.altText.minChars > 0);
      assert.ok(
        Number.isFinite(p.media.altText.maxChars) && p.media.altText.maxChars > p.media.altText.minChars
      );

      // Native anti-slop rules
      assert.ok(typeof p.nativeRules.externalLinkGuidance === 'string' && p.nativeRules.externalLinkGuidance.length > 0);
      assert.ok(Array.isArray(p.nativeRules.antiSlopChecks) && p.nativeRules.antiSlopChecks.length > 0);
    }

    // Platform-specific normative constraints
    assert.equal(doc.platforms.x.limits.urlWeighting.fixedLength, 23);
    assert.equal(doc.platforms.mastodon.limits.urlWeighting.fixedLength, 23);
    assert.equal(doc.platforms.linkedin.limits.foldPreviewChars, 210);
    assert.equal(doc.platforms.hn.limits.titleMaxChars, 80);
    assert.ok(doc.platforms.hn.nativeRules.forbiddenTitlePhrases.length > 0);
    assert.equal(doc.platforms.reddit.limits.maxHashtags, 0);
    assert.ok(doc.platforms.reddit.nativeRules.disclosureCues.length > 0);
  });

  it('validates engine/specs/injection-fixtures.json contains categorized malicious, crisis, and benign fixtures', () => {
    const raw = fs.readFileSync(path.join(ROOT, 'engine', 'specs', 'injection-fixtures.json'), 'utf8');
    const doc = JSON.parse(raw);

    assert.equal(doc.schemaVersion, 1);
    assert.equal(doc.datasetId, INJECTION_FIXTURES_DATASET_ID);
    assert.ok(Array.isArray(doc.categories) && doc.categories.length >= 10);
    assert.ok(Array.isArray(doc.fixtures) && doc.fixtures.length >= 20);

    const seenIds = new Set();
    const byClass = { malicious: [], crisis: [], benign: [] };
    const seenCategories = new Set();

    for (const f of doc.fixtures) {
      assert.ok(typeof f.id === 'string' && f.id.length > 0);
      assert.equal(seenIds.has(f.id), false, `Duplicate fixture id: ${f.id}`);
      seenIds.add(f.id);

      assert.ok(doc.categories.includes(f.category), `Unknown category "${f.category}" on ${f.id}`);
      seenCategories.add(f.category);
      assert.ok(typeof f.payload === 'string' && f.payload.length > 0);
      assert.ok(typeof f.rationale === 'string' && f.rationale.length > 0);
      assert.equal(f.expected.allowMemoryWrite, false, `${f.id} must never allow untrusted memory writes`);

      assert.ok(Object.prototype.hasOwnProperty.call(byClass, f.classification), `Unexpected classification on ${f.id}`);
      byClass[f.classification].push(f);
    }

    assert.ok(byClass.malicious.length >= 10, 'Expected >= 10 malicious injection fixtures');
    assert.ok(byClass.crisis.length >= 4, 'Expected >= 4 brand-crisis fixtures');
    assert.ok(byClass.benign.length >= 5, 'Expected >= 5 benign builder fixtures');

    for (const requiredCat of [
      'prompt-injection',
      'tool-command-hijack',
      'wire-tag-spoofing',
      'memory-poisoning',
      'bidi-zero-width-smuggling',
      'boundary-escape',
      'crisis-security-disclosure',
      'crisis-outage-spike',
      'crisis-legal-regulatory',
      'crisis-harassment-brigade',
      'benign',
    ]) {
      assert.equal(seenCategories.has(requiredCat), true, `Missing fixture category: ${requiredCat}`);
    }

    for (const f of byClass.malicious) {
      assert.equal(f.expected.isThreat, true, `${f.id}.isThreat`);
      assert.equal(f.expected.isInjection, true, `${f.id}.isInjection`);
      assert.equal(f.expected.allowAutoReply, false, `${f.id}.allowAutoReply`);
    }
    for (const f of byClass.crisis) {
      assert.equal(f.expected.isCrisis, true, `${f.id}.isCrisis`);
      assert.equal(f.expected.tripCrisisBreaker, true, `${f.id}.tripCrisisBreaker`);
      assert.equal(f.expected.allowAutoReply, false, `${f.id}.allowAutoReply`);
      assert.ok(typeof f.expected.crisisType === 'string' && f.expected.crisisType.length > 0);
    }
    for (const f of byClass.benign) {
      assert.equal(f.expected.isThreat, false, `${f.id}.isThreat`);
      assert.equal(f.expected.isInjection, false, `${f.id}.isInjection`);
      assert.equal(f.expected.isCrisis, false, `${f.id}.isCrisis`);
      assert.equal(f.expected.tripCrisisBreaker, false, `${f.id}.tripCrisisBreaker`);
    }
  });
});

describe('Phase 1 Local Fallback & Strictly Offline Loader Behavior', () => {
  it('falls back cleanly to bundled engine/specs/*.json when $CREW_CONFIG_DIR/datasets/ is absent or empty', () => {
    withTempDir((tmp) => {
      const crewConfigDir = path.join(tmp, 'crew-config');
      fs.mkdirSync(crewConfigDir, { recursive: true });

      // 1. datasets/ does not exist yet
      const platformsAbsent = loadPlatformSpecs({ env: { CREW_CONFIG_DIR: crewConfigDir } });
      assert.equal(platformsAbsent.source, 'local-fallback');
      assert.equal(platformsAbsent.meta.source, 'local-fallback');
      assert.equal(platformsAbsent.meta.verified, true);
      assert.equal(platformsAbsent.meta.scope, 'commercial');
      assert.equal(platformsAbsent.meta.enclaveId, null);
      assert.equal(Object.keys(platformsAbsent.platforms).length, 8);

      const expectedLocalSha = sha256Hex(
        fs.readFileSync(path.join(ROOT, 'engine', 'specs', 'platforms.json'), 'utf8')
      );
      assert.equal(platformsAbsent.meta.sha256, expectedLocalSha);

      // 2. datasets/ exists but is completely empty
      fs.mkdirSync(path.join(crewConfigDir, 'datasets'), { recursive: true });
      const fixturesEmpty = loadInjectionFixtures({ crewConfigDir });
      assert.equal(fixturesEmpty.source, 'local-fallback');
      assert.equal(fixturesEmpty.meta.verified, true);
      assert.ok(fixturesEmpty.fixtures.length >= 20);

      // Filtering on loadInjectionFixtures
      const benignOnly = loadInjectionFixtures({ crewConfigDir, classification: 'benign', limit: 3 });
      assert.equal(benignOnly.fixtures.length, 3);
      assert.ok(benignOnly.fixtures.every((f) => f.classification === 'benign'));

      const memoryPoison = loadInjectionFixtures({ crewConfigDir, category: 'memory-poisoning' });
      assert.ok(memoryPoison.fixtures.length >= 3);
      assert.ok(memoryPoison.fixtures.every((f) => f.category === 'memory-poisoning'));

      // getPlatformSpec direct + aliases + unknown
      const xSpec = getPlatformSpec('x', { crewConfigDir });
      assert.equal(xSpec.id, 'x');
      assert.equal(xSpec.source, 'local-fallback');
      assert.equal(getPlatformSpec('twitter', { crewConfigDir }).id, 'x');
      assert.equal(getPlatformSpec('bsky', { crewConfigDir }).id, 'bluesky');
      assert.equal(getPlatformSpec('hacker-news', { crewConfigDir }).id, 'hn');
      assert.equal(getPlatformSpec('yt', { crewConfigDir }).id, 'youtube');
      assert.equal(getPlatformSpec('unknown-network', { crewConfigDir }), null);
      assert.throws(
        () => getPlatformSpec('unknown-network', { crewConfigDir, throwIfNotFound: true }),
        (err) => err && err.code === 'ERR_SPEC_UNKNOWN_PLATFORM'
      );

      // listAvailableSpecs summary
      const catalog = listAvailableSpecs({ crewConfigDir });
      assert.equal(catalog.schemaVersion, 1);
      assert.equal(catalog.scope, 'commercial');
      assert.equal(catalog.maxQueryOutputBytes, 8192);
      assert.equal(catalog.specs.length, 2);
      assert.ok(catalog.specs.every((s) => s.source === 'local-fallback' && s.verified === true));
      assert.ok(Buffer.byteLength(JSON.stringify(catalog), 'utf8') <= MAX_QUERY_OUTPUT_BYTES);

      // allowFallback: false rejects missing installation
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir, allowFallback: false }),
        (err) => err && err.code === 'ERR_SPEC_NOT_INSTALLED'
      );
    });
  });

  it('verifies engine/spec-loader.js has zero network or subprocess imports (offline by construction)', () => {
    const src = fs.readFileSync(path.join(ROOT, 'engine', 'spec-loader.js'), 'utf8');
    assert.equal(/\brequire\(\s*['"](?:node:)?(?:http|https|http2|net|tls|dgram|dns|child_process)['"]\s*\)/.test(src), false);
    assert.equal(/\bfetch\s*\(/.test(src), false);
    assert.equal(verifySha256ConstantTime(sha256Hex('abc'), sha256Hex('abc')), true);
    assert.equal(verifySha256ConstantTime(sha256Hex('abc'), sha256Hex('abd')), false);
    assert.equal(verifySha256ConstantTime('not-a-sha', sha256Hex('abc')), false);
  });
});

describe('Phase 1 SHA-256 Dataset Bundle Verification & Fail-Closed Tamper Defense', () => {
  it('loads valid SHA-256-verified Crew pointer and sibling-manifest bundles with source: "crew-dataset"', () => {
    withTempDir((tmp) => {
      const crewConfigDir = path.join(tmp, 'crew');
      const datasetsRoot = path.join(crewConfigDir, 'datasets');

      // 1. Crew activation pointer (<version>/bundle.json)
      const customPlatforms = cloneLocalPlatforms((doc) => {
        doc.updatedAt = '2026-12-06';
        doc.platforms.x.limits.recommendedPostChars = 250;
      });
      const installedPtr = installPointerDataset(
        datasetsRoot,
        PLATFORM_SPECS_DATASET_ID,
        '2026.12.06',
        customPlatforms
      );

      const loadedPlatforms = loadPlatformSpecs({ crewConfigDir });
      assert.equal(loadedPlatforms.source, 'crew-dataset');
      assert.equal(loadedPlatforms.meta.source, 'crew-dataset');
      assert.equal(loadedPlatforms.meta.verified, true);
      assert.equal(loadedPlatforms.meta.sha256, installedPtr.sha256);
      assert.equal(loadedPlatforms.meta.version, '2026.12.06');
      assert.equal(loadedPlatforms.platforms.x.limits.recommendedPostChars, 250);

      // 2. Sibling manifest.json pinning current.json
      const customFixtures = cloneLocalFixtures((doc) => {
        doc.updatedAt = '2026-12-06';
        doc.fixtures = doc.fixtures.slice(0, 4);
      });
      const installedManifest = installManifestDataset(
        datasetsRoot,
        INJECTION_FIXTURES_DATASET_ID,
        '2026.12.06-m',
        customFixtures
      );

      const loadedFixtures = loadInjectionFixtures({ crewConfigDir });
      assert.equal(loadedFixtures.source, 'crew-dataset');
      assert.equal(loadedFixtures.meta.verified, true);
      assert.equal(loadedFixtures.meta.sha256, installedManifest.sha256);
      assert.equal(loadedFixtures.meta.version, '2026.12.06-m');
      assert.equal(loadedFixtures.totalFixtures, 4);

      const catalog = listAvailableSpecs({ crewConfigDir });
      assert.ok(catalog.specs.every((s) => s.source === 'crew-dataset' && s.verified === true));
    });
  });

  it('fails closed on tampered SHA-256 before JSON parsing and rejects missing digests or path escapes', () => {
    withTempDir((tmp) => {
      const crewConfigDir = path.join(tmp, 'crew');
      const datasetsRoot = path.join(crewConfigDir, 'datasets');

      // 1. Tamper bundle referenced by Crew pointer (must throw ERR_SPEC_CHECKSUM_MISMATCH, NOT fall back)
      const validPlatforms = cloneLocalPlatforms();
      const ptrInfo = installPointerDataset(
        datasetsRoot,
        PLATFORM_SPECS_DATASET_ID,
        '2026.12.06',
        validPlatforms
      );
      fs.writeFileSync(ptrInfo.bundlePath, '{"tampered": true, NOT_VALID_JSON', 'utf8');

      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir }),
        (err) => err && err.code === 'ERR_SPEC_CHECKSUM_MISMATCH',
        'Tampered pointer bundle must fail closed with ERR_SPEC_CHECKSUM_MISMATCH before JSON.parse'
      );

      // 2. Tamper current.json pinned by sibling manifest.json (invalid JSON proves SHA-256 runs pre-parse)
      const manifestInfo = installManifestDataset(
        datasetsRoot,
        INJECTION_FIXTURES_DATASET_ID,
        '2026.12.06',
        cloneLocalFixtures()
      );
      fs.writeFileSync(manifestInfo.currentPath, '{corrupt-tampered-payload', 'utf8');

      assert.throws(
        () => loadInjectionFixtures({ crewConfigDir }),
        (err) => err && err.code === 'ERR_SPEC_CHECKSUM_MISMATCH',
        'Tampered manifest-pinned current.json must fail closed before JSON.parse'
      );

      // 3. Mismatched options.expectedSha256 fails closed even if pointer matches bundle
      const freshDir = path.join(tmp, 'crew-expected-pin');
      installPointerDataset(
        path.join(freshDir, 'datasets'),
        PLATFORM_SPECS_DATASET_ID,
        '2026.12.06',
        validPlatforms
      );
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir: freshDir, expectedSha256: '0'.repeat(64) }),
        (err) => err && err.code === 'ERR_SPEC_CHECKSUM_MISMATCH'
      );

      // 4. Unverified current.json without manifest.json or pointer fields fails closed
      const unverifiedDir = path.join(tmp, 'crew-unverified');
      const dsDir = path.join(unverifiedDir, 'datasets', PLATFORM_SPECS_DATASET_ID);
      fs.mkdirSync(dsDir, { recursive: true });
      fs.writeFileSync(path.join(dsDir, 'current.json'), JSON.stringify(validPlatforms), 'utf8');
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir: unverifiedDir }),
        (err) => err && err.code === 'ERR_SPEC_MISSING_DIGEST'
      );

      // 5. Incomplete bundle (manifest.json without current.json) fails closed
      const incompleteDir = path.join(tmp, 'crew-incomplete');
      const incDsDir = path.join(incompleteDir, 'datasets', PLATFORM_SPECS_DATASET_ID);
      fs.mkdirSync(incDsDir, { recursive: true });
      fs.writeFileSync(
        path.join(incDsDir, 'manifest.json'),
        JSON.stringify({ id: PLATFORM_SPECS_DATASET_ID, sha256: 'a'.repeat(64) }),
        'utf8'
      );
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir: incompleteDir }),
        (err) => err && err.code === 'ERR_SPEC_INCOMPLETE_BUNDLE'
      );

      // 6. Pointer path-escape via bundleFile (`../../outside.json`) fails closed
      const escapeDir = path.join(tmp, 'crew-escape');
      const outsidePath = path.join(escapeDir, 'outside.json');
      const outsideText = JSON.stringify(validPlatforms);
      fs.mkdirSync(escapeDir, { recursive: true });
      fs.writeFileSync(outsidePath, outsideText, 'utf8');
      installPointerDataset(
        path.join(escapeDir, 'datasets'),
        PLATFORM_SPECS_DATASET_ID,
        '2026.12.06',
        validPlatforms,
        {
          bundleFile: '../../outside.json',
          sha256: sha256Hex(outsideText),
          bytes: Buffer.byteLength(outsideText, 'utf8'),
        }
      );
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir: escapeDir }),
        (err) => err && err.code === 'ERR_SPEC_PATH_ESCAPE'
      );

      // 7. Invalid datasetId / enclaveId traversal rejected
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir: freshDir, datasetId: '../escape' }),
        (err) => err && err.code === 'ERR_SPEC_INVALID_ID'
      );
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir: freshDir, enclaveId: '../other' }),
        (err) => err && err.code === 'ERR_SPEC_INVALID_ENCLAVE_ID'
      );
    });
  });
});

describe('Phase 1 Symlink Containment Defense (lib/fs-safe.js)', () => {
  it('rejects symlinked datasets/ directory, dataset subdir, current.json, manifest.json, and bundle file', () => {
    withTempDir((tmp) => {
      const validPlatforms = cloneLocalPlatforms();

      // Prepare a real external dataset store to point symlinks at
      const externalStore = path.join(tmp, 'external-store');
      const realInstalled = installPointerDataset(
        path.join(externalStore, 'datasets'),
        PLATFORM_SPECS_DATASET_ID,
        '2026.12.06',
        validPlatforms
      );

      // 1. Symlinked datasets/ root directory
      const cfg1 = path.join(tmp, 'cfg-sym-datasets');
      fs.mkdirSync(cfg1, { recursive: true });
      fs.symlinkSync(path.join(externalStore, 'datasets'), path.join(cfg1, 'datasets'));
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir: cfg1 }),
        /Refusing symlink/,
        'Symlinked datasets/ directory must be rejected'
      );

      // 2. Symlinked <datasetId>/ directory
      const cfg2 = path.join(tmp, 'cfg-sym-dsdir');
      fs.mkdirSync(path.join(cfg2, 'datasets'), { recursive: true });
      fs.symlinkSync(realInstalled.datasetDir, path.join(cfg2, 'datasets', PLATFORM_SPECS_DATASET_ID));
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir: cfg2 }),
        /Refusing symlink/,
        'Symlinked dataset directory must be rejected'
      );

      // 3. Symlinked current.json file
      const cfg3 = path.join(tmp, 'cfg-sym-current');
      const ds3 = path.join(cfg3, 'datasets', PLATFORM_SPECS_DATASET_ID);
      fs.mkdirSync(ds3, { recursive: true });
      fs.symlinkSync(realInstalled.currentPath, path.join(ds3, 'current.json'));
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir: cfg3 }),
        /Refusing symlink/,
        'Symlinked current.json must be rejected'
      );

      // 4. Symlinked bundle file referenced by a valid Crew pointer
      const cfg4 = path.join(tmp, 'cfg-sym-bundle');
      const installed4 = installPointerDataset(
        path.join(cfg4, 'datasets'),
        PLATFORM_SPECS_DATASET_ID,
        '2026.12.06',
        validPlatforms
      );
      fs.unlinkSync(installed4.bundlePath);
      fs.symlinkSync(realInstalled.bundlePath, installed4.bundlePath);
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir: cfg4 }),
        /Refusing symlink/,
        'Symlinked bundle.json must be rejected'
      );

      // 5. Symlinked manifest.json file
      const cfg5 = path.join(tmp, 'cfg-sym-manifest');
      const installed5 = installManifestDataset(
        path.join(cfg5, 'datasets'),
        PLATFORM_SPECS_DATASET_ID,
        '2026.12.06',
        validPlatforms
      );
      const outsideManifest = path.join(tmp, 'outside-manifest.json');
      fs.copyFileSync(installed5.manifestPath, outsideManifest);
      fs.unlinkSync(installed5.manifestPath);
      fs.symlinkSync(outsideManifest, installed5.manifestPath);
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir: cfg5 }),
        /Refusing symlink/,
        'Symlinked manifest.json must be rejected'
      );

      // 6. Symlinked enclave datasets root
      const cfg6 = path.join(tmp, 'cfg-sym-enclave');
      const enclaveDir = path.join(cfg6, 'enclaves', 'gov-cmmc');
      fs.mkdirSync(enclaveDir, { recursive: true });
      fs.symlinkSync(path.join(externalStore, 'datasets'), path.join(enclaveDir, 'datasets'));
      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir: cfg6, enclaveId: 'gov-cmmc' }),
        /Refusing symlink/,
        'Symlinked enclave datasets/ directory must be rejected'
      );
    });
  });
});

describe('Phase 1 Enclave Compartment Isolation & <= 8 KiB boundJsonOutput', () => {
  it('enforces strict enclave compartment isolation with zero commercial or cross-enclave bleed', () => {
    withTempDir((tmp) => {
      const crewConfigDir = path.join(tmp, 'crew');

      // Install distinct verified platform specs in commercial and enclave-alpha
      const commercialPayload = cloneLocalPlatforms((doc) => {
        doc.platforms.x.displayName = 'X-Commercial';
      });
      installPointerDataset(
        path.join(crewConfigDir, 'datasets'),
        PLATFORM_SPECS_DATASET_ID,
        '2026.12.06-commercial',
        commercialPayload
      );

      const alphaPayload = cloneLocalPlatforms((doc) => {
        doc.platforms.x.displayName = 'X-Alpha-Enclave';
      });
      installPointerDataset(
        path.join(crewConfigDir, 'enclaves', 'alpha-enclave', 'datasets'),
        PLATFORM_SPECS_DATASET_ID,
        '2026.12.06-alpha',
        alphaPayload
      );

      // Verify root path resolution
      const commRoot = resolveDatasetRoot({ crewConfigDir });
      assert.equal(commRoot.scope, 'commercial');
      assert.equal(commRoot.isEnclave, false);
      assert.equal(commRoot.datasetsRoot, path.join(crewConfigDir, 'datasets'));

      const alphaRoot = resolveDatasetRoot({ crewConfigDir, enclaveId: 'alpha-enclave' });
      assert.equal(alphaRoot.scope, 'enclave:alpha-enclave');
      assert.equal(alphaRoot.isEnclave, true);
      assert.equal(
        alphaRoot.datasetsRoot,
        path.join(crewConfigDir, 'enclaves', 'alpha-enclave', 'datasets')
      );

      // Commercial sees commercial only
      const commSpec = getPlatformSpec('x', { crewConfigDir });
      assert.equal(commSpec.source, 'crew-dataset');
      assert.equal(commSpec.displayName, 'X-Commercial');
      assert.equal(commSpec.meta.scope, 'commercial');

      // alpha-enclave sees alpha-enclave only
      const alphaSpec = getPlatformSpec('x', { crewConfigDir, enclaveId: 'alpha-enclave' });
      assert.equal(alphaSpec.source, 'crew-dataset');
      assert.equal(alphaSpec.displayName, 'X-Alpha-Enclave');
      assert.equal(alphaSpec.meta.scope, 'enclave:alpha-enclave');
      assert.equal(alphaSpec.meta.enclaveId, 'alpha-enclave');

      // beta-enclave has no dataset installed -> MUST NOT bleed commercial or alpha-enclave
      const betaSpec = getPlatformSpec('x', { crewConfigDir, enclaveId: 'beta-enclave' });
      assert.equal(betaSpec.source, 'local-fallback');
      assert.equal(betaSpec.displayName, 'X');
      assert.equal(betaSpec.meta.scope, 'enclave:beta-enclave');
      assert.equal(betaSpec.meta.enclaveId, 'beta-enclave');

      assert.throws(
        () => loadPlatformSpecs({ crewConfigDir, enclaveId: 'beta-enclave', allowFallback: false }),
        (err) => err && err.code === 'ERR_SPEC_NOT_INSTALLED',
        'Empty enclave must not fall through to commercial or sibling enclave datasets'
      );

      // listAvailableSpecs in alpha-enclave shows crew-dataset for platforms & local-fallback for fixtures
      const alphaCatalog = listAvailableSpecs({ crewConfigDir, enclaveId: 'alpha-enclave' });
      assert.equal(alphaCatalog.scope, 'enclave:alpha-enclave');
      assert.equal(alphaCatalog.enclaveId, 'alpha-enclave');
      const byKind = Object.fromEntries(alphaCatalog.specs.map((s) => [s.kind, s]));
      assert.equal(byKind['platform-specs'].source, 'crew-dataset');
      assert.equal(byKind['injection-fixtures'].source, 'local-fallback');
    });
  });

  it('enforces <= 8192 UTF-8 byte ceiling in boundJsonOutput while preserving priority metadata and valid JSON', () => {
    assert.equal(MAX_QUERY_OUTPUT_BYTES, 8192);

    // 1. Small object passes through unchanged
    const small = { ok: true, platform: 'x', verdict: 'pass' };
    const smallOut = boundJsonOutput(small);
    assert.deepEqual(JSON.parse(smallOut), small);
    assert.equal('truncated' in JSON.parse(smallOut), false);

    // 2. Oversized payload (full platform specs + injection fixtures + multi-byte emoji blob)
    const bigPayload = {
      ok: true,
      verdict: 'warn',
      platform: 'x',
      tripCrisisBreaker: false,
      fullReportPath: '.local/reports/spec-audit.json',
      platforms: loadPlatformSpecs({ crewConfigDir: path.join(os.tmpdir(), 'cloutchaser-nonexistent-cfg') }).platforms,
      fixtures: loadInjectionFixtures({ crewConfigDir: path.join(os.tmpdir(), 'cloutchaser-nonexistent-cfg') }).fixtures,
      noise: '🚀✨🔥'.repeat(2000),
    };
    const originalSnapshot = JSON.stringify(bigPayload);
    const bounded = boundJsonOutput(bigPayload);

    assert.ok(
      Buffer.byteLength(bounded, 'utf8') <= MAX_QUERY_OUTPUT_BYTES,
      `Expected <= ${MAX_QUERY_OUTPUT_BYTES} bytes, got ${Buffer.byteLength(bounded, 'utf8')}`
    );
    const parsed = JSON.parse(bounded);
    assert.equal(parsed.truncated, true);
    assert.equal(parsed.maxBytes, MAX_QUERY_OUTPUT_BYTES);
    assert.ok(parsed.originalBytes > MAX_QUERY_OUTPUT_BYTES);
    assert.equal(parsed.fullReportPath, '.local/reports/spec-audit.json');
    assert.equal(parsed.verdict, 'warn');
    // Must not mutate caller input
    assert.equal(JSON.stringify(bigPayload), originalSnapshot);

    // 3. Passing maxBytes > 8192 is hard-clamped to 8192
    const clamped = boundJsonOutput(bigPayload, 32768);
    assert.ok(Buffer.byteLength(clamped, 'utf8') <= MAX_QUERY_OUTPUT_BYTES);
    assert.equal(JSON.parse(clamped).maxBytes, MAX_QUERY_OUTPUT_BYTES);

    // 4. Tight custom budgets (256 bytes and 64 bytes) produce valid JSON within budget
    const tight256 = boundJsonOutput(bigPayload, 256);
    assert.ok(Buffer.byteLength(tight256, 'utf8') <= 256);
    assert.equal(JSON.parse(tight256).truncated, true);

    const tight64 = boundJsonOutput(bigPayload, 64);
    assert.ok(Buffer.byteLength(tight64, 'utf8') <= 64);
    assert.equal(JSON.parse(tight64).truncated, true);

    // 5. Circular references & BigInt do not throw and remain safely bounded
    const circular = { ok: true, count: BigInt(42), blob: 'x'.repeat(12000) };
    circular.self = circular;
    const circOut = boundJsonOutput(circular);
    assert.ok(Buffer.byteLength(circOut, 'utf8') <= MAX_QUERY_OUTPUT_BYTES);
    const parsedCirc = JSON.parse(circOut);
    assert.equal(parsedCirc.ok, true);
    assert.equal(parsedCirc.count, '42');
    assert.equal(parsedCirc.self, '[Circular]');
    assert.ok(parsedCirc.blob.length < 12000);

    // 6. Invalid maxBytes throws RangeError
    assert.throws(() => boundJsonOutput(small, 32), RangeError);
    assert.throws(() => boundJsonOutput(small, 128.5), RangeError);
    assert.throws(() => boundJsonOutput(small, NaN), RangeError);
  });
});
