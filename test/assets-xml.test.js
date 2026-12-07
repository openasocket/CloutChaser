'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT, 'assets');
const BUILD_ASSETS_URL = pathToFileURL(path.join(ROOT, 'scripts', 'build-assets.mjs')).href;

const XML_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;
const XML_ENTITY_RE = /^&(?:amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);/;

function assertValidXmlEntities(text, context) {
  let idx = text.indexOf('&');
  while (idx !== -1) {
    const slice = text.slice(idx);
    if (!XML_ENTITY_RE.test(slice)) {
      throw new Error(`Unescaped "&" in ${context} near: ${JSON.stringify(slice.slice(0, 24))}`);
    }
    idx = text.indexOf('&', idx + 1);
  }
}

/**
 * Strict, zero-dependency XML well-formedness validator for SVG documents.
 * Validates root `<svg>`, balanced tags, quoted attributes, duplicate attributes,
 * entity escaping, illegal `<` in attribute values, and XML 1.0 comment syntax.
 */
function assertStrictSvgXml(xml, label = 'SVG') {
  assert.equal(typeof xml, 'string', `${label}: expected string`);
  let src = xml.replace(/^\uFEFF/, '');
  let pos = 0;
  const len = src.length;

  const skipWs = () => {
    while (pos < len && /[ \t\r\n]/.test(src[pos])) pos += 1;
  };

  skipWs();
  if (src.startsWith('<?xml', pos)) {
    const declEnd = src.indexOf('?>', pos + 5);
    if (declEnd === -1) {
      throw new Error(`${label}: unterminated XML declaration`);
    }
    pos = declEnd + 2;
    skipWs();
  }

  // Allow leading XML comments before <svg
  while (src.startsWith('<!--', pos)) {
    const commentEnd = src.indexOf('-->', pos + 4);
    if (commentEnd === -1) {
      throw new Error(`${label}: unterminated XML comment`);
    }
    const body = src.slice(pos + 4, commentEnd);
    if (body.includes('--') || body.endsWith('-')) {
      throw new Error(`${label}: invalid XML comment containing "--" or trailing "-"`);
    }
    pos = commentEnd + 3;
    skipWs();
  }

  if (!/^<svg(?=[\s>\/])/.test(src.slice(pos))) {
    throw new Error(`${label}: must start with <svg root element`);
  }

  const stack = [];
  let rootSeen = false;
  let rootClosed = false;

  while (pos < len) {
    const ch = src[pos];
    if (ch === '<') {
      if (src.startsWith('<!--', pos)) {
        const commentEnd = src.indexOf('-->', pos + 4);
        if (commentEnd === -1) {
          throw new Error(`${label}: unterminated XML comment at offset ${pos}`);
        }
        const body = src.slice(pos + 4, commentEnd);
        if (body.includes('--') || body.endsWith('-')) {
          throw new Error(`${label}: invalid "--" or trailing "-" inside XML comment at offset ${pos}`);
        }
        pos = commentEnd + 3;
        continue;
      }

      if (src.startsWith('<?', pos)) {
        const piEnd = src.indexOf('?>', pos + 2);
        if (piEnd === -1) {
          throw new Error(`${label}: unterminated processing instruction at offset ${pos}`);
        }
        pos = piEnd + 2;
        continue;
      }

      if (src.startsWith('</', pos)) {
        pos += 2;
        const nameStart = pos;
        while (pos < len && !/[\s>]/.test(src[pos])) pos += 1;
        const closeName = src.slice(nameStart, pos);
        if (!XML_NAME_RE.test(closeName)) {
          throw new Error(`${label}: invalid closing tag name "${closeName}" at offset ${nameStart}`);
        }
        skipWs();
        if (src[pos] !== '>') {
          throw new Error(`${label}: expected ">" after closing tag </${closeName}> at offset ${pos}`);
        }
        pos += 1;
        const expected = stack.pop();
        if (expected !== closeName) {
          throw new Error(`${label}: mismatched closing tag </${closeName}>, expected </${expected || 'EOF'}>`);
        }
        if (stack.length === 0) {
          rootClosed = true;
        }
        continue;
      }

      if (rootClosed) {
        throw new Error(`${label}: unexpected element after closing </svg> at offset ${pos}`);
      }

      // Opening or self-closing tag
      pos += 1;
      const nameStart = pos;
      while (pos < len && !/[\s/>]/.test(src[pos])) pos += 1;
      const tagName = src.slice(nameStart, pos);
      if (!XML_NAME_RE.test(tagName)) {
        throw new Error(`${label}: invalid opening tag name "${tagName}" at offset ${nameStart}`);
      }
      if (!rootSeen) {
        if (tagName !== 'svg') {
          throw new Error(`${label}: root element must be <svg>, got <${tagName}>`);
        }
        rootSeen = true;
      }

      const seenAttrs = new Set();
      let selfClosing = false;

      while (pos < len) {
        const hadWs = pos < len && /[ \t\r\n]/.test(src[pos]);
        skipWs();
        if (pos >= len) {
          throw new Error(`${label}: unterminated start tag <${tagName}>`);
        }
        if (src.startsWith('/>', pos)) {
          selfClosing = true;
          pos += 2;
          break;
        }
        if (src[pos] === '>') {
          pos += 1;
          break;
        }
        if (!hadWs) {
          throw new Error(`${label}: missing whitespace before attribute in <${tagName}> at offset ${pos}`);
        }
        const attrStart = pos;
        while (pos < len && !/[\s=/>]/.test(src[pos])) pos += 1;
        const attrName = src.slice(attrStart, pos);
        if (!XML_NAME_RE.test(attrName)) {
          throw new Error(`${label}: invalid attribute name "${attrName}" in <${tagName}>`);
        }
        if (seenAttrs.has(attrName)) {
          throw new Error(`${label}: duplicate attribute "${attrName}" in <${tagName}>`);
        }
        seenAttrs.add(attrName);

        skipWs();
        if (src[pos] !== '=') {
          throw new Error(`${label}: expected "=" after attribute "${attrName}" in <${tagName}>`);
        }
        pos += 1;
        skipWs();

        const quote = src[pos];
        if (quote !== '"' && quote !== "'") {
          throw new Error(`${label}: unquoted attribute "${attrName}" in <${tagName}>`);
        }
        pos += 1;
        const valStart = pos;
        const valEnd = src.indexOf(quote, pos);
        if (valEnd === -1) {
          throw new Error(`${label}: unterminated attribute "${attrName}" in <${tagName}>`);
        }
        const attrVal = src.slice(valStart, valEnd);
        if (attrVal.includes('<')) {
          throw new Error(`${label}: unescaped "<" in attribute "${attrName}" of <${tagName}>`);
        }
        assertValidXmlEntities(attrVal, `${label} attribute ${tagName}@${attrName}`);
        pos = valEnd + 1;
      }

      if (!selfClosing) {
        stack.push(tagName);
      } else if (stack.length === 0) {
        rootClosed = true;
      }
    } else {
      const nextTag = src.indexOf('<', pos);
      const textChunk = nextTag === -1 ? src.slice(pos) : src.slice(pos, nextTag);
      if (rootClosed && textChunk.trim() !== '') {
        throw new Error(`${label}: unexpected trailing text after </svg>: ${JSON.stringify(textChunk.slice(0, 32))}`);
      }
      if (textChunk.includes(']]>')) {
        throw new Error(`${label}: forbidden "]]>" sequence in text node`);
      }
      assertValidXmlEntities(textChunk, `${label} text node`);
      pos = nextTag === -1 ? len : nextTag;
    }
  }

  if (!rootSeen || !rootClosed || stack.length !== 0) {
    throw new Error(`${label}: unbalanced XML tags remaining on stack: ${JSON.stringify(stack)}`);
  }
}

describe('Vendored SVG XML Well-Formedness & Asset Generator Security', () => {
  it('validates all vendored assets/*.svg (>= 19) for strict XML well-formedness, font fallbacks, 512x512 seal PNG/SVG parity, and Python ElementTree parity', async () => {
    const svgFiles = fs
      .readdirSync(ASSETS_DIR)
      .filter((name) => name.endsWith('.svg'))
      .sort()
      .map((name) => path.join(ASSETS_DIR, name));

    assert.ok(svgFiles.length >= 19, `Expected >= 19 SVG assets in assets/, found ${svgFiles.length}`);

    const mod = await import(BUILD_ASSETS_URL);

    for (const svgPath of svgFiles) {
      const rel = path.relative(ROOT, svgPath);
      const base = path.basename(svgPath);
      const content = fs.readFileSync(svgPath, 'utf8');
      assertStrictSvgXml(content, rel);
      assert.ok(
        content.includes('data:image/png;base64,'),
        `${rel}: expected embedded refreshed portrait PNG data URI`
      );
      if (base.startsWith('seal')) {
        assert.ok(
          content.includes('viewBox="0 0 512 512"') && content.includes('width="512"') && content.includes('height="512"'),
          `${rel}: canonical verification seal SVG must declare 512x512 viewBox and dimensions`
        );
        const pairedPngPath = svgPath.replace(/\.svg$/, '.png');
        const pairedPngB64 = fs.readFileSync(pairedPngPath).toString('base64');
        assert.ok(
          content.includes(`href="data:image/png;base64,${pairedPngB64}"`),
          `${rel}: seal SVG must embed exact lossless PNG parity payload matching ${path.basename(pairedPngPath)}`
        );
      } else {
        assert.ok(
          content.includes(mod.UI_FONT_STACK),
          `${rel}: expected centralized UI_FONT_STACK with Windows/Linux fallbacks`
        );
        assert.ok(
          content.includes("'Segoe UI'") && content.includes('Roboto') && content.includes("'Liberation Sans'") && content.includes("'DejaVu Sans'"),
          `${rel}: expected cross-platform sans-serif font fallbacks`
        );
      }
    }

    // Verify derived portrait-driven PNG assets decode cleanly via pure-Node decodePng
    const expectedPngDims = [
      ['assets/logo.png', 512, 512],
      ['assets/logo-dark.png', 512, 512],
      ['assets/badge.png', 780, 48],
      ['assets/badge-dark.png', 780, 48],
      ['assets/badge-victor.png', 780, 48],
      ['assets/badge-victor-dark.png', 780, 48],
      ['assets/seal.png', 512, 512],
      ['assets/seal-light.png', 512, 512],
      ['assets/seal-dark.png', 512, 512],
      ['assets/seal-victoria.png', 512, 512],
      ['assets/seal-victoria-light.png', 512, 512],
      ['assets/seal-victoria-dark.png', 512, 512],
      ['assets/seal-victor.png', 512, 512],
      ['assets/seal-victor-light.png', 512, 512],
      ['assets/seal-victor-dark.png', 512, 512],
    ];
    for (const [rel, expW, expH] of expectedPngDims) {
      const decoded = mod.decodePng(fs.readFileSync(path.join(ROOT, rel)));
      assert.equal(decoded.width, expW, `${rel}: unexpected width`);
      assert.equal(decoded.height, expH, `${rel}: unexpected height`);
      assert.equal(decoded.rgba.length, expW * expH * 4, `${rel}: unexpected RGBA buffer length`);
      if (path.basename(rel).startsWith('seal')) {
        // Outer corners outside serrated teeth must be fully transparent rgba(0,0,0,0)
        for (const [cx, cy] of [[0, 0], [511, 0], [0, 511], [511, 511]]) {
          const off = (cy * 512 + cx) * 4;
          assert.equal(decoded.rgba[off + 3], 0, `${rel}: corner (${cx},${cy}) must be transparent`);
        }
      }
    }

    // Light-identity polarity contract & dual-variant alias parity
    const sealDefault = fs.readFileSync(path.join(ROOT, 'assets/seal.png'));
    const sealLight = fs.readFileSync(path.join(ROOT, 'assets/seal-light.png'));
    const sealDark = fs.readFileSync(path.join(ROOT, 'assets/seal-dark.png'));
    assert.equal(sealDefault.compare(sealLight), 0, 'Light-identity default assets/seal.png must match assets/seal-light.png');
    assert.equal(sealDefault.compare(fs.readFileSync(path.join(ROOT, 'assets/seal-victoria.png'))), 0);
    assert.equal(sealDefault.compare(fs.readFileSync(path.join(ROOT, 'assets/seal-victoria-light.png'))), 0);
    assert.equal(sealDark.compare(fs.readFileSync(path.join(ROOT, 'assets/seal-victoria-dark.png'))), 0);
    assert.equal(
      fs.readFileSync(path.join(ROOT, 'assets/seal-victor.png')).compare(fs.readFileSync(path.join(ROOT, 'assets/seal-victor-light.png'))),
      0
    );
    // Light medallion surface at (256, 118) must be bright; dark medallion surface must be dark
    const decLight = mod.decodePng(sealLight);
    const decDark = mod.decodePng(sealDark);
    const surfIdx = (118 * 512 + 256) * 4;
    assert.ok(decLight.rgba[surfIdx] > 220 && decLight.rgba[surfIdx + 3] === 255, 'Light seal medallion surface must be light parchment');
    assert.ok(decDark.rgba[surfIdx] < 40 && decDark.rgba[surfIdx + 3] === 255, 'Dark seal medallion surface must be dark midnight');

    // Independent strict XML parser cross-check via python3 xml.etree.ElementTree when available
    const pyCheck = spawnSync('python3', ['--version'], { encoding: 'utf8', shell: false });
    if (pyCheck.status === 0) {
      const parseRes = spawnSync(
        'python3',
        ['-c', 'import xml.etree.ElementTree as ET, sys; [ET.parse(p) for p in sys.argv[1:]]', ...svgFiles],
        { encoding: 'utf8', shell: false }
      );
      assert.equal(
        parseRes.status,
        0,
        `python3 ElementTree failed on vendored SVGs:\n${parseRes.stderr}`
      );
    }
  });

  it('escapes XML metacharacters in escapeXml and all 4 SVG builders, and rejects invalid XML comments', async () => {
    const mod = await import(BUILD_ASSETS_URL);

    assert.equal(
      mod.escapeXml(`<script>alert("a&b'c")</script>`),
      '&lt;script&gt;alert(&quot;a&amp;b&apos;c&quot;)&lt;/script&gt;'
    );
    assert.equal(mod.escapeXml('plain text 123'), 'plain text 123');
    assert.equal(mod.escapeXml('A & B < C > D'), 'A &amp; B &lt; C &gt; D');

    assert.equal(mod.assertSafeXmlComment('safe comment - single dash ok'), 'safe comment - single dash ok');
    assert.throws(() => mod.assertSafeXmlComment('bad -- double dash'), /Invalid XML comment/);
    assert.throws(() => mod.assertSafeXmlComment('trailing dash-'), /Invalid XML comment/);
    assert.throws(() => mod.assertSafeXmlComment('--'), /Invalid XML comment/);

    const hostile = `Viral & Vic <script>"quoted" & 'single'</script>`;
    const hostilePalette = {
      ...mod.PALETTES.victoriaLight,
      displayName: hostile,
      shortTag: hostile,
      subtitle: hostile,
    };

    const generatedSvgs = [
      ['buildLogoSvg', mod.buildLogoSvg(hostilePalette, 'M0 0 Z', 'M0 0 Z', 'M0 0 Z', hostile)],
      ['buildPortraitSvg', mod.buildPortraitSvg(hostilePalette)],
      ['buildBadgeSvg', mod.buildBadgeSvg(hostilePalette, hostile)],
      ['buildSealSvg', mod.buildSealSvg(hostilePalette, hostile)],
    ];

    for (const [name, svg] of generatedSvgs) {
      assertStrictSvgXml(svg, `${name} (hostile input)`);
      assert.equal(svg.includes('<script>'), false, `${name} must escape <script>`);
      assert.ok(svg.includes('&lt;script&gt;'), `${name} must contain escaped &lt;script&gt;`);
      assert.ok(svg.includes('&amp;'), `${name} must contain escaped &amp;`);
    }

    // Confirm our strict validator itself catches unescaped &, < in attributes, and -- in comments
    assert.throws(() => assertStrictSvgXml('<svg><text>A & B</text></svg>'), /Unescaped "&"/);
    assert.throws(() => assertStrictSvgXml('<svg aria-label="a<b"></svg>'), /unescaped "<"/);
    assert.throws(() => assertStrictSvgXml('<svg><!-- bad -- comment --></svg>'), /invalid "--"/);
    assert.throws(() => assertStrictSvgXml('<svg><g></svg>'), /mismatched closing tag/);
  });

  it('rejects dangling symlinks and symlinked ancestor directories in assertSafeTarget / buildAllAssets', async () => {
    const mod = await import(BUILD_ASSETS_URL);
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cloutchaser-assets-sec-'));
    try {
      // 1. Dangling symlink at target asset path
      const danglingTarget = path.join(tmpRoot, 'does-not-exist.svg');
      const assetsDir = path.join(tmpRoot, 'assets');
      fs.mkdirSync(assetsDir, { recursive: true });
      const danglingLink = path.join(assetsDir, 'logo.svg');
      fs.symlinkSync(danglingTarget, danglingLink);

      assert.throws(() => mod.assertSafeTarget(danglingLink, tmpRoot), /Refusing symlink/i);
      assert.throws(() => mod.buildAllAssets(tmpRoot), /Refusing symlink/i);
      assert.equal(fs.existsSync(danglingTarget), false);

      // 2. Symlinked assets/ ancestor directory
      const tmpRoot2 = path.join(tmpRoot, 'case-ancestor-sym');
      const externalDir = path.join(tmpRoot, 'external-assets');
      fs.mkdirSync(tmpRoot2, { recursive: true });
      fs.mkdirSync(externalDir, { recursive: true });
      fs.symlinkSync(externalDir, path.join(tmpRoot2, 'assets'));

      assert.throws(() => mod.buildAllAssets(tmpRoot2), /Refusing symlink/i);
      assert.deepEqual(fs.readdirSync(externalDir), []);

      // 3. Protected paths (.git, .ai-audit, .crew.json) rejected
      assert.throws(() => mod.assertSafeTarget(path.join(tmpRoot, '.git', 'logo.svg'), tmpRoot), /protected path/i);
      assert.throws(() => mod.assertSafeTarget(path.join(tmpRoot, '.ai-audit', 'logo.svg'), tmpRoot), /protected path/i);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
