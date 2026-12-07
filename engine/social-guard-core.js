'use strict';
/**
 * Deterministic social formatter, thread splitter, dual-theme card & OpenGraph
 * linter, anti-rut cadence/overlap detector, readability/AI-slop evaluator, and
 * Safe-to-Publish leak checker for CloutChaser (Viral Vic).
 *
 * Zero external dependencies (Node >= 18). Strictly read-only: never mutates
 * `.cloutchaser.json`, `.crew.json`, `.ai-audit/`, or sibling Crew stores.
 *
 * Optional Crew Foundry subprocess calls (`copy_readability_slop_lint`,
 * `apca_wcag_contrast`) strictly enforce `shell: false`, argv arrays, scrubbed
 * child environments, bounded timeouts, and deterministic pure-JS local fallbacks
 * when `crew` is absent or `--offline` / `--enclave` pure-local mode is requested.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  isPlainObject,
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  readRegularFileBounded,
} = require('../lib/fs-safe');
const { getPlatformSpec, loadPlatformSpecs } = require('./spec-loader');
const { findSecret } = require('../hooks/guard');
const {
  DEFAULT_BANNED_CLICHES,
  buildInspectionViews,
  readLedger,
} = require('../hooks/ledger');

const DAYLIGHT_STUDIO_BG = '#FAF8F5';
const NATIVE_DARK_FEED_BG = '#0B0E1A';
const COPY_PASTE_JACCARD_THRESHOLD = 0.72;

const MAX_SVG_BYTES = 2 * 1024 * 1024;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_BINARY_HEADER_BYTES = 64 * 1024;
const MAX_LEDGER_BYTES = 2 * 1024 * 1024;
const DEFAULT_TOOL_TIMEOUT_MS = 3000;
const MAX_TOOL_TIMEOUT_MS = 15000;

const ALLOWED_CREW_FOUNDRY_TOOLS = new Set([
  'copy_readability_slop_lint',
  'apca_wcag_contrast',
]);

const SCRUBBED_ENV_KEYS = Object.freeze([
  'NODE_OPTIONS',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'BASH_ENV',
  'ENV',
  'PROMPT_COMMAND',
  'GIT_SSH_COMMAND',
  'NODE_REPL_EXTERNAL_MODULE',
  'IFS',
  'SHELLOPTS',
  'CDPATH',
  'ZDOTDIR',
  'PYTHONSTARTUP',
  'PYTHONPATH',
  'PERL5OPT',
  'RUBYOPT',
]);
const SCRUBBED_ENV_SET = new Set(SCRUBBED_ENV_KEYS);
const SCRUBBED_ENV_PREFIXES = Object.freeze(['DYLD_', 'LD_', 'BASH_FUNC_']);

const BUILT_IN_SLOP_CLICHES = Object.freeze([
  ...new Set([
    ...DEFAULT_BANNED_CLICHES,
    'game changer',
    'thrilled to announce',
    'proud to announce',
    'dive deep into',
    "in today's fast-paced world",
    'in the ever-evolving landscape',
    'paradigm shift',
    'seamless experience',
    'unlock the power',
    'supercharge your',
    'next-level',
    'cutting-edge',
    'tapestry of',
    'testament to',
    'at the end of the day',
    "here's the kicker",
    'stop scrolling',
    'buckle up',
    'mind-blowing',
    'redefine the future',
    'embark on a journey',
    'revolutionary breakthrough',
    'synergy',
  ]),
]);

const ENGAGEMENT_BAIT_PATTERNS = Object.freeze([
  { id: 'agree-thoughts-bait', re: /\bagree\?\s*(?:thoughts\?|disagree\?)?/i },
  { id: 'trailing-thoughts-bait', re: /(?:^|[.!\n])[ \t]*thoughts\?[ \t\r\n]*$/i },
  { id: 'comment-keyword-bait', re: /\bcomment\s+["']?[A-Z0-9_-]{2,20}["']?\s+(?:below|to\s+get|and\s+i'?ll)/i },
  { id: 'drop-emoji-bait', re: /\bdrop\s+a\s+[\p{Extended_Pictographic}a-z0-9]+\s+(?:below|in\s+the\s+comments)/iu },
  { id: 'repost-if-agree', re: /\b(?:repost|retweet|rt|share)\s+if\s+you\s+agree\b/i },
  { id: 'like-and-repost', re: /\blike\s+and\s+(?:retweet|repost|share)\s+if\b/i },
  { id: 'follow-for-more', re: /\bfollow\s+(?:me|us)\s+for\s+more\b/i },
  { id: 'save-for-later', re: /\bsave\s+this\s+(?:post|thread)\s+for\s+later\b/i },
  { id: 'unpopular-opinion-bait', re: /^\s*unpopular\s+opinion\s*:/i },
  { id: 'nobody-talks-about', re: /\bnobody\s+is\s+talking\s+about\s+this\b/i },
]);

const PASSIVE_AUX_PARTICIPLE_RE =
  /\b(?:am|is|are|was|were|be|been|being)\s+(?:[a-z]+ly\s+)?(?:[a-z]{3,}ed|built|made|written|done|given|taken|shown|seen|known|found|sent|kept|held|led|read|told|sold|paid|brought|bought|caught|taught|thought|chosen|broken|spoken|stolen|driven|eaten|fallen|forgotten|frozen|hidden|ridden|risen|shaken|worn|drawn|grown|thrown|blown|flown)\b/i;

// Safe-to-Publish leak patterns (intentionally permits ordinary public https:// URLs).
const PUBLISH_LEAK_PATTERNS = Object.freeze([
  {
    category: 'local-path',
    re: /(?:(?<![A-Za-z0-9.\-/])\/{1,3}(?:Users|home|private|var\/folders|root|Volumes|etc|tmp)\/[^\s"'`<>|]+|(?<![A-Za-z0-9.\-/])~\/[^\s"'`<>|]+|(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'`<>|]+)/g,
  },
  {
    category: 'internal-hostname',
    re: /(?<![a-z0-9-])[a-z0-9][a-z0-9-]*\.(?:internal|corp|local|lan|intranet|home\.arpa|rds\.amazonaws\.com|svc\.cluster\.local)\b/gi,
  },
  {
    category: 'private-ip',
    re: /\b(?:10\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)|192\.168\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)|172\.(?:1[6-9]|2\d|3[01])\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d))\b/g,
  },
  {
    category: 'pii-email',
    re: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g,
  },
  {
    category: 'regulated-ssn',
    re: /(?:\b\d{3}-\d{2}-\d{4}\b|\bSSN[ \t]{0,4}[:=#]?[ \t]{0,4}\d{9}\b)/gi,
  },
  {
    category: 'regulated-pan',
    re: /(?<![A-Fa-f0-9])(?:\d{4}[-\s]\d{4}[-\s]\d{4}[-\s]\d{4}|\d{16})(?![A-Fa-f0-9])/g,
  },
  {
    category: 'regulated-cui-itar',
    re: /(?:\bCUI(?:\/\/[A-Z0-9/_-]{1,64})?\b|\bCONTROLLED\s+UNCLASSIFIED\s+INFORMATION\b|\bITAR\b|\b(?:FOUO|NOFORN)\b)/g,
  },
  {
    category: 'regulated-phi',
    re: /(?:\bPHI\b|\bHIPAA\s+PHI\b|\bMRN[-:#\s]{0,8}\d{4,}\b|\bPATIENT[-_\s]{0,8}(?:ID|NAME|DOB|SSN)\s*[:=#]\s*\S+|\bICD-10\s*[:#]?\s*[A-Z]\d{2}(?:\.\d+)?\b)/g,
  },
]);

const NAMED_CSS_COLORS = Object.freeze({
  black: [0, 0, 0, 1],
  white: [255, 255, 255, 1],
  red: [255, 0, 0, 1],
  green: [0, 128, 0, 1],
  blue: [0, 0, 255, 1],
  yellow: [255, 255, 0, 1],
  cyan: [0, 255, 255, 1],
  magenta: [255, 0, 255, 1],
  gray: [128, 128, 128, 1],
  grey: [128, 128, 128, 1],
  silver: [192, 192, 192, 1],
  navy: [0, 0, 128, 1],
  teal: [0, 128, 128, 1],
  purple: [128, 0, 128, 1],
  orange: [255, 165, 0, 1],
  transparent: [0, 0, 0, 0],
  none: [0, 0, 0, 0],
});

const GRAPHEME_SEGMENTER =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('en', { granularity: 'grapheme' })
    : null;

const URL_RE = /https?:\/\/[^\s<>"'`\]]+/gi;
const HASHTAG_RE = /(?:^|[\s(])(#[A-Za-z][A-Za-z0-9_]{0,63})\b/g;
const EMOJI_RE = /\p{Extended_Pictographic}/u;
const EMOJI_BULLET_LINE_RE =
  /^\s*(?:[\p{Extended_Pictographic}\u2600-\u27BF\u2705\u274C\u2B50\u26A1][\uFE0F\u200D\p{Extended_Pictographic}]*)\s+\S/u;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// ---------------------------------------------------------------------------
// Subprocess Security & Crew Foundry Integration
// ---------------------------------------------------------------------------

/**
 * Return a scrubbed copy of `env` removing dynamic-linker, shell-startup, and
 * Node injection variables before spawning optional Crew Foundry tool processes.
 */
function scrubChildEnv(env = process.env) {
  const src = env && typeof env === 'object' ? env : {};
  const clean = {};
  for (const key of Object.keys(src)) {
    const upper = key.toUpperCase();
    if (
      SCRUBBED_ENV_SET.has(upper) ||
      SCRUBBED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))
    ) {
      continue;
    }
    const val = src[key];
    if (typeof val === 'string') {
      clean[key] = val;
    }
  }
  return clean;
}

/**
 * Invoke an allowlisted Crew Foundry tool (`copy_readability_slop_lint` or
 * `apca_wcag_contrast`) via `spawnSync(..., { shell: false, env: scrubChildEnv(...) })`
 * with bounded timeout and graceful fallback when `crew` is absent or pure-local
 * (`--offline` / `--enclave`) mode is requested.
 */
function runCrewFoundryTool(toolName, payloadObj, options = {}) {
  if (!ALLOWED_CREW_FOUNDRY_TOOLS.has(toolName)) {
    return { available: false, reason: 'disallowed-tool', data: null };
  }
  const env = options.env || process.env;
  if (
    options.offline === true ||
    options.enclave === true ||
    Boolean(options.enclaveId) ||
    options.useCrewTool === false ||
    (env && env.CLOUTCHASER_OFFLINE === '1')
  ) {
    return { available: false, reason: 'offline-or-enclave', data: null };
  }

  const crewBin =
    typeof options.crewBin === 'string' && options.crewBin.trim()
      ? options.crewBin.trim()
      : 'crew';
  if (crewBin.includes('\0')) {
    return { available: false, reason: 'invalid-crew-bin', data: null };
  }

  const timeout =
    Number.isInteger(options.timeoutMs) && options.timeoutMs > 0
      ? Math.min(options.timeoutMs, MAX_TOOL_TIMEOUT_MS)
      : DEFAULT_TOOL_TIMEOUT_MS;

  const argv = ['tool', 'run', toolName, '--input-json', JSON.stringify(payloadObj || {})];
  const safeEnv = scrubChildEnv(env);
  const spawnImpl = typeof options.spawnSync === 'function' ? options.spawnSync : spawnSync;

  let res;
  try {
    res = spawnImpl(crewBin, argv, {
      shell: false,
      env: safeEnv,
      encoding: 'utf8',
      timeout,
      maxBuffer: 256 * 1024,
      windowsHide: true,
    });
  } catch (err) {
    return {
      available: false,
      reason: err && err.code ? String(err.code) : 'spawn-exception',
      data: null,
    };
  }

  if (!res || res.error || res.status !== 0) {
    return {
      available: false,
      reason: res && res.error && res.error.code ? String(res.error.code) : 'tool-unavailable',
      data: null,
    };
  }

  const stdout = typeof res.stdout === 'string' ? res.stdout.trim() : '';
  if (!stdout) {
    return { available: false, reason: 'empty-output', data: null };
  }

  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { available: false, reason: 'invalid-json', data: null };
  }
  if (!isPlainObject(parsed)) {
    return { available: false, reason: 'non-object-json', data: null };
  }
  if (parsed.ok === false) {
    return { available: false, reason: 'tool-reported-error', data: null };
  }

  let data = parsed;
  if (isPlainObject(parsed.result) && isPlainObject(parsed.result.data)) {
    data = parsed.result.data;
  } else if (isPlainObject(parsed.data)) {
    data = parsed.data;
  } else if (isPlainObject(parsed.result)) {
    data = parsed.result;
  }

  return { available: true, reason: 'ok', data };
}

// ---------------------------------------------------------------------------
// Grapheme Counting, URL Weighting & Text Measurements
// ---------------------------------------------------------------------------

/**
 * Count user-perceived grapheme clusters via `Intl.Segmenter`.
 */
function countGraphemes(text) {
  const s = String(text ?? '');
  if (!s) return 0;
  if (GRAPHEME_SEGMENTER) {
    let count = 0;
    for (const _seg of GRAPHEME_SEGMENTER.segment(s)) {
      count += 1;
    }
    return count;
  }
  return Array.from(s).length;
}

/**
 * Extract `http(s)://` URLs from text while trimming trailing sentence punctuation.
 */
function extractUrls(text) {
  const s = String(text ?? '');
  const urls = [];
  const re = new RegExp(URL_RE.source, 'gi');
  let m;
  while ((m = re.exec(s)) !== null) {
    let raw = m[0];
    let end = raw.length;
    while (end > 0) {
      const ch = raw[end - 1];
      if (ch === '.' || ch === ',' || ch === ';' || ch === ':' || ch === '!' || ch === '?') {
        end -= 1;
      } else {
        break;
      }
    }
    raw = raw.slice(0, end);
    if (raw.endsWith(')')) {
      let openParens = 0;
      let closeParens = 0;
      for (let i = 0; i < raw.length; i += 1) {
        if (raw[i] === '(') openParens += 1;
        else if (raw[i] === ')') closeParens += 1;
      }
      let pEnd = raw.length;
      while (pEnd > 0 && raw[pEnd - 1] === ')' && openParens < closeParens) {
        pEnd -= 1;
        closeParens -= 1;
      }
      raw = raw.slice(0, pEnd);
    }
    if (raw) urls.push(raw);
  }
  return urls;
}

/**
 * Extract `#Hashtag` tokens (excluding numeric `#123` refs and URL fragments).
 */
function extractHashtags(text) {
  const withoutUrls = String(text ?? '').replace(new RegExp(URL_RE.source, 'gi'), ' ');
  const tags = [];
  const re = new RegExp(HASHTAG_RE.source, 'g');
  let m;
  while ((m = re.exec(withoutUrls)) !== null) {
    tags.push(m[1]);
  }
  return tags;
}

/**
 * Measure grapheme count and platform-weighted character length (e.g., X 23-char
 * `t.co` URL weighting, Mastodon 23-char fixed URL weighting, Bluesky 300 graphemes).
 */
function measureWeightedLength(text, platformSpec) {
  const s = String(text ?? '');
  const graphemes = countGraphemes(s);
  const urls = extractUrls(s);
  const hashtags = extractHashtags(s);

  const weighting =
    platformSpec && platformSpec.limits && platformSpec.limits.urlWeighting
      ? platformSpec.limits.urlWeighting
      : null;

  let weightedLength = graphemes;
  if (
    weighting &&
    weighting.mode === 'fixed' &&
    typeof weighting.fixedLength === 'number' &&
    weighting.countsTowardLimit !== false
  ) {
    for (const url of urls) {
      weightedLength += weighting.fixedLength - countGraphemes(url);
    }
  } else if (weighting && weighting.countsTowardLimit === false) {
    for (const url of urls) {
      weightedLength -= countGraphemes(url);
    }
  }

  return {
    graphemes,
    weightedLength: Math.max(0, weightedLength),
    urls,
    urlCount: urls.length,
    hashtags,
    hashtagCount: hashtags.length,
  };
}

// ---------------------------------------------------------------------------
// Read-Only Ledger Lookup Helper
// ---------------------------------------------------------------------------

function readLedgerReadOnly(options = {}) {
  try {
    if (typeof options.ledgerPath === 'string' && options.ledgerPath.trim()) {
      const raw = readRegularFileBounded(
        options.ledgerPath.trim(),
        MAX_LEDGER_BYTES,
        '.cloutchaser.json',
        options.stopDir || null
      );
      const parsed = JSON.parse(raw);
      return isPlainObject(parsed) ? parsed : null;
    }
    if (typeof options.cwd === 'string' && options.cwd.trim()) {
      return readLedger(options.cwd.trim(), options.env || process.env);
    }
  } catch {
    // Missing or unreadable ledger is non-fatal for linting.
  }
  return null;
}

// ---------------------------------------------------------------------------
// Safe-to-Publish Leak Detection (Reusing hooks/guard.js + hooks/ledger.js)
// ---------------------------------------------------------------------------

function lineOfIndex(text, index) {
  return String(text || '').slice(0, index).split('\n').length;
}

/**
 * Run Safe-to-Publish leak checks on outbound draft text:
 *   1. Reuses `hooks/guard.js` `findSecret` for credentials & social API tokens.
 *   2. Scans multi-view representations for local filesystem paths, internal
 *      hostnames, private RFC1918 IPs, PII (emails, SSN, PAN), and regulated
 *      CUI / ITAR / PHI markers while allowing normal public `https://` URLs.
 *
 * Always enforces `trustStep: 1` (`Draft-Only`) default gate verdict.
 */
function checkPublishSafety(text, options = {}) {
  const raw = String(text ?? '');
  const findings = [];
  const seenKey = new Set();
  const pushFinding = (entry) => {
    const k = `${entry.category}:${entry.detail}:${entry.view || 'raw'}`;
    if (seenKey.has(k)) return;
    seenKey.add(k);
    findings.push(entry);
  };

  if (raw) {
    const secret = findSecret(raw, options.guardLevel || 'full');
    if (secret) {
      pushFinding({
        category: 'secret',
        detail: secret.kind,
        line: secret.line || 1,
        view: secret.view || 'raw',
      });
    }

    const views = buildInspectionViews(raw);
    for (const { view, text: viewText } of views) {
      for (const { category, re } of PUBLISH_LEAK_PATTERNS) {
        re.lastIndex = 0;
        const m = re.exec(viewText);
        re.lastIndex = 0;
        if (m) {
          pushFinding({
            category,
            detail: `${category} detected (${view} view)`,
            line: view === 'raw' ? lineOfIndex(raw, m.index) : 1,
            view,
          });
        }
      }
    }
  }

  const kind = String(options.kind || 'post').trim().toLowerCase();
  const platform = String(options.platform || '').trim().toLowerCase();
  const confirmGate =
    kind === 'dm' || platform === 'dm' ? 'ExternalMessage' : 'PublishPublic';

  return {
    ok: findings.length === 0,
    safeToPublish: findings.length === 0 ? 'pass' : 'fail',
    trustStep: 1,
    trustStepLabel: 'Draft-Only',
    confirmGate,
    findings,
  };
}

// ---------------------------------------------------------------------------
// Readability & AI-Slop Linter (Crew Foundry + Deterministic Pure-JS Fallback)
// ---------------------------------------------------------------------------

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countSyllablesInWord(word) {
  const clean = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return 0;
  if (clean.length <= 3) return 1;

  let stem = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '');
  stem = stem.replace(/^y/, '');
  const groups = stem.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

function splitSentencesForReadability(text) {
  const stripped = String(text ?? '')
    .replace(new RegExp(URL_RE.source, 'gi'), ' ')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!stripped) return [];
  const rawParts = stripped
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => /[A-Za-z0-9]/.test(s));
  return rawParts.length > 0 ? rawParts : [stripped];
}

function computeLocalReadability(text) {
  const sentences = splitSentencesForReadability(text);
  const stripped = String(text ?? '').replace(new RegExp(URL_RE.source, 'gi'), ' ');
  const words = stripped.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || [];
  const wordCount = words.length;
  const sentenceCount = Math.max(1, sentences.length);

  let syllables = 0;
  for (const w of words) {
    syllables += countSyllablesInWord(w);
  }

  let fleschKincaidGrade = 0;
  if (wordCount > 0) {
    const rawGrade =
      0.39 * (wordCount / sentenceCount) +
      11.8 * (syllables / wordCount) -
      15.59;
    fleschKincaidGrade = Number(Math.max(0, Math.min(20, rawGrade)).toFixed(2));
  }

  let passiveSentences = 0;
  for (const sentence of sentences) {
    if (PASSIVE_AUX_PARTICIPLE_RE.test(sentence)) {
      passiveSentences += 1;
    }
  }
  const passiveVoiceRatio =
    sentences.length > 0 ? Number((passiveSentences / sentences.length).toFixed(3)) : 0;

  return {
    wordCount,
    sentenceCount: sentences.length,
    syllableCount: syllables,
    fleschKincaidGrade,
    passiveVoiceRatio,
  };
}

function mergeBannedCliches(options = {}) {
  const merged = new Map();
  const add = (phrase) => {
    const norm = String(phrase || '').trim().toLowerCase();
    if (norm && !merged.has(norm)) merged.set(norm, norm);
  };
  for (const c of BUILT_IN_SLOP_CLICHES) add(c);
  if (Array.isArray(options.bannedCliches)) {
    for (const c of options.bannedCliches) add(c);
  }
  if (options.readLedger !== false) {
    const ledger = options.ledger || readLedgerReadOnly(options);
    if (ledger && ledger.voiceProfile && Array.isArray(ledger.voiceProfile.bannedCliches)) {
      for (const c of ledger.voiceProfile.bannedCliches) add(c);
    }
  }
  return Array.from(merged.values());
}

/**
 * Evaluate readability (Flesch-Kincaid grade, passive-voice ratio), AI-slop
 * cliché hits (merging built-in list with optional `.cloutchaser.json`
 * `voiceProfile.bannedCliches`), and engagement-bait hits.
 *
 * Calls `crew tool run copy_readability_slop_lint --input-json <payload>` via
 * `shell: false` + scrubbed env when available, with deterministic pure-JS fallback.
 */
function evaluateReadabilityAndSlop(text, options = {}) {
  const raw = String(text ?? '');
  const bannedCliches = mergeBannedCliches(options);
  const localStats = computeLocalReadability(raw);

  // Deterministic local cliché & engagement-bait detection (always run so merged
  // workspace bannedCliches and engagement-bait rules are never dropped).
  const clicheHits = [];
  for (const phrase of bannedCliches) {
    const re = new RegExp(`(?<![a-z0-9])${escapeRegex(phrase)}(?![a-z0-9])`, 'i');
    if (re.test(raw)) {
      clicheHits.push(phrase);
    }
  }

  const engagementBaitHits = [];
  for (const { id, re } of ENGAGEMENT_BAIT_PATTERNS) {
    if (re.test(raw)) {
      engagementBaitHits.push(id);
    }
  }

  const crewRes = runCrewFoundryTool(
    'copy_readability_slop_lint',
    {
      text: raw,
      platform: options.platform || null,
      bannedCliches,
    },
    options
  );

  let source = 'local-fallback';
  let fleschKincaidGrade = localStats.fleschKincaidGrade;
  let passiveVoiceRatio = localStats.passiveVoiceRatio;

  if (crewRes.available && isPlainObject(crewRes.data)) {
    source = 'crew-tool';
    const d = crewRes.data;
    const toolGrade =
      typeof d.fleschKincaidGrade === 'number'
        ? d.fleschKincaidGrade
        : typeof d.flesch_kincaid_grade === 'number'
          ? d.flesch_kincaid_grade
          : null;
    if (toolGrade !== null && Number.isFinite(toolGrade)) {
      fleschKincaidGrade = Number(toolGrade.toFixed(2));
    }

    const toolPassive =
      typeof d.passiveVoiceRatio === 'number'
        ? d.passiveVoiceRatio
        : typeof d.passive_voice_ratio === 'number'
          ? d.passive_voice_ratio
          : null;
    if (toolPassive !== null && Number.isFinite(toolPassive)) {
      passiveVoiceRatio = Number(toolPassive.toFixed(3));
    }

    const extraCliches = Array.isArray(d.clicheHits)
      ? d.clicheHits
      : Array.isArray(d.cliche_hits)
        ? d.cliche_hits
        : Array.isArray(d.slopHits)
          ? d.slopHits
          : [];
    for (const hit of extraCliches) {
      const norm = String(hit || '').trim().toLowerCase();
      if (norm && !clicheHits.includes(norm)) clicheHits.push(norm);
    }

    const extraBait = Array.isArray(d.engagementBaitHits)
      ? d.engagementBaitHits
      : Array.isArray(d.engagement_bait_hits)
        ? d.engagement_bait_hits
        : [];
    for (const hit of extraBait) {
      const norm = String(hit || '').trim().toLowerCase();
      if (norm && !engagementBaitHits.includes(norm)) engagementBaitHits.push(norm);
    }
  }

  const warnings = [];
  const errors = [];

  if (clicheHits.length > 0) {
    errors.push({
      code: 'ai-slop-cliche',
      message: `AI-slop cliché detected: ${clicheHits.join(', ')}`,
      hits: clicheHits,
    });
  }
  if (engagementBaitHits.length > 0) {
    errors.push({
      code: 'engagement-bait',
      message: `Engagement-bait pattern detected: ${engagementBaitHits.join(', ')}`,
      hits: engagementBaitHits,
    });
  }
  if (localStats.sentenceCount >= 3 && passiveVoiceRatio > 0.45) {
    warnings.push({
      code: 'high-passive-voice',
      message: `Passive voice ratio is ${(passiveVoiceRatio * 100).toFixed(0)}% (> 45%); prefer active builder phrasing.`,
    });
  }
  if (localStats.wordCount >= 25 && fleschKincaidGrade > 14) {
    warnings.push({
      code: 'dense-readability',
      message: `Flesch-Kincaid grade ${fleschKincaidGrade} (> 14); shorten clauses for feed scanability.`,
    });
  }

  return {
    ok: errors.length === 0,
    source,
    humanVoice: errors.length === 0 ? 'pass' : 'fail',
    wordCount: localStats.wordCount,
    sentenceCount: localStats.sentenceCount,
    fleschKincaidGrade,
    passiveVoiceRatio,
    clicheHits,
    engagementBaitHits,
    errors,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Anti-Rut Cadence Fingerprinter & Cross-Channel Copy-Paste Detector
// ---------------------------------------------------------------------------

function normalizeWords(text) {
  return String(text ?? '')
    .replace(new RegExp(URL_RE.source, 'gi'), ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^'+/, '').replace(/(?<!')'+$/, ''))
    .filter(Boolean);
}

function buildShingles(text, shingleSize = 3) {
  const words = normalizeWords(text);
  const set = new Set();
  if (words.length === 0) return set;
  const k = Math.max(1, Math.min(shingleSize, words.length));
  for (let i = 0; i <= words.length - k; i += 1) {
    set.add(words.slice(i, i + k).join(' '));
  }
  return set;
}

/**
 * Compute normalized k-shingle Jaccard similarity in `[0, 1]` between two drafts.
 */
function computeShingleJaccard(textA, textB, shingleSize = 3) {
  const setA = buildShingles(textA, shingleSize);
  const setB = buildShingles(textB, shingleSize);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : Number((intersection / union).toFixed(4));
}

/**
 * Extract normalized opening hook stem (first `wordCount` words, default 4).
 */
function extractOpeningHookStem(text, wordCount = 4) {
  const words = normalizeWords(text);
  if (words.length === 0) return '';
  const n = Math.min(words.length, Math.max(2, wordCount));
  return words.slice(0, n).join(' ');
}

function detectBroetryStaircasing(text) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return { detected: false, shortSingleSentenceBlocks: 0, totalBlocks: 0 };

  const blocks = normalized
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter((b) => b && !b.startsWith('```'));

  // Also check single-newline staircasing when no blank lines exist.
  const units =
    blocks.length >= 5
      ? blocks
      : normalized
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith('```') && !/^[-*•]\s/.test(l) && !/^\d+[.)]\s/.test(l));

  if (units.length < 5) {
    return { detected: false, shortSingleSentenceBlocks: 0, totalBlocks: units.length };
  }

  let shortSingleSentence = 0;
  let consecutiveRun = 0;
  let maxRun = 0;

  for (const unit of units) {
    const words = normalizeWords(unit);
    const sentenceEnders = (unit.match(/[.!?…](?:\s|$)/g) || []).length;
    const isShortSingle =
      words.length >= 1 &&
      words.length <= 16 &&
      sentenceEnders <= 1 &&
      !unit.includes('\n');
    if (isShortSingle) {
      shortSingleSentence += 1;
      consecutiveRun += 1;
      if (consecutiveRun > maxRun) maxRun = consecutiveRun;
    } else {
      consecutiveRun = 0;
    }
  }

  const ratio = shortSingleSentence / units.length;
  const detected = maxRun >= 5 || (units.length >= 5 && ratio >= 0.75);
  return {
    detected,
    shortSingleSentenceBlocks: shortSingleSentence,
    maxConsecutiveRun: maxRun,
    totalBlocks: units.length,
    ratio: Number(ratio.toFixed(3)),
  };
}

function detectEmojiBulletChecklist(text) {
  const lines = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const matchedLines = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (EMOJI_BULLET_LINE_RE.test(lines[i])) {
      matchedLines.push(i + 1);
    }
  }
  return {
    detected: matchedLines.length >= 3,
    count: matchedLines.length,
    lines: matchedLines,
  };
}

function detectRoboticThreeItemSymmetry(text) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return { detected: false, reasons: [] };

  const reasons = [];
  const lines = normalized.split('\n').map((l) => l.trim()).filter(Boolean);

  // 1. Exactly 3 parallel list items (numbered 1/2/3 or bullets -/*/•) with identical
  //    "Label: short clause" or tight uniform word-count cadence.
  const listItems = lines.filter((l) => /^(?:[-*•]|\d+[.)])\s+\S/.test(l));
  if (listItems.length === 3) {
    const bodies = listItems.map((l) => l.replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim());
    const allColonStructured = bodies.every((b) =>
      /^(?:\*\*[^*]{2,32}\*\*|[A-Za-z][A-Za-z0-9 -]{1,28})\s*[:—–-]\s+\S/.test(b)
    );
    const wordCounts = bodies.map((b) => normalizeWords(b).length);
    const allVeryShortUniform =
      wordCounts.every((c) => c >= 2 && c <= 6) &&
      Math.max(...wordCounts) - Math.min(...wordCounts) <= 1;
    const firstWords = bodies.map((b) => normalizeWords(b)[0] || '');
    const allSameStarter = firstWords[0] && firstWords.every((w) => w === firstWords[0]);

    if (allColonStructured || allVeryShortUniform || allSameStarter) {
      reasons.push('parallel-three-item-list');
    }
  }

  // 2. Classic AI prose triad templates: "Not X. Not Y. Just Z." or "First, ... Second, ... Third, ..."
  if (/\bnot\s+[^.!?\n]{1,40}[.!?]\s+not\s+[^.!?\n]{1,40}[.!?]\s+(?:just|only|simply)\s+/i.test(normalized)) {
    reasons.push('not-x-not-y-just-z-triad');
  }
  if (/\bfirst,\s+[^.!?\n]{1,160}[.!?]\s+second,\s+[^.!?\n]{1,160}[.!?]\s+third,\s+/i.test(normalized)) {
    reasons.push('first-second-third-triad');
  }

  // 3. Three consecutive sentences with identical 2-word opening stem.
  const sentences = splitSentencesForReadability(normalized);
  for (let i = 0; i <= sentences.length - 3; i += 1) {
    const s0 = extractOpeningHookStem(sentences[i], 2);
    const s1 = extractOpeningHookStem(sentences[i + 1], 2);
    const s2 = extractOpeningHookStem(sentences[i + 2], 2);
    if (s0 && s0.includes(' ') && s0 === s1 && s1 === s2) {
      reasons.push('repeated-sentence-triad-stem');
      break;
    }
  }

  return {
    detected: reasons.length > 0,
    reasons,
  };
}

function normalizeDraftListInput(input) {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input
      .filter((d) => isPlainObject(d) && typeof d.text === 'string')
      .map((d, idx) => ({
        id: d.id || `draft-${idx + 1}`,
        platform: String(d.platform || 'unknown').trim().toLowerCase(),
        text: d.text,
      }));
  }
  if (isPlainObject(input)) {
    if (Array.isArray(input.drafts)) {
      return normalizeDraftListInput(input.drafts);
    }
    if (typeof input.text === 'string') {
      const list = [
        {
          id: input.id || 'primary',
          platform: String(input.platform || 'unknown').trim().toLowerCase(),
          text: input.text,
        },
      ];
      if (Array.isArray(input.compareDrafts)) {
        for (const d of normalizeDraftListInput(input.compareDrafts)) {
          list.push(d);
        }
      } else if (isPlainObject(input.compareDrafts)) {
        for (const [plat, txt] of Object.entries(input.compareDrafts)) {
          if (typeof txt === 'string') {
            list.push({ id: `compare-${plat}`, platform: plat.toLowerCase(), text: txt });
          }
        }
      }
      return list;
    }
    // Map form: { x: "...", linkedin: "..." }
    const mapped = [];
    for (const [key, val] of Object.entries(input)) {
      if (typeof val === 'string' && !['cwd', 'ledgerPath', 'platform'].includes(key)) {
        mapped.push({ id: `draft-${key}`, platform: key.toLowerCase(), text: val });
      }
    }
    return mapped;
  }
  return [];
}

/**
 * Analyze anti-rut voice cadence & cross-channel copy-paste overlap:
 *   - Normalized shingle Jaccard similarity across multi-platform draft sets
 *     (flagging `> 0.72` between distinct platforms as a `Platform-Native` violation).
 *   - LinkedIn 1-sentence-per-line bro-etry staircasing.
 *   - Emoji-bullet checklists (`>= 3` lines).
 *   - Robotic 3-item symmetry.
 *   - Optional read-only `.cloutchaser.json` `draftQueue` opening hook stem check.
 */
function analyzeVoiceCadenceAndOverlap(input, options = {}) {
  const opts = isPlainObject(input) ? { ...input, ...options } : { ...options };
  const drafts = normalizeDraftListInput(input);
  const threshold =
    typeof opts.jaccardThreshold === 'number' && opts.jaccardThreshold > 0 && opts.jaccardThreshold <= 1
      ? opts.jaccardThreshold
      : COPY_PASTE_JACCARD_THRESHOLD;

  const errors = [];
  const warnings = [];
  const overlaps = [];
  const perDraft = [];
  const repeatedHooks = [];

  // 1. Cross-channel copy-paste similarity across distinct platforms (precompute shingle sets once)
  const shingleSets = drafts.map((d) => buildShingles(d.text, 3));
  for (let i = 0; i < drafts.length; i += 1) {
    const setA = shingleSets[i];
    for (let j = i + 1; j < drafts.length; j += 1) {
      const a = drafts[i];
      const b = drafts[j];
      if (!a.platform || !b.platform || a.platform === b.platform) continue;
      const setB = shingleSets[j];
      let similarity = 0;
      if (setA.size > 0 && setB.size > 0) {
        let intersection = 0;
        const smaller = setA.size <= setB.size ? setA : setB;
        const larger = setA.size <= setB.size ? setB : setA;
        for (const item of smaller) {
          if (larger.has(item)) intersection += 1;
        }
        const union = setA.size + setB.size - intersection;
        similarity = union === 0 ? 0 : Number((intersection / union).toFixed(4));
      }
      const isViolation = similarity > threshold;
      overlaps.push({
        platforms: [a.platform, b.platform],
        draftIds: [a.id, b.id],
        similarity,
        threshold,
        copyPasteViolation: isViolation,
      });
      if (isViolation) {
        errors.push({
          code: 'cross-channel-copy-paste',
          gate: 'platformNative',
          platforms: [a.platform, b.platform],
          similarity,
          message: `Cross-channel copy-paste detected between ${a.platform} and ${b.platform} (shingle Jaccard ${similarity} > ${threshold}); rewrite natively for each feed.`,
        });
      }
    }
  }

  // 2. Read-only `.cloutchaser.json` `draftQueue` opening hook stem history
  const queueStems = [];
  if (opts.checkHistory !== false) {
    const ledger = opts.ledger || readLedgerReadOnly(opts);
    if (ledger && Array.isArray(ledger.draftQueue)) {
      for (const item of ledger.draftQueue) {
        if (!isPlainObject(item) || typeof item.hook !== 'string' || !item.hook.trim()) continue;
        const stem3 = extractOpeningHookStem(item.hook, 3);
        const stem4 = extractOpeningHookStem(item.hook, 4);
        if (stem3 && stem3.split(' ').length >= 3) {
          queueStems.push({
            id: String(item.id || 'queued'),
            platform: String(item.platform || ''),
            stem3,
            stem4,
          });
        }
      }
    }
  }

  // 3. Per-draft cadence checks & anti-rut opening hook rotation
  const seenBatchStems = new Map();
  for (const draft of drafts) {
    const broetry = detectBroetryStaircasing(draft.text);
    const emojiBullets = detectEmojiBulletChecklist(draft.text);
    const symmetry = detectRoboticThreeItemSymmetry(draft.text);
    const hookStem3 = extractOpeningHookStem(draft.text, 3);
    const hookStem4 = extractOpeningHookStem(draft.text, 4);

    const draftFlags = [];

    if (broetry.detected) {
      draftFlags.push('broetry-staircasing');
      errors.push({
        code: 'broetry-staircasing',
        gate: draft.platform === 'linkedin' ? 'platformNative' : 'humanVoice',
        platform: draft.platform,
        draftId: draft.id,
        message: `1-sentence-per-line bro-etry staircasing detected (${broetry.shortSingleSentenceBlocks}/${broetry.totalBlocks} short single-sentence blocks).`,
      });
    }

    if (emojiBullets.detected) {
      draftFlags.push('emoji-bullet-checklist');
      errors.push({
        code: 'emoji-bullet-checklist',
        gate: 'humanVoice',
        platform: draft.platform,
        draftId: draft.id,
        message: `Emoji-bullet checklist detected (${emojiBullets.count} emoji-prefixed lines).`,
      });
    }

    if (symmetry.detected) {
      draftFlags.push('robotic-three-item-symmetry');
      errors.push({
        code: 'robotic-three-item-symmetry',
        gate: 'humanVoice',
        platform: draft.platform,
        draftId: draft.id,
        reasons: symmetry.reasons,
        message: `Robotic 3-item AI symmetry detected (${symmetry.reasons.join(', ')}).`,
      });
    }

    if (hookStem3 && hookStem3.split(' ').length >= 3) {
      const matchedQueue = queueStems.filter(
        (q) => q.stem3 === hookStem3 || (hookStem4 && q.stem4 && q.stem4 === hookStem4)
      );
      if (matchedQueue.length > 0) {
        draftFlags.push('repeated-opening-hook-stem');
        const matchedIds = matchedQueue.map((q) => q.id);
        repeatedHooks.push({
          draftId: draft.id,
          platform: draft.platform,
          stem: hookStem3,
          matchedDraftIds: matchedIds,
          source: 'draftQueue',
        });
        warnings.push({
          code: 'repeated-opening-hook-stem',
          gate: 'humanVoice',
          platform: draft.platform,
          draftId: draft.id,
          stem: hookStem3,
          matchedDraftIds: matchedIds,
          message: `Opening hook stem "${hookStem3}" repeats queued draft(s) [${matchedIds.join(', ')}] in .cloutchaser.json; rotate opener for anti-rut variety.`,
        });
      } else if (seenBatchStems.has(hookStem3)) {
        const prior = seenBatchStems.get(hookStem3);
        draftFlags.push('repeated-opening-hook-stem');
        repeatedHooks.push({
          draftId: draft.id,
          platform: draft.platform,
          stem: hookStem3,
          matchedDraftIds: [prior.id],
          source: 'batch',
        });
        warnings.push({
          code: 'repeated-opening-hook-stem',
          gate: 'humanVoice',
          platform: draft.platform,
          draftId: draft.id,
          stem: hookStem3,
          matchedDraftIds: [prior.id],
          message: `Opening hook stem "${hookStem3}" repeats across drafts (${prior.platform} & ${draft.platform}).`,
        });
      } else {
        seenBatchStems.set(hookStem3, { id: draft.id, platform: draft.platform });
      }
    }

    perDraft.push({
      id: draft.id,
      platform: draft.platform,
      openingHookStem: hookStem3,
      broetry,
      emojiBullets,
      symmetry,
      flags: draftFlags,
    });
  }

  const platformNativeFailed = errors.some((e) => e.gate === 'platformNative');
  const humanVoiceFailed = errors.some((e) => e.gate === 'humanVoice');

  return {
    ok: errors.length === 0,
    threshold,
    overlaps,
    repeatedHooks,
    perDraft,
    errors,
    warnings,
    gates: {
      humanVoice: humanVoiceFailed ? 'fail' : 'pass',
      platformNative: platformNativeFailed ? 'fail' : 'pass',
    },
  };
}

// ---------------------------------------------------------------------------
// Platform Character & Cadence Linter (lintDraft)
// ---------------------------------------------------------------------------

function stripExecutionControlKeys(obj) {
  if (!isPlainObject(obj)) return {};
  const copy = { ...obj };
  delete copy.crewBin;
  delete copy.spawnSync;
  delete copy.env;
  return copy;
}

function parseLintDraftArgs(arg1, arg2, arg3) {
  if (isPlainObject(arg1)) {
    const safeDataOpts = stripExecutionControlKeys(arg1);
    return {
      platform: arg1.platform,
      text: arg1.text ?? '',
      title: arg1.title ?? null,
      kind: arg1.kind || 'post',
      compareDrafts: arg1.compareDrafts || null,
      options: isPlainObject(arg2) ? { ...safeDataOpts, ...arg2 } : safeDataOpts,
    };
  }
  return {
    platform: arg1,
    text: arg2 ?? '',
    title: isPlainObject(arg3) ? (arg3.title ?? null) : null,
    kind: isPlainObject(arg3) && arg3.kind ? arg3.kind : 'post',
    compareDrafts: isPlainObject(arg3) ? (arg3.compareDrafts || null) : null,
    options: isPlainObject(arg3) ? arg3 : {},
  };
}

/**
 * Lint a social draft against platform limits, URL weighting, link/hashtag
 * density, platform-native rules, voice cadence/readability/AI-slop, and
 * Safe-to-Publish secret/PII/compliance leak detectors.
 *
 * Always emits `trustStep: 1` (`Draft-Only`) default gate verdict.
 */
function lintDraft(arg1, arg2, arg3) {
  const { platform, text, title, kind, compareDrafts, options } = parseLintDraftArgs(
    arg1,
    arg2,
    arg3
  );
  const spec = getPlatformSpec(platform, {
    crewConfigDir: options.crewConfigDir,
    enclaveId: options.enclaveId,
    env: options.env,
    throwIfNotFound: false,
  });

  if (!spec) {
    return {
      ok: false,
      platform: String(platform || ''),
      kind,
      trustStep: 1,
      confirmGate: kind === 'dm' ? 'ExternalMessage' : 'PublishPublic',
      error: `Unknown platform "${String(platform || '').slice(0, 32)}"`,
      gates: {
        humanVoice: 'fail',
        platformNative: 'fail',
        safeToPublish: 'fail',
      },
      errors: [{ code: 'unknown-platform', gate: 'platformNative', message: `Unsupported platform "${String(platform || '')}"` }],
      warnings: [],
    };
  }

  const rawText = String(text ?? '');
  const rawTitle = title !== null && title !== undefined ? String(title) : null;
  const combinedText = rawTitle ? `${rawTitle}\n${rawText}` : rawText;

  const metrics = measureWeightedLength(rawText, spec);
  const titleGraphemes = rawTitle !== null ? countGraphemes(rawTitle) : null;

  const errors = [];
  const warnings = [];

  if (!rawText.trim() && (!rawTitle || !rawTitle.trim())) {
    errors.push({
      code: 'empty-draft',
      gate: 'platformNative',
      message: 'Draft text cannot be empty.',
    });
  }

  // 1. Character & title caps
  const maxChars = spec.limits.postMaxChars;
  if (typeof maxChars === 'number' && metrics.weightedLength > maxChars) {
    errors.push({
      code: 'exceeds-post-limit',
      gate: 'platformNative',
      weightedLength: metrics.weightedLength,
      maxChars,
      message: `${spec.displayName} draft is ${metrics.weightedLength} weighted chars, exceeding limit of ${maxChars}.`,
    });
  } else if (
    typeof spec.limits.recommendedPostChars === 'number' &&
    metrics.weightedLength > spec.limits.recommendedPostChars
  ) {
    warnings.push({
      code: 'above-recommended-length',
      gate: 'platformNative',
      weightedLength: metrics.weightedLength,
      recommendedPostChars: spec.limits.recommendedPostChars,
      message: `${spec.displayName} draft (${metrics.weightedLength}) exceeds recommended concise length (${spec.limits.recommendedPostChars}).`,
    });
  }

  if (rawTitle !== null && typeof spec.limits.titleMaxChars === 'number') {
    if (titleGraphemes > spec.limits.titleMaxChars) {
      errors.push({
        code: 'exceeds-title-limit',
        gate: 'platformNative',
        titleGraphemes,
        titleMaxChars: spec.limits.titleMaxChars,
        message: `${spec.displayName} title is ${titleGraphemes} chars, exceeding limit of ${spec.limits.titleMaxChars}.`,
      });
    } else if (
      typeof spec.limits.recommendedTitleChars === 'number' &&
      titleGraphemes > spec.limits.recommendedTitleChars
    ) {
      warnings.push({
        code: 'above-recommended-title-length',
        gate: 'platformNative',
        titleGraphemes,
        recommendedTitleChars: spec.limits.recommendedTitleChars,
        message: `${spec.displayName} title (${titleGraphemes}) exceeds recommended length (${spec.limits.recommendedTitleChars}).`,
      });
    }
  }

  // 2. Hashtag & link density checks
  const maxHashtags = spec.limits.maxHashtags;
  if (typeof maxHashtags === 'number' && metrics.hashtagCount > maxHashtags) {
    errors.push({
      code: 'hashtag-density',
      gate: 'platformNative',
      hashtagCount: metrics.hashtagCount,
      maxHashtags,
      message: `${spec.displayName} allows at most ${maxHashtags} hashtag(s); found ${metrics.hashtagCount}.`,
    });
  }

  const maxLinks = spec.limits.maxLinksInPost;
  if (typeof maxLinks === 'number' && metrics.urlCount > maxLinks) {
    errors.push({
      code: 'link-density',
      gate: 'platformNative',
      urlCount: metrics.urlCount,
      maxLinksInPost: maxLinks,
      message: `${spec.displayName} allows at most ${maxLinks} link(s) per post; found ${metrics.urlCount}.`,
    });
  }

  if (spec.id === 'x' && metrics.urlCount > 0 && kind === 'post') {
    warnings.push({
      code: 'x-hook-link-penalty',
      gate: 'platformNative',
      message: 'X throttles outbound links in hook posts; consider isolating the canonical URL in the final reply.',
    });
  }

  // 3. Platform-specific native checks
  const titleSubject =
    rawTitle !== null
      ? rawTitle
      : spec.id === 'hn' && !rawText.includes('\n') && metrics.graphemes <= 140
        ? rawText
        : null;

  if (titleSubject && spec.nativeRules && Array.isArray(spec.nativeRules.forbiddenTitlePhrases)) {
    const matchedForbidden = [];
    for (const phrase of spec.nativeRules.forbiddenTitlePhrases) {
      const re = new RegExp(`(?<![a-z0-9])${escapeRegex(phrase)}(?![a-z0-9])`, 'i');
      if (re.test(titleSubject)) matchedForbidden.push(phrase);
    }
    if (matchedForbidden.length > 0) {
      errors.push({
        code: 'forbidden-title-hype',
        gate: 'platformNative',
        hits: matchedForbidden,
        message: `${spec.displayName} title contains forbidden marketing hype: ${matchedForbidden.join(', ')}.`,
      });
    }
  }

  if (spec.id === 'hn') {
    const hnCheckTarget = rawTitle !== null ? rawTitle : titleSubject;
    if (hnCheckTarget) {
      if (hnCheckTarget.includes('!')) {
        errors.push({
          code: 'hn-exclamation-in-title',
          gate: 'platformNative',
          message: 'Hacker News titles must avoid exclamation marks.',
        });
      }
      if (EMOJI_RE.test(hnCheckTarget)) {
        errors.push({
          code: 'hn-emoji-in-title',
          gate: 'platformNative',
          message: 'Hacker News titles must not contain emojis.',
        });
      }
      if (
        rawTitle === null &&
        countGraphemes(hnCheckTarget) > spec.limits.titleMaxChars &&
        (kind === 'show-hn' || /^(?:show|ask)\s+hn\s*:/i.test(hnCheckTarget.trim()))
      ) {
        errors.push({
          code: 'exceeds-title-limit',
          gate: 'platformNative',
          titleGraphemes: countGraphemes(hnCheckTarget),
          titleMaxChars: spec.limits.titleMaxChars,
          message: `Hacker News Show HN title exceeds ${spec.limits.titleMaxChars} characters.`,
        });
      }
    }
  }

  if (spec.id === 'youtube' && titleSubject) {
    const alphaChars = titleSubject.replace(/[^A-Za-z]/g, '');
    const upperChars = titleSubject.replace(/[^A-Z]/g, '');
    if (alphaChars.length >= 10 && upperChars.length / alphaChars.length >= 0.7) {
      errors.push({
        code: 'youtube-all-caps-clickbait',
        gate: 'platformNative',
        message: 'YouTube title uses ALL-CAPS clickbait formatting.',
      });
    }
  }

  if (spec.id === 'linkedin' && metrics.weightedLength > spec.limits.foldPreviewChars) {
    const aboveFold = rawText.slice(0, spec.limits.foldPreviewChars);
    if (!aboveFold.trim()) {
      warnings.push({
        code: 'linkedin-weak-fold-hook',
        gate: 'platformNative',
        message: `LinkedIn folds around ${spec.limits.foldPreviewChars} chars; lead with a concrete observation above the fold.`,
      });
    }
  }

  if (spec.id === 'reddit' && metrics.urlCount > 0 && spec.nativeRules && Array.isArray(spec.nativeRules.disclosureCues)) {
    const lowerCombined = combinedText.toLowerCase();
    const hasDisclosure = spec.nativeRules.disclosureCues.some((cue) => lowerCombined.includes(cue));
    if (!hasDisclosure) {
      warnings.push({
        code: 'reddit-disclosure-recommended',
        gate: 'platformNative',
        message: 'Reddit posts sharing your own link should include explicit author/maintainer disclosure.',
      });
    }
  }

  // 4. Readability & AI-slop evaluation
  const readability = evaluateReadabilityAndSlop(combinedText, {
    ...options,
    platform: spec.id,
  });
  for (const e of readability.errors) {
    errors.push({ ...e, gate: 'humanVoice' });
  }
  for (const w of readability.warnings) {
    warnings.push({ ...w, gate: 'humanVoice' });
  }

  // 5. Anti-rut cadence & optional multi-platform copy-paste overlap
  const cadence = analyzeVoiceCadenceAndOverlap(
    {
      platform: spec.id,
      text: rawText,
      compareDrafts,
    },
    options
  );
  for (const e of cadence.errors) {
    errors.push(e);
  }
  for (const w of cadence.warnings) {
    warnings.push(w);
  }

  // 6. Safe-to-Publish leak detection (hooks/guard.js findSecret + local/PII/CUI/PHI)
  const safety = checkPublishSafety(combinedText, {
    ...options,
    platform: spec.id,
    kind,
  });
  for (const f of safety.findings) {
    errors.push({
      code: `leak-${f.category}`,
      gate: 'safeToPublish',
      category: f.category,
      line: f.line,
      message: `Safe-to-Publish leak blocked: ${f.detail} (line ${f.line}).`,
    });
  }

  const gates = {
    humanVoice: errors.some((e) => e.gate === 'humanVoice') ? 'fail' : 'pass',
    platformNative: errors.some((e) => e.gate === 'platformNative') ? 'fail' : 'pass',
    safeToPublish: safety.safeToPublish,
  };

  return {
    ok:
      gates.humanVoice === 'pass' &&
      gates.platformNative === 'pass' &&
      gates.safeToPublish === 'pass',
    platform: spec.id,
    displayName: spec.displayName,
    kind,
    trustStep: 1,
    confirmGate: safety.confirmGate,
    gates,
    metrics: {
      ...metrics,
      maxChars,
      recommendedChars: spec.limits.recommendedPostChars ?? null,
      foldPreviewChars: spec.limits.foldPreviewChars ?? null,
      remaining: typeof maxChars === 'number' ? maxChars - metrics.weightedLength : null,
      titleGraphemes,
      titleMaxChars: spec.limits.titleMaxChars ?? null,
    },
    readability: {
      source: readability.source,
      wordCount: readability.wordCount,
      sentenceCount: readability.sentenceCount,
      fleschKincaidGrade: readability.fleschKincaidGrade,
      passiveVoiceRatio: readability.passiveVoiceRatio,
      clicheHits: readability.clicheHits,
      engagementBaitHits: readability.engagementBaitHits,
    },
    cadence: {
      overlaps: cadence.overlaps,
      repeatedHooks: cadence.repeatedHooks,
      flags: cadence.perDraft[0] ? cadence.perDraft[0].flags : [],
    },
    safety: {
      safeToPublish: safety.safeToPublish,
      findingCount: safety.findings.length,
      findings: safety.findings,
    },
    errors,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Thread Splitter (splitThread)
// ---------------------------------------------------------------------------

const ABBREVIATION_END_RE = /\b(?:e\.g|i\.e|vs|etc|dr|mr|mrs|ms|prof|sr|jr|st|fig|no|v\d+(?:\.\d+)*)\.$/i;
const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF00-\uFFEF]/u;
const CJK_SENTENCE_SPLIT_RE = /([。！？]+[」』）】"'”’）\]]*)/u;
const SOFT_BREAK_CHAR_RE = /^[、，；：,;:·—–-]$/;

function segmentGraphemes(text) {
  const s = String(text ?? '');
  if (!s) return [];
  if (GRAPHEME_SEGMENTER) {
    const out = [];
    for (const seg of GRAPHEME_SEGMENTER.segment(s)) {
      out.push(seg.segment);
    }
    return out;
  }
  return Array.from(s);
}

function joinUnitsNaturally(left, right) {
  if (!left) return right;
  if (!right) return left;
  const leftGraphemes = segmentGraphemes(left);
  const rightGraphemes = segmentGraphemes(right);
  const lastG = leftGraphemes[leftGraphemes.length - 1] || '';
  const firstG = rightGraphemes[0] || '';
  if (CJK_CHAR_RE.test(lastG) && CJK_CHAR_RE.test(firstG)) {
    return `${left}${right}`;
  }
  return `${left} ${right}`;
}

function splitParagraphIntoSentences(paragraph) {
  const tokens = paragraph.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const sentences = [];
  let current = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const isUrl = /^https?:\/\//i.test(tok);

    if (!isUrl && /[。！？]/u.test(tok)) {
      // Split unspaced CJK sentences while keeping sentence-ending punctuation attached.
      const parts = tok.split(CJK_SENTENCE_SPLIT_RE).filter(Boolean);
      let buf = '';
      for (let p = 0; p < parts.length; p += 1) {
        const piece = parts[p];
        if (CJK_SENTENCE_SPLIT_RE.test(piece)) {
          buf += piece;
          current.push(buf);
          sentences.push(current.join(' '));
          current = [];
          buf = '';
        } else {
          if (buf) {
            current.push(buf);
          }
          buf = piece;
        }
      }
      if (buf) {
        current.push(buf);
      }
      continue;
    }

    current.push(tok);
    const endsSentence =
      !isUrl &&
      /[.!?…؟۔]["')\]”’»]*$/u.test(tok) &&
      !ABBREVIATION_END_RE.test(tok);
    if (endsSentence && i < tokens.length - 1) {
      sentences.push(current.join(' '));
      current = [];
    }
  }
  if (current.length > 0) {
    sentences.push(current.join(' '));
  }
  return sentences;
}

function splitOversizedTokenByGraphemes(token, maxChars, spec) {
  if (/^https?:\/\//i.test(token)) {
    return [token];
  }
  if (measureWeightedLength(token, spec).weightedLength <= maxChars) {
    return [token];
  }
  const graphemes = segmentGraphemes(token);
  const chunks = [];
  let idx = 0;

  while (idx < graphemes.length) {
    const end = Math.min(graphemes.length, idx + maxChars);
    let splitAt = end;

    if (end < graphemes.length) {
      // Prefer a natural soft CJK/punctuation boundary in the final 30% of the chunk.
      const minSoft = idx + Math.max(1, Math.floor(maxChars * 0.7));
      for (let k = end - 1; k >= minSoft; k -= 1) {
        if (SOFT_BREAK_CHAR_RE.test(graphemes[k])) {
          splitAt = k + 1;
          break;
        }
      }
    }

    let chunk = graphemes.slice(idx, splitAt).join('');
    // Verify against platform weightedLength using binary search (handles any embedded URLs in O(log N)).
    if (splitAt > idx + 1 && measureWeightedLength(chunk, spec).weightedLength > maxChars) {
      let lo = idx + 1;
      let hi = splitAt - 1;
      let best = idx + 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const cand = graphemes.slice(idx, mid).join('');
        if (measureWeightedLength(cand, spec).weightedLength <= maxChars) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      splitAt = best;
      chunk = graphemes.slice(idx, splitAt).join('');
    }
    chunks.push(chunk);
    idx = splitAt;
  }

  return chunks;
}

function packWordsWithoutCuttingUrls(text, maxChars, spec) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const chunks = [];
  let current = '';

  for (const word of words) {
    const pieces =
      measureWeightedLength(word, spec).weightedLength > maxChars && !/^https?:\/\//i.test(word)
        ? splitOversizedTokenByGraphemes(word, maxChars, spec)
        : [word];

    for (const piece of pieces) {
      if (!current) {
        current = piece;
        continue;
      }
      const candidate = joinUnitsNaturally(current, piece);
      if (measureWeightedLength(candidate, spec).weightedLength <= maxChars) {
        current = candidate;
      } else {
        chunks.push(current);
        current = piece;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function packParagraphsForLimit(paragraphs, maxChars, spec) {
  const posts = [];
  let current = '';

  const flush = () => {
    if (current.trim()) {
      posts.push(current.trim());
      current = '';
    }
  };

  const appendUnit = (unit, joiner) => {
    if (!current) {
      if (measureWeightedLength(unit, spec).weightedLength <= maxChars) {
        current = unit;
        return true;
      }
      return false;
    }
    const candidate = joiner === 'auto' ? joinUnitsNaturally(current, unit) : `${current}${joiner}${unit}`;
    if (measureWeightedLength(candidate, spec).weightedLength <= maxChars) {
      current = candidate;
      return true;
    }
    return false;
  };

  for (const para of paragraphs) {
    if (appendUnit(para, '\n\n')) continue;
    flush();
    if (measureWeightedLength(para, spec).weightedLength <= maxChars) {
      current = para;
      continue;
    }

    const sentences = splitParagraphIntoSentences(para);
    for (const sentence of sentences) {
      if (appendUnit(sentence, 'auto')) continue;
      flush();
      if (measureWeightedLength(sentence, spec).weightedLength <= maxChars) {
        current = sentence;
        continue;
      }
      const wordChunks = packWordsWithoutCuttingUrls(sentence, maxChars, spec);
      for (const chunk of wordChunks) {
        if (!appendUnit(chunk, 'auto')) {
          flush();
          current = chunk;
        }
      }
    }
  }

  flush();
  return posts;
}

function parseSplitThreadArgs(arg1, arg2, arg3) {
  if (isPlainObject(arg1)) {
    return {
      text: String(arg1.text ?? ''),
      platform: arg1.platform || 'x',
      options: isPlainObject(arg2) ? { ...arg1, ...arg2 } : { ...arg1 },
    };
  }
  return {
    text: String(arg1 ?? ''),
    platform: typeof arg2 === 'string' && arg2.trim() ? arg2 : 'x',
    options: isPlainObject(arg3) ? arg3 : {},
  };
}

/**
 * Deterministically split long builder notes into numbered, paragraph/sentence-
 * boundary thread posts respecting exact per-platform weighted character limits
 * and max thread count without cutting mid-word or mid-URL.
 */
function splitThread(arg1, arg2, arg3) {
  const { text, platform, options } = parseSplitThreadArgs(arg1, arg2, arg3);
  const spec = getPlatformSpec(platform, {
    crewConfigDir: options.crewConfigDir,
    enclaveId: options.enclaveId,
    env: options.env,
    throwIfNotFound: false,
  });

  if (!spec) {
    return {
      ok: false,
      platform: String(platform || ''),
      error: `Unknown platform "${String(platform || '').slice(0, 32)}"`,
      posts: [],
      errors: [{ code: 'unknown-platform', message: `Unsupported platform "${String(platform || '')}"` }],
      warnings: [],
      trustStep: 1,
    };
  }

  const normalized = text.replace(/\r\n/g, '\n').trim();
  const maxItemChars =
    Number.isInteger(options.maxChars) && options.maxChars > 0
      ? options.maxChars
      : spec.limits.threadItemMaxChars || spec.limits.postMaxChars;
  const maxItems =
    Number.isInteger(options.maxItems) && options.maxItems > 0
      ? options.maxItems
      : spec.thread.maxItems;
  const recommendedMaxItems = spec.thread.recommendedMaxItems ?? maxItems;
  const numberingStyle =
    options.numberingStyle !== undefined ? options.numberingStyle : spec.thread.numberingStyle;

  if (!normalized) {
    return {
      ok: false,
      platform: spec.id,
      threadSupported: Boolean(spec.thread && spec.thread.supported),
      count: 0,
      maxItems,
      recommendedMaxItems,
      exceedsMaxItems: false,
      maxItemChars,
      numberingStyle,
      posts: [],
      errors: [{ code: 'empty-text', message: 'Cannot split empty text into a thread.' }],
      warnings: [],
      trustStep: 1,
    };
  }

  const errors = [];
  const warnings = [];

  if (!spec.thread || !spec.thread.supported) {
    warnings.push({
      code: 'thread-not-native',
      message: `${spec.displayName} does not support native multi-post threads; prefer a single concise post.`,
    });
  }

  // If the entire text fits cleanly in one post, no numbering suffix is needed.
  const singleMetrics = measureWeightedLength(normalized, spec);
  let finalTexts;

  if (singleMetrics.weightedLength <= maxItemChars) {
    finalTexts = [normalized];
  } else {
    const paragraphs = normalized
      .split(/\n{2,}/)
      .map((p) => p.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean);

    const wantsNumbering = numberingStyle === 'n/total';
    let suffixReserve = wantsNumbering ? 6 : 0; // e.g. " 10/10"
    let rawChunks = [];

    for (let pass = 0; pass < 5; pass += 1) {
      const effectiveMax = Math.max(20, maxItemChars - suffixReserve);
      rawChunks = packParagraphsForLimit(paragraphs, effectiveMax, spec);
      if (!wantsNumbering || rawChunks.length <= 1) break;

      const totalDigits = String(rawChunks.length).length;
      const neededReserve = 1 + totalDigits + 1 + totalDigits; // " N/TOTAL"
      if (neededReserve <= suffixReserve && pass > 0) break;
      if (neededReserve === suffixReserve) break;
      suffixReserve = neededReserve;
    }

    if (wantsNumbering && rawChunks.length > 1) {
      const total = rawChunks.length;
      finalTexts = rawChunks.map((chunk, idx) => `${chunk} ${idx + 1}/${total}`);
    } else {
      finalTexts = rawChunks;
    }
  }

  const posts = finalTexts.map((postText, idx) => {
    const m = measureWeightedLength(postText, spec);
    const fitsLimit = m.weightedLength <= maxItemChars;
    if (!fitsLimit) {
      errors.push({
        code: 'oversized-thread-item',
        index: idx + 1,
        weightedLength: m.weightedLength,
        maxItemChars,
        message: `Thread post ${idx + 1}/${finalTexts.length} (${m.weightedLength} weighted chars) exceeds ${maxItemChars} (unbreakable token or URL).`,
      });
    }
    return {
      index: idx + 1,
      total: finalTexts.length,
      text: postText,
      graphemes: m.graphemes,
      weightedLength: m.weightedLength,
      fitsLimit,
      urls: m.urls,
    };
  });

  const exceedsMaxItems = posts.length > maxItems;
  if (exceedsMaxItems) {
    errors.push({
      code: 'exceeds-max-thread-items',
      count: posts.length,
      maxItems,
      message: `Thread splits into ${posts.length} posts, exceeding ${spec.displayName} max of ${maxItems}.`,
    });
  } else if (posts.length > recommendedMaxItems && spec.thread && spec.thread.supported) {
    warnings.push({
      code: 'above-recommended-thread-items',
      count: posts.length,
      recommendedMaxItems,
      message: `Thread has ${posts.length} posts (recommended <= ${recommendedMaxItems} for ${spec.displayName}).`,
    });
  }

  return {
    ok: errors.length === 0,
    platform: spec.id,
    displayName: spec.displayName,
    threadSupported: Boolean(spec.thread && spec.thread.supported),
    count: posts.length,
    maxItems,
    recommendedMaxItems,
    exceedsMaxItems,
    maxItemChars,
    numberingStyle,
    posts,
    errors,
    warnings,
    trustStep: 1,
    gates: {
      platformNative: errors.length === 0 ? 'pass' : 'fail',
    },
  };
}

// ---------------------------------------------------------------------------
// Dual-Theme Contrast Math (WCAG 2.2 AA + APCA-W3 Fallback + Crew Foundry)
// ---------------------------------------------------------------------------

function parseRgbChannelToken(tok) {
  const raw = String(tok || '').trim();
  if (!raw) return null;
  if (raw.endsWith('%')) {
    const pct = parseFloat(raw.slice(0, -1));
    if (!Number.isFinite(pct)) return null;
    return Math.min(255, Math.max(0, (pct / 100) * 255));
  }
  const num = parseFloat(raw);
  if (!Number.isFinite(num)) return null;
  return Math.min(255, Math.max(0, num));
}

function parseAlphaToken(tok) {
  if (tok === undefined || tok === null || tok === '') return 1;
  const raw = String(tok).trim();
  const num = raw.endsWith('%') ? parseFloat(raw.slice(0, -1)) / 100 : parseFloat(raw);
  if (!Number.isFinite(num)) return null;
  return Math.min(1, Math.max(0, num));
}

function hslToRgb(hDeg, sPct, lPct) {
  const h = ((hDeg % 360) + 360) % 360;
  const s = Math.min(1, Math.max(0, sPct / 100));
  const l = Math.min(1, Math.max(0, lPct / 100));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) [r1, g1, b1] = [c, x, 0];
  else if (h < 120) [r1, g1, b1] = [x, c, 0];
  else if (h < 180) [r1, g1, b1] = [0, c, x];
  else if (h < 240) [r1, g1, b1] = [0, x, c];
  else if (h < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return [
    Math.round((r1 + m) * 255),
    Math.round((g1 + m) * 255),
    Math.round((b1 + m) * 255),
  ];
}

/**
 * Parse `#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`, `rgb()`, `rgba()`, `hsl()`,
 * `hsla()`, or basic CSS named color strings into `{ r, g, b, a, hex }`
 * (`r,g,b` in 0..255, `a` in 0..1).
 */
function stripCssImportant(raw) {
  const trimmed = String(raw || '').trimEnd();
  if (trimmed.length >= 10 && trimmed.slice(-10).toLowerCase() === '!important') {
    return trimmed.slice(0, -10).trim();
  }
  return trimmed.trim();
}

function parseCssColor(colorStr) {
  if (typeof colorStr !== 'string') return null;
  const s = stripCssImportant(colorStr).toLowerCase();
  if (!s) return null;

  if (Object.prototype.hasOwnProperty.call(NAMED_CSS_COLORS, s)) {
    const [r, g, b, a] = NAMED_CSS_COLORS[s];
    return { r, g, b, a, hex: rgbToHex(r, g, b) };
  }

  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (/^[0-9a-f]{3}$/.test(hex)) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      return { r, g, b, a: 1, hex: rgbToHex(r, g, b) };
    }
    if (/^[0-9a-f]{4}$/.test(hex)) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = parseInt(hex[3] + hex[3], 16) / 255;
      return { r, g, b, a, hex: rgbToHex(r, g, b) };
    }
    if (/^[0-9a-f]{6}$/.test(hex)) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return { r, g, b, a: 1, hex: rgbToHex(r, g, b) };
    }
    if (/^[0-9a-f]{8}$/.test(hex)) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = parseInt(hex.slice(6, 8), 16) / 255;
      return { r, g, b, a, hex: rgbToHex(r, g, b) };
    }
    return null;
  }

  const rgbMatch =
    /^rgba?\(\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+)%?)\s*[,\s]\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+)%?)\s*[,\s]\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+)%?)(?:\s*[,/]\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+)%?))?\s*\)$/.exec(
      s
    );
  if (rgbMatch) {
    const r = parseRgbChannelToken(rgbMatch[1]);
    const g = parseRgbChannelToken(rgbMatch[2]);
    const b = parseRgbChannelToken(rgbMatch[3]);
    const a = parseAlphaToken(rgbMatch[4]);
    if (r === null || g === null || b === null || a === null) return null;
    return { r, g, b, a, hex: rgbToHex(r, g, b) };
  }

  const hslMatch =
    /^hsla?\(\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))(deg|rad|grad|turn)?\s*[,\s]\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))%\s*[,\s]\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))%(?:\s*[,/]\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+)%?))?\s*\)$/.exec(
      s
    );
  if (hslMatch) {
    let h = parseFloat(hslMatch[1]);
    const unit = hslMatch[2] || 'deg';
    if (unit === 'rad') h = (h * 180) / Math.PI;
    else if (unit === 'grad') h = h * 0.9;
    else if (unit === 'turn') h = h * 360;
    const sat = parseFloat(hslMatch[3]);
    const lig = parseFloat(hslMatch[4]);
    const a = parseAlphaToken(hslMatch[5]);
    if (!Number.isFinite(h) || !Number.isFinite(sat) || !Number.isFinite(lig) || a === null) {
      return null;
    }
    const [r, g, b] = hslToRgb(h, sat, lig);
    return { r, g, b, a, hex: rgbToHex(r, g, b) };
  }

  return null;
}

function rgbToHex(r, g, b) {
  const toHex = (n) => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function compositeOver(fgRgb, bgRgb) {
  const a =
    typeof fgRgb.a === 'number' && Number.isFinite(fgRgb.a)
      ? Math.min(1, Math.max(0, fgRgb.a))
      : 1;
  if (a >= 0.9999) {
    return {
      r: Math.min(255, Math.max(0, fgRgb.r)),
      g: Math.min(255, Math.max(0, fgRgb.g)),
      b: Math.min(255, Math.max(0, fgRgb.b)),
      a: 1,
      hex: rgbToHex(fgRgb.r, fgRgb.g, fgRgb.b),
    };
  }
  const r = fgRgb.r * a + bgRgb.r * (1 - a);
  const g = fgRgb.g * a + bgRgb.g * (1 - a);
  const b = fgRgb.b * a + bgRgb.b * (1 - a);
  return { r, g, b, a: 1, hex: rgbToHex(r, g, b) };
}

function srgbToLinear(channel255) {
  const c = Math.min(1, Math.max(0, channel255 / 255));
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function computeWcagContrast(fgRgb, bgRgb) {
  const fg = fgRgb && typeof fgRgb.a === 'number' && fgRgb.a < 1 ? compositeOver(fgRgb, bgRgb) : fgRgb;
  const l1 =
    0.2126 * srgbToLinear(fg.r) +
    0.7152 * srgbToLinear(fg.g) +
    0.0722 * srgbToLinear(fg.b);
  const l2 =
    0.2126 * srgbToLinear(bgRgb.r) +
    0.7152 * srgbToLinear(bgRgb.g) +
    0.0722 * srgbToLinear(bgRgb.b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

function computeApcaLc(fgRgb, bgRgb) {
  const fg = fgRgb && typeof fgRgb.a === 'number' && fgRgb.a < 1 ? compositeOver(fgRgb, bgRgb) : fgRgb;
  const clamp255 = (v) => Math.min(255, Math.max(0, v));
  let yTxt =
    0.2126729 * Math.pow(clamp255(fg.r) / 255, 2.4) +
    0.7151522 * Math.pow(clamp255(fg.g) / 255, 2.4) +
    0.072175 * Math.pow(clamp255(fg.b) / 255, 2.4);
  let yBg =
    0.2126729 * Math.pow(clamp255(bgRgb.r) / 255, 2.4) +
    0.7151522 * Math.pow(clamp255(bgRgb.g) / 255, 2.4) +
    0.072175 * Math.pow(clamp255(bgRgb.b) / 255, 2.4);

  if (yTxt <= 0.022) yTxt += Math.pow(0.022 - yTxt, 1.414);
  if (yBg <= 0.022) yBg += Math.pow(0.022 - yBg, 1.414);

  if (Math.abs(yBg - yTxt) < 0.0005) return 0;

  let lc;
  if (yBg > yTxt) {
    const sapc = (Math.pow(yBg, 0.56) - Math.pow(yTxt, 0.57)) * 1.14;
    lc = sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
  } else {
    const sapc = (Math.pow(yBg, 0.65) - Math.pow(yTxt, 0.62)) * 1.14;
    lc = sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
  }
  return Number(lc.toFixed(1));
}

/**
 * Evaluate foreground-vs-background contrast via optional Crew Foundry
 * `apca_wcag_contrast` (`shell: false`, scrubbed env) with deterministic pure-JS
 * WCAG 2.2 AA and APCA-W3 (SAPC 0.0.98G-4g) fallback.
 */
function evaluateContrast(fgColor, bgColor, options = {}) {
  const fgRaw = parseCssColor(fgColor);
  const bg = parseCssColor(bgColor);
  if (!fgRaw || !bg) {
    return {
      ok: false,
      source: 'local-fallback',
      foreground: String(fgColor || ''),
      background: String(bgColor || ''),
      error: 'Unable to parse foreground or background CSS color.',
      wcagRatio: 0,
      apcaLc: 0,
      apcaLcAbs: 0,
      passesWcagAa: false,
      passesApca: false,
    };
  }

  const fg = fgRaw.a < 1 ? compositeOver(fgRaw, bg) : fgRaw;

  const minWcag =
    typeof options.minWcag === 'number'
      ? options.minWcag
      : options.isLargeText
        ? 3.0
        : 4.5;
  const minApcaLc = typeof options.minApcaLc === 'number' ? options.minApcaLc : 60;

  let source = 'local-fallback';
  let wcagRatio = computeWcagContrast(fg, bg);
  let apcaLc = computeApcaLc(fg, bg);

  const crewRes = runCrewFoundryTool(
    'apca_wcag_contrast',
    {
      foreground: fg.hex,
      background: bg.hex,
      isLargeText: Boolean(options.isLargeText),
    },
    options
  );

  if (crewRes.available && isPlainObject(crewRes.data)) {
    const d = crewRes.data;
    const toolWcag =
      typeof d.wcagRatio === 'number'
        ? d.wcagRatio
        : typeof d.wcag_ratio === 'number'
          ? d.wcag_ratio
          : typeof d.contrastRatio === 'number'
            ? d.contrastRatio
            : null;
    const toolApca =
      typeof d.apcaLc === 'number'
        ? d.apcaLc
        : typeof d.apca_lc === 'number'
          ? d.apca_lc
          : typeof d.lc === 'number'
            ? d.lc
            : null;

    if (toolWcag !== null && Number.isFinite(toolWcag)) {
      wcagRatio = Number(toolWcag.toFixed(2));
      source = 'crew-tool';
    }
    if (toolApca !== null && Number.isFinite(toolApca)) {
      apcaLc = Number(toolApca.toFixed(1));
      source = 'crew-tool';
    }
  }

  const apcaLcAbs = Number(Math.abs(apcaLc).toFixed(1));
  const passesWcagAa = wcagRatio >= minWcag;
  const passesApca = apcaLcAbs >= minApcaLc;

  return {
    ok: passesWcagAa && passesApca,
    source,
    foreground: fg.hex,
    background: bg.hex,
    wcagRatio,
    minWcag,
    apcaLc,
    apcaLcAbs,
    minApcaLc,
    passesWcagAa,
    passesApca,
  };
}

// ---------------------------------------------------------------------------
// Local Social Card Inspector (SVG, PNG IHDR, JPEG SOF0/SOF2) — O_NOFOLLOW
// ---------------------------------------------------------------------------

/**
 * Safely read up to `maxBytes` binary bytes from a local regular file using
 * `lib/fs-safe.js` ancestor/leaf symlink rejection + `O_RDONLY | O_NOFOLLOW`.
 */
function readBinaryHeaderBounded(filePath, maxBytes = MAX_BINARY_HEADER_BYTES, label = 'media asset', stopDir = null) {
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    throw new Error(`Invalid maxBytes for ${label}: ${maxBytes}`);
  }
  assertNoAncestorSymlinks(filePath, label, stopDir);
  const st = assertNotSymlinkIfExists(filePath, label, 'file');
  if (!st) {
    const err = new Error(`${label} not found: ${filePath}`);
    err.code = 'ENOENT';
    throw err;
  }

  const resolved = path.resolve(filePath);
  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(resolved, openFlags);
  try {
    const fdSt = fs.fstatSync(fd);
    if (!fdSt.isFile()) {
      throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
    }
    const toRead = Math.min(fdSt.size, maxBytes);
    const buf = Buffer.alloc(toRead);
    let offset = 0;
    while (offset < toRead) {
      const n = fs.readSync(fd, buf, offset, toRead - offset, offset);
      if (n === 0) break;
      offset += n;
    }
    return { buffer: buf.subarray(0, offset), fileSize: fdSt.size };
  } finally {
    fs.closeSync(fd);
  }
}

function parseSvgNumericAttr(val) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed.endsWith('%')) return null;
  const m = /^([0-9]+(?:\.[0-9]+)?)(?:px)?$/i.exec(trimmed);
  return m ? parseFloat(m[1]) : null;
}

function parseTagAttrs(tagStr) {
  const attrs = {};
  const re = /(?<![a-zA-Z0-9_.:-])([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let m;
  while ((m = re.exec(tagStr)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

function parseStyleDeclarations(styleStr) {
  const decls = {};
  for (const part of String(styleStr || '').split(';')) {
    const idx = part.indexOf(':');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim().toLowerCase();
    const v = part.slice(idx + 1).trim();
    if (k && v) decls[k] = v;
  }
  return decls;
}

function resolveCssVars(rawValue, cssVars, depth = 0) {
  let val = String(rawValue || '').trim();
  if (!val || depth >= 4 || !val.includes('var(')) return val;
  return val.replace(/var\([ \t]{0,32}(--[a-z0-9_-]{1,128})[ \t]{0,32}(?:,[ \t]{0,32}([^()\r\n]{1,256}))?\)/gi, (_m, varName, fallback) => {
    const key = varName.toLowerCase();
    if (cssVars && Object.prototype.hasOwnProperty.call(cssVars, key)) {
      return resolveCssVars(cssVars[key], cssVars, depth + 1);
    }
    return fallback ? resolveCssVars(fallback.trim(), cssVars, depth + 1) : '';
  });
}

function extractColorFromCssShorthand(rawValue, cssVars) {
  const resolved = stripCssImportant(resolveCssVars(rawValue, cssVars));
  if (!resolved) return null;

  const direct = parseCssColor(resolved);
  if (direct) return direct;

  const funcMatch = /\b(?:rgba?|hsla?)\([^)]*\)/i.exec(resolved);
  if (funcMatch) {
    const parsedFunc = parseCssColor(funcMatch[0]);
    if (parsedFunc) return parsedFunc;
  }

  const hexMatch = /#[0-9a-f]{3,8}\b/i.exec(resolved);
  if (hexMatch) {
    const parsedHex = parseCssColor(hexMatch[0]);
    if (parsedHex) return parsedHex;
  }

  for (const tok of resolved.split(/\s+/)) {
    const parsedTok = parseCssColor(tok);
    if (parsedTok) return parsedTok;
  }
  return null;
}

function formatColorToken(parsed, effectiveAlpha = parsed.a) {
  const a = Math.min(1, Math.max(0, Number.isFinite(effectiveAlpha) ? effectiveAlpha : 1));
  if (a >= 0.999) return parsed.hex;
  const r = Math.min(255, Math.max(0, Math.round(parsed.r)));
  const g = Math.min(255, Math.max(0, Math.round(parsed.g)));
  const b = Math.min(255, Math.max(0, Math.round(parsed.b)));
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
}

function stripDelimitedBlocks(text, openToken, closeToken, unwrapInner = false) {
  const s = String(text || '');
  if (!s.includes(openToken)) return s;
  let out = '';
  let pos = 0;
  while (pos < s.length) {
    const openIdx = s.indexOf(openToken, pos);
    if (openIdx === -1) {
      out += s.slice(pos);
      break;
    }
    const closeIdx = s.indexOf(closeToken, openIdx + openToken.length);
    if (closeIdx === -1) {
      out += s.slice(pos);
      break;
    }
    out += s.slice(pos, openIdx);
    if (unwrapInner) {
      out += s.slice(openIdx + openToken.length, closeIdx);
    }
    pos = closeIdx + closeToken.length;
  }
  return out;
}

function isTagNameBoundaryChar(ch) {
  return !ch || ch === '>' || ch === '/' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function extractPairedTagBlocks(text, tagNames) {
  const s = String(text || '');
  const lower = s.toLowerCase();
  const blocks = [];
  const noCloser = new Set();
  const lowerTags = tagNames.map((t) => t.toLowerCase());
  let pos = 0;
  while (pos < s.length) {
    const lt = lower.indexOf('<', pos);
    if (lt === -1) break;
    let matchedTag = null;
    for (const tag of lowerTags) {
      if (lower.startsWith(tag, lt + 1) && isTagNameBoundaryChar(lower[lt + 1 + tag.length])) {
        matchedTag = tag;
        break;
      }
    }
    if (!matchedTag) {
      pos = lt + 1;
      continue;
    }
    const openEnd = lower.indexOf('>', lt + 1 + matchedTag.length);
    if (openEnd === -1) break;
    if (s[openEnd - 1] === '/') {
      pos = openEnd + 1;
      continue;
    }
    if (noCloser.has(matchedTag)) {
      pos = openEnd + 1;
      continue;
    }
    const closeNeedle = `</${matchedTag}`;
    const closeIdx = lower.indexOf(closeNeedle, openEnd + 1);
    if (closeIdx === -1) {
      noCloser.add(matchedTag);
      pos = openEnd + 1;
      continue;
    }
    const closeEnd = lower.indexOf('>', closeIdx + closeNeedle.length);
    if (closeEnd === -1) {
      noCloser.add(matchedTag);
      pos = openEnd + 1;
      continue;
    }
    blocks.push({
      tag: matchedTag,
      attrs: s.slice(lt + 1 + matchedTag.length, openEnd),
      body: s.slice(openEnd + 1, closeIdx),
      start: lt,
      end: closeEnd + 1,
    });
    pos = closeEnd + 1;
  }
  return blocks;
}

function stripPairedTagBlocks(text, tagNames) {
  const s = String(text || '');
  const blocks = extractPairedTagBlocks(s, tagNames);
  if (blocks.length === 0) return s;
  let out = '';
  let pos = 0;
  for (const b of blocks) {
    if (b.start > pos) out += s.slice(pos, b.start);
    pos = b.end;
  }
  if (pos < s.length) out += s.slice(pos);
  return out;
}

function parseSvgStylesheets(svgText) {
  const cssVars = {};
  const rules = [];
  const styleBlocks = extractPairedTagBlocks(svgText, ['style']);

  for (const sb of styleBlocks) {
    const css = stripDelimitedBlocks(
      stripDelimitedBlocks(sb.body, '<![CDATA[', ']]>', true),
      '/*',
      '*/',
      false
    );
    let pos = 0;
    while (pos < css.length) {
      const openBrace = css.indexOf('{', pos);
      if (openBrace === -1) break;
      const closeBrace = css.indexOf('}', openBrace + 1);
      if (closeBrace === -1) break;
      const rawSel = css.slice(pos, openBrace);
      const lastPrevClose = rawSel.lastIndexOf('}');
      const selectorText = (lastPrevClose >= 0 ? rawSel.slice(lastPrevClose + 1) : rawSel).trim();
      const bodyStr = css.slice(openBrace + 1, closeBrace);
      pos = closeBrace + 1;

      if (!selectorText || selectorText.includes('{')) continue;
      const decls = parseStyleDeclarations(bodyStr);
      if (Object.keys(decls).length === 0) continue;

      for (const [k, v] of Object.entries(decls)) {
        if (k.startsWith('--')) {
          cssVars[k.toLowerCase()] = stripCssImportant(v);
        }
      }

      const selectors = selectorText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      rules.push({ selectors, decls });
    }
  }

  return { cssVars, rules };
}

function simpleSelectorMatches(selector, tagName, id, classSet) {
  const clean = selector.trim();
  if (!clean) return false;
  // Take the rightmost compound selector (supports descendant/child selectors like `svg .title`).
  const compound = clean
    .replace(/:(?:hover|focus|active|visited|first-child|last-child|nth-child\([^()\r\n]{0,64}\))/gi, '')
    .split(/[\s>+~]+/)
    .filter(Boolean)
    .pop();
  if (!compound) return false;
  if (compound === '*' || compound.toLowerCase() === ':root') {
    return tagName === 'svg' || compound === '*';
  }

  const tagMatch = /^([a-zA-Z][a-zA-Z0-9_-]*)/.exec(compound);
  if (tagMatch && tagMatch[1].toLowerCase() !== tagName) {
    return false;
  }

  const idMatches = compound.match(/#([a-zA-Z0-9_-]+)/g) || [];
  for (const rawId of idMatches) {
    if (!id || rawId.slice(1).toLowerCase() !== id.toLowerCase()) {
      return false;
    }
  }

  const classMatches = compound.match(/\.([a-zA-Z0-9_-]+)/g) || [];
  for (const rawCls of classMatches) {
    if (!classSet.has(rawCls.slice(1).toLowerCase())) {
      return false;
    }
  }

  return Boolean(tagMatch || idMatches.length > 0 || classMatches.length > 0);
}

function getMatchedStyleDecls(tagName, attrs, rules) {
  const id = (attrs.id || '').trim();
  const classSet = new Set(
    String(attrs.class || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((c) => c.toLowerCase())
  );
  const merged = {};
  for (const rule of rules) {
    if (rule.selectors.some((sel) => simpleSelectorMatches(sel, tagName, id, classSet))) {
      for (const [k, v] of Object.entries(rule.decls)) {
        if (!k.startsWith('--')) merged[k] = v;
      }
    }
  }
  return merged;
}

function parseSvgPaintServers(svgText, cssVars, cssRules) {
  const rawGradients = new Map();
  const paintServers = new Map();

  for (const gm of extractPairedTagBlocks(svgText, ['linearGradient', 'radialGradient'])) {
    const attrs = parseTagAttrs(gm.attrs);
    const id = (attrs.id || '').trim();
    if (!id) continue;
    const hrefRaw = (attrs.href || attrs['xlink:href'] || '').trim();
    const parentId = hrefRaw.startsWith('#') ? hrefRaw.slice(1) : null;
    const body = gm.body;

    const stops = [];
    const stopRe = /<stop\b[^<>]*>/gi;
    let sm;
    while ((sm = stopRe.exec(body)) !== null) {
      const sAttrs = parseTagAttrs(sm[0]);
      const matchedCss = getMatchedStyleDecls('stop', sAttrs, cssRules);
      const inlineStyle = parseStyleDeclarations(sAttrs.style);
      const stopColorRaw =
        inlineStyle['stop-color'] || matchedCss['stop-color'] || sAttrs['stop-color'] || 'black';
      const stopOpacityRaw =
        inlineStyle['stop-opacity'] ?? matchedCss['stop-opacity'] ?? sAttrs['stop-opacity'];
      const parsed = extractColorFromCssShorthand(stopColorRaw, cssVars);
      if (!parsed) continue;
      const stopOpacity = stopOpacityRaw !== undefined ? parseFloat(stopOpacityRaw) : 1;
      const effectiveAlpha =
        parsed.a * (Number.isFinite(stopOpacity) ? Math.min(1, Math.max(0, stopOpacity)) : 1);
      stops.push({ parsed, effectiveAlpha });
    }

    rawGradients.set(id, { id, parentId, stops });
  }

  // Also support self-closing gradients referencing another gradient via href/xlink:href.
  const selfClosingGradRe = /<(linearGradient|radialGradient)\b([^<>]*)\/>/gi;
  let sgm;
  while ((sgm = selfClosingGradRe.exec(svgText)) !== null) {
    const attrs = parseTagAttrs(sgm[2]);
    const id = (attrs.id || '').trim();
    if (!id || rawGradients.has(id)) continue;
    const hrefRaw = (attrs.href || attrs['xlink:href'] || '').trim();
    const parentId = hrefRaw.startsWith('#') ? hrefRaw.slice(1) : null;
    rawGradients.set(id, { id, parentId, stops: [] });
  }

  const resolveGradientStops = (id, depth = 0) => {
    if (!id || depth > 4) return [];
    const entry = rawGradients.get(id);
    if (!entry) return [];
    if (entry.stops.length > 0) return entry.stops;
    if (entry.parentId) return resolveGradientStops(entry.parentId, depth + 1);
    return [];
  };

  for (const [id] of rawGradients) {
    const stops = resolveGradientStops(id);
    if (stops.length > 0) {
      paintServers.set(id, {
        kind: 'gradient',
        id,
        stops,
        allOpaque: stops.every((st) => st.effectiveAlpha >= 0.95),
        anyVisible: stops.some((st) => st.effectiveAlpha > 0),
      });
    }
  }

  // Support SVG2 <solidColor id="..." solid-color="..." solid-opacity="..."/>
  const solidRe = /<solidColor\b[^>]*>/gi;
  let solm;
  while ((solm = solidRe.exec(svgText)) !== null) {
    const sAttrs = parseTagAttrs(solm[0]);
    const id = (sAttrs.id || '').trim();
    if (!id) continue;
    const inlineStyle = parseStyleDeclarations(sAttrs.style);
    const colorRaw = inlineStyle['solid-color'] || sAttrs['solid-color'] || '';
    const opRaw = inlineStyle['solid-opacity'] ?? sAttrs['solid-opacity'];
    const parsed = extractColorFromCssShorthand(colorRaw, cssVars);
    if (!parsed) continue;
    const op = opRaw !== undefined ? parseFloat(opRaw) : 1;
    const effectiveAlpha = parsed.a * (Number.isFinite(op) ? Math.min(1, Math.max(0, op)) : 1);
    paintServers.set(id, {
      kind: 'solidColor',
      id,
      stops: [{ parsed, effectiveAlpha }],
      allOpaque: effectiveAlpha >= 0.95,
      anyVisible: effectiveAlpha > 0,
    });
  }

  return paintServers;
}

function resolveSvgPaint(rawPaint, opacityMul, cssVars, paintServers) {
  const resolved = stripCssImportant(resolveCssVars(rawPaint, cssVars));
  if (!resolved || resolved.toLowerCase() === 'none' || resolved.toLowerCase() === 'transparent') {
    return null;
  }

  const urlMatch = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)(?:\s+(.+))?$/i.exec(resolved);
  if (urlMatch) {
    const serverId = urlMatch[1];
    const server = paintServers.get(serverId);
    if (server && server.stops.length > 0) {
      const scaledStops = server.stops.map((st) => ({
        parsed: st.parsed,
        effectiveAlpha: st.effectiveAlpha * opacityMul,
      }));
      return {
        kind: 'paint-server',
        id: serverId,
        stops: scaledStops,
        allOpaque: scaledStops.every((st) => st.effectiveAlpha >= 0.95),
        anyVisible: scaledStops.some((st) => st.effectiveAlpha > 0),
      };
    }
    if (urlMatch[2]) {
      const fallback = extractColorFromCssShorthand(urlMatch[2], cssVars);
      if (fallback) {
        const effectiveAlpha = fallback.a * opacityMul;
        return {
          kind: 'color',
          parsed: fallback,
          effectiveAlpha,
          allOpaque: effectiveAlpha >= 0.95,
          anyVisible: effectiveAlpha > 0,
        };
      }
    }
    return null;
  }

  const parsed = extractColorFromCssShorthand(resolved, cssVars);
  if (!parsed) return null;
  const effectiveAlpha = parsed.a * opacityMul;
  return {
    kind: 'color',
    parsed,
    effectiveAlpha,
    allOpaque: effectiveAlpha >= 0.95,
    anyVisible: effectiveAlpha > 0,
  };
}

/**
 * Inspect an SVG document for `viewBox`/`width`/`height`, explicit opaque backdrop
 * vs transparent background, and foreground text/shape colors across inline attributes,
 * `<style>` rules (including CSS variables and `rgba()`), and `<defs>` paint servers.
 */
function inspectSvgCard(svgText) {
  const text = String(svgText ?? '');
  const svgTagMatch = /<svg\b[^>]*>/i.exec(text);
  if (!svgTagMatch) {
    return { format: 'svg', valid: false, error: 'Missing <svg> root element.' };
  }

  const svgAttrs = parseTagAttrs(svgTagMatch[0]);
  let width = parseSvgNumericAttr(svgAttrs.width);
  let height = parseSvgNumericAttr(svgAttrs.height);
  let viewBox = null;

  if (svgAttrs.viewbox) {
    const parts = svgAttrs.viewbox
      .trim()
      .split(/[\s,]+/)
      .map((n) => parseFloat(n));
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2] > 0 && parts[3] > 0) {
      viewBox = { minX: parts[0], minY: parts[1], width: parts[2], height: parts[3] };
      if (!width) width = viewBox.width;
      if (!height) height = viewBox.height;
    }
  }

  if (!width || !height || width <= 0 || height <= 0) {
    return {
      format: 'svg',
      valid: false,
      error: 'SVG is missing valid numeric width/height or viewBox dimensions.',
    };
  }

  const refW = viewBox ? viewBox.width : width;
  const refH = viewBox ? viewBox.height : height;

  // Parse <style> rules (inside or outside <defs>) and <defs> gradients/solidColors first.
  const { cssVars, rules: cssRules } = parseSvgStylesheets(text);
  const paintServers = parseSvgPaintServers(text, cssVars, cssRules);

  // Strip non-rendered containers (<defs>, <clipPath>, <mask>, <pattern>, <filter>, <style>, comments)
  // so helper geometry never falsely registers as a rendered backdrop or foreground color.
  const renderText = stripPairedTagBlocks(
    stripDelimitedBlocks(text, '<!--', '-->', false),
    ['style', 'defs', 'clipPath', 'mask', 'pattern', 'filter', 'symbol']
  );

  // Detect explicit opaque backdrop from <svg style="background..."> / CSS svg rule or full-bleed <rect>.
  let backdropColor = null;
  const backdropColorSet = new Set();
  const svgCss = getMatchedStyleDecls('svg', svgAttrs, cssRules);
  const svgStyle = parseStyleDeclarations(svgAttrs.style);
  const svgBgRaw =
    svgStyle['background-color'] ||
    svgStyle.background ||
    svgCss['background-color'] ||
    svgCss.background ||
    null;
  if (svgBgRaw) {
    const parsedBg = extractColorFromCssShorthand(svgBgRaw, cssVars);
    if (parsedBg && parsedBg.a >= 0.95) {
      backdropColor = parsedBg.hex;
      backdropColorSet.add(parsedBg.hex);
    }
  }

  const MAX_SVG_FG_COLORS = 64;
  const foregroundColors = new Set();
  const addPaintToForeground = (paint, allowBackdropMatch) => {
    if (!paint || !paint.anyVisible || foregroundColors.size >= MAX_SVG_FG_COLORS) return false;
    let added = false;
    if (paint.kind === 'paint-server') {
      for (const st of paint.stops) {
        if (foregroundColors.size >= MAX_SVG_FG_COLORS) break;
        if (st.effectiveAlpha <= 0) continue;
        const tok = formatColorToken(st.parsed, st.effectiveAlpha);
        if (allowBackdropMatch || !backdropColorSet.has(tok)) {
          foregroundColors.add(tok);
          added = true;
        }
      }
    } else {
      const tok = formatColorToken(paint.parsed, paint.effectiveAlpha);
      if (allowBackdropMatch || !backdropColorSet.has(tok)) {
        foregroundColors.add(tok);
        added = true;
      }
    }
    return added;
  };

  const rectRe = /<rect\b[^<>]*>/gi;
  let rectMatch;
  while ((rectMatch = rectRe.exec(renderText)) !== null) {
    const attrs = parseTagAttrs(rectMatch[0]);
    const css = getMatchedStyleDecls('rect', attrs, cssRules);
    const style = parseStyleDeclarations(attrs.style);
    const fillRaw = style.fill || css.fill || attrs.fill || '';
    const fillOpacityRaw = style['fill-opacity'] ?? css['fill-opacity'] ?? attrs['fill-opacity'];
    const elemOpacityRaw = style.opacity ?? css.opacity ?? attrs.opacity;
    const fillOp = fillOpacityRaw !== undefined ? parseFloat(fillOpacityRaw) : 1;
    const elemOp = elemOpacityRaw !== undefined ? parseFloat(elemOpacityRaw) : 1;
    const opacityMul =
      (Number.isFinite(fillOp) ? Math.min(1, Math.max(0, fillOp)) : 1) *
      (Number.isFinite(elemOp) ? Math.min(1, Math.max(0, elemOp)) : 1);

    const paint = resolveSvgPaint(fillRaw, opacityMul, cssVars, paintServers);

    const wAttr = (attrs.width || style.width || css.width || '').trim();
    const hAttr = (attrs.height || style.height || css.height || '').trim();
    const rw = wAttr === '100%' ? refW : parseSvgNumericAttr(wAttr);
    const rh = hAttr === '100%' ? refH : parseSvgNumericAttr(hAttr);
    const isFullBleed = rw !== null && rh !== null && rw >= refW * 0.9 && rh >= refH * 0.9;

    if (isFullBleed && !backdropColor && paint && paint.allOpaque) {
      if (paint.kind === 'paint-server') {
        backdropColor = paint.stops[0].parsed.hex;
        for (const st of paint.stops) {
          backdropColorSet.add(st.parsed.hex);
        }
      } else {
        backdropColor = paint.parsed.hex;
        backdropColorSet.add(paint.parsed.hex);
      }
    } else if (paint && paint.anyVisible) {
      addPaintToForeground(paint, false);
    }
  }

  // Extract foreground colors from text, tspan, path, circle, polygon, line, g elements.
  const fgTagRe = /<(text|tspan|path|circle|ellipse|polygon|polyline|line|g)\b[^<>]*>/gi;
  let fgMatch;
  let hasTextElement = false;
  let textHadExplicitFill = false;

  while ((fgMatch = fgTagRe.exec(renderText)) !== null) {
    const tagName = fgMatch[1].toLowerCase();
    const isTextTag = tagName === 'text' || tagName === 'tspan';
    if (isTextTag) hasTextElement = true;
    const attrs = parseTagAttrs(fgMatch[0]);
    const css = getMatchedStyleDecls(tagName, attrs, cssRules);
    const style = parseStyleDeclarations(attrs.style);

    const elemOpRaw = style.opacity ?? css.opacity ?? attrs.opacity;
    const fillOpRaw = style['fill-opacity'] ?? css['fill-opacity'] ?? attrs['fill-opacity'];
    const strokeOpRaw = style['stroke-opacity'] ?? css['stroke-opacity'] ?? attrs['stroke-opacity'];
    const elemOp = elemOpRaw !== undefined && Number.isFinite(parseFloat(elemOpRaw))
      ? Math.min(1, Math.max(0, parseFloat(elemOpRaw)))
      : 1;
    const fillOp = fillOpRaw !== undefined && Number.isFinite(parseFloat(fillOpRaw))
      ? Math.min(1, Math.max(0, parseFloat(fillOpRaw)))
      : 1;
    const strokeOp = strokeOpRaw !== undefined && Number.isFinite(parseFloat(strokeOpRaw))
      ? Math.min(1, Math.max(0, parseFloat(strokeOpRaw)))
      : 1;

    const fillVal = style.fill || css.fill || attrs.fill || null;
    const colorVal = style.color || css.color || attrs.color || null;
    const strokeVal = style.stroke || css.stroke || attrs.stroke || null;

    const candidatePairs = [
      [fillVal, fillOp * elemOp],
      [colorVal, elemOp],
      [strokeVal, strokeOp * elemOp],
    ];
    for (const [rawVal, opMul] of candidatePairs) {
      if (!rawVal) continue;
      const paint = resolveSvgPaint(rawVal, opMul, cssVars, paintServers);
      if (paint && paint.anyVisible) {
        if (isTextTag) {
          textHadExplicitFill = true;
          addPaintToForeground(paint, true);
        } else {
          addPaintToForeground(paint, false);
        }
      }
    }
  }

  // In SVG, <text> without an explicit fill renders in #000000 by default.
  if (hasTextElement && !textHadExplicitFill && foregroundColors.size === 0) {
    foregroundColors.add('#000000');
  }

  const hasExplicitBackdrop = Boolean(backdropColor);
  return {
    format: 'svg',
    valid: true,
    width: Math.round(width),
    height: Math.round(height),
    viewBox,
    hasAlphaChannel: !hasExplicitBackdrop,
    hasExplicitBackdrop,
    hasTransparentBackground: !hasExplicitBackdrop,
    backdropColor,
    backdropColors: Array.from(backdropColorSet),
    foregroundColors: Array.from(foregroundColors),
  };
}

/**
 * Inspect PNG IHDR header bytes (16..23 for width/height, byte 25 for color-type
 * alpha detection) plus optional `tRNS` chunk presence.
 */
function inspectPngHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 29 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { format: 'png', valid: false, error: 'Invalid PNG signature or truncated IHDR.' };
  }
  const ihdrType = buf.subarray(12, 16).toString('ascii');
  if (ihdrType !== 'IHDR') {
    return { format: 'png', valid: false, error: `Expected PNG IHDR chunk, found "${ihdrType}".` };
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  if (width === 0 || height === 0) {
    return { format: 'png', valid: false, error: 'PNG IHDR reports zero width or height.' };
  }

  // Color types 4 (grayscale+alpha) and 6 (RGBA) carry an alpha channel.
  let hasAlphaChannel = colorType === 4 || colorType === 6;

  // Scan chunk headers within bounded buffer for a tRNS transparency chunk.
  if (!hasAlphaChannel) {
    let offset = 8;
    while (offset + 8 <= buf.length) {
      const chunkLen = buf.readUInt32BE(offset);
      const chunkType = buf.subarray(offset + 4, offset + 8).toString('ascii');
      if (chunkType === 'tRNS') {
        hasAlphaChannel = true;
        break;
      }
      if (chunkType === 'IDAT' || chunkType === 'IEND') break;
      const next = offset + 12 + chunkLen;
      if (next <= offset || next > buf.length) break;
      offset = next;
    }
  }

  return {
    format: 'png',
    valid: true,
    width,
    height,
    bitDepth,
    colorType,
    hasAlphaChannel,
    hasExplicitBackdrop: !hasAlphaChannel,
    hasTransparentBackground: hasAlphaChannel,
    backdropColor: null,
    foregroundColors: [],
  };
}

/**
 * Inspect JPEG SOF0 / SOF2 frame header for pixel width and height.
 */
function inspectJpegHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return { format: 'jpeg', valid: false, error: 'Invalid JPEG SOI header.' };
  }

  let offset = 2;
  while (offset + 1 < buf.length) {
    while (offset < buf.length && buf[offset] !== 0xff) offset += 1;
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) break;

    const marker = buf[offset];
    offset += 1;

    // Standalone markers without length payload
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;

    if (offset + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2) break;

    // SOF0 (0xC0), SOF1 (0xC1), SOF2 (0xC2), SOF3 (0xC3), etc.
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (offset + 7 >= buf.length) break;
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      if (width > 0 && height > 0) {
        return {
          format: 'jpeg',
          valid: true,
          width,
          height,
          sofMarker: `0x${marker.toString(16).toUpperCase()}`,
          hasAlphaChannel: false,
          hasExplicitBackdrop: true,
          hasTransparentBackground: false,
          backdropColor: null,
          foregroundColors: [],
        };
      }
      break;
    }

    offset += segLen;
  }

  return { format: 'jpeg', valid: false, error: 'JPEG SOF0/SOF2 frame header not found.' };
}

function parseLintCardArgs(arg1, arg2) {
  if (isPlainObject(arg1)) {
    const safeDataOpts = stripExecutionControlKeys(arg1);
    return {
      mediaPath: arg1.mediaPath || arg1.media || arg1.path || null,
      platform: arg1.platform || 'x',
      alt: arg1.alt !== undefined ? arg1.alt : arg1.altText,
      foreground: arg1.foreground || arg1.fg || null,
      background: arg1.background || arg1.bg || null,
      options: isPlainObject(arg2) ? { ...safeDataOpts, ...arg2 } : safeDataOpts,
    };
  }
  const opts = isPlainObject(arg2) ? arg2 : {};
  return {
    mediaPath: typeof arg1 === 'string' ? arg1 : null,
    platform: opts.platform || 'x',
    alt: opts.alt !== undefined ? opts.alt : opts.altText,
    foreground: opts.foreground || opts.fg || null,
    background: opts.background || opts.bg || null,
    options: opts,
  };
}

/**
 * Lint a local social card asset (SVG, PNG, or JPEG) via `lib/fs-safe.js`
 * (`O_NOFOLLOW`, bounded read, zero network I/O):
 *   - Aspect ratio & minimum pixel dimensions vs platform spec.
 *   - Alt-text presence and length bounds.
 *   - Transparent-background detection (SVG missing opaque backdrop, PNG alpha channel).
 *   - Dual-theme contrast verification against card backdrop AND Daylight Studio
 *     (`#FAF8F5`) / Native Dark Feed (`#0B0E1A`) via optional `apca_wcag_contrast`
 *     with pure-JS WCAG 2.2 AA / APCA fallback.
 */
function lintCard(arg1, arg2) {
  const { mediaPath, platform, alt, foreground, background, options } = parseLintCardArgs(
    arg1,
    arg2
  );
  const spec = getPlatformSpec(platform, {
    crewConfigDir: options.crewConfigDir,
    enclaveId: options.enclaveId,
    env: options.env,
    throwIfNotFound: false,
  });

  if (!spec) {
    return {
      ok: false,
      platform: String(platform || ''),
      error: `Unknown platform "${String(platform || '').slice(0, 32)}"`,
      errors: [{ code: 'unknown-platform', message: `Unsupported platform "${String(platform || '')}"` }],
      warnings: [],
      gates: { platformNative: 'fail', safeToPublish: 'fail' },
      trustStep: 1,
    };
  }

  const daylightBg =
    (spec.themeBackdrops && spec.themeBackdrops.daylightStudio) || DAYLIGHT_STUDIO_BG;
  const darkFeedBg =
    (spec.themeBackdrops && spec.themeBackdrops.nativeDarkFeed) || NATIVE_DARK_FEED_BG;
  const contrastDefaults = spec.dualThemeContrastDefaults || {
    minWcagAaNormalText: 4.5,
    minWcagAaLargeText: 3.0,
    minApcaLc: 60,
    requireOpaqueBackdropForTransparentAssets: true,
  };

  const minWcag = options.isLargeText
    ? contrastDefaults.minWcagAaLargeText ?? 3.0
    : contrastDefaults.minWcagAaNormalText ?? 4.5;
  const minApcaLc = contrastDefaults.minApcaLc ?? 60;

  const errors = [];
  const warnings = [];
  let asset = null;

  // 1. Inspect local media file if provided
  if (mediaPath) {
    try {
      const ext = path.extname(mediaPath).toLowerCase();
      if (ext === '.svg') {
        const svgText = readRegularFileBounded(
          mediaPath,
          MAX_SVG_BYTES,
          'social card SVG',
          options.stopDir || null
        );
        asset = inspectSvgCard(svgText);
      } else {
        const { buffer } = readBinaryHeaderBounded(
          mediaPath,
          MAX_BINARY_HEADER_BYTES,
          'social card image',
          options.stopDir || null
        );
        if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
          asset = inspectPngHeader(buffer);
        } else if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xd8) {
          asset = inspectJpegHeader(buffer);
        } else {
          const maybeUtf8 = buffer.toString('utf8').trimStart();
          if (maybeUtf8.startsWith('<svg') || maybeUtf8.startsWith('<?xml')) {
            const fullSvg = readRegularFileBounded(
              mediaPath,
              MAX_SVG_BYTES,
              'social card SVG',
              options.stopDir || null
            );
            asset = inspectSvgCard(fullSvg);
          } else {
            asset = {
              format: 'unknown',
              valid: false,
              error: 'Unsupported image format: expected local SVG, PNG, or JPEG.',
            };
          }
        }
      }
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      const isSymlink = Boolean((err && err.code === 'ELOOP') || /symlink|symbolic link/i.test(msg));
      return {
        ok: false,
        platform: spec.id,
        mediaPath,
        asset: null,
        contrast: [],
        errors: [
          {
            code: isSymlink ? 'symlink-rejected' : 'media-read-error',
            message: msg,
          },
        ],
        warnings: [],
        gates: {
          platformNative: 'fail',
          safeToPublish: isSymlink ? 'fail' : 'pass',
        },
        trustStep: 1,
      };
    }

    if (!asset.valid) {
      errors.push({
        code: 'invalid-media-asset',
        message: asset.error || 'Unable to parse media dimensions.',
      });
    } else {
      // Minimum pixel resolution check
      if (asset.width < spec.media.minWidthPx || asset.height < spec.media.minHeightPx) {
        errors.push({
          code: 'resolution-too-low',
          width: asset.width,
          height: asset.height,
          minWidthPx: spec.media.minWidthPx,
          minHeightPx: spec.media.minHeightPx,
          message: `Card resolution ${asset.width}x${asset.height} is below ${spec.displayName} minimum ${spec.media.minWidthPx}x${spec.media.minHeightPx}.`,
        });
      }

      // Aspect ratio check
      const ratio = Number((asset.width / asset.height).toFixed(4));
      asset.aspectRatio = ratio;
      const defaultTol = spec.media.aspectRatioTolerance ?? 0.05;
      let matchedRatio = null;
      for (const candidate of spec.media.supportedAspectRatios || []) {
        const tol = candidate.tolerance ?? defaultTol;
        if (Math.abs(ratio - candidate.ratio) / candidate.ratio <= tol) {
          matchedRatio = candidate.label;
          break;
        }
      }
      asset.matchedAspectRatio = matchedRatio;
      if (!matchedRatio) {
        const allowedLabels = (spec.media.supportedAspectRatios || []).map((r) => r.label).join(', ');
        errors.push({
          code: 'bad-aspect-ratio',
          aspectRatio: ratio,
          allowedAspectRatios: allowedLabels,
          message: `Card aspect ratio ${ratio} (${asset.width}x${asset.height}) does not match ${spec.displayName} supported ratios (${allowedLabels}).`,
        });
      }

      // Transparent background without explicit opaque backdrop
      const explicitBackdropOverride =
        Boolean(background && parseCssColor(background) && parseCssColor(background).a >= 0.95) ||
        options.opaqueBackdrop === true;
      if (
        asset.hasTransparentBackground &&
        !explicitBackdropOverride &&
        contrastDefaults.requireOpaqueBackdropForTransparentAssets !== false
      ) {
        errors.push({
          code: 'transparent-no-backdrop',
          format: asset.format,
          message: `Card (${asset.format.toUpperCase()}) has a transparent background without an explicit opaque backdrop; it risks disappearing on Daylight Studio (${daylightBg}) or Native Dark Feed (${darkFeedBg}).`,
        });
      }
    }
  }

  // 2. Alt-text validation (when mediaPath is provided or alt explicitly checked)
  let altReport = null;
  if (mediaPath || alt !== undefined) {
    const altSpec = spec.media.altText || { required: true, minChars: 10, maxChars: 1000 };
    const trimmedAlt = typeof alt === 'string' ? alt.trim() : '';
    const altLen = countGraphemes(trimmedAlt);
    altReport = {
      present: altLen > 0,
      length: altLen,
      minChars: altSpec.minChars,
      maxChars: altSpec.maxChars,
    };

    if (altSpec.required && altLen === 0) {
      errors.push({
        code: 'alt-text-missing',
        message: `${spec.displayName} social cards require descriptive alt-text (${altSpec.minChars}-${altSpec.maxChars} chars).`,
      });
    } else if (altLen > 0 && altLen < altSpec.minChars) {
      errors.push({
        code: 'alt-text-too-short',
        length: altLen,
        minChars: altSpec.minChars,
        message: `Alt-text is ${altLen} chars (< ${altSpec.minChars} minimum for ${spec.displayName}).`,
      });
    } else if (altLen > altSpec.maxChars) {
      errors.push({
        code: 'alt-text-too-long',
        length: altLen,
        maxChars: altSpec.maxChars,
        message: `Alt-text is ${altLen} chars (> ${altSpec.maxChars} maximum for ${spec.displayName}).`,
      });
    }
  }

  // 3. Dual-theme & explicit pair contrast evaluation
  const contrastChecks = [];
  const evalContrastPair = (fg, bg, themeLabel) => {
    const res = evaluateContrast(fg, bg, {
      ...options,
      minWcag,
      minApcaLc,
    });
    const entry = { theme: themeLabel, ...res };
    contrastChecks.push(entry);
    if (!res.ok) {
      errors.push({
        code: 'low-contrast',
        theme: themeLabel,
        foreground: res.foreground,
        background: res.background,
        wcagRatio: res.wcagRatio,
        apcaLc: res.apcaLc,
        source: res.source,
        message: `Low contrast on ${themeLabel} (${res.foreground} on ${res.background}): WCAG ${res.wcagRatio}:1 (min ${minWcag}), APCA Lc ${res.apcaLc} (min |${minApcaLc}|).`,
      });
    }
    return entry;
  };

  if (foreground && background) {
    evalContrastPair(foreground, background, 'explicit-pair');
  } else if (foreground) {
    evalContrastPair(foreground, daylightBg, 'daylight-studio');
    evalContrastPair(foreground, darkFeedBg, 'native-dark-feed');
  }

  if (asset && asset.valid && asset.format === 'svg') {
    const fgList = (
      asset.foregroundColors.length > 0
        ? asset.foregroundColors
        : foreground
          ? [foreground]
          : []
    ).slice(0, 64);
    const effectiveBackdrops = (
      Array.isArray(asset.backdropColors) && asset.backdropColors.length > 0
        ? asset.backdropColors
        : asset.backdropColor
          ? [asset.backdropColor]
          : background && parseCssColor(background) && parseCssColor(background).a >= 0.95
            ? [parseCssColor(background).hex]
            : []
    ).slice(0, 16);

    if (effectiveBackdrops.length > 0) {
      for (const bgHex of effectiveBackdrops) {
        for (const fgToken of fgList) {
          evalContrastPair(fgToken, bgHex, 'card-backdrop');
        }
      }
    } else {
      // Transparent SVG: every foreground color must survive BOTH Daylight Studio and Native Dark Feed.
      for (const fgToken of fgList) {
        evalContrastPair(fgToken, daylightBg, 'daylight-studio');
        evalContrastPair(fgToken, darkFeedBg, 'native-dark-feed');
      }
    }
  }

  return {
    ok: errors.length === 0,
    platform: spec.id,
    displayName: spec.displayName,
    mediaPath: mediaPath || null,
    themeBackdrops: {
      daylightStudio: daylightBg,
      nativeDarkFeed: darkFeedBg,
    },
    asset,
    altText: altReport,
    contrast: contrastChecks,
    errors,
    warnings,
    gates: {
      platformNative: errors.length === 0 ? 'pass' : 'fail',
      safeToPublish: 'pass',
    },
    trustStep: 1,
  };
}

// ---------------------------------------------------------------------------
// Local OpenGraph & Twitter Meta HTML Linter (lintOpenGraphHtml)
// ---------------------------------------------------------------------------

function decodeBasicHtmlEntities(str) {
  return String(str ?? '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function extractMetaTagsFromHtml(htmlText) {
  const tags = {};
  const metaRe = /<meta\b[^<>]*>/gi;
  let m;
  while ((m = metaRe.exec(String(htmlText ?? ''))) !== null) {
    const attrs = parseTagAttrs(m[0]);
    const key = (attrs.property || attrs.name || '').trim().toLowerCase();
    if (!key || attrs.content === undefined) continue;
    tags[key] = decodeBasicHtmlEntities(attrs.content).trim();
  }
  return tags;
}

function isAbsoluteHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!/^https:\/\//i.test(trimmed) || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname) && parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

function parseLintOgArgs(arg1, arg2) {
  if (isPlainObject(arg1)) {
    return {
      htmlPath: arg1.htmlPath || arg1.path || arg1.file || null,
      html: typeof arg1.html === 'string' ? arg1.html : null,
      platform: arg1.platform || 'x',
      options: isPlainObject(arg2) ? { ...arg1, ...arg2 } : { ...arg1 },
    };
  }
  const opts = isPlainObject(arg2) ? arg2 : {};
  return {
    htmlPath: typeof arg1 === 'string' ? arg1 : null,
    html: typeof opts.html === 'string' ? opts.html : null,
    platform: opts.platform || 'x',
    options: opts,
  };
}

/**
 * Parse a local static HTML file (`O_NOFOLLOW`, bounded read, zero network I/O)
 * to verify `og:title`, `og:description`, `og:image` (absolute `https://`), and
 * `twitter:card` length and completeness against platform specs.
 */
function lintOpenGraphHtml(arg1, arg2) {
  const { htmlPath, html, platform, options } = parseLintOgArgs(arg1, arg2);
  const spec = getPlatformSpec(platform, {
    crewConfigDir: options.crewConfigDir,
    enclaveId: options.enclaveId,
    env: options.env,
    throwIfNotFound: false,
  });

  if (!spec) {
    return {
      ok: false,
      platform: String(platform || ''),
      error: `Unknown platform "${String(platform || '').slice(0, 32)}"`,
      errors: [{ code: 'unknown-platform', message: `Unsupported platform "${String(platform || '')}"` }],
      warnings: [],
      gates: { platformNative: 'fail', safeToPublish: 'fail' },
      trustStep: 1,
    };
  }

  let htmlContent = html;
  if (htmlPath) {
    try {
      htmlContent = readRegularFileBounded(
        htmlPath,
        MAX_HTML_BYTES,
        'OpenGraph HTML',
        options.stopDir || null
      );
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      const isSymlink = Boolean((err && err.code === 'ELOOP') || /symlink|symbolic link/i.test(msg));
      return {
        ok: false,
        platform: spec.id,
        htmlPath,
        tags: {},
        errors: [
          {
            code: isSymlink ? 'symlink-rejected' : 'html-read-error',
            message: msg,
          },
        ],
        warnings: [],
        gates: {
          platformNative: 'fail',
          safeToPublish: isSymlink ? 'fail' : 'pass',
        },
        trustStep: 1,
      };
    }
  }

  if (typeof htmlContent !== 'string' || !htmlContent.trim()) {
    return {
      ok: false,
      platform: spec.id,
      htmlPath: htmlPath || null,
      tags: {},
      errors: [{ code: 'empty-html', message: 'HTML input is empty.' }],
      warnings: [],
      gates: { platformNative: 'fail', safeToPublish: 'pass' },
      trustStep: 1,
    };
  }

  const tags = extractMetaTagsFromHtml(htmlContent);
  const ogSpec = (spec.media && spec.media.openGraph) || {
    ogTitleMaxChars: 70,
    ogDescriptionMaxChars: 200,
    twitterCardTypes: ['summary_large_image', 'summary'],
  };

  const errors = [];
  const warnings = [];

  const ogTitle = tags['og:title'] || '';
  const ogDesc = tags['og:description'] || '';
  const ogImage = tags['og:image'] || '';
  const twitterCard = tags['twitter:card'] || '';

  if (!ogTitle) {
    errors.push({ code: 'missing-og-title', message: 'Missing required <meta property="og:title"> tag.' });
  } else if (countGraphemes(ogTitle) > ogSpec.ogTitleMaxChars) {
    errors.push({
      code: 'og-title-too-long',
      length: countGraphemes(ogTitle),
      maxChars: ogSpec.ogTitleMaxChars,
      message: `og:title is ${countGraphemes(ogTitle)} chars (> ${ogSpec.ogTitleMaxChars} max for ${spec.displayName}).`,
    });
  }

  if (!ogDesc) {
    errors.push({
      code: 'missing-og-description',
      message: 'Missing required <meta property="og:description"> tag.',
    });
  } else if (countGraphemes(ogDesc) > ogSpec.ogDescriptionMaxChars) {
    errors.push({
      code: 'og-description-too-long',
      length: countGraphemes(ogDesc),
      maxChars: ogSpec.ogDescriptionMaxChars,
      message: `og:description is ${countGraphemes(ogDesc)} chars (> ${ogSpec.ogDescriptionMaxChars} max for ${spec.displayName}).`,
    });
  }

  if (!ogImage) {
    errors.push({ code: 'missing-og-image', message: 'Missing required <meta property="og:image"> tag.' });
  } else if (!isAbsoluteHttpsUrl(ogImage)) {
    errors.push({
      code: 'invalid-og-image-url',
      message: 'og:image must be an absolute https:// URL.',
    });
  }

  if (!twitterCard) {
    errors.push({
      code: 'missing-twitter-card',
      message: 'Missing required <meta name="twitter:card"> tag.',
    });
  } else if (
    Array.isArray(ogSpec.twitterCardTypes) &&
    ogSpec.twitterCardTypes.length > 0 &&
    !ogSpec.twitterCardTypes.includes(twitterCard)
  ) {
    errors.push({
      code: 'invalid-twitter-card',
      value: twitterCard,
      allowed: ogSpec.twitterCardTypes,
      message: `twitter:card "${twitterCard}" is not in allowed types (${ogSpec.twitterCardTypes.join(', ')}).`,
    });
  }

  if (!tags['og:image:alt']) {
    warnings.push({
      code: 'missing-og-image-alt',
      message: 'Recommended <meta property="og:image:alt"> tag is missing.',
    });
  }

  return {
    ok: errors.length === 0,
    platform: spec.id,
    displayName: spec.displayName,
    htmlPath: htmlPath || null,
    tags: {
      'og:title': ogTitle || null,
      'og:description': ogDesc || null,
      'og:image': ogImage || null,
      'og:image:alt': tags['og:image:alt'] || null,
      'twitter:card': twitterCard || null,
      'twitter:title': tags['twitter:title'] || null,
      'twitter:description': tags['twitter:description'] || null,
      'twitter:image': tags['twitter:image'] || null,
    },
    limits: {
      ogTitleMaxChars: ogSpec.ogTitleMaxChars,
      ogDescriptionMaxChars: ogSpec.ogDescriptionMaxChars,
      twitterCardTypes: ogSpec.twitterCardTypes,
    },
    errors,
    warnings,
    gates: {
      platformNative: errors.length === 0 ? 'pass' : 'fail',
      safeToPublish: 'pass',
    },
    trustStep: 1,
  };
}

module.exports = {
  DAYLIGHT_STUDIO_BG,
  NATIVE_DARK_FEED_BG,
  COPY_PASTE_JACCARD_THRESHOLD,
  SCRUBBED_ENV_KEYS,
  BUILT_IN_SLOP_CLICHES,
  MAX_SVG_BYTES,
  MAX_HTML_BYTES,
  MAX_BINARY_HEADER_BYTES,
  scrubChildEnv,
  runCrewFoundryTool,
  countGraphemes,
  extractUrls,
  extractHashtags,
  measureWeightedLength,
  parseCssColor,
  computeWcagContrast,
  computeApcaLc,
  evaluateContrast,
  computeShingleJaccard,
  extractOpeningHookStem,
  inspectSvgCard,
  inspectPngHeader,
  inspectJpegHeader,
  readBinaryHeaderBounded,
  checkPublishSafety,
  evaluateReadabilityAndSlop,
  analyzeVoiceCadenceAndOverlap,
  lintDraft,
  splitThread,
  lintCard,
  lintOpenGraphHtml,
  loadPlatformSpecs,
  getPlatformSpec,
};
