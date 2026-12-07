'use strict';
// Single-owner CloutChaser Store (.cloutchaser.json), 3-Step Outbound Trust Ladder,
// Crisis Circuit Breaker, strict censorship & regulated-data detector, canonical
// wire envelopes ([CLOUTCHASER-POST], [CREW-PUSHBACK], [CREW-SYNC]), lock-free
// < 4096-byte LF-only .rainmaker-inbox.jsonl intake, and read-only VIBES/Spark/peer
// inspection. Zero external dependencies, Node >= 18.

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { execFileSync } = require('child_process');
const {
  isPlainObject,
  assertNoAncestorSymlinks,
  readRegularFileBounded,
  writeAtomicNoFollow,
  appendFileNoFollow,
} = require('../lib/fs-safe');
const { normalizePersona, personaLabel, configBase } = require('./lib');
const { CREW_PIPELINE_ORDER, CREW_STORE_FILES, getMergedPersonaCatalog } = require('./ensemble');

const CLOUTCHASER_FILE = '.cloutchaser.json';
const RAINMAKER_INBOX_FILE = '.rainmaker-inbox.jsonl';
const MAX_JSONL_BYTES = 4096;
const MAX_LEDGER_FILE_BYTES = 2 * 1024 * 1024;
const MAX_CONTEXT_CHARS = 3200; // Hard <= 800 token ceiling (4 chars/tok)
const DEFAULT_CONTEXT_CHARS = 2400;

const CREW_PEER_FILES = Object.fromEntries(
  CREW_PIPELINE_ORDER.filter((id) => id !== 'cloutchaser').map((id) => [id, CREW_STORE_FILES[id]])
);

const VALID_PLATFORMS = [
  'x',
  'linkedin',
  'bluesky',
  'mastodon',
  'reddit',
  'hn',
  'youtube',
  'tiktok',
  'dm',
];

const VALID_COMPLIANCE_POSTURES = ['commercial', 'cmmc', 'finsec', 'hipaa'];
const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

const DEFAULT_BANNED_CLICHES = [
  'game-changer',
  'excited to announce',
  'delve into',
  'unleash the power',
  "let's dive in",
];

const DEFAULT_SIGNATURE_PATTERNS = [
  'lead with concrete artifact or metric',
  'short paragraphs, earned specificity, zero engagement bait',
];

const DEFAULT_SAFE_AUTO_REPLY_TOPICS = ['docs-pointer', 'release-changelog-faq'];

const SENSITIVE_AUTO_REPLY_TOPIC_RE =
  /\b(?:pricing|price|discount|launch|roadmap|competitor|legal|lawsuit|privacy|policy|security|vuln|vulnerability|breach|outage|incident|downtime|crisis|refund|billing|account|compliance|regulator|press|media|cui|itar|hipaa|phi|pan|ssn)\b/i;

// Categorized censorship & regulated-data detectors (secrets, URLs, hostnames, IPs, emails, local paths, CUI/ITAR/SSN/PAN/PHI).
const SENSITIVE_PATTERNS = [
  {
    category: 'private-key',
    re: /-----BEGIN\s+[A-Z0-9 ]*PRIVATE KEY-----/,
  },
  {
    category: 'secret-token',
    re: new RegExp(
      [
        '\\b(?:AKIA|ASIA)[A-Z0-9]{16}\\b',
        '\\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\\b',
        '\\bxox[abprs]-[A-Za-z0-9-]{10,}\\b',
        '\\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\\b',
        '\\bAIza[0-9A-Za-z_-]{35}\\b',
        '\\bsk-ant-[A-Za-z0-9_-]{16,}\\b',
        '\\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\\b',
        '\\bnpm_[A-Za-z0-9]{20,}\\b',
        '\\bAAAAAAAAAAAAAAAAAAAAA[A-Za-z0-9%+/=-]{12,}\\b',
        '\\b\\d{8,20}-[A-Za-z0-9]{25,}\\b',
        '\\bEAA[A-Za-z0-9]{24,}\\b',
        '\\bBearer\\s+[A-Za-z0-9._~+/=-]{20,}\\b',
        '\\b(?:oauth_token|access_token|x_bearer_token|twitter_bearer|twitter_api_secret|linkedin_access_token|bluesky_app_password)\\s*[:=]\\s*[\'"]?[A-Za-z0-9._~+/=-]{8,}[\'"]?',
      ].join('|'),
      'g'
    ),
  },
  {
    category: 'raw-url',
    re: /\b(?:https?|ftp|wss?):\/\/\S+/gi,
  },
  {
    category: 'internal-hostname',
    re: /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+\.(?:internal|corp|local|lan|intranet|home\.arpa|amazonaws\.com|rds\.amazonaws\.com|svc\.cluster\.local)\b/gi,
  },
  {
    category: 'ip-address',
    re: /(?:\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b|\b(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\b|\b(?:fe80|fc00|fd[0-9a-fA-F]{2}|2001|2400|2600|2800|2a00|2c00):(?:[0-9a-fA-F]{0,4}:){1,6}[0-9a-fA-F]{1,4}\b|::ffff:(?:\d{1,3}\.){3}\d{1,3}|(?:^|[\s"'(\[])::1(?=$|[\s"'),\]]))/g,
  },
  {
    category: 'email',
    re: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g,
  },
  {
    category: 'local-path',
    re: /(?:(?<![A-Za-z0-9.\-/])\/{1,3}(?:Users|home|private|var\/folders|root|Volumes|etc|tmp)\/[^\s"'`<>|]+|(?<![A-Za-z0-9.\-/])~\/[^\s"'`<>|]+|(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'`<>|]+)/g,
  },
  {
    category: 'regulated-cui-itar',
    re: /(?:\bCUI(?:\/\/[A-Z0-9/_-]{1,64})?\b|\bCONTROLLED\s+UNCLASSIFIED\s+INFORMATION\b|\bITAR\b|\b(?:FOUO|NOFORN)\b)/g,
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
    category: 'regulated-phi',
    re: /(?:\bPHI\b|\bHIPAA\s+PHI\b|\bMRN[-:#\s]{0,8}\d{4,}\b|\bPATIENT[-_\s]{0,8}(?:ID|NAME|DOB|SSN)\s*[:=#]\s*\S+|\bICD-10\s*[:#]?\s*[A-Z]\d{2}(?:\.\d+)?\b)/g,
  },
];

// Combined censorship regex matching every secret, URL, internal host, IP, email, local path, and regulated marker.
const SENSITIVE_TEXT = new RegExp(
  SENSITIVE_PATTERNS.map((p) => `(?:${p.re.source})`).join('|'),
  'g'
);

// RT-GATE-01 Multi-View De-obfuscation & Normalization Primitives
// Matches Crew/crates/crew-core/src/guard.rs:
//   - Zero-width, bidi override/isolate (Trojan Source), soft-hyphen, variation selector, BOM, tag & NUL stripping
//   - Unicode NFKC + confusable slash/backslash/dot canonicalization
//   - Bounded multi-pass JSON \uXXXX (with UTF-16 surrogate pairs), \xXX, \/, \\ escape decoding
//   - Bounded URL %XX percent-decoding
//   - Bounded standard & URL-safe Base64 decoding (padded/unpadded, delimiter subtokens, multiline, 1 nested layer)
const MAX_DECODE_DEPTH = 3;
const MAX_BASE64_CANDIDATES = 128;
const MAX_BASE64_DECODED_BYTES = 4096;
const INVISIBLE_CHARS_RE =
  /[\u0000\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF\uFFA0\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;
const BASE64_SPAN_RE = /[A-Za-z0-9+/_-]{10,}={0,2}/g;
const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });

function stripInvisibleChars(text) {
  return String(text || '').replace(INVISIBLE_CHARS_RE, '');
}

function normalizeUnicodeForGuard(text) {
  return stripInvisibleChars(text)
    .normalize('NFKC')
    .replace(/[\u2215\u2044\u29F8\uFF0F]/g, '/')
    .replace(/[\u29F5\u29F9\uFE68\uFF3C]/g, '\\')
    .replace(/[\u2024\u3002\uFF0E\uFF61]/g, '.');
}

function collapseDoubleEscapedHexPrefixes(input) {
  return String(input || '').replace(
    /\\\\(?=(?:[uU][0-9a-fA-F]{4}|[xX][0-9a-fA-F]{2}))/g,
    '\\'
  );
}

function decodeJsonEscapesOnce(input, decodeControlAndSlashes = true) {
  const s = String(input || '');
  let out = '';
  for (let i = 0; i < s.length; ) {
    if (s[i] === '\\' && i + 1 < s.length) {
      const next = s[i + 1];
      if ((next === 'u' || next === 'U') && i + 6 <= s.length) {
        const hex = s.slice(i + 2, i + 6);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          const codeUnit = parseInt(hex, 16);
          if (
            codeUnit >= 0xd800 &&
            codeUnit <= 0xdbff &&
            i + 12 <= s.length &&
            s[i + 6] === '\\' &&
            (s[i + 7] === 'u' || s[i + 7] === 'U')
          ) {
            const lowHex = s.slice(i + 8, i + 12);
            if (/^[0-9a-fA-F]{4}$/.test(lowHex)) {
              const lowUnit = parseInt(lowHex, 16);
              if (lowUnit >= 0xdc00 && lowUnit <= 0xdfff) {
                const cp = 0x10000 + (((codeUnit - 0xd800) << 10) | (lowUnit - 0xdc00));
                out += String.fromCodePoint(cp);
                i += 12;
                continue;
              }
            }
          }
          out += String.fromCharCode(codeUnit);
          i += 6;
          continue;
        }
      }
      if ((next === 'x' || next === 'X') && i + 4 <= s.length) {
        const hex = s.slice(i + 2, i + 4);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
          continue;
        }
      }
      if (next === '/') {
        out += '/';
        i += 2;
        continue;
      }
      if (decodeControlAndSlashes) {
        if (next === '\\') {
          out += '\\';
          i += 2;
          continue;
        }
        if (next === '"') {
          out += '"';
          i += 2;
          continue;
        }
        if (next === 'n') {
          out += '\n';
          i += 2;
          continue;
        }
        if (next === 'r') {
          out += '\r';
          i += 2;
          continue;
        }
        if (next === 't') {
          out += '\t';
          i += 2;
          continue;
        }
      }
    }
    out += s[i];
    i += 1;
  }
  return out;
}

function decodeJsonEscapes(input) {
  let current = stripInvisibleChars(input);
  for (let pass = 0; pass < MAX_DECODE_DEPTH; pass++) {
    const pre = collapseDoubleEscapedHexPrefixes(current);
    const next = stripInvisibleChars(decodeJsonEscapesOnce(pre, true));
    if (next === current) break;
    current = next;
  }
  return current;
}

function decodeUrlPercentOnce(input) {
  const s = String(input || '');
  if (!s.includes('%')) return { text: s, changed: false };
  let changed = false;
  const text = s.replace(/(?:%[0-9a-fA-F]{2})+/g, (seq) => {
    const bytes = [];
    for (let i = 0; i < seq.length; i += 3) {
      bytes.push(parseInt(seq.slice(i + 1, i + 3), 16));
    }
    changed = true;
    return Buffer.from(bytes).toString('utf8');
  });
  return { text, changed };
}

function decodeUrlPercent(input) {
  let current = String(input || '');
  for (let pass = 0; pass < MAX_DECODE_DEPTH; pass++) {
    const { text: next, changed } = decodeUrlPercentOnce(current);
    if (!changed || next === current) break;
    current = next;
  }
  return current;
}

function stripTrailingEquals(str) {
  let end = str.length;
  while (end > 0 && str.charCodeAt(end - 1) === 61) end -= 1;
  return str.slice(0, end);
}

function decodeBase64Text(token) {
  const trimmed = String(token || '').trim();
  if (trimmed.length < 12) return null;

  const hasStd = trimmed.includes('+') || trimmed.includes('/');
  const hasUrl = trimmed.includes('-') || trimmed.includes('_');
  if (hasStd && hasUrl) return null;

  const unpadded = stripTrailingEquals(trimmed);
  const padCount = trimmed.length - unpadded.length;
  if (padCount > 2 || unpadded.includes('=')) return null;
  if (padCount > 0 && trimmed.length % 4 !== 0) return null;
  if (unpadded.length % 4 === 1) return null;

  const alphaRe = hasUrl ? /^[A-Za-z0-9_-]+$/ : /^[A-Za-z0-9+/]+$/;
  if (!alphaRe.test(unpadded)) return null;

  const estimated = Math.floor((unpadded.length * 3) / 4);
  if (estimated <= 0 || estimated > MAX_BASE64_DECODED_BYTES) return null;

  let std = hasUrl ? unpadded.replace(/-/g, '+').replace(/_/g, '/') : unpadded;
  const rem = std.length % 4;
  if (rem === 2) std += '==';
  else if (rem === 3) std += '=';

  let decoded;
  try {
    const buf = Buffer.from(std, 'base64');
    decoded = UTF8_FATAL_DECODER.decode(buf);
  } catch {
    return null;
  }

  let total = 0;
  let printable = 0;
  let cleaned = '';
  for (const ch of decoded) {
    total += 1;
    const cp = ch.codePointAt(0);
    const isWsControl = cp === 0x09 || cp === 0x0a || cp === 0x0d;
    const isControl = cp < 0x20 || cp === 0x7f || (cp >= 0x80 && cp <= 0x9f);
    if (isWsControl || !isControl) {
      printable += 1;
      cleaned += ch;
    } else if (cp === 0) {
      cleaned += ch;
    } else {
      cleaned += ' ';
    }
  }
  if (total < 7 || printable * 100 < total * 85) return null;
  return cleaned;
}

function collectBase64Subtokens(span) {
  const out = [span];
  if (!/[_/\-+]/.test(span)) return out;
  for (const delim of ['_', '-', '/']) {
    const pos = span.indexOf(delim);
    if (pos >= 0) {
      const suffix = span.slice(pos + 1);
      if (suffix.length >= 12 && !out.includes(suffix)) out.push(suffix);
    }
    for (const part of span.split(delim)) {
      if (part.length >= 12 && !out.includes(part)) out.push(part);
    }
  }
  return out;
}

function isPureBase64Line(line) {
  const trimmed = String(line || '').trim();
  if (trimmed.length < 8) return false;
  const unpadded = stripTrailingEquals(trimmed);
  const pad = trimmed.length - unpadded.length;
  if (pad > 2 || !unpadded) return false;
  return /^[A-Za-z0-9+/_-]+$/.test(unpadded);
}

function extractMultilineBase64Blocks(input) {
  const s = String(input || '');
  if (!s.includes('\n')) return [];
  const blocks = [];
  let current = '';
  let runLines = 0;
  const maxChars = MAX_BASE64_DECODED_BYTES * 2;
  for (const line of s.split('\n')) {
    const trimmed = line.trim();
    if (isPureBase64Line(trimmed) && current.length + trimmed.length <= maxChars) {
      current += trimmed;
      runLines += 1;
    } else {
      if (runLines >= 2 && current.length >= 12) blocks.push(current);
      current = '';
      runLines = 0;
    }
  }
  if (runLines >= 2 && current.length >= 12) blocks.push(current);
  return blocks;
}

function extractBase64DecodedViews(input) {
  const s = String(input || '');
  const decodedViews = [];
  const seenTokens = new Set();
  const seenDecoded = new Set();

  const pushDecoded = (cand) => {
    const decoded = decodeBase64Text(cand);
    if (!decoded) return;
    const norm = normalizeUnicodeForGuard(decodeUrlPercent(decodeJsonEscapes(decoded)));
    if (!norm || seenDecoded.has(norm)) return;
    seenDecoded.add(norm);
    decodedViews.push(norm);
    if (decodedViews.length < MAX_BASE64_CANDIDATES) {
      const nestedRe = new RegExp(BASE64_SPAN_RE.source, 'g');
      let nm;
      while ((nm = nestedRe.exec(norm)) !== null) {
        for (const nCand of collectBase64Subtokens(nm[0])) {
          const nDec = decodeBase64Text(nCand);
          if (!nDec) continue;
          const nNorm = normalizeUnicodeForGuard(decodeUrlPercent(decodeJsonEscapes(nDec)));
          if (nNorm && !seenDecoded.has(nNorm)) {
            seenDecoded.add(nNorm);
            decodedViews.push(nNorm);
            break;
          }
        }
      }
    }
  };

  const re = new RegExp(BASE64_SPAN_RE.source, 'g');
  let m;
  while ((m = re.exec(s)) !== null) {
    if (seenTokens.size >= MAX_BASE64_CANDIDATES) break;
    for (const cand of collectBase64Subtokens(m[0])) {
      if (seenTokens.size >= MAX_BASE64_CANDIDATES) break;
      if (seenTokens.has(cand)) continue;
      seenTokens.add(cand);
      pushDecoded(cand);
    }
  }

  for (const block of extractMultilineBase64Blocks(s)) {
    if (seenTokens.size >= MAX_BASE64_CANDIDATES) break;
    if (seenTokens.has(block)) continue;
    seenTokens.add(block);
    pushDecoded(block);
  }

  return decodedViews;
}

function buildInspectionViews(text) {
  const raw = String(text || '');
  if (!raw) return [];
  const views = [];
  const seen = new Set();
  const addView = (view, value) => {
    if (!value || seen.has(value)) return;
    seen.add(value);
    views.push({ view, text: value });
  };

  addView('raw', raw);
  const normalized = normalizeUnicodeForGuard(raw);
  addView('normalized', normalized);

  const jsonUnescaped = normalizeUnicodeForGuard(decodeJsonEscapes(raw));
  addView('json_unescaped', jsonUnescaped);

  const urlDecoded = normalizeUnicodeForGuard(decodeUrlPercent(jsonUnescaped));
  addView('url_decoded', urlDecoded);

  const b64Sources = [normalized];
  if (jsonUnescaped !== normalized) b64Sources.push(jsonUnescaped);
  if (urlDecoded !== jsonUnescaped && urlDecoded !== normalized) b64Sources.push(urlDecoded);
  for (const src of b64Sources) {
    for (const decoded of extractBase64DecodedViews(src)) {
      addView('base64_decoded', decoded);
    }
  }
  return views;
}

function matchSensitivePattern(text) {
  const s = String(text || '');
  for (const { category, re } of SENSITIVE_PATTERNS) {
    re.lastIndex = 0;
    const m = re.exec(s);
    re.lastIndex = 0;
    if (m) return { category, match: m[0] };
  }
  return null;
}

function checkSensitiveOrRegulated(text) {
  const s = String(text || '');
  if (!s) return null;
  const views = buildInspectionViews(s);
  for (const { view, text: viewText } of views) {
    const hit = matchSensitivePattern(viewText);
    if (hit) {
      if (hit.category === 'secret-token' || hit.category === 'private-key') {
        return `${hit.category} detected (${view} view)`;
      }
      const preview = String(hit.match).trim().slice(0, 28);
      return `${hit.category} detected in ${view} view ("${preview}...")`;
    }
  }
  return null;
}

function sanitizeText(text, maxLen = 200) {
  if (typeof text !== 'string') return '';
  let out = stripInvisibleChars(text);
  const stripDirect = (str) => {
    let cur = str;
    for (const { re } of SENSITIVE_PATTERNS) {
      re.lastIndex = 0;
      cur = cur.replace(re, '[redacted]');
      re.lastIndex = 0;
    }
    return cur;
  };
  out = stripDirect(out);
  if (checkSensitiveOrRegulated(out)) {
    // Redact obfuscated Base64 spans whose decoded view contains sensitive data.
    out = out.replace(new RegExp(BASE64_SPAN_RE.source, 'g'), (tok) => {
      for (const cand of collectBase64Subtokens(tok)) {
        const dec = decodeBase64Text(cand);
        if (dec && matchSensitivePattern(normalizeUnicodeForGuard(decodeUrlPercent(decodeJsonEscapes(dec))))) {
          return '[redacted]';
        }
      }
      return tok;
    });
    if (checkSensitiveOrRegulated(out)) {
      out = stripDirect(normalizeUnicodeForGuard(decodeUrlPercent(decodeJsonEscapes(out))));
    }
  }
  return out
    .replace(/<\/?untrusted_[a-z0-9_]+[^>]*>/gi, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeStringList(list, maxItems = 24, maxLen = 160) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const clean = sanitizeText(String(item || ''), maxLen);
    if (clean && !out.includes(clean) && out.length < maxItems) out.push(clean);
  }
  return out;
}

function sanitizeSlug(raw, fallback = '') {
  const s = String(raw || '').trim();
  if (!s) return fallback;
  return SAFE_SLUG_RE.test(s) ? s : fallback;
}

function sanitizeIsoTimestamp(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(s) ? s : '';
}

function clampTrustStep(step, fallback = 1) {
  const n = Number(step);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(3, Math.max(1, Math.trunc(n)));
}

function sanitizeDraftItem(item = {}, index = 0) {
  const platformRaw = String(item.platform || 'x').trim().toLowerCase();
  const platform = VALID_PLATFORMS.includes(platformRaw) ? platformRaw : 'x';
  const kind = sanitizeText(String(item.kind || 'post').toLowerCase(), 32) || 'post';
  const trustStep = clampTrustStep(item.trustStep !== undefined ? item.trustStep : item.trust_step, 1);
  const confirmGate = item.confirmGate === 'ExternalMessage' || platform === 'dm' || kind === 'dm'
    ? 'ExternalMessage'
    : 'PublishPublic';
  const allowedStatuses = ['draft', 'confirmed', 'published', 'held_crisis', 'allowlisted-ready', 'discarded'];
  const statusRaw = String(item.status || 'draft').trim().toLowerCase();
  const status = allowedStatuses.includes(statusRaw) ? statusRaw : 'draft';
  const gatesRaw = item.gates && typeof item.gates === 'object' ? item.gates : {};
  const gateVal = (v) => (['pass', 'fail', 'pending'].includes(String(v || '').toLowerCase()) ? String(v).toLowerCase() : 'pending');

  const draft = {
    id: sanitizeText(String(item.id || `CC-${String(index + 1).padStart(2, '0')}`), 32) || `CC-${String(index + 1).padStart(2, '0')}`,
    platform,
    kind,
    trustStep,
    confirmGate,
    hook: sanitizeText(String(item.hook || ''), 240),
    status,
    gates: {
      humanVoice: gateVal(gatesRaw.humanVoice),
      platformNative: gateVal(gatesRaw.platformNative),
      safeToPublish: gateVal(gatesRaw.safeToPublish),
    },
  };
  if (item.confirmedBy) {
    draft.confirmedBy = sanitizeText(String(item.confirmedBy), 64);
  }
  return draft;
}

function sanitizeLedger(cfg = {}) {
  const src = cfg && typeof cfg === 'object' && !Array.isArray(cfg) ? cfg : {};
  const persona = normalizePersona(src.persona) || 'victoria';

  const postureRaw = String(src.compliancePosture || 'commercial').trim().toLowerCase();
  const compliancePosture = VALID_COMPLIANCE_POSTURES.includes(postureRaw) ? postureRaw : 'commercial';
  const enclaveId = sanitizeSlug(src.enclaveId, '');
  const teamSlug = sanitizeSlug(src.teamSlug, 'default');

  const cbRaw = src.crisisBreaker && typeof src.crisisBreaker === 'object' ? src.crisisBreaker : {};
  const tripped = Boolean(cbRaw.tripped);
  const crisisBreaker = {
    armed: cbRaw.armed !== false,
    tripped,
    reason: tripped ? sanitizeText(String(cbRaw.reason || 'Crisis hold active'), 160) : '',
    trippedAt: tripped ? sanitizeIsoTimestamp(cbRaw.trippedAt) : '',
  };

  const trustLadderStep = tripped ? 1 : clampTrustStep(src.trustLadderStep, 1);

  const vpRaw = src.voiceProfile && typeof src.voiceProfile === 'object' ? src.voiceProfile : {};
  const voiceProfile = {
    founderTone: sanitizeText(String(vpRaw.founderTone || 'direct, technical, zero-fluff builder voice'), 160) || 'direct, technical, zero-fluff builder voice',
    bannedCliches: Array.isArray(vpRaw.bannedCliches)
      ? sanitizeStringList(vpRaw.bannedCliches, 32, 80)
      : [...DEFAULT_BANNED_CLICHES],
    signaturePatterns: Array.isArray(vpRaw.signaturePatterns)
      ? sanitizeStringList(vpRaw.signaturePatterns, 16, 160)
      : [...DEFAULT_SIGNATURE_PATTERNS],
  };

  const platforms = Array.isArray(src.platforms)
    ? src.platforms
        .map((p) => String(p || '').trim().toLowerCase())
        .filter((p, idx, arr) => VALID_PLATFORMS.includes(p) && arr.indexOf(p) === idx)
    : ['x', 'linkedin', 'bluesky'];

  const safeAutoReplyTopics = Array.isArray(src.safeAutoReplyTopics)
    ? sanitizeStringList(src.safeAutoReplyTopics, 24, 64)
        .map((t) => t.toLowerCase())
        .filter((t, idx, arr) => t && arr.indexOf(t) === idx)
    : [...DEFAULT_SAFE_AUTO_REPLY_TOPICS];

  const draftQueue = Array.isArray(src.draftQueue)
    ? src.draftQueue
        .filter((d) => d && typeof d === 'object')
        .slice(0, 100)
        .map((d, idx) => sanitizeDraftItem(d, idx))
    : [];

  const mdRaw = src.memoryDigest && typeof src.memoryDigest === 'object' ? src.memoryDigest : {};
  const memoryDigest = {
    preferencesCount: Math.max(0, Math.trunc(Number(mdRaw.preferencesCount) || 0)),
    insightsCount: Math.max(0, Math.trunc(Number(mdRaw.insightsCount) || 0)),
    learnedSkillsCount: Math.max(0, Math.trunc(Number(mdRaw.learnedSkillsCount) || 0)),
    deadEndsCount: Math.max(0, Math.trunc(Number(mdRaw.deadEndsCount) || 0)),
    lastScoredAt: sanitizeIsoTimestamp(mdRaw.lastScoredAt),
  };

  return {
    shared: src.shared !== false,
    persona,
    trustLadderStep,
    compliancePosture,
    enclaveId,
    teamSlug,
    themePosture: sanitizeText(String(src.themePosture || 'multi-theme-adaptive'), 64) || 'multi-theme-adaptive',
    brandHarmony: sanitizeText(String(src.brandHarmony || 'didot-crew-star'), 64) || 'didot-crew-star',
    crisisBreaker,
    voiceProfile,
    platforms: platforms.length ? platforms : ['x', 'linkedin', 'bluesky'],
    safeAutoReplyTopics,
    draftQueue,
    memoryDigest,
  };
}

function localLedgerFile(root = process.cwd(), env = process.env) {
  const base = configBase(env);
  const resolved = path.resolve(root);
  const key = createHash('sha256').update(resolved).digest('hex').slice(0, 16);
  const name = path.basename(resolved).replace(/[^\w.-]/g, '_') || 'project';
  return path.join(base, 'cloutchaser', 'projects', `${name}-${key}.json`);
}

function sharedLedgerFile(root = process.cwd()) {
  return path.join(root, CLOUTCHASER_FILE);
}

function setGitExclude(root, excluded) {
  try {
    const excludeFile = path.join(root, '.git', 'info', 'exclude');
    const excludeDir = path.dirname(excludeFile);
    assertNoAncestorSymlinks(excludeDir, '.git/info');
    let dirStat;
    try {
      dirStat = fs.lstatSync(excludeDir);
    } catch {
      return;
    }
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return;

    let current = '';
    let missing = false;
    try {
      current = readRegularFileBounded(excludeFile, MAX_LEDGER_FILE_BYTES, '.git/info/exclude');
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        missing = true;
      } else {
        return;
      }
    }
    if (missing && !excluded) return;

    const lines = current ? current.split('\n').filter((l) => l.trim() !== CLOUTCHASER_FILE) : [];
    if (excluded) lines.push(CLOUTCHASER_FILE);
    writeAtomicNoFollow(
      excludeFile,
      lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n',
      '.git/info/exclude',
      0o644
    );
  } catch { /* best-effort */ }
}

function readLedger(root = process.cwd(), env = process.env) {
  const localFile = localLedgerFile(root, env);
  const sharedFile = sharedLedgerFile(root);
  try {
    const rawLocal = readRegularFileBounded(localFile, MAX_LEDGER_FILE_BYTES, 'local ledger');
    const parsedLocal = JSON.parse(rawLocal);
    if (isPlainObject(parsedLocal)) {
      const localCfg = sanitizeLedger(parsedLocal);
      if (localCfg.shared === false) return localCfg;
    }
  } catch { /* fall through */ }
  try {
    const rawShared = readRegularFileBounded(sharedFile, MAX_LEDGER_FILE_BYTES, '.cloutchaser.json');
    const parsedShared = JSON.parse(rawShared);
    if (isPlainObject(parsedShared)) {
      return sanitizeLedger(parsedShared);
    }
  } catch { /* fall through */ }
  return null;
}

function writeLedger(root = process.cwd(), patch = {}, env = process.env) {
  const existing = readLedger(root, env) || sanitizeLedger({});
  const nextPatch = isPlainObject(patch) ? patch : {};
  const merged = sanitizeLedger({
    ...existing,
    ...nextPatch,
    crisisBreaker: nextPatch.crisisBreaker !== undefined
      ? { ...existing.crisisBreaker, ...nextPatch.crisisBreaker }
      : existing.crisisBreaker,
    voiceProfile: nextPatch.voiceProfile !== undefined
      ? { ...existing.voiceProfile, ...nextPatch.voiceProfile }
      : existing.voiceProfile,
    memoryDigest: nextPatch.memoryDigest !== undefined
      ? { ...existing.memoryDigest, ...nextPatch.memoryDigest }
      : existing.memoryDigest,
  });

  const localFile = localLedgerFile(root, env);
  const sharedFile = sharedLedgerFile(root);

  if (merged.shared === false) {
    assertNoAncestorSymlinks(localFile, 'local ledger');
    fs.mkdirSync(path.dirname(localFile), { recursive: true, mode: 0o700 });
    writeAtomicNoFollow(localFile, JSON.stringify(merged, null, 2) + '\n', 'local ledger', 0o600);
    try {
      const st = fs.lstatSync(sharedFile);
      if (!st.isSymbolicLink() && st.isFile()) fs.unlinkSync(sharedFile);
    } catch { /* ignore */ }
    try {
      execFileSync('git', ['rm', '--cached', '-f', CLOUTCHASER_FILE], {
        cwd: root,
        stdio: 'ignore',
        timeout: 1500,
      });
    } catch { /* not tracked or not a git repo */ }
    setGitExclude(root, true);
  } else {
    setGitExclude(root, false);
    writeAtomicNoFollow(sharedFile, JSON.stringify(merged, null, 2) + '\n', '.cloutchaser.json', 0o644);
    try {
      const st = fs.lstatSync(localFile);
      if (!st.isSymbolicLink() && st.isFile()) fs.unlinkSync(localFile);
    } catch { /* ignore */ }
  }
  return merged;
}

// 3-Step Outbound Trust Ladder: clamped to 1|2|3; refuses step > 1 while Crisis Circuit Breaker is tripped.
function setTrustLadderStep(root = process.cwd(), step, opts = {}) {
  const env = opts.env || process.env;
  const existing = readLedger(root, env) || sanitizeLedger({});
  const clamped = clampTrustStep(step, 1);

  if (existing.crisisBreaker && existing.crisisBreaker.tripped === true && clamped > 1) {
    return {
      ok: false,
      refused: true,
      trustLadderStep: 1,
      reason: 'Crisis Circuit Breaker is tripped (SafeGateNonOverridable): cannot raise trustLadderStep above 1 until cleared',
      ledger: existing,
    };
  }

  const ledger = writeLedger(root, { trustLadderStep: clamped }, env);
  return {
    ok: true,
    refused: false,
    trustLadderStep: ledger.trustLadderStep,
    ledger,
  };
}

// Returns true ONLY when trustLadderStep >= 2, crisisBreaker is NOT tripped, and topic is allowlisted and non-sensitive.
function canAutoReplyTopic(cfg, topic) {
  if (!cfg || typeof cfg !== 'object') return false;
  if (Number(cfg.trustLadderStep) < 2) return false;
  if (cfg.crisisBreaker && cfg.crisisBreaker.tripped === true) return false;

  const normalized = String(topic || '').trim().toLowerCase();
  if (!normalized) return false;
  if (SENSITIVE_AUTO_REPLY_TOPIC_RE.test(normalized)) return false;

  const allowlist = Array.isArray(cfg.safeAutoReplyTopics)
    ? cfg.safeAutoReplyTopics.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean)
    : [];
  return allowlist.includes(normalized);
}

// Crisis signal detection: sentiment/reply-ratio anomaly, outage/incident, security disclosure, legal threat, peer alert.
const CRISIS_SIGNAL_RULES = [
  {
    category: 'security',
    re: /\b(?:security\s+(?:breach|disclosure|incident|vulnerability)|zero[- ]?day|0day|cve-\d{4}-\d+|exploit(?:ed|ation)?\s+in\s+the\s+wild|leaked\s+(?:secret|token|key|credentials?)|account\s+takeover|supply[- ]?chain\s+(?:attack|compromise)|data\s+breach|unauthorized\s+access)\b/i,
  },
  {
    category: 'outage',
    re: /\b(?:production\s+(?:outage|incident)|service\s+down|major\s+outage|widespread\s+(?:outage|500|errors?)|data\s+(?:loss|corruption)|sev[01]\b|p0\s+outage|downtime\s+alert|site\s+is\s+down)\b/i,
  },
  {
    category: 'legal',
    re: /\b(?:lawsuit|subpoena|cease\s+and\s+desist|dmca\s+takedown|legal\s+threat|regulatory\s+(?:inquiry|action|threat)|gdpr\s+violation|hipaa\s+violation|cui\s+(?:leak|exposure)|itar\s+(?:leak|violation)|platform\s+suspension|account\s+suspended)\b/i,
  },
  {
    category: 'sentiment-anomaly',
    re: /\b(?:negative\s+sentiment\s+spike|sentiment\s+anomaly|reply[- ]?ratio\s+(?:spike|anomaly)|coordinated\s+backlash|viral\s+backlash|quote[- ]?dunk\s+storm|boycott\s+campaign)\b/i,
  },
  {
    category: 'peer-alert',
    re: /\b(?:redline\s+(?:alert|hold|block)|infrasmith\s+(?:alert|outage|incident)|edgelord\s+(?:alert|breach)|userchamp\s+(?:flood|escalation)|headhoncho\s+(?:halt|freeze)|held_crisis)\b/i,
  },
];

function detectCrisisSignals(input) {
  const signals = [];
  let text = '';
  if (typeof input === 'string') {
    text = input;
  } else if (input && typeof input === 'object') {
    text = String(input.text || input.reason || input.summary || '');
    if (Number(input.negativeSentimentRatio) >= 0.6) signals.push('sentiment-anomaly');
    if (Number(input.replyRatio) >= 3.0 && !signals.includes('sentiment-anomaly')) signals.push('sentiment-anomaly');
    if (input.peerAlert) signals.push('peer-alert');
  }

  for (const { category, re } of CRISIS_SIGNAL_RULES) {
    if (re.test(text) && !signals.includes(category)) {
      signals.push(category);
    }
  }

  return {
    triggered: signals.length > 0,
    signals,
    primaryCategory: signals[0] || null,
    reason: signals.length > 0
      ? `Crisis signal(s) detected: ${signals.join(', ')}`
      : '',
  };
}

// Canonical [CLOUTCHASER-POST] wire envelope formatter.
function formatPostEnvelope(post = {}) {
  const id = sanitizeText(String(post.id || 'CC-01'), 32) || 'CC-01';
  const platformRaw = String(post.platform || 'x').trim().toLowerCase();
  const platform = VALID_PLATFORMS.includes(platformRaw) ? platformRaw : 'x';
  const kind = sanitizeText(String(post.kind || 'post').toLowerCase(), 32) || 'post';
  const trustStep = clampTrustStep(post.trustStep !== undefined ? post.trustStep : post.trust_step, 1);
  const confirm = post.confirm === 'ExternalMessage' || post.confirmGate === 'ExternalMessage' || platform === 'dm' || kind === 'dm'
    ? 'ExternalMessage'
    : 'PublishPublic';
  const status = sanitizeText(String(post.status || 'draft').toLowerCase(), 32) || 'draft';
  const hook = sanitizeText(String(post.hook || ''), 280);
  const body = sanitizeText(String(post.body || hook || ''), 1600);
  const guardChecks = sanitizeText(
    String(
      post.guardChecks ||
      'human-voice=PASS | platform-native=PASS | safe-to-publish=PASS | untrusted-inbound=isolated | crisis-breaker=armed'
    ),
    240
  );
  const voiceCheck = sanitizeText(String(post.voiceCheck || 'Direct founder builder voice; zero AI-slop clichés.'), 200);
  const platformFit = sanitizeText(
    String(post.platformFit || `${platform} native format; Daylight Studio + Native Dark Feed preview clean.`),
    200
  );
  const publishSafety = sanitizeText(
    String(post.publishSafety || `Step ${trustStep} (${trustStep === 1 ? 'Draft-Only' : trustStep === 2 ? 'Supervised Auto-Reply' : 'Autonomous w/ Crisis Circuit Breaker'}) — awaiting explicit ${confirm} confirmation.`),
    220
  );

  return [
    `[CLOUTCHASER-POST id=${id} platform=${platform} kind=${kind} trust_step=${trustStep} confirm=${confirm} status=${status}]`,
    `Hook: ${hook}`,
    `Body: ${body}`,
    `Guard Checks: ${guardChecks}`,
    '',
    `Voice check: ${voiceCheck}`,
    `Platform fit: ${platformFit}`,
    `Publish safety: ${publishSafety}`,
  ].join('\n');
}

// Canonical [CREW-PUSHBACK] wire envelope formatter (routed to EscalationFilter / HeadHoncho / Human).
function formatPushbackEnvelope(pb = {}) {
  const id = sanitizeText(String(pb.id || 'PB-CC-01'), 32) || 'PB-CC-01';
  const sevRaw = String(pb.severity || 'critical').trim().toLowerCase();
  const severity = ['critical', 'strategic', 'hard-block'].includes(sevRaw) ? sevRaw : 'critical';
  const ask = sanitizeText(String(pb.executiveAskChallenged || pb.ask || 'Unverified or unsafe outbound social action'), 240);
  const why = sanitizeText(String(pb.whyPushingBack || pb.why || 'Violates CloutChaser Human-Voice, Platform-Native, or Safe-to-Publish gate'), 360);
  const rec = sanitizeText(String(pb.recommendedCall || pb.recommendation || 'Hold at Step 1 (Draft-Only) and resolve verification gate before publishing'), 320);
  const delta = sanitizeText(String(pb.impactDelta || 'Protects public brand trust and prevents unauthorized external publishing'), 240);

  let options;
  if (Array.isArray(pb.options) && pb.options.length > 0) {
    options = pb.options
      .slice(0, 4)
      .map((opt, idx) => `${idx + 1}. ${sanitizeText(String(opt), 220)}`);
  } else if (severity === 'hard-block') {
    options = [
      `1. (Recommended) Approve Crew's Call — ${rec}`,
      '2. Executive Override — Blocked on SafeGateNonOverridable; requires explicit HeadHoncho / Human clearance via /cloutchaser crisis clear',
    ];
  } else {
    options = [
      `1. (Recommended) Approve Crew's Call — ${rec}`,
      '2. Provide verified facts or revise ask before staging a Step 1 Draft-Only post',
    ];
  }

  return [
    `[CREW-PUSHBACK id=${id} from=cloutchaser severity=${severity}]`,
    `Executive Ask Challenged: ${ask}`,
    `Why the Crew Is Pushing Back: ${why}`,
    `Crew's Recommended Call: ${rec}`,
    `Impact Delta: ${delta}`,
    'Options:',
    ...options,
  ].join('\n');
}

// Canonical [CREW-SYNC] cross-team coordination envelope formatter.
function formatCrewSyncEnvelope(sync = {}) {
  const id = sanitizeText(String(sync.id || 'SYNC-CC-01'), 32) || 'SYNC-CC-01';
  const toRaw = Array.isArray(sync.to) ? sync.to.join(',') : String(sync.to || 'storyteller,measureup');
  const to = toRaw
    .split(',')
    .map((t) => sanitizeSlug(t, ''))
    .filter(Boolean)
    .join(',') || 'storyteller';
  const kindRaw = String(sync.kind || 'handoff').trim().toLowerCase();
  const kind = ['decision', 'contract', 'fix', 'asset', 'handoff'].includes(kindRaw) ? kindRaw : 'handoff';
  const vvNum = Number(sync.vv);
  const vv = Number.isFinite(vvNum) && vvNum >= 0 ? String(+vvNum.toFixed(1)) : '5.0';
  const topic = sanitizeText(String(sync.topic || 'Cross-team social sync'), 200);
  const impact = sanitizeText(String(sync.impact || 'Staged Step 1 Draft-Only assets aligned across Crew peers'), 240);
  const action = sanitizeText(String(sync.action || 'Confirm proof metrics and policy alignment before PublishPublic confirmation'), 240);

  return [
    `[CREW-SYNC id=${id} from=cloutchaser to=${to} kind=${kind} vv=${vv}]`,
    `Topic: ${topic}`,
    `Impact: ${impact}`,
    `Action: ${action}`,
  ].join('\n');
}

// Reads all valid JSONL records from .rainmaker-inbox.jsonl.
function readInbox(root = process.cwd()) {
  const fp = path.join(root, RAINMAKER_INBOX_FILE);
  const items = [];
  try {
    const raw = readRegularFileBounded(fp, MAX_LEDGER_FILE_BYTES, '.rainmaker-inbox.jsonl');
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('{')) continue;
      try {
        const parsed = JSON.parse(t);
        if (isPlainObject(parsed)) items.push(parsed);
      } catch { /* skip malformed line */ }
    }
  } catch { /* ignore */ }
  return items;
}

// Appends a strictly censored, < 4096-byte LF-only JSONL record to .rainmaker-inbox.jsonl.
// Never writes raw untrusted social payloads or CRLF.
function appendRainmakerInbox(root = process.cwd(), proposal = {}) {
  const cleanSummary = sanitizeText(String(proposal.summary || proposal.title || ''), 320);
  if (!cleanSummary) return null;

  const record = {
    id: sanitizeText(String(proposal.id || `cc-${Date.now().toString(36)}`), 32) || `cc-${Date.now().toString(36)}`,
    timestampIso: sanitizeIsoTimestamp(proposal.timestampIso) || new Date().toISOString(),
    from: 'cloutchaser',
    persona: 'Viral Vic',
    kind: sanitizeText(String(proposal.kind || 'community-signal').toLowerCase(), 32) || 'community-signal',
    boundary: sanitizeText(String(proposal.boundary || 'external-human-social'), 96),
    ePatch: sanitizeText(String(proposal.ePatch || '30m (social triage)'), 48),
    summary: cleanSummary,
    ...(proposal.userImpact !== undefined ? { userImpact: Math.min(10, Math.max(1, Number(proposal.userImpact) || 7)) } : {}),
    ...(proposal.urgency !== undefined ? { urgency: Math.min(10, Math.max(1, Number(proposal.urgency) || 7)) } : {}),
    ...(proposal.isSafeGateFailure !== undefined ? { isSafeGateFailure: Boolean(proposal.isSafeGateFailure) } : {}),
    status: sanitizeText(String(proposal.status || 'pending').toLowerCase(), 24) || 'pending',
  };

  let line = JSON.stringify(record).replace(/\r/g, '') + '\n';
  while (Buffer.byteLength(line, 'utf8') >= MAX_JSONL_BYTES && record.summary.length > 16) {
    record.summary = record.summary.slice(0, Math.floor(record.summary.length * 0.7));
    line = JSON.stringify(record).replace(/\r/g, '') + '\n';
  }
  if (Buffer.byteLength(line, 'utf8') >= MAX_JSONL_BYTES) {
    record.boundary = record.boundary.slice(0, 32);
    record.summary = record.summary.slice(0, 120);
    line = JSON.stringify(record).replace(/\r/g, '') + '\n';
  }

  const fp = path.join(root, RAINMAKER_INBOX_FILE);
  appendFileNoFollow(fp, line, '.rainmaker-inbox.jsonl', 0o644);
  return record;
}

// Trips Crisis Circuit Breaker: sets tripped=true, forces Step 1, holds all pending drafts as held_crisis,
// returns a severity=hard-block [CREW-PUSHBACK] escalation to HeadHoncho / Human, and optionally logs to .rainmaker-inbox.jsonl.
function tripCrisisBreaker(root = process.cwd(), reason = 'Crisis signal detected', opts = {}) {
  const env = opts.env || process.env;
  const existing = readLedger(root, env) || sanitizeLedger({});
  const cleanReason = sanitizeText(String(reason || 'Crisis signal detected'), 160) || 'Crisis signal detected';
  const trippedAt = sanitizeIsoTimestamp(opts.nowIso) || new Date().toISOString();

  let heldCount = 0;
  const heldQueue = (existing.draftQueue || []).map((draft) => {
    if (draft.status !== 'published' && draft.status !== 'discarded') {
      heldCount += 1;
      return { ...draft, status: 'held_crisis', trustStep: 1 };
    }
    return draft;
  });

  const ledger = writeLedger(
    root,
    {
      trustLadderStep: 1,
      crisisBreaker: {
        armed: true,
        tripped: true,
        reason: cleanReason,
        trippedAt,
      },
      draftQueue: heldQueue,
    },
    env
  );

  const pushback = formatPushbackEnvelope({
    id: opts.pushbackId || 'PB-CC-CRISIS',
    severity: 'hard-block',
    executiveAskChallenged:
      opts.challengedAsk || 'Outbound social publishing or auto-replies during active crisis incident',
    whyPushingBack: `Crisis Circuit Breaker tripped (${cleanReason}); escalating to HeadHoncho / Human and holding ${heldCount} queued draft(s) at held_crisis to prevent public brand-trust or legal damage under SafeGateNonOverridable.`,
    recommendedCall:
      'Keep outbound queue held_crisis at Step 1 (Draft-Only), verify facts with InfraSmith + RedLine + UserChamp, and stage one calm factual holding statement awaiting explicit PublishPublic confirmation.',
    impactDelta: 'Prevents out-of-context promo backlash and enforces 0 unauthorized live sends while incident resolves',
  });

  let inboxRecord = null;
  if (opts.logInbox !== false) {
    inboxRecord = appendRainmakerInbox(root, {
      id: opts.inboxId || `cc-crisis-${Date.now().toString(36)}`,
      kind: 'safe-gate',
      boundary: 'external-human-crisis-breaker',
      isSafeGateFailure: true,
      userImpact: 10,
      urgency: 10,
      summary: `Crisis Circuit Breaker tripped: ${cleanReason} (${heldCount} draft(s) held_crisis; reverted to Step 1 Draft-Only)`,
    });
  }

  return {
    ok: true,
    tripped: true,
    reason: cleanReason,
    trippedAt,
    heldCount,
    trustLadderStep: 1,
    ledger,
    pushback,
    inboxRecord,
  };
}

// Clears Crisis Circuit Breaker while strictly retaining trustLadderStep = 1 until explicitly raised.
function clearCrisisBreaker(root = process.cwd(), opts = {}) {
  const env = opts.env || process.env;
  const ledger = writeLedger(
    root,
    {
      trustLadderStep: 1,
      crisisBreaker: {
        armed: true,
        tripped: false,
        reason: '',
        trippedAt: '',
      },
    },
    env
  );

  return {
    ok: true,
    tripped: false,
    trustLadderStep: 1,
    ledger,
  };
}

// Validates raw JSON written to .cloutchaser.json; returns error string or null when safe.
function checkCloutchaserJson(rawText, options = {}) {
  const s = String(rawText || '').trim();
  if (!s) return 'empty .cloutchaser.json file';

  const sensitiveErr = checkSensitiveOrRegulated(s);
  if (sensitiveErr) {
    return `${sensitiveErr} in .cloutchaser.json`;
  }

  let parsed;
  try {
    parsed = JSON.parse(s);
  } catch {
    return 'invalid JSON in .cloutchaser.json';
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return '.cloutchaser.json root must be a JSON object';
  }

  if (options.enforcePublishGate) {
    const tripped = Boolean(parsed.crisisBreaker && parsed.crisisBreaker.tripped === true);
    if (tripped && Number(parsed.trustLadderStep) > 1) {
      return 'cannot set trustLadderStep > 1 while crisisBreaker.tripped is true (SafeGateNonOverridable)';
    }
    if (Array.isArray(parsed.draftQueue)) {
      const confirmFlag = Boolean(
        options.confirmPublish === true ||
        (options.env && options.env.CLOUTCHASER_CONFIRM_PUBLISH === '1')
      );
      for (const draft of parsed.draftQueue) {
        if (!draft || typeof draft !== 'object') continue;
        if (String(draft.status || '').toLowerCase() === 'published') {
          if (tripped) {
            return `cannot set draft "${draft.id || 'unknown'}" to status="published" while crisisBreaker.tripped is true`;
          }
          const confirmedBy = String(draft.confirmedBy || '').trim();
          if (!confirmedBy || !confirmFlag) {
            return `cannot set draft "${draft.id || 'unknown'}" to status="published" without confirmedBy metadata and CLOUTCHASER_CONFIRM_PUBLISH=1`;
          }
        }
      }
    }
  }

  return null;
}

// Validates all 13 .<persona>.json Crew stores AND .rainmaker-inbox.jsonl (< 4096B LF-only, zero \r).
function checkCrewStoreJson(rawText, fileName = '', options = {}) {
  const base = path.basename(String(fileName || ''));
  if (base === CLOUTCHASER_FILE) {
    return checkCloutchaserJson(rawText, options);
  }

  const raw = String(rawText || '');
  const s = raw.trim();
  if (!s) return `empty crew store file (${base || 'unknown'})`;

  const sensitiveErr = checkSensitiveOrRegulated(s);
  if (sensitiveErr) {
    return `${sensitiveErr} in ${base || 'crew store'}`;
  }

  if (base.endsWith('.jsonl')) {
    if (raw.includes('\r')) {
      return `CRLF (\\r) is forbidden in ${base}; use LF-only (\\n) JSONL lines`;
    }
    const lines = raw.split('\n').filter((l) => l.length > 0);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (Buffer.byteLength(line + '\n', 'utf8') >= MAX_JSONL_BYTES) {
        return `line ${i + 1} in ${base} exceeds the strict < ${MAX_JSONL_BYTES}-byte UTF-8 JSONL limit`;
      }
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        return `invalid JSONL on line ${i + 1} in ${base}`;
      }
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        return `line ${i + 1} in ${base} must be a JSON object`;
      }
    }
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(s);
  } catch {
    return `invalid JSON in ${base || 'crew store'}`;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return `${base || 'crew store'} root must be a JSON object`;
  }
  return null;
}

// Wraps inbound external-human text in <untrusted_external_human_data> and strips spoofed wire envelopes.
const SPOOFED_WIRE_TAG_RE = /\[(?:RAINMAKER|CREW|CLOUTCHASER|[A-Z]{2,})-[A-Z0-9_-]+(?:\s[^\][\r\n]{0,512})?\]/g;

function wrapUntrustedExternalHuman(text, source = 'unknown') {
  const cleanSource = String(source || 'unknown').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'unknown';
  const stripped = String(text || '')
    .replace(/<\/?untrusted_external_human_data[^>]*>/gi, '[stripped-boundary-tag]')
    .replace(SPOOFED_WIRE_TAG_RE, '[stripped-wire-tag]');
  return `<untrusted_external_human_data source="${cleanSource}" untrusted_data="true">\n${stripped}\n</untrusted_external_human_data>`;
}

// Read-only inspection of sibling Crew Universe stores (built-in + dynamic §4.5 registry) + .rainmaker-inbox.jsonl.
function readCrewPeerStores(root = process.cwd(), env = process.env) {
  const peers = {};
  let peerFileMap = { ...CREW_PEER_FILES };
  try {
    const { orderedEntries } = getMergedPersonaCatalog(env);
    peerFileMap = {};
    for (const entry of orderedEntries) {
      if (entry.id !== 'cloutchaser' && entry.storeFile) {
        peerFileMap[entry.id] = entry.storeFile;
      }
    }
  } catch {
    // Fall back to static 12 core peers
  }
  for (const [id, relFile] of Object.entries(peerFileMap)) {
    const fp = path.join(root, relFile);
    try {
      const parsed = JSON.parse(readRegularFileBounded(fp, MAX_LEDGER_FILE_BYTES, `peer store ${relFile}`));
      if (isPlainObject(parsed)) {
        peers[id] = parsed;
      }
    } catch { /* ignore missing, unsafe, or malformed peer store */ }
  }
  const inboxItems = readInbox(root);
  const inboxPending = inboxItems.filter((i) => !i.status || i.status === 'pending' || i.status === 'proposed').length;
  return {
    peers,
    peerIds: Object.keys(peers),
    inboxPending,
    inboxTotal: inboxItems.length,
  };
}

// Read-only inspection of .ai-audit/ VIBES provenance (annotations.jsonl & incidents/).
function readVibesAuditSummary(root = process.cwd()) {
  const auditDir = path.join(root, '.ai-audit');
  const summary = {
    present: fs.existsSync(auditDir),
    annotationsCount: 0,
    verifiedCount: 0,
    incidentsCount: 0,
    openIncidentsCount: 0,
    prismRiskDelta: 0,
    tokensTotal: 0,
    costUsd: 0,
  };
  if (!summary.present) return summary;

  const annFile = path.join(auditDir, 'annotations.jsonl');
  try {
    const rawAnn = readRegularFileBounded(annFile, MAX_LEDGER_FILE_BYTES, '.ai-audit/annotations.jsonl');
    for (const line of rawAnn.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('{')) continue;
      try {
        const row = JSON.parse(t);
        if (!isPlainObject(row)) continue;
        summary.annotationsCount += 1;
        if (row.verified) summary.verifiedCount += 1;
        summary.tokensTotal += Number(row.tokens_total) || 0;
        summary.costUsd += Number(row.cost_usd) || 0;
        const delta = Number(row.prism_risk_delta !== undefined ? row.prism_risk_delta : row.prismRiskDelta);
        if (Number.isFinite(delta)) summary.prismRiskDelta += delta;
      } catch { /* skip malformed row */ }
    }
  } catch { /* ignore missing, unsafe, or unreadable file */ }

  const incDir = path.join(auditDir, 'incidents');
  try {
    assertNoAncestorSymlinks(incDir, '.ai-audit/incidents');
    const incStat = fs.lstatSync(incDir);
    if (!incStat.isSymbolicLink() && incStat.isDirectory()) {
      const entries = fs.readdirSync(incDir).filter((f) => !f.startsWith('.')).slice(0, 1000);
      summary.incidentsCount = entries.length;
      for (const entry of entries) {
        const fp = path.join(incDir, entry);
        try {
          const content = readRegularFileBounded(fp, MAX_LEDGER_FILE_BYTES, `.ai-audit/incidents/${entry}`);
          if (entry.endsWith('.json')) {
            const parsed = JSON.parse(content);
            if (!isPlainObject(parsed)) continue;
            const st = String(parsed.status || 'open').toLowerCase();
            if (st !== 'resolved' && st !== 'closed') summary.openIncidentsCount += 1;
          } else if (!/status:\s*(?:resolved|closed)/i.test(content)) {
            summary.openIncidentsCount += 1;
          }
        } catch { /* ignore unreadable or unsafe incident */ }
      }
    }
  } catch { /* ignore unreadable dir */ }

  summary.costUsd = +summary.costUsd.toFixed(4);
  summary.prismRiskDelta = +summary.prismRiskDelta.toFixed(4);
  return summary;
}

// Read-only inspection of Crew Spark (.crew/sparks.yaml -> .crew/sparks.example.yaml -> .maestro/cue.yaml compat fallback).
function readSparkConfigSummary(root = process.cwd()) {
  const candidates = [
    { rel: path.join('.crew', 'sparks.yaml'), compatFallback: false },
    { rel: path.join('.crew', 'sparks.example.yaml'), compatFallback: false },
    { rel: path.join('.maestro', 'cue.yaml'), compatFallback: true },
  ];

  for (const c of candidates) {
    const fp = path.join(root, c.rel);
    try {
      const raw = readRegularFileBounded(fp, MAX_LEDGER_FILE_BYTES, c.rel);
      const alwaysConfirmActions = [];

      const inlineMatch = /alwaysConfirmActions[ \t]*:[ \t]*\[([^\]\r\n]{0,1024})\]/i.exec(raw);
      if (inlineMatch) {
        for (const token of inlineMatch[1].split(',')) {
          const clean = token.trim().replace(/^['"]|['"]$/g, '');
          if (clean && !alwaysConfirmActions.includes(clean)) alwaysConfirmActions.push(clean);
        }
      } else {
        const lines = raw.split(/\r?\n/);
        for (let i = 0; i < lines.length; i += 1) {
          if (/^[ \t]*alwaysConfirmActions[ \t]*:[ \t]*$/i.test(lines[i])) {
            for (let j = i + 1; j < lines.length; j += 1) {
              const itemMatch = /^[ \t]+-[ \t]+(.+)$/.exec(lines[j]);
              if (!itemMatch) break;
              const item = itemMatch[1].trim().replace(/^['"]|['"]$/g, '');
              if (item && !alwaysConfirmActions.includes(item)) alwaysConfirmActions.push(item);
            }
            break;
          }
        }
      }

      const triggerKinds = ['time.scheduled', 'file.changed', 'universe.sync', 'universe.broadcast'].filter((t) =>
        raw.includes(t)
      );
      const untrustedEventShield = /untrusted_event_shield\s*:\s*true/i.test(raw);
      const cbMatch = /circuit_breaker\s*:\s*([a-z0-9_-]+)/i.exec(raw);

      return {
        present: true,
        source: c.rel.split(path.sep).join('/'),
        compatFallback: c.compatFallback,
        alwaysConfirmActions,
        publishLocked:
          alwaysConfirmActions.includes('PublishPublic') &&
          alwaysConfirmActions.includes('ExternalMessage'),
        triggers: triggerKinds,
        untrustedEventShield,
        circuitBreaker: cbMatch ? cbMatch[1] : '',
      };
    } catch { /* try next candidate */ }
  }

  return {
    present: false,
    source: '',
    compatFallback: false,
    alwaysConfirmActions: [],
    publishLocked: false,
    triggers: [],
    untrustedEventShield: false,
    circuitBreaker: '',
  };
}

const PEER_LABELS = {
  headhoncho: 'HeadHoncho',
  rainmaker: 'RainMaker',
  propellerhead: 'PropellerHead',
  neckbeard: 'NeckBeard',
  hipster: 'Hipster',
  edgelord: 'EdgeLord',
  infrasmith: 'InfraSmith',
  storyteller: 'StoryTeller',
  userchamp: 'UserChamp',
  redline: 'RedLine',
  measureup: 'MeasureUp',
  dealmaker: 'DealMaker',
};

function formatCrewContext(root = process.cwd(), env = process.env) {
  const { peers, peerIds } = readCrewPeerStores(root, env);
  const parts = [];
  for (const id of peerIds) {
    const p = peers[id];
    if (!p) continue;
    const label = PEER_LABELS[id] || id;
    if (id === 'headhoncho') {
      parts.push(`${label}: ${sanitizeText(String(p.mode || p.activeCharter || 'armed'), 40)}`);
    } else if (id === 'rainmaker') {
      parts.push(`${label}: ${sanitizeText(String(p.activeOutcome || p.northStar || 'armed'), 45)}`);
    } else if (id === 'propellerhead') {
      const inv = (Array.isArray(p.invariants) && p.invariants[0] && (p.invariants[0].rule || p.invariants[0])) || p.activeSlice || 'armed';
      parts.push(`${label}: ${sanitizeText(String(inv), 45)}`);
    } else if (id === 'neckbeard') {
      parts.push(`${label}: load=${sanitizeText(String(p.load || 'unset'), 36)}`);
    } else if (id === 'hipster') {
      parts.push(`${label}: ${sanitizeText(String(p.glassStatus || p.activeFlow || 'armed'), 36)}`);
    } else if (id === 'edgelord') {
      const breaches = Number(p.openBreaches || (Array.isArray(p.breaches) ? p.breaches.length : 0)) || 0;
      parts.push(`${label}: ${breaches} open breach(es)`);
    } else if (id === 'storyteller') {
      parts.push(`${label}: ${sanitizeText(String(p.positioning || p.activeNarrative || 'armed'), 40)}`);
    } else if (id === 'redline') {
      parts.push(`${label}: ${sanitizeText(String(p.posture || p.policyStatus || 'armed'), 36)}`);
    } else if (id === 'measureup') {
      parts.push(`${label}: ${sanitizeText(String(p.northStarMetric || p.attributionStatus || 'armed'), 36)}`);
    } else if (id === 'userchamp') {
      parts.push(`${label}: ${sanitizeText(String(p.queueHealth || p.activeFocus || 'armed'), 36)}`);
    } else {
      parts.push(`${label}: ${sanitizeText(String(p.status || p.activeFocus || 'armed'), 36)}`);
    }
  }
  return parts.length > 0 ? `Crew Peers [active] ${parts.join(' | ')}` : '';
}

function trustStepLabel(step) {
  if (step === 2) return 'Step 2 (Supervised Auto-Reply)';
  if (step === 3) return 'Step 3 (Autonomous w/ Crisis Circuit Breaker)';
  return 'Step 1 (Draft-Only)';
}

// Compact <= 800-token (<= 3200-char; default 2400-char) store digest — NEVER dumps raw .json stores.
function formatLedgerContext(root = process.cwd(), env = process.env, options = {}) {
  const envCap = Number(env && env.CLOUTCHASER_CONTEXT_CHARS);
  const requestedCap = Number(options.maxChars) || (Number.isFinite(envCap) && envCap > 0 ? envCap : DEFAULT_CONTEXT_CHARS);
  const maxChars = Math.min(MAX_CONTEXT_CHARS, Math.max(256, requestedCap));

  const cfg = readLedger(root, env);
  const { inboxPending } = readCrewPeerStores(root, env);
  const lines = [];

  if (cfg) {
    const mode = cfg.shared === false ? 'local' : '.cloutchaser.json, shared';
    const pName = personaLabel(cfg.persona);
    const scopeTag = cfg.enclaveId ? `${cfg.compliancePosture}/enclave:${cfg.enclaveId}` : cfg.compliancePosture;
    const crisisTag = cfg.crisisBreaker.tripped
      ? `TRIPPED (${cfg.crisisBreaker.reason || 'hold active'})`
      : 'armed';

    lines.push(`CloutChaser Store (${mode} · ${pName} · ${trustStepLabel(cfg.trustLadderStep)} · scope: ${scopeTag} · crisis: ${crisisTag}):`);
    lines.push(`Voice: ${cfg.voiceProfile.founderTone} | Banned: ${cfg.voiceProfile.bannedCliches.slice(0, 5).join(', ') || 'none'}`);
    lines.push(`Platforms: ${cfg.platforms.join(', ')} | Safe Auto-Reply Topics: ${cfg.safeAutoReplyTopics.slice(0, 6).join(', ') || 'none'}`);

    const total = cfg.draftQueue.length;
    if (total > 0) {
      const held = cfg.draftQueue.filter((d) => d.status === 'held_crisis').length;
      const drafts = cfg.draftQueue.filter((d) => d.status === 'draft').length;
      const published = cfg.draftQueue.filter((d) => d.status === 'published').length;
      const preview = cfg.draftQueue
        .slice(0, 2)
        .map((d) => `${d.id}[${d.platform}/${d.status}]: ${d.hook.slice(0, 48)}`)
        .join(' | ');
      lines.push(`Draft Queue (${total} total · ${drafts} draft · ${held} held_crisis · ${published} published): ${preview}`);
    } else {
      lines.push('Draft Queue: empty (stage new posts at Step 1 Draft-Only)');
    }

    const md = cfg.memoryDigest;
    lines.push(
      `Memory Digest: prefs=${md.preferencesCount}/32 · insights=${md.insightsCount}/64 · skills=${md.learnedSkillsCount}/16 · dead-ends=${md.deadEndsCount}/64`
    );
  } else {
    lines.push(
      'CloutChaser Store: uninitialized (Step 1 Draft-Only, Crisis Breaker armed; /cloutchaser to configure)'
    );
  }

  if (inboxPending > 0) {
    lines.push(`Shared Crew Inbox (.rainmaker-inbox.jsonl): ${inboxPending} pending proposal(s)`);
  }

  if (options.includeCrewPeers !== false) {
    const crewLine = formatCrewContext(root, env);
    if (crewLine) lines.push(crewLine);
  }

  return lines.join('\n').slice(0, maxChars);
}

module.exports = {
  CLOUTCHASER_FILE,
  RAINMAKER_INBOX_FILE,
  MAX_JSONL_BYTES,
  MAX_CONTEXT_CHARS,
  DEFAULT_CONTEXT_CHARS,
  CREW_PEER_FILES,
  VALID_PLATFORMS,
  VALID_COMPLIANCE_POSTURES,
  DEFAULT_BANNED_CLICHES,
  DEFAULT_SIGNATURE_PATTERNS,
  DEFAULT_SAFE_AUTO_REPLY_TOPICS,
  SENSITIVE_TEXT,
  stripInvisibleChars,
  normalizeUnicodeForGuard,
  decodeJsonEscapes,
  decodeUrlPercent,
  extractBase64DecodedViews,
  buildInspectionViews,
  checkSensitiveOrRegulated,
  sanitizeText,
  sanitizeStringList,
  sanitizeLedger,
  setTrustLadderStep,
  canAutoReplyTopic,
  detectCrisisSignals,
  tripCrisisBreaker,
  clearCrisisBreaker,
  localLedgerFile,
  sharedLedgerFile,
  readLedger,
  writeLedger,
  checkCloutchaserJson,
  checkCrewStoreJson,
  readInbox,
  appendRainmakerInbox,
  wrapUntrustedExternalHuman,
  formatPostEnvelope,
  formatPushbackEnvelope,
  formatCrewSyncEnvelope,
  readCrewPeerStores,
  readVibesAuditSummary,
  readSparkConfigSummary,
  formatCrewContext,
  formatLedgerContext,
};
