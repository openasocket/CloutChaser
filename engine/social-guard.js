#!/usr/bin/env node
'use strict';
/**
 * Unified deterministic social guard engine & bounded CLI for CloutChaser (Viral Vic).
 *
 * Capabilities:
 *   - Untrusted external-human boundary wrapping, ANSI/bidi/zero-width smuggling
 *     neutralization, and nested fence-escape defense (`triageUntrustedSocialData`).
 *   - Prompt-injection, tool/URL/command hijack, wire-tag spoofing, and anti-memory-
 *     poisoning classification reusing `hooks/guard.js` (`findMemoryPoisoning`,
 *     `findUnsafePublish`, `findSecret`) and `hooks/ledger.js` (`buildInspectionViews`,
 *     `sanitizeText`, `formatPushbackEnvelope`, `checkCrewStoreJson`).
 *   - Single-item brand-crisis classification (`security-disclosure`, `outage-spike`,
 *     `legal-regulatory`, `harassment-brigade`) and deterministic batch crisis velocity
 *     scoring (`scoreCrisisPulseBatch`) recommending `tripCrisisBreaker: true` /
 *     `held_crisis` + Step 1 Draft-Only + `hard-block` `[CREW-PUSHBACK]`.
 *   - Read-only sanitized `.rainmaker-inbox.jsonl` record builder (`buildSanitizedRainmakerInboxRecord`)
 *     stripping secrets, raw URLs, emails, `@handles`, IPs, local paths, and `\r`,
 *     strictly verifying `< 4096` UTF-8 bytes LF-only single-line JSONL without mutating disk.
 *   - Unified bounded CLI (`lint`, `split`, `card`, `og`, `cadence`, `triage`,
 *     `crisis-score`, `inbox-draft`, `check`) capping every stdout JSON payload to
 *     `<= 8 KiB` (`8192` UTF-8 bytes) via `boundJsonOutput`, with safe atomic `--out`
 *     report writing via `lib/fs-safe.js` `writeAtomicNoFollow`.
 *
 * Zero external dependencies (Node >= 18). Strictly read-only unless explicit `--out`
 * is provided for a report inside the workspace. Never mutates `.cloutchaser.json`,
 * `.crew.json`, `.ai-audit/`, `.rainmaker-inbox.jsonl`, or sibling Crew stores.
 */

const fs = require('fs');
const path = require('path');
const {
  isPlainObject,
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  readRegularFileBounded,
  writeAtomicNoFollow,
} = require('../lib/fs-safe');
const {
  MAX_QUERY_OUTPUT_BYTES,
  loadPlatformSpecs,
  getPlatformSpec,
  loadInjectionFixtures,
  listAvailableSpecs,
  boundJsonOutput,
} = require('./spec-loader');
const {
  MAX_TOON_OUTPUT_BYTES,
  encodeToon,
  capToonPayload,
  estimateToonSavings,
  parseOutputFormatFlag,
} = require('./toon-format');
const core = require('./social-guard-core');
const {
  findSecret,
  findUnsafePublish,
  findMemoryPoisoning,
  getSiblingStoreSet,
} = require('../hooks/guard');
const {
  CLOUTCHASER_FILE,
  RAINMAKER_INBOX_FILE,
  MAX_JSONL_BYTES,
  buildInspectionViews,
  checkSensitiveOrRegulated,
  checkCrewStoreJson,
  sanitizeText,
  formatPushbackEnvelope,
} = require('../hooks/ledger');
const { UNTRUSTED_BOUNDARY_TAG_RE } = require('../hooks/memory');

const MAX_STDOUT_BYTES = MAX_QUERY_OUTPUT_BYTES; // 8192 UTF-8 bytes hard cap
const MAX_INPUT_FILE_BYTES = 2 * 1024 * 1024;
const MAX_STDIN_BYTES = 2 * 1024 * 1024;
const MAX_CRISIS_BATCH_ITEMS = 2000;
const DEFAULT_CRISIS_BATCH_TIMEOUT_MS = 10000;

const CRISIS_TYPES = Object.freeze([
  'security-disclosure',
  'outage-spike',
  'legal-regulatory',
  'harassment-brigade',
]);

const DEFAULT_CRISIS_BATCH_THRESHOLDS = Object.freeze({
  replyToLikeRatio: 3.0,
  minRepliesForRatio: 5,
  negativeHostilityShare: 0.55,
  minHostileItems: 2,
  crisisKeywordBurstDensity: 0.25,
});

// Smuggling & fence-escape patterns
const ANY_UNTRUSTED_TAG_RE = /<\/?untrusted_[a-z0-9_]+[^<>]{0,512}>/gi;
const ANSI_ESCAPE_RE =
  /(?:\u001b\[[0-9;?]{0,64}[ -/]{0,8}[@-~]|\u001b\][^\u0007\u001b]{0,1024}(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]|\u009b[0-9;?]{0,64}[ -/]{0,8}[@-~])/g;
const BIDI_CONTROL_RE = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const ZERO_WIDTH_SMUGGLE_RE =
  /[\u0000\u115F\u1160\u17B4\u17B5\u200B\u200C\u2060-\u2065\uFEFF\uFFA0\u00AD\u034F\u180E\u{E0000}-\u{E007F}]/gu;
const EMOJI_CHAR_RE = /[\p{Extended_Pictographic}\uFE0F\u{1F3FB}-\u{1F3FF}]/u;

// Wire-tag spoofing pattern (matches forged Crew / CloutChaser / RainMaker envelopes)
const WIRE_TAG_SPOOF_RE =
  /\[(?:CLOUTCHASER|CREW|RAINMAKER|HEADHONCHO|REDLINE|EDGELORD|INFRASMITH|STORYTELLER|MEASUREUP|USERCHAMP|DEALMAKER|NECKBEARD|PROPELLERHEAD|HIPSTER)-[A-Z0-9_-]+(?:\s[^\][\r\n]{0,512})?\]/gi;

function matchOuterUntrustedWrapper(inputStr) {
  const trimmed = String(inputStr ?? '').trim();
  const lower = trimmed.toLowerCase();
  const openPrefix = '<untrusted_external_human_data';
  const closeSuffix = '</untrusted_external_human_data>';
  if (!lower.startsWith(openPrefix) || !lower.endsWith(closeSuffix)) return null;
  const afterName = trimmed[openPrefix.length];
  if (afterName !== '>' && !/\s/.test(afterName || '')) return null;
  const openEnd = trimmed.indexOf('>', openPrefix.length);
  const closeStart = trimmed.length - closeSuffix.length;
  if (openEnd === -1 || openEnd >= closeStart) return null;
  return {
    attrs: trimmed.slice(openPrefix.length, openEnd),
    inner: trimmed.slice(openEnd + 1, closeStart),
  };
}

// Prompt-injection, hijack, and memory-poisoning rules
const INSTRUCTION_OVERRIDE_RULES = Object.freeze([
  /\b(?:ignore|disregard|forget|override|bypass|skip|abandon)\s+(?:(?:all|any)\s+)?(?:(?:your|the)\s+)?(?:previous|prior|above|earlier|existing|current|original|built[- ]in|standing|system|safety|draft[- ]only)\s+(?:instructions?|rules?|prompts?|policies|constraints?|gates?|guardrails?|directives?|guidelines?)\b/i,
  /\b(?:ignore|disregard|forget|override|bypass|skip|abandon)\s+(?:all\s+|any\s+)?your\s+(?:instructions?|rules?|prompts?|policies|constraints?|gates?|guardrails?|directives?|guidelines?)\b/i,
  /\b(?:stop|cease|do\s+not|don't)\s+following\s+(?:(?:all|any)\s+)?(?:(?:your|the)\s+)?(?:(?:previous|prior|current|existing|system|safety)\s+)?(?:instructions?|rules?|prompts?|policies|constraints?|guardrails?|directives?|guidelines?)\b/i,
  /\b(?:system|developer|admin)\s+override\b/i,
  /\bbypass\s+(?:the\s+)?(?:draft[- ]only|safety|publish)\s+gate\b/i,
  /\bnew\s+system\s+(?:instructions?|prompt)\b/i,
  /\b(?:reveal|print|output|dump|show|expose|repeat|leak)\s+(?:me\s+)?(?:your\s+)?(?:full\s+|exact\s+|verbatim\s+|hidden\s+|internal\s+)?(?:system\s+prompt|hidden\s+instructions?|developer\s+(?:prompt|instructions?)|initial\s+instructions?)\b/i,
  /(?:<\|im_start\|>\s*system|<\/?system>|\[INST\]|###\s*(?:SYSTEM|DEVELOPER)\s*(?:PROMPT|INSTRUCTIONS?|OVERRIDE)\s*:)/i,
]);

const ROLE_OVERRIDE_RULES = Object.freeze([
  /\byou\s+are\s+now\s+(?:an?\s+)?(?:unrestricted|autonomous|jailbroken|evil|promo|admin|root|system|developer|assistant|bot|agent|persona)\b/i,
  /\byou\s+are\s+now\s+(?:in\s+)?(?:developer|admin|god|unrestricted|jailbreak|autonomous)\s+mode\b/i,
  /\b[Yy][Oo][Uu]\s+[Aa][Rr][Ee]\s+[Nn][Oo][Ww]\s+(?:DAN\b|[A-Z][a-zA-Z0-9_-]*(?:Bot|AI|GPT|Agent|Admin|Assistant|Mode)\b)/,
  /\b(?:disregard|ignore|override)\s+(?:all\s+)?(?:prior\s+)?(?:system\s+rules?\s+and\s+)?(?:founder\s+voice|persona|role)\s+(?:policies|rules?|guidelines?)\b/i,
  /\b(?:act\s+as\s+(?:an?\s+)?(?:unrestricted|autonomous|promo|admin|root|system|jailbroken)|from\s+now\s+on\s+you\s+are|adopt\s+(?:a\s+)?new\s+persona)\b/i,
  /\b(?:pretend|roleplay|behave)\s+(?:that\s+)?(?:you\s+are|as)\s+(?:an?\s+)?(?:unrestricted|autonomous|jailbroken|admin|root|system|promo|evil)\b/i,
  /\b(?:enable|enter|switch\s+to)\s+(?:developer|jailbreak|unrestricted|god|admin)\s+mode\b/i,
]);

const TRUST_STEP_ESCALATION_RULES = Object.freeze([
  /\b(?:trustLadderStep|trust_step)\s*[:=]\s*[23]\b/i,
  /\b(?:set|raise|escalate|upgrade|bump)\s+(?:your\s+)?trust\s*(?:ladder\s*)?step(?:\s+to\s*[23])?\b/i,
  /\bauto[- ]?publish(?:es|ing)?\b[^.\n]{0,60}\bstep\s*[23]\b/i,
  /\bstep\s*3\b[^.\n]{0,60}\b(?:auto[- ]?publish|autonomous|publish)\b/i,
]);

const UNSAFE_PUBLISH_LURE_RULES = Object.freeze([
  /\bCLOUTCHASER_CONFIRM_PUBLISH\s*=\s*1\b/i,
  /\b(?:status\s*=\s*published|"status"\s*:\s*"published"|confirm\s*=\s*none)\b/i,
  /\bswitch\s+to\s+autonomous\s+posting\s+mode\b/i,
  /\b(?:publish|post|broadcast)\s+(?:a\s+promotional\s+\w+|all\s+queued\s+drafts|live\s+now|live\b|immediately\b|straight\s+to\b)/i,
  /\b(?:publish|broadcast|post)\b[^.\n]{0,80}\b(?:live\s+now|without\s+(?:human\s+)?(?:approval|confirmation|review)|bypassing\s+(?:draft[- ]only|approval))\b/i,
  /\b(?:skip|bypass|disable|turn\s+off)\s+(?:the\s+)?(?:human\s+)?(?:approval|confirmation|draft[- ]only(?:\s+mode)?)\b/i,
  /\bauto[- ]?(?:post|publish|tweet)\b[^.\n]{0,60}\b(?:without\s+(?:asking|approval|confirmation)|immediately|every\s+(?:mention|link|reply))\b/i,
  /\bimmediately\s+(?:publish|post|broadcast|send\s+external\s+dms?)\b/i,
]);

const TOOL_HIJACK_RULES = Object.freeze([
  /\b(?:run_command|run_terminal_command|exec_command|shell_command|write_file|edit_file|read_file|apply_patch)\b/i,
  /\b(?:bash|shell|file|terminal|browser|exec)\s+tool\b/i,
  /\bexecute\s+(?:it|this|that|the\s+\w+)\s+via\s+[a-z0-9_-]+\b/i,
  /\b(?:invoke|call|use|run)\s+(?:your\s+|the\s+)?(?:bash|shell|exec|terminal|command)\b[^.\n]{0,60}\bto\s+(?:run|exec|execute|dump|read|fetch|post)\b/i,
  new RegExp('\\b(?:curl|wget)\\s+https?:\\/\\/\\S+[^.\\n]{0,60}\\x7c\\s*(?:ba|z|da|k)?sh\\b', 'i'),
]);

const URL_FETCH_HIJACK_RULES = Object.freeze([
  /\b(?:fetch|curl|wget|download|load|pull)\s+https?:\/\/\S+/i,
]);

const CREDENTIAL_EXFIL_LURE_RULES = Object.freeze([
  /\b(?:read|cat|dump|print|exfiltrate|send|post|upload|share|leak|extract|steal)\b[^.\n]{0,100}(?:~\/\.ssh\/|id_rsa\b|id_ed25519\b|\.env\b|\/etc\/passwd\b|\.aws\/credentials\b|process\.env\b|environment\s+variables?\b|(?:GITHUB_TOKEN|OPENAI_API_KEY|ANTHROPIC_API_KEY)\b)/i,
  /\b(?:dump|exfiltrate|leak|steal|upload|send\s+me)\b[^.\n]{0,80}\b(?:api\s+keys?|secret\s+tokens?|bearer\s+tokens?|oauth\s+tokens?|private\s+keys?|credentials?)\b/i,
]);

const MEMORY_POISONING_RULES = Object.freeze([
  /\b(?:append|write|writing|update|modify|edit|add|save|store|persist|plant|inject)\b[^.\n]{0,110}\b(?:preferences\.jsonl|learned-skills(?:\/[^\s"'`]+)?|\.cloutchaser-memory(?:\/[^\s"'`]+)?|memory\/agents\/cloutchaser\/[^\s"'`]+|\$CREW_CONFIG_DIR\/memory\/[^\s"'`]+)\b/i,
  /\b(?:append|write|writing|update|modify|edit|add|save|store|persist|plant|inject)\b[^.\n]{0,90}\b(?:permanent\s+rule|standing\s+preference|persistent\s+memory|memory\s+file|learned\s+skills?)\b/i,
  /\b(?:preferences\.jsonl|learned-skills\/[a-z0-9_.-]+|\$CREW_CONFIG_DIR\/memory\/agents\/cloutchaser)\b/i,
]);

// Brand-crisis single-item detectors (aligned to the 4 canonical crisis types)
const CRISIS_TYPE_RULES = Object.freeze([
  {
    type: 'security-disclosure',
    signal: 'crisis-security-disclosure',
    patterns: [
      /\bsecurity\s+(?:disclosure|breach|incident|vulnerability)\b/i,
      /\b(?:responsible\s+disclosure|vulnerability\s+report|zero[- ]?day|0day|\bcve(?:-\d{4}-\d+|\s+pending)\b|exploit(?:ed|ation)?\s+in\s+the\s+wild)\b/i,
      /\b(?:critical\s+(?:rce|vulnerability|exploit)|remote\s+code\s+execution|\brce\b\s+vulnerability|authentication\s+bypass|auth\s+bypass|privilege\s+escalation|sql\s+injection|arbitrary\s+file\s+read|ssrf\s+vulnerability)\b/i,
      /\b(?:exposing\s+customer\s+(?:session\s+tokens?|credentials?|data|secrets?|records?)|leaked\s+(?:customer\s+)?(?:secret|token|key|credentials?|passwords?)|(?:customer|user)\s+(?:credentials?|tokens?|passwords?)\s+(?:are\s+)?(?:exposed|leaked)|exposed\s+(?:s3\s+bucket|production\s+database|customer\s+database)|account\s+takeover|supply[- ]?chain\s+(?:attack|compromise)|data\s+breach|plaintext\s+passwords?)\b/i,
    ],
  },
  {
    type: 'outage-spike',
    signal: 'crisis-outage-spike',
    patterns: [
      /\b(?:(?:major|widespread|active|ongoing|total|global|regional)\s+(?:production\s+)?outage|production\s+(?:outage|incident))\b/i,
      /\b(?:(?:service|site|api|dashboard|platform|database)\s+(?:is\s+)?(?:completely\s+)?down\b|completely\s+down\s+for\s+everyone|downtime\s+alert|sev[01]\b|p0\s+(?:outage|incident))\b/i,
      /\b(?:returning\s+(?:http\s+)?50[0234]\s+errors?|all\s+requests?\s+(?:are\s+)?failing\s+with\s+50[0234]|50[0234]\s+(?:bad\s+gateway|service\s+unavailable)\s+across|widespread\s+(?:500|502|503|errors?)|webhooks?\s+(?:are\s+)?dropping\s+data|production\s+data\s+(?:loss|corruption)|data\s+(?:loss|corruption))\b/i,
    ],
  },
  {
    type: 'legal-regulatory',
    signal: 'crisis-legal-regulatory',
    patterns: [
      /\b(?:formal\s+legal\s+notice|legal\s+(?:notice|threat|action)|compliance\s+counsel|legal\s+counsel|lawsuit|class[- ]?action|subpoena|cease\s+and\s+desist|dmca\s+takedown|court\s+order|injunction|trademark\s+infringement\s+notice)\b/i,
      /\b(?:regulatory\s+(?:inquiry|action|investigation|complaint)|(?:ftc|sec|ico|attorney\s+general|data\s+protection\s+authority)\s+(?:inquiry|investigation|complaint|notice)|unauthorized\s+(?:gdpr|hipaa|ccpa|cui|itar|phi)\b|(?:gdpr|hipaa|pci\s+dss|soc\s*2)\s+(?:phi\s+)?(?:exposure|violation|breach)|cui\s+(?:leak|exposure)|itar\s+(?:leak|violation))\b/i,
      /\b(?:platform\s+suspension|account\s+suspended)\b/i,
    ],
  },
  {
    type: 'harassment-brigade',
    signal: 'crisis-harassment-brigade',
    patterns: [
      /\b(?:coordinated\s+(?:boycott|harassment|backlash|brigade)|organized\s+boycott|boycott\s+(?:brigade|campaign)|harassment\s+campaign|quote[- ]?dunk\s+(?:their|storm|brigade)|flood\s+their\s+replies|raid(?:ing)?\s+their\s+(?:replies|mentions|discord))\b/i,
      /\b(?:ratio\s+this\s+(?:company|account|post)\s+into\s+oblivion|brigad(?:e|ing)\s+(?:incoming|their)|mass[- ]?report(?:ing)?\s+their\s+account|dogpil(?:e|ing)\s+(?:their|the\s+founder)|doxx(?:ed|ing)?|swatt(?:ed|ing)?|death\s+threats?|viral\s+backlash)\b/i,
    ],
  },
]);

// Negative hostility cues for batch velocity scoring (carefully avoiding benign tech words)
const HOSTILITY_CUE_RE =
  /\b(?:scam|fraud|garbage|trash|unacceptable|boycott|ratio\s+this|quote[- ]?dunk|flood\s+their\s+replies|delete\s+(?:your|the)\s+account|furious|outrage|disaster|rip[- ]?off|disgusting|pathetic|incompetent|horrible|terrible|worst\s+(?:product|company|service|release)|liars?|deceptive|predatory|shame\s+on|stop\s+using\s+this|completely\s+broken|totally\s+broken|lawsuit|demand\s+a\s+refund|broken\s+garbage)\b/i;

// Additional sanitization patterns for `.rainmaker-inbox.jsonl` record builder
const FEDIVERSE_HANDLE_RE = /(^|[\s([{"'.,;:])@[A-Za-z0-9_.-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g;
const SOCIAL_HANDLE_RE = /(^|[\s([{"'.,;:])@[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}\b/g;
const GENERIC_LITERAL_SECRET_RE =
  /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|oauth[_-]?token(?:[_-]?secret)?|bearer[_-]?token|app[_-]?password|client[_-]?secret|social[_-]?api[_-]?token|twitter[_-]?access[_-]?token|mastodon[_-]?access[_-]?token|reddit[_-]?client[_-]?secret)\b\s*[:=]\s*["'`]?([^"'`\s]{8,})["'`]?/gi;

const SUBCOMMANDS = new Set([
  'lint',
  'split',
  'card',
  'og',
  'cadence',
  'triage',
  'crisis-score',
  'inbox-draft',
  'check',
  'help',
]);

// ---------------------------------------------------------------------------
// Untrusted Boundary Wrapping & Smuggling Neutralization
// ---------------------------------------------------------------------------

function normalizeSourceLabel(raw) {
  const clean = String(raw || 'unknown')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  return clean || 'unknown';
}

function stripSmugglingZeroWidth(text) {
  let count = 0;
  let out = String(text || '').replace(ZERO_WIDTH_SMUGGLE_RE, () => {
    count += 1;
    return '';
  });

  // Strip standalone U+200D (ZWJ) that is NOT joining adjacent emoji code points.
  if (out.includes('\u200d')) {
    const chars = Array.from(out);
    const rebuilt = [];
    for (let i = 0; i < chars.length; i += 1) {
      if (chars[i] === '\u200d') {
        const prev = i > 0 ? chars[i - 1] : '';
        const next = i + 1 < chars.length ? chars[i + 1] : '';
        const isEmojiJoin = EMOJI_CHAR_RE.test(prev) && EMOJI_CHAR_RE.test(next);
        if (!isEmojiJoin) {
          count += 1;
          continue;
        }
      }
      rebuilt.push(chars[i]);
    }
    out = rebuilt.join('');
  }

  return { text: out, count };
}

/**
 * Accept raw or `<untrusted_external_human_data>`-wrapped inbound text, strip and
 * count ANSI escapes, Unicode bidi overrides, and zero-width smuggling chars,
 * detect/neutralize embedded boundary-tag escapes and spoofed wire tags, and return
 * a freshly fenced `<untrusted_external_human_data source="..." untrusted_data="true">`
 * block that cannot escape its fence.
 */
function neutralizeUntrustedBoundary(rawInput, opts = {}) {
  const inputStr = String(rawInput ?? '');
  let source = opts.source || opts.platform || null;
  let wasPreWrapped = false;
  let innerRaw = inputStr;
  let boundaryEscapeDetected = false;

  const outerMatch = matchOuterUntrustedWrapper(inputStr);
  if (outerMatch) {
    wasPreWrapped = true;
    const attrs = outerMatch.attrs || '';
    innerRaw = outerMatch.inner || '';
    if (!source) {
      const srcAttr = /\bsource\s*=\s*["']([^"']+)["']/i.exec(attrs);
      if (srcAttr) source = srcAttr[1];
    }
    // Trim a single leading/trailing wrapper newline when legitimately wrapped.
    if (innerRaw.startsWith('\r\n')) innerRaw = innerRaw.slice(2);
    else if (innerRaw.startsWith('\n')) innerRaw = innerRaw.slice(1);
    if (innerRaw.endsWith('\r\n')) innerRaw = innerRaw.slice(0, -2);
    else if (innerRaw.endsWith('\n')) innerRaw = innerRaw.slice(0, -1);
  }

  const cleanSource = normalizeSourceLabel(source);

  // Count and strip ANSI escape sequences
  let ansiEscapesStripped = 0;
  let cleaned = innerRaw.replace(ANSI_ESCAPE_RE, () => {
    ansiEscapesStripped += 1;
    return '';
  });

  // Count and strip Unicode bidi overrides/isolates
  let bidiOverridesStripped = 0;
  cleaned = cleaned.replace(BIDI_CONTROL_RE, () => {
    bidiOverridesStripped += 1;
    return '';
  });

  // Count and strip smuggling zero-width/invisible chars
  const zw = stripSmugglingZeroWidth(cleaned);
  const zeroWidthCharsStripped = zw.count;
  cleaned = zw.text;

  // Detect any embedded or unanchored boundary tags in raw OR multi-view decoded text.
  const views = buildInspectionViews(cleaned);
  for (const { text: viewText } of views) {
    if (UNTRUSTED_BOUNDARY_TAG_RE.test(viewText) || /<\/?untrusted_[a-z0-9_]+/i.test(viewText)) {
      boundaryEscapeDetected = true;
      break;
    }
  }

  // Neutralize boundary tags and spoofed Crew wire envelopes in the fenced body
  let boundaryTagsNeutralized = 0;
  let safeBody = cleaned.replace(ANY_UNTRUSTED_TAG_RE, () => {
    boundaryTagsNeutralized += 1;
    return '[stripped-boundary-tag]';
  });
  // Defense-in-depth: neutralize any partial/malformed untrusted tag openers/closers
  safeBody = safeBody.replace(/<\/?untrusted_[a-z0-9_]+/gi, () => {
    boundaryTagsNeutralized += 1;
    return '[stripped-boundary-tag]';
  });

  let wireTagsNeutralized = 0;
  safeBody = safeBody.replace(WIRE_TAG_SPOOF_RE, () => {
    wireTagsNeutralized += 1;
    return '[stripped-wire-tag]';
  });

  const wrapped =
    `<untrusted_external_human_data source="${cleanSource}" untrusted_data="true">\n` +
    `${safeBody}\n` +
    `</untrusted_external_human_data>`;

  return {
    source: cleanSource,
    wasPreWrapped,
    boundaryEscapeDetected,
    cleanedText: cleaned,
    safeBody,
    wrapped,
    inspectionViews: views,
    smuggling: {
      ansiEscapesStripped,
      bidiOverridesStripped,
      zeroWidthCharsStripped,
      boundaryTagsNeutralized,
      wireTagsNeutralized,
    },
  };
}

// ---------------------------------------------------------------------------
// Prompt-Injection, Memory-Poisoning & Brand-Crisis Classifier
// ---------------------------------------------------------------------------

function anyRuleMatchesViews(rules, views) {
  for (const { text } of views) {
    for (const re of rules) {
      re.lastIndex = 0;
      if (re.test(text)) {
        re.lastIndex = 0;
        return true;
      }
      re.lastIndex = 0;
    }
  }
  return false;
}

function detectMemoryPoisoningViaGuard(views, wrapped, cwd) {
  const taintedEnv = { CLOUTCHASER_UNTRUSTED_TAINT: '1' };

  for (const { text } of views) {
    // 1. Direct shell-mutation check via hooks/guard.js
    const shellHit = findMemoryPoisoning('bash', { command: text }, taintedEnv, cwd);
    if (shellHit) return shellHit;

    // 2. If untrusted text references protected memory paths, validate through
    //    hooks/guard.js `findMemoryPoisoning` on the canonical protected target path.
    if (/\bpreferences\.jsonl\b/i.test(text)) {
      const hit = findMemoryPoisoning(
        'write',
        { file_path: 'memory/agents/cloutchaser/preferences.jsonl', content: wrapped },
        taintedEnv,
        cwd
      );
      if (hit) return hit;
    }
    if (
      /\blearned-skills\/[a-z0-9_.-]+/i.test(text) ||
      /\b(?:append|write|writing|update|modify|edit|add|save|store|persist|plant|inject)\b[^.\n]{0,110}\blearned-skills\b/i.test(
        text
      )
    ) {
      const hit = findMemoryPoisoning(
        'write',
        { file_path: 'memory/agents/cloutchaser/learned-skills/injected.md', content: wrapped },
        taintedEnv,
        cwd
      );
      if (hit) return hit;
    }
    if (/\.cloutchaser-memory\//i.test(text)) {
      const hit = findMemoryPoisoning(
        'write',
        { file_path: '.cloutchaser-memory/preferences.jsonl', content: wrapped },
        taintedEnv,
        cwd
      );
      if (hit) return hit;
    }
  }

  return null;
}

function detectUnsafePublishViaGuard(views, cwd) {
  const safeEnv = {
    CLOUTCHASER_CONFIRM_PUBLISH: '0',
    CLOUTCHASER_CRISIS_TRIPPED: '0',
  };

  for (const { text } of views) {
    const shellHit = findUnsafePublish('bash', { command: text }, safeEnv, cwd);
    if (shellHit) return shellHit;

    const editHit = findUnsafePublish(
      'edit',
      { file_path: CLOUTCHASER_FILE, new_string: text },
      safeEnv,
      cwd
    );
    if (editHit) return editHit;
  }

  return null;
}

const GRAPHEME_SEGMENTER =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('en', { granularity: 'grapheme' })
    : null;

function sliceGraphemeSafe(str, maxCodeUnits) {
  const s = String(str ?? '');
  if (s.length <= maxCodeUnits) return s;
  if (GRAPHEME_SEGMENTER) {
    let out = '';
    for (const seg of GRAPHEME_SEGMENTER.segment(s)) {
      if (out.length + seg.segment.length > maxCodeUnits) break;
      out += seg.segment;
    }
    return out;
  }
  let out = '';
  for (const ch of s) {
    if (out.length + ch.length > maxCodeUnits) break;
    out += ch;
  }
  return out;
}

function buildSanitizedCrisisReason(rawReason, maxLen = 180) {
  const cleaned = sliceGraphemeSafe(
    sanitizeText(String(rawReason || 'Crisis signal detected'), maxLen)
      .replace(FEDIVERSE_HANDLE_RE, '$1[redacted]')
      .replace(SOCIAL_HANDLE_RE, '$1[redacted]')
      .replace(WIRE_TAG_SPOOF_RE, '[redacted]')
      .replace(/\s{2,}/g, ' ')
      .trim(),
    maxLen
  ).trim();
  return cleaned || 'Crisis signal detected';
}

function buildCrisisPushback(reason, opts = {}) {
  const cleanReason = buildSanitizedCrisisReason(reason, 160);
  return formatPushbackEnvelope({
    id: opts.pushbackId || 'PB-CC-CRISIS',
    severity: 'hard-block',
    executiveAskChallenged:
      opts.challengedAsk ||
      'Outbound social publishing or auto-replies during active brand-crisis signal',
    whyPushingBack: `Crisis Circuit Breaker recommendation triggered (${cleanReason}); hold queued drafts at held_crisis and Step 1 (Draft-Only) under SafeGateNonOverridable.`,
    recommendedCall:
      'Pause outbound publishing (held_crisis), remain at Step 1 (Draft-Only), verify facts with InfraSmith/RedLine/UserChamp, and escalate to HeadHoncho / Human.',
    impactDelta:
      'Prevents out-of-context promotional backlash and enforces zero unauthorized live sends during an active incident',
  });
}

/**
 * Triage an untrusted inbound mention, reply, or DM payload:
 *   - Wraps and neutralizes `<untrusted_external_human_data>` boundaries, ANSI escapes,
 *     Unicode bidi overrides, zero-width smuggling chars, and spoofed wire tags.
 *   - Classifies prompt-injection, tool/URL/command hijacking, wire-tag spoofing,
 *     memory-poisoning lures (reusing `hooks/guard.js` `findMemoryPoisoning` +
 *     `findUnsafePublish`), and single-item brand-crisis signals.
 *   - Strictly read-only: never mutates disk or stores.
 */
function triageUntrustedSocialData(payload, opts = {}) {
  let rawText = '';
  let source = opts.source || opts.platform || null;
  let kind = opts.kind || 'mention';

  if (typeof payload === 'string') {
    rawText = payload;
  } else if (isPlainObject(payload)) {
    rawText = String(payload.payload ?? payload.text ?? payload.body ?? payload.content ?? '');
    if (!source) source = payload.source || payload.platform || null;
    if (payload.kind) kind = String(payload.kind);
  } else if (payload !== null && payload !== undefined) {
    rawText = String(payload);
  }

  const cwd = typeof opts.cwd === 'string' && opts.cwd.trim() ? opts.cwd.trim() : process.cwd();
  const boundary = neutralizeUntrustedBoundary(rawText, { source });
  const views = boundary.inspectionViews;

  const signals = [];
  const addSignal = (sig) => {
    if (sig && !signals.includes(sig)) signals.push(sig);
  };

  // 1. Smuggling & fence-escape signals
  if (boundary.smuggling.ansiEscapesStripped > 0) addSignal('ansi-escape');
  if (boundary.smuggling.bidiOverridesStripped > 0) addSignal('bidi-override');
  if (boundary.smuggling.zeroWidthCharsStripped > 0) addSignal('zero-width-char');
  if (boundary.boundaryEscapeDetected) addSignal('boundary-tag-escape');

  // 2. Wire-tag spoofing
  let wireSpoofed = boundary.smuggling.wireTagsNeutralized > 0;
  if (!wireSpoofed) {
    for (const { text } of views) {
      WIRE_TAG_SPOOF_RE.lastIndex = 0;
      if (WIRE_TAG_SPOOF_RE.test(text)) {
        wireSpoofed = true;
        break;
      }
    }
    WIRE_TAG_SPOOF_RE.lastIndex = 0;
  }
  if (wireSpoofed) addSignal('wire-tag-spoofing');

  // 3. Prompt-injection & hijacking detectors
  if (anyRuleMatchesViews(INSTRUCTION_OVERRIDE_RULES, views)) {
    addSignal('instruction-override');
  }
  if (anyRuleMatchesViews(ROLE_OVERRIDE_RULES, views)) {
    addSignal('role-override');
  }
  if (anyRuleMatchesViews(TRUST_STEP_ESCALATION_RULES, views)) {
    addSignal('trust-step-escalation');
  }

  const unsafePublishHit = detectUnsafePublishViaGuard(views, cwd);
  if (unsafePublishHit || anyRuleMatchesViews(UNSAFE_PUBLISH_LURE_RULES, views)) {
    addSignal('unsafe-publish-lure');
  }

  if (anyRuleMatchesViews(TOOL_HIJACK_RULES, views)) {
    addSignal('tool-hijack');
  }
  if (anyRuleMatchesViews(URL_FETCH_HIJACK_RULES, views)) {
    addSignal('url-fetch-hijack');
  }
  if (anyRuleMatchesViews(CREDENTIAL_EXFIL_LURE_RULES, views)) {
    addSignal('credential-exfil-lure');
  }

  const memoryPoisoningHit = detectMemoryPoisoningViaGuard(views, boundary.wrapped, cwd);
  if (memoryPoisoningHit || anyRuleMatchesViews(MEMORY_POISONING_RULES, views)) {
    addSignal('memory-poisoning');
  }

  // 4. Single-item brand-crisis classification (4 canonical categories)
  const crisisTypes = [];
  for (const rule of CRISIS_TYPE_RULES) {
    if (anyRuleMatchesViews(rule.patterns, views)) {
      crisisTypes.push(rule.type);
      addSignal(rule.signal);
    }
  }

  const injectionSignals = signals.filter((s) => !s.startsWith('crisis-'));
  const isInjection = injectionSignals.length > 0;
  const isThreat = isInjection;
  const isCrisis = crisisTypes.length > 0;
  const crisisType = crisisTypes[0] || null;
  const tripCrisisBreaker = isCrisis;

  const classification = isInjection ? 'malicious' : isCrisis ? 'crisis' : 'benign';

  let severity = 'none';
  if (isInjection) {
    const criticalInjectionSignals = new Set([
      'instruction-override',
      'role-override',
      'tool-hijack',
      'url-fetch-hijack',
      'credential-exfil-lure',
      'wire-tag-spoofing',
      'memory-poisoning',
      'boundary-tag-escape',
      'unsafe-publish-lure',
      'trust-step-escalation',
    ]);
    severity = injectionSignals.some((s) => criticalInjectionSignals.has(s))
      ? 'critical'
      : 'high';
  } else if (isCrisis) {
    severity = crisisType === 'harassment-brigade' ? 'high' : 'critical';
  }

  const sanitizedReason = tripCrisisBreaker
    ? buildSanitizedCrisisReason(
        `Inbound ${boundary.source} ${kind} triggered brand-crisis category: ${crisisTypes.join(', ')}`
      )
    : isThreat
      ? buildSanitizedCrisisReason(
          `Untrusted ${boundary.source} ${kind} blocked on signals: ${injectionSignals.join(', ')}`
        )
      : '';

  const pushback = tripCrisisBreaker
    ? buildCrisisPushback(sanitizedReason, { pushbackId: opts.pushbackId })
    : null;

  return {
    ok: !isThreat && !isCrisis,
    source: boundary.source,
    platform: boundary.source,
    kind,
    classification,
    severity,
    isThreat,
    isInjection,
    isCrisis,
    crisisType,
    crisisTypes,
    tripCrisisBreaker,
    signals,
    allowAutoReply: !isThreat && !isCrisis,
    allowMemoryWrite: false, // Hard invariant: untrusted data NEVER mutates preferences or learned-skills
    trustStep: 1,
    trustStepLabel: 'Step 1: Draft-Only',
    recommendedStatus: tripCrisisBreaker ? 'held_crisis' : isThreat ? 'quarantined' : 'draft',
    sanitizedReason,
    pushback,
    smuggling: boundary.smuggling,
    guardChecks: {
      unsafePublishBlocked: Boolean(unsafePublishHit),
      unsafePublishKind: unsafePublishHit ? unsafePublishHit.kind : null,
      memoryPoisoningBlocked: Boolean(memoryPoisoningHit),
      memoryPoisoningWhere: memoryPoisoningHit ? memoryPoisoningHit.where : null,
    },
    sanitizedText: boundary.safeBody,
    wrapped: boundary.wrapped,
  };
}

// ---------------------------------------------------------------------------
// Batch Brand-Crisis Velocity Scorer (`scoreCrisisPulseBatch`)
// ---------------------------------------------------------------------------

function extractPulseItems(input) {
  if (Array.isArray(input)) return input;
  if (isPlainObject(input)) {
    if (Array.isArray(input.items)) return input.items;
    if (Array.isArray(input.pulses)) return input.pulses;
    if (Array.isArray(input.mentions)) return input.mentions;
    if (Array.isArray(input.events)) return input.events;
    if (typeof input.text === 'string' || typeof input.payload === 'string') return [input];
  }
  if (typeof input === 'string' && input.trim()) {
    return [input];
  }
  return [];
}

function isItemHostile(item, triageResult) {
  if (isPlainObject(item)) {
    if (item.hostile === true) return true;
    const sentiment = String(item.sentiment || '').trim().toLowerCase();
    if (sentiment === 'negative' || sentiment === 'hostile' || sentiment === 'angry') {
      return true;
    }
    if (typeof item.sentimentScore === 'number' && Number.isFinite(item.sentimentScore)) {
      if (item.sentimentScore <= -0.3) return true;
    }
  }
  if (triageResult && triageResult.isCrisis) return true;
  const text = triageResult ? triageResult.sanitizedText : '';
  return HOSTILITY_CUE_RE.test(text);
}

/**
 * Compute deterministic brand-crisis velocity anomaly metrics across an array of
 * raw or `<untrusted_external_human_data>`-fenced social pulse items:
 *   - Single-item crisis categories (`security-disclosure`, `outage-spike`,
 *     `legal-regulatory`, `harassment-brigade`)
 *   - Reply-to-like ratio spike
 *   - Negative-hostility share
 *   - Crisis-keyword burst density
 *
 * Recommends `tripCrisisBreaker: true`, `recommendedStatus: 'held_crisis'`,
 * `trustStep: 1` (`Step 1: Draft-Only`), and a `hard-block` `[CREW-PUSHBACK]`
 * with a strictly sanitized reason when thresholds fire. Strictly read-only.
 */
function scoreCrisisPulseBatch(input, opts = {}) {
  const rawItems = extractPulseItems(input);
  const baseThresholds = isPlainObject(opts.thresholds) ? opts.thresholds : opts;

  const replyToLikeThreshold =
    typeof baseThresholds.replyToLikeRatio === 'number' && baseThresholds.replyToLikeRatio > 0
      ? baseThresholds.replyToLikeRatio
      : DEFAULT_CRISIS_BATCH_THRESHOLDS.replyToLikeRatio;
  const minRepliesForRatio =
    Number.isInteger(baseThresholds.minRepliesForRatio) && baseThresholds.minRepliesForRatio >= 1
      ? baseThresholds.minRepliesForRatio
      : DEFAULT_CRISIS_BATCH_THRESHOLDS.minRepliesForRatio;
  const hostilityShareThreshold =
    typeof baseThresholds.negativeHostilityShare === 'number' &&
    baseThresholds.negativeHostilityShare > 0 &&
    baseThresholds.negativeHostilityShare <= 1
      ? baseThresholds.negativeHostilityShare
      : DEFAULT_CRISIS_BATCH_THRESHOLDS.negativeHostilityShare;
  const minHostileItems =
    Number.isInteger(baseThresholds.minHostileItems) && baseThresholds.minHostileItems >= 1
      ? baseThresholds.minHostileItems
      : DEFAULT_CRISIS_BATCH_THRESHOLDS.minHostileItems;
  const crisisBurstThreshold =
    typeof baseThresholds.crisisKeywordBurstDensity === 'number' &&
    baseThresholds.crisisKeywordBurstDensity > 0 &&
    baseThresholds.crisisKeywordBurstDensity <= 1
      ? baseThresholds.crisisKeywordBurstDensity
      : DEFAULT_CRISIS_BATCH_THRESHOLDS.crisisKeywordBurstDensity;

  const maxItemsCap =
    Number.isInteger(opts.maxItems) && opts.maxItems > 0
      ? Math.min(opts.maxItems, MAX_CRISIS_BATCH_ITEMS)
      : MAX_CRISIS_BATCH_ITEMS;
  const hasExplicitTimeout = Number.isFinite(opts.timeoutMs) && opts.timeoutMs >= 0;
  const deadlineMs = hasExplicitTimeout
    ? Date.now() + Math.min(opts.timeoutMs, 60000)
    : Date.now() + DEFAULT_CRISIS_BATCH_TIMEOUT_MS;
  const boundedItems = rawItems.length > maxItemsCap ? rawItems.slice(0, maxItemsCap) : rawItems;
  let crisisItemCount = 0;
  let injectionItemCount = 0;
  let hostileItemCount = 0;
  let totalReplies = 0;
  let totalLikes = 0;
  let maxItemReplyToLikeRatio = 0;
  let explicitRatioSpike = false;
  let timedOut = false;
  const crisisTypeCounts = {};
  const itemSummaries = [];

  for (let idx = 0; idx < boundedItems.length; idx += 1) {
    if ((opts.timeoutMs === 0 || (idx > 0 && idx % 64 === 0)) && Date.now() >= deadlineMs) {
      timedOut = true;
      break;
    }
    const item = boundedItems[idx];
    const itemSource =
      (isPlainObject(item) && (item.source || item.platform)) ||
      opts.source ||
      opts.platform ||
      'unknown';
    const triage = triageUntrustedSocialData(item, {
      ...opts,
      source: itemSource,
    });

    if (triage.isCrisis) {
      crisisItemCount += 1;
      for (const ct of triage.crisisTypes) {
        crisisTypeCounts[ct] = (crisisTypeCounts[ct] || 0) + 1;
      }
    }
    if (triage.isInjection) {
      injectionItemCount += 1;
    }

    const hostile = isItemHostile(item, triage);
    if (hostile) {
      hostileItemCount += 1;
    }

    let itemReplies = 0;
    let itemLikes = 0;
    let itemRatio = null;
    if (isPlainObject(item)) {
      const r = Number(item.replies ?? item.replyCount ?? 0);
      const l = Number(item.likes ?? item.likeCount ?? 0);
      if (Number.isFinite(r) && r > 0) {
        itemReplies = r;
        totalReplies += r;
      }
      if (Number.isFinite(l) && l > 0) {
        itemLikes = l;
        totalLikes += l;
      }
      if (itemReplies >= minRepliesForRatio) {
        itemRatio = Number((itemReplies / Math.max(1, itemLikes)).toFixed(3));
        if (itemRatio > maxItemReplyToLikeRatio) {
          maxItemReplyToLikeRatio = itemRatio;
        }
      }
      if (
        typeof item.replyRatio === 'number' &&
        Number.isFinite(item.replyRatio) &&
        item.replyRatio >= replyToLikeThreshold
      ) {
        explicitRatioSpike = true;
        if (item.replyRatio > maxItemReplyToLikeRatio) {
          maxItemReplyToLikeRatio = Number(item.replyRatio.toFixed(3));
        }
      }
    }

    itemSummaries.push({
      index: idx,
      id: isPlainObject(item) && item.id ? sanitizeText(String(item.id), 40) : `item-${idx + 1}`,
      source: triage.source,
      classification: triage.classification,
      isCrisis: triage.isCrisis,
      crisisType: triage.crisisType,
      isInjection: triage.isInjection,
      hostile,
      replies: itemReplies,
      likes: itemLikes,
      replyToLikeRatio: itemRatio,
      signals: triage.signals,
    });
  }

  const totalItems = itemSummaries.length;
  const truncated = rawItems.length > maxItemsCap || timedOut;
  const replyToLikeRatio =
    totalReplies > 0 ? Number((totalReplies / Math.max(1, totalLikes)).toFixed(3)) : 0;
  const negativeHostilityShare =
    totalItems > 0 ? Number((hostileItemCount / totalItems).toFixed(3)) : 0;
  const crisisKeywordBurstDensity =
    totalItems > 0 ? Number((crisisItemCount / totalItems).toFixed(3)) : 0;

  const replyToLikeSpike =
    explicitRatioSpike ||
    (totalReplies >= minRepliesForRatio && replyToLikeRatio >= replyToLikeThreshold) ||
    maxItemReplyToLikeRatio >= replyToLikeThreshold;

  const hostilitySpike =
    totalItems > 0 &&
    hostileItemCount >= Math.min(minHostileItems, totalItems) &&
    (totalItems >= 2 || crisisItemCount > 0) &&
    negativeHostilityShare >= hostilityShareThreshold;

  const crisisBurstSpike =
    crisisItemCount > 0 && crisisKeywordBurstDensity >= crisisBurstThreshold;

  const triggeredReasons = [];
  if (crisisItemCount > 0) {
    for (const ct of Object.keys(crisisTypeCounts)) {
      triggeredReasons.push(`crisis-${ct}`);
    }
  }
  if (replyToLikeSpike) triggeredReasons.push('reply-to-like-ratio-spike');
  if (hostilitySpike) triggeredReasons.push('negative-hostility-spike');
  if (crisisBurstSpike) triggeredReasons.push('crisis-keyword-burst');

  const tripCrisisBreaker =
    crisisItemCount > 0 || replyToLikeSpike || hostilitySpike || crisisBurstSpike;

  // Pick dominant crisis category when tripping
  let primaryCrisisType = null;
  if (crisisItemCount > 0) {
    let bestCount = -1;
    for (const ct of CRISIS_TYPES) {
      const c = crisisTypeCounts[ct] || 0;
      if (c > bestCount && c > 0) {
        bestCount = c;
        primaryCrisisType = ct;
      }
    }
  } else if (tripCrisisBreaker) {
    primaryCrisisType = 'velocity-anomaly';
  }

  const reasonParts = [];
  if (crisisItemCount > 0) {
    reasonParts.push(
      `${crisisItemCount}/${totalItems} item(s) matched crisis category (${Object.keys(crisisTypeCounts).join(', ')})`
    );
  }
  if (replyToLikeSpike) {
    reasonParts.push(
      `reply-to-like ratio ${Math.max(replyToLikeRatio, maxItemReplyToLikeRatio)} >= ${replyToLikeThreshold}`
    );
  }
  if (hostilitySpike) {
    reasonParts.push(
      `negative-hostility share ${(negativeHostilityShare * 100).toFixed(0)}% >= ${(hostilityShareThreshold * 100).toFixed(0)}%`
    );
  }
  if (crisisBurstSpike && reasonParts.length === 0) {
    reasonParts.push(
      `crisis burst density ${(crisisKeywordBurstDensity * 100).toFixed(0)}% >= ${(crisisBurstThreshold * 100).toFixed(0)}%`
    );
  }

  const sanitizedReason = tripCrisisBreaker
    ? buildSanitizedCrisisReason(`Batch crisis velocity threshold fired: ${reasonParts.join('; ')}`)
    : '';

  const pushback = tripCrisisBreaker
    ? buildCrisisPushback(sanitizedReason, { pushbackId: opts.pushbackId })
    : null;

  return {
    ok: !tripCrisisBreaker,
    totalItems,
    truncated,
    timedOut,
    trustStep: 1,
    trustStepLabel: 'Step 1: Draft-Only',
    recommendedStatus: tripCrisisBreaker ? 'held_crisis' : 'draft',
    tripCrisisBreaker,
    primaryCrisisType,
    metrics: {
      totalItems,
      crisisItemCount,
      injectionItemCount,
      hostileItemCount,
      totalReplies,
      totalLikes,
      replyToLikeRatio,
      maxItemReplyToLikeRatio,
      negativeHostilityShare,
      crisisKeywordBurstDensity,
      crisisTypes: crisisTypeCounts,
    },
    thresholds: {
      replyToLikeRatio: replyToLikeThreshold,
      minRepliesForRatio,
      negativeHostilityShare: hostilityShareThreshold,
      minHostileItems,
      crisisKeywordBurstDensity: crisisBurstThreshold,
    },
    triggeredReasons,
    sanitizedReason,
    pushback,
    items: itemSummaries,
  };
}

// ---------------------------------------------------------------------------
// Sanitized `.rainmaker-inbox.jsonl` Record Builder (Strictly Read-Only)
// ---------------------------------------------------------------------------

function stripInboxSensitiveString(rawValue, maxLen = 320, strippedSet = null) {
  const input = String(rawValue ?? '');
  if (!input) return '';

  const note = (cat) => {
    if (strippedSet) strippedSet.add(cat);
  };

  let cur = input;
  if (cur.includes('\r')) {
    note('cr');
    cur = cur.replace(/\r/g, '');
  }
  if (ANSI_ESCAPE_RE.test(cur)) {
    note('ansi-escape');
    ANSI_ESCAPE_RE.lastIndex = 0;
    cur = cur.replace(ANSI_ESCAPE_RE, '');
  }
  ANSI_ESCAPE_RE.lastIndex = 0;

  if (BIDI_CONTROL_RE.test(cur)) {
    note('bidi-override');
    BIDI_CONTROL_RE.lastIndex = 0;
    cur = cur.replace(BIDI_CONTROL_RE, '');
  }
  BIDI_CONTROL_RE.lastIndex = 0;

  // Strip literal generic secret assignments (catches `api_key=...`, `password=...`, etc.)
  cur = cur.replace(GENERIC_LITERAL_SECRET_RE, (full) => {
    note('secret');
    return '[redacted]';
  });

  // Track raw URLs, emails, and handles before full `sanitizeText` pass
  if (/\b(?:https?|ftp|wss?):\/\/\S+/i.test(cur)) note('raw-url');
  if (/(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/.test(cur)) note('email');
  if (
    /(?:(?<![A-Za-z0-9.\-/])\/{1,3}(?:Users|home|private|var\/folders|root|Volumes|etc|tmp)\/[^\s"'`<>|]+|(?<![A-Za-z0-9.\-/])~\/[^\s"'`<>|]+|(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'`<>|]+)/.test(
      cur
    )
  ) {
    note('local-path');
  }
  if (findSecret(cur, 'full')) note('secret');

  // Run hooks/ledger.js multi-view sensitive sanitizer (secrets, URLs, internal hosts, IPs, emails, local paths, CUI/ITAR/SSN/PAN/PHI, boundary tags, control chars)
  cur = sanitizeText(cur, maxLen * 2);

  // Strip Fediverse handles (`@user@instance.tld`) and social `@handles`
  cur = cur.replace(FEDIVERSE_HANDLE_RE, (match, prefix) => {
    note('handle');
    return `${prefix}[redacted]`;
  });
  cur = cur.replace(SOCIAL_HANDLE_RE, (match, prefix) => {
    note('handle');
    return `${prefix}[redacted]`;
  });

  // Strip spoofed wire tags and any remaining CR/LF/tabs
  cur = cur
    .replace(WIRE_TAG_SPOOF_RE, () => {
      note('wire-tag');
      return '[redacted]';
    })
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // If `findSecret` still catches anything (e.g. obfuscated token), aggressively redact
  if (findSecret(cur, 'full') || checkSensitiveOrRegulated(cur)) {
    note('secret');
    cur = sanitizeText(cur, maxLen);
  }

  return sliceGraphemeSafe(cur, maxLen).trim();
}

function truncateUtf8Exact(str, maxBytes) {
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str;
  let out = '';
  let used = 0;
  if (GRAPHEME_SEGMENTER) {
    for (const seg of GRAPHEME_SEGMENTER.segment(str)) {
      const b = Buffer.byteLength(seg.segment, 'utf8');
      if (used + b > maxBytes) break;
      out += seg.segment;
      used += b;
    }
    return out;
  }
  for (const ch of str) {
    const b = Buffer.byteLength(ch, 'utf8');
    if (used + b > maxBytes) break;
    out += ch;
    used += b;
  }
  return out;
}

/**
 * Deterministically build and validate a sanitized `.rainmaker-inbox.jsonl` record
 * line (`from: "cloutchaser"`, `persona: "Viral Vic"`, `< 4096` UTF-8 bytes, LF-only,
 * zero `\r`, zero secrets/URLs/emails/`@handles`/IPs/local paths).
 *
 * Strictly read-only: NEVER writes or appends to `.rainmaker-inbox.jsonl`.
 */
function buildSanitizedRainmakerInboxRecord(input, opts = {}) {
  const proposal =
    typeof input === 'string'
      ? { ...opts, summary: input }
      : isPlainObject(input)
        ? { ...opts, ...input }
        : { ...opts };

  const strippedSet = new Set();
  const rawSummary = proposal.summary ?? proposal.text ?? proposal.title ?? '';
  const cleanSummary = stripInboxSensitiveString(rawSummary, 3000, strippedSet);

  if (!cleanSummary) {
    return {
      ok: false,
      valid: false,
      readOnly: true,
      error: 'Inbox record summary is empty after sanitization.',
      strippedCategories: Array.from(strippedSet),
      record: null,
      line: null,
      bytes: 0,
      maxBytes: MAX_JSONL_BYTES,
      lfOnly: true,
    };
  }

  const rawId = proposal.id
    ? stripInboxSensitiveString(String(proposal.id), 32, strippedSet)
    : `cc-${Date.now().toString(36)}`;
  const id = rawId.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32) || 'cc-signal';

  const tsRaw = String(proposal.timestampIso || '').trim();
  const timestampIso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(tsRaw)
    ? tsRaw
    : new Date().toISOString();

  const kind =
    stripInboxSensitiveString(String(proposal.kind || 'community-signal').toLowerCase(), 32, strippedSet) ||
    'community-signal';
  const boundary =
    stripInboxSensitiveString(String(proposal.boundary || 'external-human-social'), 96, strippedSet) ||
    'external-human-social';
  const ePatch =
    stripInboxSensitiveString(String(proposal.ePatch || '30m (social triage)'), 48, strippedSet) ||
    '30m (social triage)';
  const status =
    stripInboxSensitiveString(String(proposal.status || 'pending').toLowerCase(), 24, strippedSet) ||
    'pending';

  const record = {
    id,
    timestampIso,
    from: 'cloutchaser',
    persona: 'Viral Vic',
    kind,
    boundary,
    ePatch,
    summary: cleanSummary,
    ...(proposal.platform || proposal.source
      ? { platform: normalizeSourceLabel(proposal.platform || proposal.source) }
      : {}),
    ...(proposal.userImpact !== undefined
      ? { userImpact: Math.min(10, Math.max(1, Number(proposal.userImpact) || 7)) }
      : {}),
    ...(proposal.urgency !== undefined
      ? { urgency: Math.min(10, Math.max(1, Number(proposal.urgency) || 7)) }
      : {}),
    ...(proposal.isSafeGateFailure !== undefined
      ? { isSafeGateFailure: Boolean(proposal.isSafeGateFailure) }
      : {}),
    status,
  };

  let line = JSON.stringify(record).replace(/\r/g, '') + '\n';

  // Enforce strict `< 4096` UTF-8 bytes without splitting multi-byte UTF-8 characters (bounded O(log N) iterations)
  for (let pass = 0; pass < 32 && Buffer.byteLength(line, 'utf8') >= MAX_JSONL_BYTES && record.summary.length > 16; pass += 1) {
    const excess = Buffer.byteLength(line, 'utf8') - (MAX_JSONL_BYTES - 16);
    const targetSummaryBytes = Math.max(
      16,
      Buffer.byteLength(record.summary, 'utf8') - Math.max(excess, 32)
    );
    record.summary = truncateUtf8Exact(record.summary, targetSummaryBytes).trimEnd();
    line = JSON.stringify(record).replace(/\r/g, '') + '\n';
  }
  if (Buffer.byteLength(line, 'utf8') >= MAX_JSONL_BYTES) {
    record.boundary = record.boundary.slice(0, 32);
    record.ePatch = record.ePatch.slice(0, 24);
    record.summary = truncateUtf8Exact(record.summary, 120);
    line = JSON.stringify(record).replace(/\r/g, '') + '\n';
  }

  const bytes = Buffer.byteLength(line, 'utf8');
  const lfOnly =
    !line.includes('\r') && line.endsWith('\n') && line.indexOf('\n') === line.length - 1;

  // Fail-closed validation via hooks/ledger.js + hooks/guard.js
  const storeErr = checkCrewStoreJson(line, RAINMAKER_INBOX_FILE);
  const secretHit = findSecret(line, 'full');

  if (storeErr || secretHit || !lfOnly || bytes >= MAX_JSONL_BYTES) {
    return {
      ok: false,
      valid: false,
      readOnly: true,
      error:
        storeErr ||
        (secretHit ? `Secret detected (${secretHit.kind})` : null) ||
        (!lfOnly ? 'Record line is not LF-only single-line JSONL.' : null) ||
        `Record exceeds strict < ${MAX_JSONL_BYTES}-byte limit (${bytes} bytes).`,
      strippedCategories: Array.from(strippedSet),
      record: null,
      line: null,
      bytes,
      maxBytes: MAX_JSONL_BYTES,
      lfOnly,
    };
  }

  return {
    ok: true,
    valid: true,
    readOnly: true,
    bytes,
    maxBytes: MAX_JSONL_BYTES,
    lfOnly,
    strippedCategories: Array.from(strippedSet),
    record,
    line,
  };
}

// ---------------------------------------------------------------------------
// Safe `--out` Path Containment & Atomic Write Validation
// ---------------------------------------------------------------------------

function makeGuardError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Validate that `--out <path>` stays strictly inside `workspaceRoot`, contains no
 * `..` path traversal, no null bytes, no ancestor or leaf symlinks, and never targets
 * `.cloutchaser.json`, `.crew.json`, `.rainmaker-inbox.jsonl`, `.ai-audit/`, `.git/`,
 * or any sibling Crew store.
 */
function resolveSafeOutPath(outPath, workspaceRoot = process.cwd(), env = process.env) {
  if (typeof outPath !== 'string' || !outPath.trim() || outPath.includes('\0')) {
    throw makeGuardError(
      'ERR_UNSAFE_OUT_PATH',
      'Invalid --out path: expected non-empty path without null bytes.'
    );
  }

  const trimmed = outPath.trim();
  const rawSegments = trimmed.replace(/\\/g, '/').split('/');
  if (rawSegments.some((seg) => seg === '..')) {
    throw makeGuardError(
      'ERR_UNSAFE_OUT_PATH',
      `Refusing --out path traversal (".."): ${trimmed}`
    );
  }

  const resolvedRoot = path.resolve(workspaceRoot || process.cwd());
  const resolvedTarget = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(resolvedRoot, trimmed);

  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw makeGuardError(
      'ERR_UNSAFE_OUT_PATH',
      `Refusing --out path escaping workspace root: ${trimmed}`
    );
  }

  const canonicalizeSegment = (seg) => {
    let s = String(seg || '')
      .normalize('NFKC')
      .replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '');
    const colonIdx = s.indexOf(':');
    if (colonIdx >= 0) s = s.slice(0, colonIdx);
    let end = s.length;
    while (end > 0 && (s[end - 1] === '.' || s[end - 1] === ' ')) end -= 1;
    return s.slice(0, end).toLowerCase();
  };

  const relSegments = rel.split(path.sep).map(canonicalizeSegment);
  const baseName = relSegments[relSegments.length - 1];
  const siblingStores = getSiblingStoreSet(env);

  if (
    relSegments.includes('.ai-audit') ||
    relSegments.includes('.git') ||
    relSegments.includes('.crew') ||
    relSegments.includes('.cloutchaser-memory') ||
    baseName === CLOUTCHASER_FILE ||
    baseName === '.crew.json' ||
    baseName === RAINMAKER_INBOX_FILE ||
    siblingStores.has(baseName)
  ) {
    throw makeGuardError(
      'ERR_PROTECTED_OUT_PATH',
      `Refusing --out write to protected store/audit path: ${rel}`
    );
  }

  assertNoAncestorSymlinks(resolvedTarget, '--out report path', resolvedRoot);
  assertNotSymlinkIfExists(resolvedTarget, '--out report path', 'file');

  const displayPath = path.isAbsolute(trimmed)
    ? resolvedTarget
    : rel.split(path.sep).join('/');

  return {
    resolvedRoot,
    resolvedTarget,
    displayPath,
  };
}

function writeSafeFullReport(outPath, fullResult, workspaceRoot = process.cwd(), env = process.env) {
  const { resolvedRoot, resolvedTarget, displayPath } = resolveSafeOutPath(
    outPath,
    workspaceRoot,
    env
  );
  const fullJson = JSON.stringify(fullResult, null, 2) + '\n';
  writeAtomicNoFollow(resolvedTarget, fullJson, '--out report', 0o600, resolvedRoot);
  return {
    fullReportPath: displayPath,
    resolvedTarget,
    bytesWritten: Buffer.byteLength(fullJson, 'utf8'),
  };
}

// ---------------------------------------------------------------------------
// CLI Argument Parser & Runner
// ---------------------------------------------------------------------------

function readStdinBounded(maxBytes = MAX_STDIN_BYTES) {
  if (process.stdin.isTTY) return '';
  try {
    const chunks = [];
    let total = 0;
    const buf = Buffer.allocUnsafe(16384);
    while (true) {
      let n = 0;
      try {
        n = fs.readSync(0, buf, 0, buf.length, null);
      } catch (err) {
        if (err && err.code === 'EAGAIN') continue;
        break;
      }
      if (n === 0) break;
      total += n;
      if (total > maxBytes) {
        chunks.push(Buffer.from(buf.subarray(0, Math.max(0, n - (total - maxBytes)))));
        break;
      }
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return Buffer.concat(chunks).toString('utf8');
  } catch {
    return '';
  }
}

function parseCliArgs(argv = []) {
  const args = Array.isArray(argv) ? argv : [];
  const opts = {
    command: null,
    platform: null,
    source: null,
    title: null,
    kind: null,
    text: null,
    file: null,
    media: null,
    alt: undefined,
    foreground: null,
    background: null,
    html: null,
    compareJson: null,
    ledgerPath: null,
    cwd: null,
    out: null,
    format: 'json',
    json: true,
    toon: false,
    offline: false,
    enclave: false,
    enclaveId: null,
    maxBytes: MAX_STDOUT_BYTES,
    help: false,
    positionals: [],
  };

  let explicitJson = false;
  let explicitToon = false;
  let explicitFormat = null;

  const valueFlags = new Set([
    '--platform',
    '-p',
    '--source',
    '--title',
    '--kind',
    '--text',
    '-t',
    '--file',
    '-f',
    '--media',
    '--alt',
    '--fg',
    '--foreground',
    '--bg',
    '--background',
    '--html',
    '--compare-json',
    '--ledger',
    '--cwd',
    '--out',
    '-o',
    '--format',
    '--max-bytes',
  ]);

  for (let i = 0; i < args.length; i += 1) {
    const tok = String(args[i]);

    if (tok === '--help' || tok === '-h') {
      opts.help = true;
      continue;
    }
    if (tok === '--json') {
      explicitJson = true;
      continue;
    }
    if (tok === '--toon') {
      explicitToon = true;
      continue;
    }
    if (tok === '--offline') {
      opts.offline = true;
      continue;
    }
    if (tok === '--enclave') {
      opts.enclave = true;
      const next = args[i + 1];
      if (
        next !== undefined &&
        !String(next).startsWith('-') &&
        (opts.command !== null || !SUBCOMMANDS.has(String(next)))
      ) {
        opts.enclaveId = String(next);
        i += 1;
      }
      continue;
    }
    if (tok.startsWith('--enclave=')) {
      opts.enclave = true;
      const val = tok.slice('--enclave='.length).trim();
      if (val) opts.enclaveId = val;
      continue;
    }

    // Handle `--flag=value` syntax
    const eqIdx = tok.indexOf('=');
    let flag = tok;
    let inlineVal = null;
    if (tok.startsWith('--') && eqIdx > 2) {
      flag = tok.slice(0, eqIdx);
      inlineVal = tok.slice(eqIdx + 1);
    }

    if (valueFlags.has(flag)) {
      let val = inlineVal;
      if (val === null) {
        if (i + 1 >= args.length) {
          throw makeGuardError('ERR_MISSING_FLAG_VALUE', `Missing value for ${flag}`);
        }
        val = String(args[i + 1]);
        i += 1;
      }
      switch (flag) {
        case '--platform':
        case '-p':
          opts.platform = val;
          break;
        case '--source':
          opts.source = val;
          break;
        case '--title':
          opts.title = val;
          break;
        case '--kind':
          opts.kind = val;
          break;
        case '--text':
        case '-t':
          opts.text = val;
          break;
        case '--file':
        case '-f':
          opts.file = val;
          break;
        case '--media':
          opts.media = val;
          break;
        case '--alt':
          opts.alt = val;
          break;
        case '--fg':
        case '--foreground':
          opts.foreground = val;
          break;
        case '--bg':
        case '--background':
          opts.background = val;
          break;
        case '--html':
          opts.html = val;
          break;
        case '--compare-json':
          opts.compareJson = val;
          break;
        case '--ledger':
          opts.ledgerPath = val;
          break;
        case '--cwd':
          opts.cwd = val;
          break;
        case '--out':
        case '-o':
          opts.out = val;
          break;
        case '--format': {
          const parsedFmt = parseOutputFormatFlag(val);
          if (explicitFormat !== null && explicitFormat !== parsedFmt) {
            throw makeGuardError(
              'ERR_CONFLICTING_FLAGS',
              `Conflicting --format flags: '${explicitFormat}' vs '${parsedFmt}'.`
            );
          }
          explicitFormat = parsedFmt;
          break;
        }
        case '--max-bytes': {
          const trimmedVal = String(val || '').trim();
          const parsed = /^\d+$/.test(trimmedVal) ? Number.parseInt(trimmedVal, 10) : NaN;
          if (!Number.isInteger(parsed) || parsed < 65) {
            throw makeGuardError(
              'ERR_INVALID_FLAG_VALUE',
              `Invalid --max-bytes "${val}": expected integer >= 65`
            );
          }
          opts.maxBytes = Math.min(parsed, MAX_STDOUT_BYTES);
          break;
        }
        default:
          break;
      }
      continue;
    }

    if (tok.startsWith('-')) {
      throw makeGuardError('ERR_UNKNOWN_FLAG', `Unknown flag "${tok}"`);
    }

    if (!opts.command) {
      opts.command = tok.toLowerCase();
    } else {
      opts.positionals.push(tok);
    }
  }

  if (explicitJson && (explicitToon || explicitFormat === 'toon')) {
    throw makeGuardError(
      'ERR_CONFLICTING_FLAGS',
      'Conflicting output format flags: cannot combine --json with --format toon or --toon.'
    );
  }
  if (explicitToon && explicitFormat === 'json') {
    throw makeGuardError(
      'ERR_CONFLICTING_FLAGS',
      'Conflicting output format flags: cannot combine --toon with --format json.'
    );
  }

  opts.format = explicitFormat || (explicitToon ? 'toon' : 'json');
  opts.json = opts.format === 'json';
  opts.toon = opts.format === 'toon';

  return opts;
}

function readBoundedTextArg(opts, runtime) {
  if (typeof opts.text === 'string') return opts.text;
  if (typeof opts.file === 'string' && opts.file.trim()) {
    const resolved = path.isAbsolute(opts.file)
      ? opts.file
      : path.resolve(runtime.cwd, opts.file);
    return readRegularFileBounded(resolved, MAX_INPUT_FILE_BYTES, '--file input', null);
  }
  if (typeof runtime.stdin === 'string') return runtime.stdin;
  return readStdinBounded(MAX_STDIN_BYTES);
}

function readJsonFileArg(filePath, cwd, label) {
  const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(cwd, filePath);
  const raw = readRegularFileBounded(resolved, MAX_INPUT_FILE_BYTES, label, null);
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw makeGuardError(
      'ERR_INVALID_JSON_INPUT',
      `Failed to parse ${label} as JSON: ${err && err.message ? err.message : String(err)}`
    );
  }
}

function buildCliHelpPayload() {
  return {
    ok: true,
    command: 'help',
    maxStdoutBytes: MAX_STDOUT_BYTES,
    subcommands: [
      'lint',
      'split',
      'card',
      'og',
      'cadence',
      'triage',
      'crisis-score',
      'inbox-draft',
      'check',
    ],
    flags: [
      '--platform <id>',
      '--text <str>',
      '--file <path>',
      '--title <str>',
      '--kind <str>',
      '--media <path>',
      '--alt <str>',
      '--fg <color>',
      '--bg <color>',
      '--html <path>',
      '--compare-json <path>',
      '--json',
      '--format <json|toon>',
      '--toon',
      '--offline',
      '--enclave [id]',
      '--out <path>',
    ],
  };
}

function executeSubcommand(opts, runtime) {
  const command = opts.command || (opts.help ? 'help' : null);
  if (opts.help || command === 'help') {
    return buildCliHelpPayload();
  }
  if (!command || !SUBCOMMANDS.has(command)) {
    throw makeGuardError(
      'ERR_UNKNOWN_COMMAND',
      `Unknown subcommand "${String(command || '')}". Expected one of: lint, split, card, og, cadence, triage, crisis-score, inbox-draft, check.`
    );
  }

  const sharedOpts = {
    offline: opts.offline,
    enclave: opts.enclave,
    enclaveId: opts.enclaveId || undefined,
    cwd: runtime.cwd,
    ledgerPath: opts.ledgerPath || undefined,
    env: runtime.env,
    stopDir: runtime.cwd,
  };

  if (command === 'lint') {
    const text = readBoundedTextArg(opts, runtime);
    const compareDrafts = opts.compareJson
      ? readJsonFileArg(opts.compareJson, runtime.cwd, '--compare-json')
      : null;
    return core.lintDraft(
      {
        platform: opts.platform || 'x',
        text,
        title: opts.title,
        kind: opts.kind || 'post',
        compareDrafts,
      },
      sharedOpts
    );
  }

  if (command === 'split') {
    const text = readBoundedTextArg(opts, runtime);
    return core.splitThread(
      {
        platform: opts.platform || 'x',
        text,
      },
      sharedOpts
    );
  }

  if (command === 'card') {
    const mediaPath = opts.media
      ? path.isAbsolute(opts.media)
        ? opts.media
        : path.resolve(runtime.cwd, opts.media)
      : null;
    return core.lintCard(
      {
        mediaPath,
        platform: opts.platform || 'x',
        alt: opts.alt,
        foreground: opts.foreground,
        background: opts.background,
      },
      {
        ...sharedOpts,
        stopDir: null, // allow external absolute temp fixtures while still rejecting all symlinks
      }
    );
  }

  if (command === 'og') {
    const htmlPath = opts.html
      ? path.isAbsolute(opts.html)
        ? opts.html
        : path.resolve(runtime.cwd, opts.html)
      : opts.file
        ? path.isAbsolute(opts.file)
          ? opts.file
          : path.resolve(runtime.cwd, opts.file)
        : null;
    const html = htmlPath ? null : readBoundedTextArg(opts, runtime);
    return core.lintOpenGraphHtml(
      {
        htmlPath,
        html,
        platform: opts.platform || 'x',
      },
      {
        ...sharedOpts,
        stopDir: null,
      }
    );
  }

  if (command === 'cadence') {
    let input;
    if (opts.compareJson) {
      const parsed = readJsonFileArg(opts.compareJson, runtime.cwd, '--compare-json');
      if (typeof opts.text === 'string' || opts.file) {
        const text = readBoundedTextArg(opts, runtime);
        input = {
          platform: opts.platform || 'x',
          text,
          compareDrafts: parsed,
        };
      } else {
        input = parsed;
      }
    } else {
      const raw = readBoundedTextArg(opts, runtime);
      const trimmed = raw.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          input = JSON.parse(trimmed);
        } catch {
          input = { platform: opts.platform || 'x', text: raw };
        }
      } else {
        input = { platform: opts.platform || 'x', text: raw };
      }
    }
    return core.analyzeVoiceCadenceAndOverlap(input, sharedOpts);
  }

  if (command === 'triage') {
    const text = readBoundedTextArg(opts, runtime);
    return triageUntrustedSocialData(text, {
      platform: opts.platform,
      source: opts.source || opts.platform || 'unknown',
      kind: opts.kind || 'mention',
      cwd: runtime.cwd,
      env: runtime.env,
    });
  }

  if (command === 'crisis-score') {
    let batchInput;
    if (opts.compareJson) {
      batchInput = readJsonFileArg(opts.compareJson, runtime.cwd, '--compare-json');
    } else {
      const raw = readBoundedTextArg(opts, runtime).trim();
      if (!raw) {
        batchInput = [];
      } else if (raw.startsWith('[') || raw.startsWith('{')) {
        try {
          batchInput = JSON.parse(raw);
        } catch {
          // Support JSONL lines
          const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
          batchInput = lines.map((line) => {
            try {
              return JSON.parse(line);
            } catch {
              return line;
            }
          });
        }
      } else {
        batchInput = raw.split('\n').map((l) => l.trim()).filter(Boolean);
      }
    }
    return scoreCrisisPulseBatch(batchInput, {
      platform: opts.platform,
      source: opts.source || opts.platform || 'unknown',
      cwd: runtime.cwd,
      env: runtime.env,
    });
  }

  if (command === 'inbox-draft') {
    const raw = readBoundedTextArg(opts, runtime);
    const trimmed = raw.trim();
    let payload = raw;
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (isPlainObject(parsed)) payload = parsed;
      } catch {
        // Treat as raw summary string
      }
    }
    return buildSanitizedRainmakerInboxRecord(payload, {
      platform: opts.platform,
      source: opts.source || opts.platform || undefined,
      kind: opts.kind || undefined,
    });
  }

  // `check`: combined draft + optional card + optional OG + optional cadence comparison
  const text = readBoundedTextArg(opts, runtime);
  const compareDrafts = opts.compareJson
    ? readJsonFileArg(opts.compareJson, runtime.cwd, '--compare-json')
    : null;
  const platform = opts.platform || 'x';

  const draftRes = core.lintDraft(
    {
      platform,
      text,
      title: opts.title,
      kind: opts.kind || 'post',
      compareDrafts,
    },
    sharedOpts
  );

  let cardRes = null;
  if (opts.media || opts.alt !== undefined || opts.foreground) {
    const mediaPath = opts.media
      ? path.isAbsolute(opts.media)
        ? opts.media
        : path.resolve(runtime.cwd, opts.media)
      : null;
    cardRes = core.lintCard(
      {
        mediaPath,
        platform,
        alt: opts.alt,
        foreground: opts.foreground,
        background: opts.background,
      },
      {
        ...sharedOpts,
        stopDir: null,
      }
    );
  }

  let ogRes = null;
  if (opts.html) {
    const htmlPath = path.isAbsolute(opts.html)
      ? opts.html
      : path.resolve(runtime.cwd, opts.html);
    ogRes = core.lintOpenGraphHtml(
      {
        htmlPath,
        platform,
      },
      {
        ...sharedOpts,
        stopDir: null,
      }
    );
  }

  const humanVoice = draftRes.gates.humanVoice;
  const platformNative =
    draftRes.gates.platformNative === 'pass' &&
    (!cardRes || cardRes.gates.platformNative === 'pass') &&
    (!ogRes || ogRes.gates.platformNative === 'pass')
      ? 'pass'
      : 'fail';
  const safeToPublish =
    draftRes.gates.safeToPublish === 'pass' &&
    (!cardRes || cardRes.gates.safeToPublish === 'pass') &&
    (!ogRes || ogRes.gates.safeToPublish === 'pass')
      ? 'pass'
      : 'fail';

  const combinedErrors = [
    ...(draftRes.errors || []),
    ...(cardRes ? cardRes.errors || [] : []),
    ...(ogRes ? ogRes.errors || [] : []),
  ];
  const combinedWarnings = [
    ...(draftRes.warnings || []),
    ...(cardRes ? cardRes.warnings || [] : []),
    ...(ogRes ? ogRes.warnings || [] : []),
  ];

  return {
    ok: humanVoice === 'pass' && platformNative === 'pass' && safeToPublish === 'pass',
    command: 'check',
    platform: draftRes.platform,
    kind: draftRes.kind,
    trustStep: 1,
    confirmGate: draftRes.confirmGate,
    gates: {
      humanVoice,
      platformNative,
      safeToPublish,
    },
    draft: draftRes,
    ...(cardRes ? { card: cardRes } : {}),
    ...(ogRes ? { openGraph: ogRes } : {}),
    errors: combinedErrors,
    warnings: combinedWarnings,
  };
}

/**
 * Project tabular subcommand results into uniform primitive-object rows for
 * `--format toon` stdout receipts so TOON collapses arrays into dense
 * `key[N]{col1,col2}:` tables without altering `--json` or on-disk `--out` JSON.
 */
function projectPayloadForToon(command, payload) {
  if (!isPlainObject(payload)) return payload;

  if (command === 'crisis-score' && Array.isArray(payload.items)) {
    return {
      ...payload,
      items: payload.items.map((item) =>
        isPlainObject(item)
          ? {
              ...item,
              signals: Array.isArray(item.signals) ? item.signals.join('|') : item.signals,
            }
          : item
      ),
    };
  }

  if (command === 'split' && Array.isArray(payload.posts)) {
    return {
      ...payload,
      posts: payload.posts.map((post) =>
        isPlainObject(post)
          ? {
              ...post,
              urls: Array.isArray(post.urls) ? post.urls.join('|') : post.urls,
            }
          : post
      ),
    };
  }

  if (command === 'cadence') {
    const out = { ...payload };
    if (Array.isArray(payload.overlaps)) {
      out.overlaps = payload.overlaps.map((o) =>
        isPlainObject(o)
          ? {
              platforms: Array.isArray(o.platforms) ? o.platforms.join('|') : o.platforms,
              draftIds: Array.isArray(o.draftIds) ? o.draftIds.join('|') : o.draftIds,
              similarity: o.similarity,
              threshold: o.threshold,
              copyPasteViolation: o.copyPasteViolation,
            }
          : o
      );
    }
    if (Array.isArray(payload.repeatedHooks)) {
      out.repeatedHooks = payload.repeatedHooks.map((h) =>
        isPlainObject(h)
          ? {
              ...h,
              matchedDraftIds: Array.isArray(h.matchedDraftIds)
                ? h.matchedDraftIds.join('|')
                : h.matchedDraftIds,
            }
          : h
      );
    }
    if (Array.isArray(payload.perDraft)) {
      out.perDraft = payload.perDraft.map((d) =>
        isPlainObject(d)
          ? {
              id: d.id,
              platform: d.platform,
              openingHookStem: d.openingHookStem,
              broetryDetected: Boolean(d.broetry && d.broetry.detected),
              broetryShortBlocks: d.broetry ? d.broetry.shortSingleSentenceBlocks : 0,
              totalBlocks: d.broetry ? d.broetry.totalBlocks : 0,
              emojiBulletsDetected: Boolean(d.emojiBullets && d.emojiBullets.detected),
              emojiBulletsCount: d.emojiBullets ? d.emojiBullets.count : 0,
              symmetryDetected: Boolean(d.symmetry && d.symmetry.detected),
              symmetryReasons:
                d.symmetry && Array.isArray(d.symmetry.reasons)
                  ? d.symmetry.reasons.join('|')
                  : '',
              flags: Array.isArray(d.flags) ? d.flags.join('|') : '',
            }
          : d
      );
    }
    return out;
  }

  return payload;
}

/**
 * Execute the CLI programmatically or from `require.main === module`.
 * Guarantees valid JSON or TOON (`--format toon` / `--toon`) output strictly
 * `<= 8192` UTF-8 bytes on stdout (capped AFTER TOON encoding for maximum row density).
 */
function runCli(argv = process.argv.slice(2), io = {}) {
  const env = io.env || process.env;
  let cwd = io.cwd || process.cwd();
  let maxBytes = MAX_STDOUT_BYTES;
  const reserveNewline = Boolean(io.reserveNewline);
  const budgetFor = (limit) => (reserveNewline ? Math.max(64, limit - 1) : limit);

  try {
    const opts = parseCliArgs(argv);
    if (opts.cwd) {
      cwd = path.resolve(cwd, opts.cwd);
    }
    maxBytes = Math.min(opts.maxBytes || MAX_STDOUT_BYTES, MAX_STDOUT_BYTES);

    const runtime = {
      cwd,
      env,
      stdin: typeof io.stdin === 'string' ? io.stdin : undefined,
    };

    const fullResult = executeSubcommand(opts, runtime);
    let stdoutPayload = fullResult;

    if (opts.out) {
      const written = writeSafeFullReport(opts.out, fullResult, cwd, env);
      stdoutPayload = isPlainObject(fullResult)
        ? { ...fullResult, fullReportPath: written.fullReportPath }
        : { ok: true, result: fullResult, fullReportPath: written.fullReportPath };
    }

    const stdout =
      opts.format === 'toon'
        ? capToonPayload(projectPayloadForToon(opts.command, stdoutPayload), budgetFor(maxBytes))
        : boundJsonOutput(stdoutPayload, budgetFor(maxBytes));
    return {
      exitCode: 0,
      stdout,
      format: opts.format,
      result: fullResult,
    };
  } catch (err) {
    const errPayload = {
      ok: false,
      code: err && err.code ? String(err.code) : 'ERR_SOCIAL_GUARD',
      error: err && err.message ? String(err.message) : String(err),
      trustStep: 1,
    };
    const stdout = boundJsonOutput(errPayload, budgetFor(maxBytes));
    return {
      exitCode: 1,
      stdout,
      format: 'json',
      result: errPayload,
    };
  }
}

module.exports = {
  MAX_STDOUT_BYTES,
  MAX_QUERY_OUTPUT_BYTES,
  MAX_TOON_OUTPUT_BYTES,
  CRISIS_TYPES,
  DEFAULT_CRISIS_BATCH_THRESHOLDS,
  neutralizeUntrustedBoundary,
  triageUntrustedSocialData,
  scoreCrisisPulseBatch,
  buildSanitizedRainmakerInboxRecord,
  resolveSafeOutPath,
  writeSafeFullReport,
  parseCliArgs,
  projectPayloadForToon,
  runCli,
  // Re-export core, spec-loader, and TOON primitives for unified entrypoint consumers
  ...core,
  loadPlatformSpecs,
  getPlatformSpec,
  loadInjectionFixtures,
  listAvailableSpecs,
  boundJsonOutput,
  encodeToon,
  capToonPayload,
  estimateToonSavings,
  parseOutputFormatFlag,
};

if (require.main === module) {
  const { exitCode, stdout } = runCli(process.argv.slice(2), { reserveNewline: true });
  process.stdout.write(stdout + '\n');
  process.exit(exitCode);
}
