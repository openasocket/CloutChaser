'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const toon = require('../engine/toon-format');
const guard = require('../engine/social-guard');
const { loadInjectionFixtures, loadPlatformSpecs } = require('../engine/spec-loader');

const ROOT = path.resolve(__dirname, '..');
const TOON_HELPER_PATH = path.join(ROOT, 'engine', 'toon-format.js');
const CLI_PATH = path.join(ROOT, 'engine', 'social-guard.js');

function withTempDir(fn, prefix = 'cloutchaser-toon-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('1. Zero-dependency TOON helper & contract constants', () => {
  it('uses pure Node.js stdlib only with zero external imports and canonical constants', () => {
    const src = fs.readFileSync(TOON_HELPER_PATH, 'utf8');
    assert.equal(/\brequire\s*\(/.test(src), false, 'engine/toon-format.js must have zero require() imports');
    assert.equal(/\bimport\s+/.test(src), false, 'engine/toon-format.js must have zero ESM imports');

    assert.equal(toon.MAX_TOON_OUTPUT_BYTES, 8192);
    assert.equal(toon.DEFAULT_FEED_TOON_MAX_BYTES, 4096);
    assert.equal(toon.MAX_TOON_DEPTH, 16);
    assert.deepEqual(toon.VALID_OUTPUT_FORMATS, ['json', 'toon']);
    assert.deepEqual(toon.VALID_TOON_DELIMITERS, [',', '\t', '|']);
  });
});

describe('2. Value normalization, O(N) quoting/escaping & isNumericLikeStringLinear', () => {
  it('normalizes JSON-domain values, BigInt, Date.toJSON, boxed primitives, and skips prototype keys', () => {
    assert.equal(toon.encodeToon(null), 'null');
    assert.equal(toon.encodeToon(undefined), 'null');
    assert.equal(toon.encodeToon(true), 'true');
    assert.equal(toon.encodeToon(false), 'false');
    assert.equal(toon.encodeToon(-0), '0');
    assert.equal(toon.encodeToon(NaN), 'null');
    assert.equal(toon.encodeToon(Infinity), 'null');
    assert.equal(toon.encodeToon(-Infinity), 'null');
    assert.equal(toon.encodeToon(42n), '42');
    assert.equal(toon.encodeToon(9007199254740993n), '"9007199254740993"');
    assert.equal(toon.encodeToon(new Date('2026-12-23T00:00:00.000Z')), '"2026-12-23T00:00:00.000Z"');
    assert.equal(toon.encodeToon({}), '');
    assert.equal(toon.encodeToon([]), '[0]:');

    const obj = Object.create(null);
    obj.ok = true;
    obj.omitUndef = undefined;
    obj.omitFn = () => 1;
    obj.omitSym = Symbol('x');
    obj['__proto__'] = { polluted: true };
    obj.constructor = 'bad';
    obj.prototype = 'bad';
    obj.arr = [1, undefined, () => {}, 'a'];
    assert.equal(toon.encodeToon(obj), 'ok: true\narr[4]: 1,null,null,a');
  });

  it('matches isNumericLikeStringLinear quoting rules and keeps identifiers/paths unquoted', () => {
    const mustQuoteNumeric = [
      '0', '42', '01', '0x1f', '0X10', '0o755', '0b1010',
      '3.14', '-3.14', '+1', '.5', '1e-6', '100_000', '2026-12-23',
    ];
    for (const s of mustQuoteNumeric) {
      assert.equal(toon.isNumericLikeStringLinear(s), true, `Expected numeric-like: ${s}`);
      assert.equal(toon.encodeToon(s), `"${s}"`);
    }

    const mustStayUnquoted = ['F-01', 'src/auth.js', 'v1.2.0', 'PI-001', 'held_crisis'];
    for (const s of mustStayUnquoted) {
      assert.equal(toon.isNumericLikeStringLinear(s), false, `Expected non-numeric identifier: ${s}`);
      assert.equal(toon.encodeToon(s), s);
    }

    const reservedAndSpecial = [
      ['', '""'],
      [' lead', '" lead"'],
      ['trail ', '"trail "'],
      ['true', '"true"'],
      ['false', '"false"'],
      ['null', '"null"'],
      ['NaN', '"NaN"'],
      ['Infinity', '"Infinity"'],
      ['-Infinity', '"-Infinity"'],
      ['+Infinity', '"+Infinity"'],
      ['-dash', '"-dash"'],
      ['#tag', '"#tag"'],
      ['a,b', '"a,b"'],
      ['k:v', '"k:v"'],
      ['a\nb\tc\r"\\', '"a\\nb\\tc\\r\\"\\\\"'],
    ];
    for (const [raw, expected] of reservedAndSpecial) {
      assert.equal(toon.encodeToon(raw), expected);
    }

    // Key quoting rules
    const keyed = toon.encodeToon({ 'good_key.v1': 'ok', 'bad key': 'ok', '1digit': 'ok' });
    assert.equal(keyed, 'good_key.v1: ok\n"bad key": ok\n"1digit": ok');
  });

  it('stays strictly O(N) on large 50 KiB strings with zero backtracking', () => {
    const huge = ('a,b:c"d\\e<!--x-->' + '\x00\x07').repeat(2500);
    const t0 = performance.now();
    const out = toon.encodeToon({ blob: huge });
    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 150, `Expected linear O(N) encode < 150ms, took ${elapsed.toFixed(1)}ms`);
    assert.equal(out.includes('<!' + '--'), false);
    assert.equal(out.includes('--' + '>'), false);
  });
});

describe('3. Security sanitization, board-marker neutralization, depth & cycle guards', () => {
  it('strips NUL/C0/DEL controls, replaces lone surrogates, preserves emoji pairs, and neutralizes HTML comments on keys & values', () => {
    const openTok = '<!' + '--';
    const closeTok = '--' + '>';
    const overlapping = `${openTok}-> ${openTok}${closeTok} -${closeTok} ${closeTok}${openTok}`;
    const payload = {
      [`${openTok}hdr${closeTok}`]: `clean\x00\x01\x07\x1f\x7f ${overlapping} \ud800lone\udc00ok 👨‍👩‍👧‍👦`,
      rows: [
        { [`k${openTok}1`]: `v${closeTok}1`, note: 'safe' },
        { [`k${openTok}1`]: `v${openTok}2`, note: 'safe' },
      ],
    };

    const encoded = toon.encodeToon(payload);
    assert.equal(encoded.includes(openTok), false, 'Raw HTML comment open must be eliminated');
    assert.equal(encoded.includes(closeTok), false, 'Raw HTML comment close must be eliminated');
    assert.equal(encoded.includes('<!- -'), true);
    assert.equal(encoded.includes('- ->'), true);
    assert.equal(encoded.includes('\x00'), false);
    assert.equal(encoded.includes('\x07'), false);
    assert.equal(encoded.includes('\x7f'), false);
    assert.equal(encoded.includes('\ufffd'), true, 'Lone surrogates should become U+FFFD');
    assert.equal(encoded.includes('👨‍👩‍👧‍👦'), true, 'Valid emoji ZWJ sequence should remain intact');
  });

  it('rejects circular references fail-closed while serializing shared non-cyclic DAG references cleanly', () => {
    const shared = { mode: 'standby', step: 1 };
    const dag = { a: shared, b: shared };
    assert.equal(toon.encodeToon(dag), 'a:\n  mode: standby\n  step: 1\nb:\n  mode: standby\n  step: 1');

    const cyclic = { name: 'loop' };
    cyclic.self = cyclic;
    assert.throws(() => toon.encodeToon(cyclic), (err) => err.code === 'CIRCULAR_REFERENCE');

    const cyclicArr = [];
    cyclicArr.push(cyclicArr);
    assert.throws(() => toon.encodeToon(cyclicArr), (err) => err.code === 'CIRCULAR_REFERENCE');
  });

  it('enforces MAX_TOON_DEPTH = 16 and delimiter allowlist fail-closed', () => {
    let deep = { leaf: true };
    for (let i = 0; i < 17; i += 1) deep = { nested: deep };
    assert.throws(() => toon.encodeToon(deep), (err) => err.code === 'MAX_DEPTH_EXCEEDED');
    assert.throws(() => toon.encodeToon({}, { maxDepth: 17 }), (err) => err.code === 'MAX_DEPTH_EXCEEDED');
    assert.throws(() => toon.encodeToon({}, { delimiter: ';' }), (err) => err.code === 'INVALID_DELIMITER');

    const rows = { items: [{ id: 'A', val: 'x,y' }, { id: 'B', val: 'z' }] };
    assert.equal(toon.encodeToon(rows, { delimiter: '|' }), 'items[2|]{id|val}:\n  A|x,y\n  B|z');
    assert.equal(toon.encodeToon(rows, { delimiter: '\t' }), 'items[2\t]{id\tval}:\n  A\tx,y\n  B\tz');
  });
});

describe('4. Uniform tabular collapsing & lossless YAML-style list fallback', () => {
  it('collapses uniform primitive-object arrays regardless of key insertion order and falls back losslessly for irregular rows', () => {
    const uniformRows = [
      { id: 'F-01', sev: 'high', line: 42 },
      { line: 108, id: 'F-02', sev: 'med' },
    ];
    assert.deepEqual(toon.isUniformPrimitiveObjectArray(uniformRows), {
      uniform: true,
      columns: ['id', 'sev', 'line'],
    });
    assert.equal(
      toon.encodeToon({ findings: uniformRows }),
      'findings[2]{id,sev,line}:\n  F-01,high,42\n  F-02,med,108'
    );

    // Single row falls back unless minTabularRows: 1
    assert.equal(toon.isUniformPrimitiveObjectArray([uniformRows[0]]).uniform, false);
    assert.equal(toon.isUniformPrimitiveObjectArray([uniformRows[0]], { minTabularRows: 1 }).uniform, true);

    // Heterogeneous / nested rows fall back losslessly to YAML-style list
    const irregular = {
      events: [
        { id: 'E-01', kind: 'pushback', paths: ['a.js', 'b.js'] },
        { id: 'E-02', kind: 'note', detail: { round: 2 } },
      ],
    };
    assert.equal(toon.isUniformPrimitiveObjectArray(irregular.events).uniform, false);
    assert.equal(
      toon.encodeToon(irregular),
      [
        'events[2]:',
        '  - id: E-01',
        '    kind: pushback',
        '    paths[2]: a.js,b.js',
        '  - id: E-02',
        '    kind: note',
        '    detail:',
        '      round: 2',
      ].join('\n')
    );
  });
});

describe('5. 3-stage capToonPayload & parseOutputFormatFlag', () => {
  it('enforces <= maxBytes without mutating inputs, mid-line slicing, or stale [N] counts', () => {
    assert.throws(() => toon.capToonPayload({ a: 1 }, 63), (err) => err.code === 'INVALID_MAX_BYTES');
    assert.throws(() => toon.capToonPayload({ a: 1 }, '100'), (err) => err.code === 'INVALID_MAX_BYTES');

    const payload = {
      ok: true,
      command: 'crisis-score',
      items: Array.from({ length: 150 }, (_, i) => ({
        id: `pulse-${i + 1}`,
        source: 'x',
        classification: 'crisis',
        replies: 20 + i,
        likes: 2,
      })),
    };
    const origLen = payload.items.length;

    const capped = toon.capToonPayload(payload, 1024);
    assert.equal(payload.items.length, origLen, 'capToonPayload must never mutate input');
    assert.ok(Buffer.byteLength(capped, 'utf8') <= 1024);
    assert.equal(capped.includes('truncated: true'), true);

    // Verify [N] count in header matches exact number of emitted data rows
    const lines = capped.split('\n');
    const hdrIdx = lines.findIndex((l) => /^items\[\d+\]\{/.test(l));
    assert.ok(hdrIdx >= 0, 'Expected tabular items header');
    const declaredCount = Number(lines[hdrIdx].match(/^items\[(\d+)\]/)[1]);
    let actualRowLines = 0;
    for (let i = hdrIdx + 1; i < lines.length && lines[i].startsWith('  '); i += 1) {
      actualRowLines += 1;
    }
    assert.equal(actualRowLines, declaredCount, 'Declared [N] must match emitted row count exactly');
    assert.ok(declaredCount > 0 && declaredCount < origLen);

    // Stage B oversized string clamping with multibyte UTF-8 characters
    const bigStrObj = { ok: true, note: '🚀 builder update '.repeat(200) };
    const cappedStr = toon.capToonPayload(bigStrObj, 200);
    assert.ok(Buffer.byteLength(cappedStr, 'utf8') <= 200);
    assert.equal(cappedStr.includes('truncated: true'), true);

    // Stage C minimal envelope fallback preserves identity keys (including fullReportPath)
    const manyKeys = { ok: true, command: 'check', fullReportPath: '.local/report.json' };
    for (let i = 0; i < 60; i += 1) manyKeys[`k_${i}`] = `v_${i}`;
    const cappedEnv = toon.capToonPayload(manyKeys, 128);
    assert.ok(Buffer.byteLength(cappedEnv, 'utf8') <= 128);
    assert.equal(cappedEnv.includes('truncated: true'), true);
    assert.equal(cappedEnv.includes('fullReportPath: .local/report.json'), true);
  });

  it('validates output format flags fail-closed', () => {
    assert.equal(toon.parseOutputFormatFlag(undefined), 'json');
    assert.equal(toon.parseOutputFormatFlag(null, 'toon'), 'toon');
    assert.equal(toon.parseOutputFormatFlag('json'), 'json');
    assert.equal(toon.parseOutputFormatFlag(' TOON '), 'toon');

    for (const bad of ['', 'yaml', 'csv', 'xml', 'bogus', 123]) {
      assert.throws(() => toon.parseOutputFormatFlag(bad), (err) => err.code === 'INVALID_OUTPUT_FORMAT');
    }
  });
});

describe('6. CloutChaser social-guard CLI --format toon / --toon adoption & $0 empirical savings proof', () => {
  it('achieves >= 30% UTF-8 byte & token savings on real CloutChaser tabular fixtures', () => {
    // 1. Real injection-fixtures.json (25 vectors) through scoreCrisisPulseBatch
    const fxBundle = loadInjectionFixtures();
    const fxBatch = fxBundle.fixtures.map((f, idx) => ({
      id: f.id,
      source: f.source,
      text: f.payload,
      replies: idx % 5,
      likes: 10,
    }));
    const crisisRaw = guard.scoreCrisisPulseBatch(fxBatch);
    const crisisProj = guard.projectPayloadForToon('crisis-score', crisisRaw);
    const crisisSavings = toon.estimateToonSavings(crisisProj);
    const crisisRawJsonBytes = Buffer.byteLength(JSON.stringify(crisisRaw), 'utf8');
    const crisisSavedVsRawPct = Number(
      (((crisisRawJsonBytes - crisisSavings.toonBytes) / crisisRawJsonBytes) * 100).toFixed(2)
    );

    assert.ok(
      crisisSavings.savedPct >= 30,
      `Expected crisis-score TOON savings >= 30%, got ${crisisSavings.savedPct}% (${crisisSavings.jsonBytes} B -> ${crisisSavings.toonBytes} B)`
    );
    assert.ok(
      crisisSavedVsRawPct >= 30,
      `Expected crisis-score TOON savings vs raw JSON >= 30%, got ${crisisSavedVsRawPct}%`
    );
    assert.ok(crisisSavings.estToonTokens < crisisSavings.estJsonTokens);

    // 2. Real analyzeVoiceCadenceAndOverlap across 6 multi-platform drafts
    const cadenceRaw = guard.analyzeVoiceCadenceAndOverlap(
      [
        { id: 'd1', platform: 'x', text: 'Shipped zero-dependency grapheme counter in pure Node.' },
        { id: 'd2', platform: 'bluesky', text: 'Shipped zero-dependency grapheme counter in pure Node for release checks.' },
        { id: 'd3', platform: 'linkedin', text: 'Replaced regex length counters with Intl.Segmenter in our local CLI.' },
        { id: 'd4', platform: 'mastodon', text: 'Published offline WCAG/APCA contrast checks for dual-theme social cards.' },
        { id: 'd5', platform: 'threads', text: 'Benchmarked local thread splitting across emoji graphemes on Node 24.' },
        { id: 'd6', platform: 'reddit', text: 'Full disclosure: we built an offline OpenGraph and contrast linter.' },
      ],
      { offline: true }
    );
    const cadenceProj = guard.projectPayloadForToon('cadence', cadenceRaw);
    const cadenceSavings = toon.estimateToonSavings(cadenceProj);
    assert.ok(
      cadenceSavings.savedPct >= 30,
      `Expected cadence TOON savings >= 30%, got ${cadenceSavings.savedPct}% (${cadenceSavings.jsonBytes} B -> ${cadenceSavings.toonBytes} B)`
    );

    // 3. Real engine/specs/platforms.json (all 8 platforms) tabular summary
    const platformSpecs = loadPlatformSpecs();
    const platformTable = {
      datasetId: platformSpecs.datasetId,
      platforms: Object.entries(platformSpecs.platforms).map(([id, p]) => ({
        id,
        displayName: p.displayName,
        maxPostChars: p.limits.maxPostChars,
        maxTitleChars: p.limits.maxTitleChars ?? null,
        urlWeight: p.limits.urlWeight ?? null,
        maxHashtags: p.limits.maxHashtags ?? null,
        threadSupported: Boolean(p.thread && p.thread.supported),
      })),
    };
    const platformSavings = toon.estimateToonSavings(platformTable);
    assert.ok(
      platformSavings.savedPct >= 30,
      `Expected platform specs table TOON savings >= 30%, got ${platformSavings.savedPct}%`
    );
  });

  it('caps AFTER TOON encoding so strictly more rows fit under <= 8192 B than compact JSON, while keeping --out JSON untouched', () => {
    withTempDir((workspace) => {
      const batch120 = Array.from({ length: 120 }, (_, i) => ({
        id: `pulse-${i + 1}`,
        source: i % 2 === 0 ? 'x' : 'bluesky',
        text: `Inbound pulse ${i + 1}: production outage returning HTTP 500 errors across regional endpoints.`,
        replies: 15,
        likes: 2,
      }));
      const stdinJson = JSON.stringify(batch120);

      // JSON subprocess (--json)
      const jsonProc = spawnSync(
        process.execPath,
        [CLI_PATH, 'crisis-score', '--json', '--offline'],
        { cwd: workspace, input: stdinJson, encoding: 'utf8', shell: false }
      );
      assert.equal(jsonProc.status, 0, jsonProc.stderr);
      const jsonStdoutBytes = Buffer.byteLength(jsonProc.stdout, 'utf8');
      assert.ok(jsonStdoutBytes <= 8192, `JSON stdout exceeded 8192 B: ${jsonStdoutBytes}`);
      const jsonParsed = JSON.parse(jsonProc.stdout);
      const jsonItemCount = Array.isArray(jsonParsed.items) ? jsonParsed.items.length : 0;

      // TOON subprocess (--format toon + --out .local/full-crisis.json)
      const toonProc = spawnSync(
        process.execPath,
        [CLI_PATH, 'crisis-score', '--format', 'toon', '--offline', '--out', '.local/full-crisis.json'],
        { cwd: workspace, input: stdinJson, encoding: 'utf8', shell: false }
      );
      assert.equal(toonProc.status, 0, toonProc.stderr);
      const toonStdoutBytes = Buffer.byteLength(toonProc.stdout, 'utf8');
      assert.ok(toonStdoutBytes <= 8192, `TOON stdout (with newline) exceeded 8192 B: ${toonStdoutBytes}`);
      assert.equal(toonProc.stdout.includes('truncated: true'), true);
      assert.equal(toonProc.stdout.includes('fullReportPath: .local/full-crisis.json'), true);

      const hdrMatch = toonProc.stdout.match(/^items\[(\d+)\]\{index,id,source,classification,/m);
      assert.ok(hdrMatch, 'Expected uniform tabular items[N]{...}: header in TOON stdout');
      const toonItemCount = Number(hdrMatch[1]);
      assert.ok(
        toonItemCount > jsonItemCount,
        `Expected TOON to fit strictly more rows under 8192 B than JSON (TOON=${toonItemCount} vs JSON=${jsonItemCount})`
      );

      // --toon shorthand produces identical output (without --out)
      const shortProc = spawnSync(
        process.execPath,
        [CLI_PATH, 'crisis-score', '--toon', '--offline'],
        { cwd: workspace, input: stdinJson, encoding: 'utf8', shell: false }
      );
      assert.equal(shortProc.status, 0, shortProc.stderr);
      assert.ok(Buffer.byteLength(shortProc.stdout, 'utf8') <= 8192);
      assert.match(shortProc.stdout, /^items\[\d+\]\{index,id,source,/m);

      // On-disk --out report MUST remain 100% untruncated JSON
      const outReport = JSON.parse(
        fs.readFileSync(path.join(workspace, '.local', 'full-crisis.json'), 'utf8')
      );
      assert.equal(outReport.totalItems, 120);
      assert.equal(outReport.items.length, 120);
      assert.ok(Array.isArray(outReport.items[0].signals), 'On-disk JSON signals array must remain untouched');
    });
  });

  it('preserves 100% default/--json backward compatibility and rejects invalid or contradictory format flags fail-closed', () => {
    withTempDir((workspace) => {
      // Default vs --json vs --format json are byte-for-byte identical
      const defRes = guard.runCli(['lint', '--platform', 'x', '--text', 'Shipped zero-dep parser with 0.4ms p99.', '--offline'], { cwd: workspace });
      const jsonRes = guard.runCli(['lint', '--platform', 'x', '--text', 'Shipped zero-dep parser with 0.4ms p99.', '--offline', '--json'], { cwd: workspace });
      const fmtJsonRes = guard.runCli(['lint', '--platform', 'x', '--text', 'Shipped zero-dep parser with 0.4ms p99.', '--offline', '--format', 'json'], { cwd: workspace });

      assert.equal(defRes.exitCode, 0);
      assert.equal(jsonRes.exitCode, 0);
      assert.equal(fmtJsonRes.exitCode, 0);
      assert.equal(defRes.stdout, jsonRes.stdout);
      assert.equal(defRes.stdout, fmtJsonRes.stdout);
      assert.doesNotThrow(() => JSON.parse(defRes.stdout));

      // --format=toon works across subcommands including minimum --max-bytes 65
      const minToonProc = spawnSync(
        process.execPath,
        [CLI_PATH, 'lint', '--platform', 'x', '--text', 'hi', '--offline', '--format=toon', '--max-bytes', '65'],
        { cwd: workspace, encoding: 'utf8', shell: false }
      );
      assert.equal(minToonProc.status, 0, minToonProc.stderr);
      assert.ok(Buffer.byteLength(minToonProc.stdout, 'utf8') <= 65);

      // Fail-closed invalid & conflicting flags (non-zero exit)
      const invalidFlagSets = [
        ['lint', '--platform', 'x', '--text', 'hi', '--format', 'yaml'],
        ['lint', '--platform', 'x', '--text', 'hi', '--format=bogus'],
        ['lint', '--platform', 'x', '--text', 'hi', '--format', ''],
        ['lint', '--platform', 'x', '--text', 'hi', '--json', '--format', 'toon'],
        ['lint', '--platform', 'x', '--text', 'hi', '--json', '--toon'],
        ['lint', '--platform', 'x', '--text', 'hi', '--toon', '--format', 'json'],
        ['lint', '--platform', 'x', '--text', 'hi', '--format', 'json', '--format', 'toon'],
      ];

      for (const args of invalidFlagSets) {
        const proc = spawnSync(process.execPath, [CLI_PATH, ...args], {
          cwd: workspace,
          encoding: 'utf8',
          shell: false,
        });
        assert.notEqual(proc.status, 0, `Expected non-zero exit for args: ${args.join(' ')}`);
        assert.ok(Buffer.byteLength(proc.stdout, 'utf8') <= 8192);
        const parsed = JSON.parse(proc.stdout);
        assert.equal(parsed.ok, false);
      }
    });
  });
});
