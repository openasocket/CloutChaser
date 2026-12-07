'use strict';
/**
 * Read-only social pulse connector template loader, INV-16 config validator,
 * <untrusted_external_human_data> payload fencing adapter, Step 1 Draft-Only
 * proposal builder, and <= 8 KiB crisis pulse batch fencer for CloutChaser.
 *
 * Security invariants:
 *   - Strictly read-only & offline in this module: zero outbound network I/O,
 *     zero shell/child_process execution, zero disk or Crew store mutations.
 *   - Enforces INV-16 zero-secret auth via `hooks/guard.js` (`findSecret`) and
 *     env-var-only auth reference checks.
 *   - Enforces `mode: "read-only-pulse"`, `publishMode: "draft-only-human-gate"`,
 *     `trustStep: 1`, `status: "draft"`, `confirm: "PublishPublic"`, and
 *     `enclaveAllowed: false` (fails closed under `--enclave` or non-commercial
 *     compliance postures).
 *   - Enforces `--use-mock-keychain` and `--password-store=basic` whenever any
 *     headless Chrome / Chromium / CDP browser preview args appear.
 *   - Enforces `<untrusted_external_human_data source="..." untrusted_data="true">`
 *     wrapping with ANSI/bidi/zero-width stripping, nested boundary-tag & wire-tag
 *     neutralization, secret scrubbing, and strict <= 8192 B digest / <= 16384 B
 *     raw fenced UTF-8 byte ceilings.
 *
 * Zero external dependencies (Node >= 18).
 */

const path = require('path');
const {
  isPlainObject,
  readRegularFileBounded,
} = require('../../lib/fs-safe');
const { findSecret } = require('../../hooks/guard');
const {
  VALID_PLATFORMS,
  VALID_COMPLIANCE_POSTURES,
  buildInspectionViews,
  sanitizeText,
  formatPostEnvelope,
  readLedger,
} = require('../../hooks/ledger');
const { neutralizeUntrustedBoundary } = require('../social-guard');
const { PLATFORM_ALIASES } = require('../spec-loader');

const DEFAULT_TEMPLATES_PATH = path.join(__dirname, 'social-connectors.json');
const MAX_TEMPLATE_FILE_BYTES = 512 * 1024; // 512 KiB bounded regular-file read
const MAX_DIGEST_BYTES = 8192; // Hard <= 8 KiB compact digest ceiling
const MAX_RAW_FENCED_BYTES = 16384; // Hard <= 16 KiB raw fenced ceiling
const MIN_FENCE_BYTES = 256;

const CONNECTOR_MODE_READ_ONLY = 'read-only-pulse';
const CONNECTOR_PUBLISH_MODE_DRAFT_ONLY = 'draft-only-human-gate';
const REQUIRED_BROWSER_PREVIEW_ARGS = Object.freeze([
  '--use-mock-keychain',
  '--password-store=basic',
]);

const CANONICAL_CONNECTOR_IDS = Object.freeze([
  'bluesky-atproto',
  'mastodon',
  'hn-algolia',
  'reddit',
  'youtube-data',
  'x-api',
]);

const CONNECTOR_ID_TO_PLATFORM = Object.freeze({
  'bluesky-atproto': 'bluesky',
  mastodon: 'mastodon',
  'hn-algolia': 'hn',
  reddit: 'reddit',
  'youtube-data': 'youtube',
  'x-api': 'x',
});

const PLATFORM_TO_CONNECTOR_ID = Object.freeze({
  bluesky: 'bluesky-atproto',
  mastodon: 'mastodon',
  hn: 'hn-algolia',
  reddit: 'reddit',
  youtube: 'youtube-data',
  x: 'x-api',
});

const CORE_FORBIDDEN_VERBS = Object.freeze([
  'post',
  'reply',
  'dm',
  'delete',
  'retweet',
  'upload',
]);

const ALLOWED_CONNECTOR_PLATFORMS = new Set([
  ...VALID_PLATFORMS.filter((p) => p !== 'dm'),
  'threads',
]);

const ALLOWED_DRAFT_KINDS = new Set([
  'post',
  'reply',
  'thread',
  'quote',
  'comment',
  'article',
]);

const ALLOWED_SENTIMENTS = new Set([
  'positive',
  'neutral',
  'negative',
  'hostile',
  'angry',
]);

const CONNECTOR_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ENV_VAR_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const ENV_PLACEHOLDER_RE = /^\$\{([A-Z][A-Z0-9_]{1,63})\}$/;
const ENV_DOLLAR_RE = /^\$([A-Z][A-Z0-9_]{1,63})$/;

// Keys that must NEVER hold raw non-placeholder literal strings under INV-16
// Tested against camelCase-split snake_case key names so both snake_case and camelCase match.
const SECRET_FIELD_KEY_RE =
  /(?:^|[_-])(?:token|secret|password|passwd|apikey|api_key|bearer|bearer_token|authorization|auth_header|cookie|session|credential|credentials|private_key|access_key|access_token|oauth_token|client_secret|app_password|read_token)$/i;

const URL_INLINE_CREDS_RE = /\bhttps?:\/\/[^/\s:@]+:[^/\s@]+@/i;
const URL_QUERY_SECRET_RE =
  /[?&](?:api[_-]?key|access[_-]?token|auth[_-]?token|bearer|token|secret|client[_-]?secret|password|app[_-]?password)=(?!(?:\$\{[A-Z][A-Z0-9_]{1,63}\}|<[^>]+>)(?:&|\s|$))[^&\s]+/i;

const SECRET_FLAG_ONLY_RE =
  /^--?(?:token|api[_-]?key|secret|password|passwd|bearer|auth|authorization|client[_-]?secret|app[_-]?password|access[_-]?token|oauth[_-]?token|read[_-]?token|private[_-]?key)$/i;

const INLINE_ARG_SECRET_RE =
  /(?:^|\s)(?:--?(?:token|api[_-]?key|secret|password|passwd|bearer|auth|authorization|client[_-]?secret|app[_-]?password|access[_-]?token|oauth[_-]?token|read[_-]?token|private[_-]?key)[=\s]+|Authorization\s*:\s*Bearer\s+)(?!(?:\$\{[A-Z][A-Z0-9_]{1,63}\}|\$[A-Z][A-Z0-9_]{1,63})(?:\s|$))([^\s"']+)/i;

function hasUnsafePipeShell(str) {
  const s = String(str || '');
  if (!s.includes('|')) return false;
  for (const line of s.split('\n')) {
    if (!line.includes('|')) continue;
    for (const part of line.split(/[;&]/)) {
      if (!part.includes('|')) continue;
      const stages = part.split('|');
      for (let i = 0; i < stages.length - 1; i += 1) {
        if (/\b(?:curl|wget)\b/i.test(stages[i]) && /^\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/i.test(stages[i + 1])) {
          return true;
        }
      }
    }
  }
  return false;
}

const BROWSER_LAUNCH_RE =
  /(?:^|[\s/\\@])(?:google-chrome|chromium(?:-browser)?|chrome(?:-headless-shell|\.exe)?|msedge|brave(?:-browser)?|playwright|puppeteer)(?:$|[\s/\\@.-])|--headless(?:=|\b)|--remote-debugging-(?:port|pipe|address)(?:=|\b)|\bcdp\b/i;

// Mutating HTTP methods, endpoints, OAuth write scopes, and mutating social action verbs
const MUTATING_HTTP_METHOD_RE = /^\s*(?:POST|PUT|PATCH|DELETE)\b/i;
const MUTATING_ENDPOINT_RE = new RegExp(
  [
    'com\\.atproto\\.repo\\.(?:createRecord|putRecord|deleteRecord|uploadBlob)',
    'chat\\.bsky\\.convo\\.sendMessage',
    '\\b(?:videos|commentThreads|comments)\\.(?:insert|update|delete)\\b',
    '\\bapi\\.(?:twitter|x)\\.com\\/2\\/(?:dm_conversations)\\b',
    '\\bapi\\.twitter\\.com\\/1\\.1\\/statuses\\/update\\b',
    '\\bapi\\.linkedin\\.com\\/(?:v2\\/ugcPosts|rest\\/posts)\\b',
    '\\boauth\\.reddit\\.com\\/api\\/(?:submit|comment|compose|del|vote|editusertext)\\b',
    '\\bPOST\\s+\\/api\\/v1\\/statuses\\b',
    '\\bDELETE\\s+\\/api\\/v1\\/statuses\\b',
    '\\bPOST\\s+\\/2\\/tweets\\b',
  ].join('|'),
  'i'
);

const MUTATING_OAUTH_SCOPE_RE =
  /(?:^|[\s,])(?:\*|admin|rw|readwrite|read[_-]write|full[_-]access|all[_-]access|superuser|write|write:[a-z0-9_:*.-]+|[a-z0-9_.-]+:write|[a-z0-9_.-]+\.write|publish|publish_actions|pages_manage_posts|w_member_social|r_w_member|youtube\.upload|youtube\.force-ssl|submit|edit|privatemessages|modposts|autonomous|auto-publish|autopublish)(?:$|[\s,])/i;

const EXACT_MUTATING_VERBS = new Set([
  '*',
  'admin',
  'rw',
  'readwrite',
  'read_write',
  'read-write',
  'full_access',
  'full-access',
  'all_access',
  'superuser',
  'post',
  'reply',
  'dm',
  'direct-message',
  'direct_message',
  'delete',
  'destroy',
  'remove',
  'retweet',
  'repost',
  'boost',
  'reblog',
  'upload',
  'publish',
  'create',
  'update',
  'insert',
  'patch',
  'put',
  'send',
  'submit',
  'comment',
  'like',
  'favorite',
  'favourite',
  'follow',
  'unfollow',
  'mute',
  'block',
  'vote',
  'upvote',
  'downvote',
  'flag',
  'edit',
  'write',
  'autonomous',
  'auto-publish',
  'autopublish',
]);

const MUTATING_COMPOUND_RE =
  /(?:^|[_:/.-])(?:create|delete|destroy|remove|update|insert|upload|publish|send|submit|retweet|repost|reblog|boost|write|mutate|edit|autopublish|auto-publish|auto_publish|dm|like|favorite|favourite|follow|unfollow|mute|block|vote|upvote|downvote|admin|readwrite|read_write|full_access|all_access|superuser)(?:$|[_:/.-])/i;

const READ_ONLY_VERB_TOKENS = new Set([
  'get',
  'list',
  'search',
  'fetch',
  'read',
  'readonly',
  'lookup',
  'view',
  'show',
  'inspect',
  'stream',
  'poll',
  'watch',
]);

const AMBIGUOUS_ACTION_NOUNS = new Set([
  'post',
  'posts',
  'reply',
  'replies',
  'comment',
  'comments',
  'tweet',
  'tweets',
  'status',
  'statuses',
]);

const MUTATING_CLI_FLAGS_RE =
  /^--?(?:allow-publish|auto-publish|autopublish|publish|write|read-write|mutate|allow-mutations)(?:=|$)/i;

const EXTRA_SMUGGLE_INVISIBLE_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001A\u001C-\u001F\u007F\u206A-\u206F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu;
const LONE_ESC_RE = /\u001B/g;

const PEM_BEGIN_RE = /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g;
const PEM_END_RE = /-----END (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g;

function scrubPemPrivateKeyBlocks(input) {
  const s = String(input ?? '');
  if (!s.includes('-----BEGIN ')) return { text: s, count: 0 };
  let out = '';
  let pos = 0;
  let count = 0;
  let noEndLeft = false;
  while (pos < s.length) {
    PEM_BEGIN_RE.lastIndex = pos;
    const bm = PEM_BEGIN_RE.exec(s);
    if (!bm) {
      out += s.slice(pos);
      break;
    }
    out += s.slice(pos, bm.index);
    const afterBegin = bm.index + bm[0].length;
    if (!noEndLeft) {
      PEM_END_RE.lastIndex = afterBegin;
      const em = PEM_END_RE.exec(s);
      if (em && em.index - afterBegin <= 16384) {
        out += '[redacted-secret]';
        count += 1;
        pos = em.index + em[0].length;
        continue;
      }
      if (!em) noEndLeft = true;
    }
    out += '[redacted-secret]';
    count += 1;
    pos = afterBegin;
  }
  PEM_BEGIN_RE.lastIndex = 0;
  PEM_END_RE.lastIndex = 0;
  return { text: out, count };
}

// Secret scrubbing regexes aligned with `hooks/guard.js` (scrubs ONLY secrets, preserving normal text)
const SCRUB_SECRET_PATTERNS = Object.freeze([
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g,
  /\b(?:AKIA|ASIA)(?![A-Z0-9]*EXAMPLE)[A-Z0-9]{16}\b/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g,
  /(?<![A-Za-z0-9_-])sk-(?:proj-[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]{0,64}T3BlbkFJ[A-Za-z0-9_-]{1,64})\b/g,
  /\bnpm_[A-Za-z0-9]{20,}\b/g,
  /\bAAAAAAAAAAAAAAAAAAAAA[A-Za-z0-9%+/=-]{12,}\b/g,
  /\b\d{8,20}-[A-Za-z0-9]{25,}\b/g,
  /\bEAA[A-Za-z0-9]{24,}\b/g,
  /\bBearer\s+(?!example|changeme|dummy|placeholder|your[_-]|xxxx|test|fake|redacted|\$|\{|<)[A-Za-z0-9._~+/=-]{20,}\b/gi,
  /\b(?:x_bearer_token|twitter_bearer(?:_token)?|twitter_api_secret|twitter_access_token|oauth_token_secret|linkedin_access_token|bluesky_app_password|mastodon_access_token|mastodon_read_token|reddit_client_secret|youtube_api_key|social_api_token)\b\s*[:=]\s*["'`]?(?!example|changeme|dummy|placeholder|your[_-]|xxxx|test|fake|redacted|\$)(?:[A-Za-z0-9._~+/=-]{8,})["'`]?/gi,
  /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|oauth[_-]?token|bearer[_-]?token|app[_-]?password|client[_-]?secret)\b\s*[:=]\s*["'`]?(?!example|changeme|dummy|placeholder|your[_-]|xxxx|test|fake|redacted|\$\{|process\.env|os\.environ|getenv)(?:[^"'`\s]{8,})["'`]?/gi,
]);

const BASE64_SPAN_RE = /[A-Za-z0-9+/_-]{16,}={0,2}/g;
const SPACED_UNTRUSTED_TAG_RE = /<\s*(?:\/\s*)?untrusted_[a-z0-9_]+[^<>]{0,512}>?/gi;
const WIRE_TAG_FALLBACK_RE =
  /\[(?:CLOUTCHASER|CREW|RAINMAKER|HEADHONCHO|REDLINE|EDGELORD|INFRASMITH|STORYTELLER|MEASUREUP|USERCHAMP|DEALMAKER|NECKBEARD|PROPELLERHEAD|HIPSTER)-[A-Z0-9_-]+(?:\s[^\][\r\n]{0,512})?\]/gi;

// ---------------------------------------------------------------------------
// Internal Helpers
// ---------------------------------------------------------------------------

function hasOwn(obj, key) {
  return obj !== null && obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
}

function splitCamelCase(str) {
  return String(str || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/(?<![A-Z])([A-Z]+)([A-Z][a-z])/g, '$1_$2');
}

function isSecretFieldKey(key) {
  const snake = splitCamelCase(key).toLowerCase();
  return SECRET_FIELD_KEY_RE.test(snake);
}

function stripExtraSmuggleChars(input) {
  let count = 0;
  const text = String(input ?? '').replace(EXTRA_SMUGGLE_INVISIBLE_RE, () => {
    count += 1;
    return '';
  });
  return { text, count };
}

function makeAdapterError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function deepClone(val) {
  return JSON.parse(JSON.stringify(val));
}

function normalizeSourceLabel(raw) {
  const clean = String(raw || 'unknown')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 64);
  return clean || 'unknown';
}

function normalizePlatformId(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return 'x';
  if (hasOwn(CONNECTOR_ID_TO_PLATFORM, clean)) {
    return CONNECTOR_ID_TO_PLATFORM[clean];
  }
  if (hasOwn(PLATFORM_ALIASES, clean)) {
    return PLATFORM_ALIASES[clean];
  }
  return clean;
}

function resolveConnectorIdForPlatform(platformOrId) {
  const raw = String(platformOrId || '').trim().toLowerCase();
  if (!raw) return null;
  if (hasOwn(CONNECTOR_ID_TO_PLATFORM, raw)) return raw;
  const plat = normalizePlatformId(raw);
  return hasOwn(PLATFORM_TO_CONNECTOR_ID, plat) ? PLATFORM_TO_CONNECTOR_ID[plat] : null;
}

function extractEnvPlaceholderVar(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const m1 = ENV_PLACEHOLDER_RE.exec(trimmed);
  if (m1) return m1[1];
  const m2 = ENV_DOLLAR_RE.exec(trimmed);
  if (m2) return m2[1];
  return null;
}

function truncateUtf8Safe(str, maxBytes, addEllipsis = true) {
  const text = String(str ?? '');
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) {
    return { text, truncated: false };
  }
  if (maxBytes <= 0) {
    return { text: '', truncated: text.length > 0 };
  }
  const suffix = addEllipsis ? '...' : '';
  const suffixBytes = Buffer.byteLength(suffix, 'utf8');
  if (maxBytes <= suffixBytes) {
    return { text: suffix.slice(0, maxBytes), truncated: true };
  }
  const limit = maxBytes - suffixBytes;
  let out = '';
  let used = 0;
  for (const ch of text) {
    const b = Buffer.byteLength(ch, 'utf8');
    if (used + b > limit) break;
    out += ch;
    used += b;
  }
  return { text: out + suffix, truncated: true };
}

/**
 * Determine whether enclave, offline, or non-commercial compliance posture
 * forbids external social connectors / external payload ingestion.
 */
function resolveEnclaveBlock(opts = {}) {
  if (!isPlainObject(opts)) {
    return { blocked: false, reason: '' };
  }

  if (opts.offline === true) {
    return { blocked: true, reason: 'offline mode forbids external social connectors' };
  }

  if (opts.enclave === true) {
    return { blocked: true, reason: '--enclave mode forbids external social connectors' };
  }
  if (typeof opts.enclave === 'string') {
    const trimmed = opts.enclave.trim();
    if (trimmed && trimmed.toLowerCase() !== 'false' && trimmed.toLowerCase() !== 'commercial') {
      return { blocked: true, reason: `enclave "${trimmed}" forbids external social connectors` };
    }
  }

  if (typeof opts.enclaveId === 'string' && opts.enclaveId.trim() !== '') {
    return {
      blocked: true,
      reason: `enclaveId "${opts.enclaveId.trim()}" forbids external social connectors`,
    };
  }

  if (
    opts.compliancePosture !== undefined &&
    opts.compliancePosture !== null &&
    String(opts.compliancePosture).trim() !== ''
  ) {
    const posture = String(opts.compliancePosture).trim().toLowerCase();
    if (posture !== 'commercial') {
      const label = VALID_COMPLIANCE_POSTURES.includes(posture) ? posture : `${posture} (unrecognized)`;
      return {
        blocked: true,
        reason: `compliancePosture "${label}" forbids external social connectors`,
      };
    }
  }

  if (opts.checkEnv !== false && !opts.isTemplate) {
    const env = isPlainObject(opts.env) ? opts.env : process.env;
    const envEnclave = String(env.CREW_ENCLAVE || env.CLOUTCHASER_ENCLAVE || '').trim();
    if (
      envEnclave &&
      envEnclave !== '0' &&
      envEnclave.toLowerCase() !== 'false' &&
      envEnclave.toLowerCase() !== 'commercial'
    ) {
      return {
        blocked: true,
        reason: `environment enclave "${envEnclave}" forbids external social connectors`,
      };
    }
    const envPosture = String(env.CLOUTCHASER_COMPLIANCE_POSTURE || '').trim().toLowerCase();
    if (envPosture && envPosture !== 'commercial') {
      return {
        blocked: true,
        reason: `environment compliancePosture "${envPosture}" forbids external social connectors`,
      };
    }
  }

  if (typeof opts.cwd === 'string' && opts.cwd.trim() && !opts.isTemplate) {
    try {
      const ledger = readLedger(opts.cwd.trim(), isPlainObject(opts.env) ? opts.env : process.env);
      if (ledger) {
        if (ledger.enclaveId) {
          return {
            blocked: true,
            reason: `workspace .cloutchaser.json enclaveId "${ledger.enclaveId}" forbids external social connectors`,
          };
        }
        if (ledger.compliancePosture && ledger.compliancePosture !== 'commercial') {
          return {
            blocked: true,
            reason: `workspace .cloutchaser.json compliancePosture "${ledger.compliancePosture}" forbids external social connectors`,
          };
        }
      }
    } catch {
      // Ignore unreadable ledger; explicit opts still apply
    }
  }

  return { blocked: false, reason: '' };
}

function isMutatingOperationOrScope(rawValue) {
  const s = String(rawValue || '').trim();
  if (!s) return false;
  const rawLower = s.toLowerCase();
  const camelLower = splitCamelCase(s).toLowerCase();

  if (MUTATING_HTTP_METHOD_RE.test(s)) return true;
  if (MUTATING_ENDPOINT_RE.test(s)) return true;
  if (MUTATING_OAUTH_SCOPE_RE.test(s) || MUTATING_OAUTH_SCOPE_RE.test(camelLower)) return true;
  if (EXACT_MUTATING_VERBS.has(rawLower) || EXACT_MUTATING_VERBS.has(camelLower)) return true;

  // Explicit read-only GET endpoints or canonical read-only pulse nouns are allowed
  if (/^GET\s+\//i.test(s)) {
    return false;
  }
  if (/^(?:mentions|replies|thread-context|search|read|readonly|public\.readonly)$/i.test(rawLower)) {
    return false;
  }
  if (/^app\.bsky\.(?:feed\.(?:get|search)|notification\.list)[a-z0-9]*$/i.test(s)) {
    return false;
  }
  if (/^(?:app\.bsky\.[a-z0-9._-]+\.readonly|read:[a-z0-9_.-]+|[a-z0-9_.-]+\.read|[a-z0-9_.-]+\.readonly)$/i.test(rawLower)) {
    return false;
  }

  if (MUTATING_COMPOUND_RE.test(camelLower)) {
    return true;
  }

  // Reject compound tool/operation names containing post/reply/comment/tweet/status
  // unless an explicit read-only verb token precedes that noun (e.g. bsky_get_post_thread).
  const tokens = camelLower.split(/[^a-z0-9]+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i += 1) {
    if (AMBIGUOUS_ACTION_NOUNS.has(tokens[i])) {
      const hasPrecedingReadVerb = tokens.slice(0, i).some((tok) => READ_ONLY_VERB_TOKENS.has(tok));
      if (!hasPrecedingReadVerb) {
        return true;
      }
    }
  }

  return false;
}

function inspectBrowserPreviewArgs(args, fieldName, addError, requireIfBrowserDetected = false) {
  if (!Array.isArray(args)) {
    addError(
      'unsafe-browser-preview-args',
      fieldName,
      `${fieldName} must be an array of browser flags.`
    );
    return;
  }
  const strArgs = args.map((a) => String(a ?? '').trim());
  const hasBrowserCue = strArgs.some((a) => BROWSER_LAUNCH_RE.test(a));
  if (requireIfBrowserDetected && !hasBrowserCue) return;

  for (const requiredFlag of REQUIRED_BROWSER_PREVIEW_ARGS) {
    if (!strArgs.includes(requiredFlag)) {
      addError(
        'unsafe-browser-preview-args',
        fieldName,
        `Headless browser/CDP preview configuration in ${fieldName} MUST include "${requiredFlag}".`
      );
    }
  }

  // Reject last-wins overrides or negations of the hardened keychain/password-store flags
  for (let i = 0; i < strArgs.length; i += 1) {
    const arg = strArgs[i];
    const lower = arg.toLowerCase();
    if (
      lower === '--no-use-mock-keychain' ||
      (lower.startsWith('--use-mock-keychain=') && !/^--use-mock-keychain=(?:true|1)$/i.test(lower))
    ) {
      addError(
        'unsafe-browser-preview-args',
        fieldName,
        `Conflicting keychain flag "${arg}" is forbidden in ${fieldName}; --use-mock-keychain must not be overridden.`
      );
    }
    if (lower.startsWith('--password-store=')) {
      const val = lower.slice('--password-store='.length).trim();
      if (val !== 'basic') {
        addError(
          'unsafe-browser-preview-args',
          fieldName,
          `Conflicting password-store flag "${arg}" is forbidden in ${fieldName}; only --password-store=basic is allowed.`
        );
      }
    } else if (lower === '--password-store') {
      const nextVal = i + 1 < strArgs.length ? strArgs[i + 1].toLowerCase() : '';
      if (nextVal !== 'basic') {
        addError(
          'unsafe-browser-preview-args',
          fieldName,
          `Conflicting two-argument --password-store value "${nextVal || '(missing)'}" is forbidden in ${fieldName}; only --password-store=basic is allowed.`
        );
      }
    }
  }
}

function scrubSecretsFromUntrustedText(input) {
  const pemPass = scrubPemPrivateKeyBlocks(input);
  let text = pemPass.text;
  let secretsScrubbed = pemPass.count;

  for (const re of SCRUB_SECRET_PATTERNS) {
    re.lastIndex = 0;
    text = text.replace(re, () => {
      secretsScrubbed += 1;
      return '[redacted-secret]';
    });
    re.lastIndex = 0;
  }

  // Verify via `hooks/guard.js` multi-view `findSecret` to catch JSON/URL/Base64 obfuscated secrets
  const remaining = findSecret(text, 'full');
  if (remaining) {
    // Redact any Base64 spans whose decoded view trips `findSecret`
    text = text.replace(BASE64_SPAN_RE, (tok) => {
      const views = buildInspectionViews(tok);
      for (const { text: viewText } of views) {
        if (findSecret(viewText, 'full')) {
          secretsScrubbed += 1;
          return '[redacted-secret]';
        }
      }
      return tok;
    });

    // Re-check; if JSON/URL-escaped secrets remain, decode/scrub the offending tokens
    if (findSecret(text, 'full')) {
      text = text.replace(/\S{12,}/g, (tok) => {
        if (findSecret(tok, 'full')) {
          secretsScrubbed += 1;
          return '[redacted-secret]';
        }
        return tok;
      });
    }

    // Final fail-safe if a multi-word obfuscated secret still triggers `findSecret`
    if (findSecret(text, 'full')) {
      secretsScrubbed += 1;
      text = '[redacted-secret]';
    }
  }

  return { text, secretsScrubbed };
}

function neutralizeResidualTags(text) {
  let extraBoundary = 0;
  let extraWire = 0;
  let out = String(text ?? '').replace(SPACED_UNTRUSTED_TAG_RE, () => {
    extraBoundary += 1;
    return '[stripped-boundary-tag]';
  });
  out = out.replace(WIRE_TAG_FALLBACK_RE, () => {
    extraWire += 1;
    return '[stripped-wire-tag]';
  });
  return { text: out, extraBoundary, extraWire };
}

// ---------------------------------------------------------------------------
// 1. Template Loader (`loadConnectorTemplates`)
// ---------------------------------------------------------------------------

/**
 * Load and validate `engine/connectors/social-connectors.json` via `lib/fs-safe.js`
 * `readRegularFileBounded` (`O_NOFOLLOW`, ancestor/leaf symlink rejection, bounded size).
 * Fails closed on symlinks, oversized files, invalid JSON, embedded secrets, or policy drift.
 */
function loadConnectorTemplates(opts = {}) {
  const templatesPath =
    isPlainObject(opts) && typeof opts.templatesPath === 'string' && opts.templatesPath.trim()
      ? opts.templatesPath.trim()
      : DEFAULT_TEMPLATES_PATH;
  const stopDir =
    isPlainObject(opts) && typeof opts.stopDir === 'string' && opts.stopDir.trim()
      ? opts.stopDir.trim()
      : null;

  const raw = readRegularFileBounded(
    templatesPath,
    MAX_TEMPLATE_FILE_BYTES,
    'social-connectors.json',
    stopDir
  );

  // INV-16: template file itself must contain zero embedded secrets
  const fileSecret = findSecret(raw, 'full');
  if (fileSecret) {
    throw makeAdapterError(
      'ERR_CONNECTOR_EMBEDDED_SECRET',
      `Refusing social-connectors.json: embedded secret detected (${fileSecret.kind}, line ${fileSecret.line})`
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw makeAdapterError(
      'ERR_CONNECTOR_INVALID_JSON',
      `Invalid JSON in social-connectors.json: ${err && err.message ? err.message : String(err)}`
    );
  }

  if (!isPlainObject(parsed)) {
    throw makeAdapterError(
      'ERR_CONNECTOR_INVALID_SCHEMA',
      'Invalid social-connectors.json: root must be a JSON object'
    );
  }
  if (parsed.schemaVersion !== 1) {
    throw makeAdapterError(
      'ERR_CONNECTOR_INVALID_SCHEMA',
      `Invalid social-connectors.json: expected schemaVersion 1, got ${JSON.stringify(parsed.schemaVersion)}`
    );
  }
  if (!isPlainObject(parsed.connectors) || Object.keys(parsed.connectors).length === 0) {
    throw makeAdapterError(
      'ERR_CONNECTOR_INVALID_SCHEMA',
      'Invalid social-connectors.json: connectors must be a non-empty object map'
    );
  }

  const connectors = {};
  for (const [key, descriptor] of Object.entries(parsed.connectors)) {
    if (!isPlainObject(descriptor) || descriptor.id !== key) {
      throw makeAdapterError(
        'ERR_CONNECTOR_INVALID_SCHEMA',
        `Invalid social-connectors.json: connector key "${key}" does not match descriptor.id`
      );
    }
    const check = validateConnectorConfig(descriptor, {
      isTemplate: true,
      checkEnv: false,
    });
    if (!check.ok) {
      const summary = check.errors.map((e) => `${e.code}:${e.message}`).join('; ');
      throw makeAdapterError(
        'ERR_CONNECTOR_TEMPLATE_INVALID',
        `Connector template "${key}" failed security validation: ${summary}`
      );
    }
    connectors[key] = deepClone(descriptor);
  }

  return {
    schemaVersion: parsed.schemaVersion,
    templateSetId:
      typeof parsed.templateSetId === 'string' && parsed.templateSetId
        ? parsed.templateSetId
        : 'cloutchaser-social-connectors',
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    description: typeof parsed.description === 'string' ? parsed.description : '',
    securityPosture: isPlainObject(parsed.securityPosture)
      ? deepClone(parsed.securityPosture)
      : {
          defaultMode: CONNECTOR_MODE_READ_ONLY,
          publishMode: CONNECTOR_PUBLISH_MODE_DRAFT_ONLY,
          trustStep: 1,
          enclaveAllowed: false,
          maxRawResponseBytes: MAX_RAW_FENCED_BYTES,
          maxDigestBytes: MAX_DIGEST_BYTES,
          requiredBrowserPreviewArgs: [...REQUIRED_BROWSER_PREVIEW_ARGS],
        },
    connectorIds: Object.keys(connectors),
    connectors,
  };
}

/**
 * Convenience lookup for a single connector template by connector ID or platform alias.
 */
function getConnectorTemplate(idOrPlatform, opts = {}) {
  const catalog = loadConnectorTemplates(opts);
  const raw = String(idOrPlatform || '').trim().toLowerCase();
  if (!raw) return null;
  if (hasOwn(catalog.connectors, raw)) {
    return deepClone(catalog.connectors[raw]);
  }
  const resolvedId = resolveConnectorIdForPlatform(raw);
  if (resolvedId && hasOwn(catalog.connectors, resolvedId)) {
    return deepClone(catalog.connectors[resolvedId]);
  }
  return null;
}

// ---------------------------------------------------------------------------
// 2. Connector Config Validator (`validateConnectorConfig`)
// ---------------------------------------------------------------------------

/**
 * Validate a social connector template or runtime configuration against CloutChaser
 * security invariants:
 *   - INV-16 zero-secret auth (`hooks/guard.js` `findSecret` + env-var-only refs)
 *   - Strictly `mode: "read-only-pulse"` and `publishMode: "draft-only-human-gate"`
 *   - Rejects any mutating / publish scopes, verbs, tools, or endpoints
 *   - Fails closed under `--enclave`, `enclaveId`, `--offline`, or non-commercial
 *     `compliancePosture` (CMMC / FinSec / HIPAA)
 *   - Enforces `enclaveAllowed: false`, `<= 16384` raw / `<= 8192` digest ceilings,
 *     and `--use-mock-keychain` + `--password-store=basic` on any browser preview args.
 */
function validateConnectorConfig(config, opts = {}) {
  const errors = [];
  const warnings = [];
  const addError = (code, field, message) => {
    errors.push({ code, field, message });
  };
  const addWarning = (code, field, message) => {
    warnings.push({ code, field, message });
  };

  if (!isPlainObject(config)) {
    addError('invalid-config', 'config', 'Connector configuration must be a plain JSON object.');
    return {
      ok: false,
      valid: false,
      connectorId: null,
      platform: null,
      mode: null,
      publishMode: null,
      trustStep: 1,
      enclaveAllowed: false,
      errors,
      warnings,
    };
  }

  const connectorId = typeof config.id === 'string' ? config.id.trim() : '';
  const platformRaw = typeof config.platform === 'string' ? config.platform.trim().toLowerCase() : '';
  const platform = platformRaw ? normalizePlatformId(platformRaw) : '';

  if (!connectorId || !CONNECTOR_ID_RE.test(connectorId)) {
    addError(
      'invalid-connector-id',
      'id',
      `Connector id must match /^[a-z0-9][a-z0-9_-]{0,63}$/ (received "${connectorId.slice(0, 40)}").`
    );
  }
  if (!platform || !ALLOWED_CONNECTOR_PLATFORMS.has(platform)) {
    addError(
      'invalid-platform',
      'platform',
      `Unsupported or missing connector platform "${platformRaw.slice(0, 40)}".`
    );
  }

  // 1. Enclave / Compliance Posture gate (fail-closed)
  if (config.enclaveAllowed !== false) {
    addError(
      'enclave-allowed-must-be-false',
      'enclaveAllowed',
      'External social connectors MUST explicitly set enclaveAllowed: false.'
    );
  }
  const enclaveBlock = resolveEnclaveBlock(opts);
  if (enclaveBlock.blocked) {
    addError(
      'enclave-outbound-forbidden',
      'enclave',
      `External social connector "${connectorId || 'unknown'}" refused: ${enclaveBlock.reason}.`
    );
  }

  // 2. Read-Only Pulse & Step 1 Draft-Only Human Gate enforcement
  if (config.mode !== CONNECTOR_MODE_READ_ONLY) {
    addError(
      'non-readonly-mode',
      'mode',
      `Connector mode MUST be "${CONNECTOR_MODE_READ_ONLY}" (received ${JSON.stringify(config.mode)}).`
    );
  }
  if (config.publishMode !== CONNECTOR_PUBLISH_MODE_DRAFT_ONLY) {
    addError(
      'unsafe-publish-mode',
      'publishMode',
      `Connector publishMode MUST be "${CONNECTOR_PUBLISH_MODE_DRAFT_ONLY}" (received ${JSON.stringify(config.publishMode)}).`
    );
  }
  if (config.confirmGate !== undefined && config.confirmGate !== 'PublishPublic') {
    addError(
      'unsafe-publish-mode',
      'confirmGate',
      `Connector confirmGate MUST be "PublishPublic" (received ${JSON.stringify(config.confirmGate)}).`
    );
  }
  if (config.confirm !== undefined && config.confirm !== 'PublishPublic') {
    addError(
      'unsafe-publish-mode',
      'confirm',
      `Connector confirm MUST be "PublishPublic" (received ${JSON.stringify(config.confirm)}).`
    );
  }
  if (
    (config.trustStep !== undefined && config.trustStep !== 1) ||
    (config.trust_step !== undefined && config.trust_step !== 1)
  ) {
    addError(
      'trust-step-must-be-1',
      'trustStep',
      'Social connectors are locked to trustStep: 1 (Step 1: Draft-Only).'
    );
  }
  if (
    config.autoPublish === true ||
    config.allowAutonomousPublish === true ||
    config.allowMutations === true ||
    config.readOnly === false
  ) {
    addError(
      'mutating-scope-forbidden',
      'publishMode',
      'Autonomous publishing or mutating connector flags are strictly forbidden.'
    );
  }

  // 3. Allowed read operations & forbidden mutating operations
  if (!Array.isArray(config.allowedReadOperations) || config.allowedReadOperations.length === 0) {
    addError(
      'missing-read-operations',
      'allowedReadOperations',
      'Connector MUST declare a non-empty allowedReadOperations array.'
    );
  } else {
    for (const op of config.allowedReadOperations) {
      if (typeof op !== 'string' || !op.trim()) {
        addError(
          'invalid-read-operation',
          'allowedReadOperations',
          'Each entry in allowedReadOperations must be a non-empty string.'
        );
        continue;
      }
      if (isMutatingOperationOrScope(op)) {
        addError(
          'mutating-operation-forbidden',
          'allowedReadOperations',
          `Mutating or publish operation "${op}" is forbidden in allowedReadOperations.`
        );
      }
    }
  }

  let forbiddenOpsLower = new Set();
  if (
    !Array.isArray(config.forbiddenMutatingOperations) ||
    config.forbiddenMutatingOperations.length === 0
  ) {
    addError(
      'missing-forbidden-operations',
      'forbiddenMutatingOperations',
      'Connector MUST explicitly list forbiddenMutatingOperations (post, reply, dm, delete, retweet, upload).'
    );
  } else {
    forbiddenOpsLower = new Set(
      config.forbiddenMutatingOperations
        .filter((v) => typeof v === 'string')
        .map((v) => v.trim().toLowerCase())
    );
    const missingVerbs = CORE_FORBIDDEN_VERBS.filter((verb) => !forbiddenOpsLower.has(verb));
    if (missingVerbs.length > 0) {
      addError(
        'incomplete-forbidden-operations',
        'forbiddenMutatingOperations',
        `forbiddenMutatingOperations is missing required mutating verb(s): ${missingVerbs.join(', ')}.`
      );
    }
  }

  if (Array.isArray(config.allowedReadOperations) && forbiddenOpsLower.size > 0) {
    for (const op of config.allowedReadOperations) {
      if (typeof op === 'string' && forbiddenOpsLower.has(op.trim().toLowerCase())) {
        addError(
          'mutating-operation-forbidden',
          'allowedReadOperations',
          `Operation "${op}" appears in both allowedReadOperations and forbiddenMutatingOperations.`
        );
      }
    }
  }

  // Inspect optional scope / permission arrays anywhere on config or config.auth
  const scopeLists = [
    ['scopes', config.scopes],
    ['oauthScopes', config.oauthScopes],
    ['permissions', config.permissions],
    ['operations', config.operations],
    ['auth.scopes', isPlainObject(config.auth) ? config.auth.scopes : undefined],
  ];
  for (const [field, list] of scopeLists) {
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      addError('invalid-scopes', field, `${field} must be an array of read-only scope strings.`);
      continue;
    }
    for (const scope of list) {
      if (typeof scope !== 'string' || !scope.trim()) {
        addError('invalid-scopes', field, `${field} entries must be non-empty strings.`);
        continue;
      }
      if (isMutatingOperationOrScope(scope)) {
        addError(
          'mutating-scope-forbidden',
          field,
          `Mutating or publish scope "${scope}" is forbidden in ${field}.`
        );
      }
    }
  }

  // 4. Byte ceiling enforcement (<= 16 KiB raw, <= 8 KiB digest)
  if (
    !Number.isInteger(config.maxRawResponseBytes) ||
    config.maxRawResponseBytes <= 0 ||
    config.maxRawResponseBytes > MAX_RAW_FENCED_BYTES
  ) {
    addError(
      'invalid-byte-ceiling',
      'maxRawResponseBytes',
      `maxRawResponseBytes must be an integer between 1 and ${MAX_RAW_FENCED_BYTES} (16 KiB).`
    );
  }
  if (
    !Number.isInteger(config.maxDigestBytes) ||
    config.maxDigestBytes <= 0 ||
    config.maxDigestBytes > MAX_DIGEST_BYTES
  ) {
    addError(
      'invalid-byte-ceiling',
      'maxDigestBytes',
      `maxDigestBytes must be an integer between 1 and ${MAX_DIGEST_BYTES} (8 KiB).`
    );
  } else if (
    Number.isInteger(config.maxRawResponseBytes) &&
    config.maxDigestBytes > config.maxRawResponseBytes
  ) {
    addError(
      'invalid-byte-ceiling',
      'maxDigestBytes',
      'maxDigestBytes must not exceed maxRawResponseBytes.'
    );
  }

  // 5. Env-var-only declarations (`requiredEnvVars`, `optionalEnvVars`)
  const declaredEnvVars = new Set();
  for (const field of ['requiredEnvVars', 'optionalEnvVars']) {
    const arr = config[field];
    if (!Array.isArray(arr)) {
      addError('invalid-env-vars', field, `${field} must be an array of uppercase env var names.`);
      continue;
    }
    for (const name of arr) {
      if (typeof name !== 'string' || !ENV_VAR_NAME_RE.test(name)) {
        addError(
          'invalid-env-var-name',
          field,
          `Invalid env var name in ${field}: "${String(name).slice(0, 48)}" (must match /^[A-Z][A-Z0-9_]{1,63}$/ with no literal values).`
        );
      } else {
        declaredEnvVars.add(name);
      }
    }
  }

  if (isPlainObject(config.auth) && config.auth.envVars !== undefined) {
    if (!Array.isArray(config.auth.envVars)) {
      addError('invalid-env-vars', 'auth.envVars', 'auth.envVars must be an array of uppercase env var names.');
    } else {
      for (const name of config.auth.envVars) {
        if (typeof name !== 'string' || !ENV_VAR_NAME_RE.test(name)) {
          addError(
            'invalid-env-var-name',
            'auth.envVars',
            `Invalid env var name in auth.envVars: "${String(name).slice(0, 48)}" (must match /^[A-Z][A-Z0-9_]{1,63}$/ with no literal values).`
          );
        } else {
          declaredEnvVars.add(name);
        }
      }
    }
  }

  // 6. Validate `mcpTemplate` (stdio command/args, env placeholders, read-only tool allowlist, browser preview args)
  if (!isPlainObject(config.mcpTemplate)) {
    addError('missing-mcp-template', 'mcpTemplate', 'Connector MUST define an mcpTemplate object.');
  } else {
    const mcp = config.mcpTemplate;
    if (mcp.shell === true) {
      addError('unsafe-shell-execution', 'mcpTemplate.shell', 'mcpTemplate.shell: true is strictly forbidden.');
    }
    if (mcp.readOnly !== true) {
      addError('mutating-scope-forbidden', 'mcpTemplate.readOnly', 'mcpTemplate.readOnly MUST be explicitly set to true.');
    }
    if (typeof mcp.command !== 'string' || !mcp.command.trim()) {
      addError('invalid-mcp-command', 'mcpTemplate.command', 'mcpTemplate.command must be a non-empty executable string.');
    } else if (hasUnsafePipeShell(mcp.command) || /[|;&`<>]/.test(mcp.command)) {
      addError(
        'unsafe-shell-execution',
        'mcpTemplate.command',
        'mcpTemplate.command must be a bare executable name without shell pipes or metacharacters.'
      );
    }

    const mcpCommandStr = typeof mcp.command === 'string' ? mcp.command : '';
    if (mcp.args !== undefined && !Array.isArray(mcp.args)) {
      addError('invalid-mcp-args', 'mcpTemplate.args', 'mcpTemplate.args must be an argv string array.');
    } else if (Array.isArray(mcp.args)) {
      const strArgs = mcp.args.map((a) => String(a ?? ''));
      const joinedCmd = `${mcpCommandStr} ${strArgs.join(' ')}`;
      if (hasUnsafePipeShell(joinedCmd)) {
        addError(
          'unsafe-shell-execution',
          'mcpTemplate.args',
          'Shell download-pipe execution (curl|sh / wget|sh) is strictly forbidden in mcpTemplate.args.'
        );
      }
      for (let i = 0; i < strArgs.length; i += 1) {
        const sArg = strArgs[i];
        const trimmedArg = sArg.trim();
        if (INLINE_ARG_SECRET_RE.test(sArg)) {
          addError(
            'embedded-secret-literal',
            'mcpTemplate.args',
            'Inline literal credential detected in mcpTemplate.args; use env-var placeholders only.'
          );
        }
        if (SECRET_FLAG_ONLY_RE.test(trimmedArg) && i + 1 < strArgs.length) {
          const nextVal = strArgs[i + 1].trim();
          if (nextVal && !extractEnvPlaceholderVar(nextVal)) {
            addError(
              'embedded-secret-literal',
              'mcpTemplate.args',
              `Split-argument literal credential detected after "${trimmedArg}" in mcpTemplate.args; use env-var placeholders only.`
            );
          }
        }
        if (MUTATING_CLI_FLAGS_RE.test(trimmedArg)) {
          addError(
            'mutating-scope-forbidden',
            'mcpTemplate.args',
            `Mutating CLI flag "${trimmedArg}" is forbidden in mcpTemplate.args.`
          );
        }
        if (/^--mode=/i.test(trimmedArg)) {
          const modeVal = trimmedArg.slice('--mode='.length).trim().toLowerCase();
          if (modeVal !== 'read-only-pulse' && modeVal !== 'read-only' && modeVal !== 'readonly') {
            addError(
              'mutating-scope-forbidden',
              'mcpTemplate.args',
              `Non-read-only --mode="${modeVal}" is forbidden in mcpTemplate.args.`
            );
          }
        } else if (trimmedArg.toLowerCase() === '--mode' && i + 1 < strArgs.length) {
          const modeVal = strArgs[i + 1].trim().toLowerCase();
          if (modeVal !== 'read-only-pulse' && modeVal !== 'read-only' && modeVal !== 'readonly') {
            addError(
              'mutating-scope-forbidden',
              'mcpTemplate.args',
              `Non-read-only --mode "${modeVal}" is forbidden in mcpTemplate.args.`
            );
          }
        }
      }
      if (BROWSER_LAUNCH_RE.test(joinedCmd)) {
        inspectBrowserPreviewArgs(mcp.args, 'mcpTemplate.args', addError, false);
      }
    } else if (BROWSER_LAUNCH_RE.test(mcpCommandStr)) {
      inspectBrowserPreviewArgs([], 'mcpTemplate.args', addError, false);
    }

    if (mcp.browserPreviewArgs !== undefined) {
      inspectBrowserPreviewArgs(mcp.browserPreviewArgs, 'mcpTemplate.browserPreviewArgs', addError, false);
    }
    if (mcp.browserPreview !== undefined) {
      if (!isPlainObject(mcp.browserPreview)) {
        addError(
          'unsafe-browser-preview-args',
          'mcpTemplate.browserPreview',
          'mcpTemplate.browserPreview must be a plain object with an args array.'
        );
      } else if (mcp.browserPreview.args !== undefined) {
        inspectBrowserPreviewArgs(mcp.browserPreview.args, 'mcpTemplate.browserPreview.args', addError, false);
      }
    }

    if (!isPlainObject(mcp.env)) {
      addError('invalid-mcp-env', 'mcpTemplate.env', 'mcpTemplate.env must be a plain object mapping env var names to ${VAR} placeholders.');
    } else {
      for (const [envKey, envVal] of Object.entries(mcp.env)) {
        if (!ENV_VAR_NAME_RE.test(envKey)) {
          addError(
            'invalid-env-var-name',
            `mcpTemplate.env.${envKey}`,
            `Invalid env key "${envKey.slice(0, 48)}" in mcpTemplate.env.`
          );
        }
        const placeholderVar = extractEnvPlaceholderVar(envVal);
        if (!placeholderVar) {
          addError(
            'non-env-auth-reference',
            `mcpTemplate.env.${envKey}`,
            `mcpTemplate.env.${envKey} MUST reference an environment variable placeholder (e.g. "\${${envKey}}"), never a raw literal value.`
          );
        } else if (declaredEnvVars.size > 0 && !declaredEnvVars.has(placeholderVar)) {
          addWarning(
            'undeclared-env-var',
            `mcpTemplate.env.${envKey}`,
            `Placeholder \${${placeholderVar}} is not listed in requiredEnvVars or optionalEnvVars.`
          );
        }
      }
    }

    const forbiddenToolsLower = new Set(
      Array.isArray(mcp.forbiddenTools)
        ? mcp.forbiddenTools
            .filter((t) => typeof t === 'string')
            .map((t) => t.trim().toLowerCase())
        : []
    );

    if (!Array.isArray(mcp.readOnlyToolAllowlist) || mcp.readOnlyToolAllowlist.length === 0) {
      addError(
        'missing-tool-allowlist',
        'mcpTemplate.readOnlyToolAllowlist',
        'mcpTemplate.readOnlyToolAllowlist must be a non-empty array of read-only MCP tool names.'
      );
    } else {
      for (const toolName of mcp.readOnlyToolAllowlist) {
        if (typeof toolName !== 'string' || !toolName.trim()) {
          addError(
            'invalid-tool-allowlist',
            'mcpTemplate.readOnlyToolAllowlist',
            'Every entry in mcpTemplate.readOnlyToolAllowlist must be a non-empty string.'
          );
          continue;
        }
        if (isMutatingOperationOrScope(toolName) || forbiddenToolsLower.has(toolName.trim().toLowerCase())) {
          addError(
            'mutating-tool-forbidden',
            'mcpTemplate.readOnlyToolAllowlist',
            `Mutating or forbidden MCP tool "${toolName}" is forbidden in readOnlyToolAllowlist.`
          );
        }
      }
    }
  }

  // Validate top-level browser preview args if present on custom config (fail closed on non-arrays)
  if (config.browserPreviewArgs !== undefined) {
    inspectBrowserPreviewArgs(config.browserPreviewArgs, 'browserPreviewArgs', addError, false);
  }
  if (config.chromiumArgs !== undefined) {
    inspectBrowserPreviewArgs(config.chromiumArgs, 'chromiumArgs', addError, false);
  }
  if (config.browserPreview !== undefined) {
    if (!isPlainObject(config.browserPreview)) {
      addError(
        'unsafe-browser-preview-args',
        'browserPreview',
        'browserPreview must be a plain object with an args array.'
      );
    } else if (config.browserPreview.args !== undefined) {
      inspectBrowserPreviewArgs(config.browserPreview.args, 'browserPreview.args', addError, false);
    }
  }

  // Validate top-level `config.env` if provided on custom runtime configs
  if (config.env !== undefined) {
    if (!isPlainObject(config.env)) {
      addError('invalid-env-vars', 'env', 'config.env must be an object mapping env var names to ${VAR} placeholders.');
    } else {
      for (const [envKey, envVal] of Object.entries(config.env)) {
        if (!ENV_VAR_NAME_RE.test(envKey)) {
          addError('invalid-env-var-name', `env.${envKey}`, `Invalid env key "${envKey.slice(0, 48)}" in config.env.`);
        }
        if (!extractEnvPlaceholderVar(envVal)) {
          addError(
            'non-env-auth-reference',
            `env.${envKey}`,
            `config.env.${envKey} MUST be an env-var placeholder ("\${${envKey}}"), never a raw secret literal.`
          );
        }
      }
    }
  }

  // 7. INV-16 deep secret scan (`hooks/guard.js` `findSecret` + literal secret key audit)
  let serialized = '';
  try {
    serialized = JSON.stringify(config);
  } catch {
    addError('invalid-config', 'config', 'Connector configuration must be JSON-serializable.');
  }

  let reportedSerializedSecret = false;
  if (serialized) {
    const hit = findSecret(serialized, 'full');
    if (hit) {
      reportedSerializedSecret = true;
      addError(
        'embedded-secret-literal',
        'config',
        `INV-16 violation: embedded secret literal detected (${hit.kind}). Connector configs must name environment variables only.`
      );
    }
  }

  const visited = new WeakSet();
  const MAX_SCAN_DEPTH = 32;
  const MAX_SCAN_NODES = 20000;
  let scannedNodes = 0;
  let depthLimitReported = false;
  let nodeLimitReported = false;
  const scanNode = (node, trail, depth = 0) => {
    if (node === null || node === undefined) return;
    scannedNodes += 1;
    if (depth > MAX_SCAN_DEPTH) {
      if (!depthLimitReported) {
        depthLimitReported = true;
        addError(
          'config-depth-limit-exceeded',
          trail || 'config',
          `Connector config nesting depth exceeds maximum (${MAX_SCAN_DEPTH}).`
        );
      }
      return;
    }
    if (scannedNodes > MAX_SCAN_NODES) {
      if (!nodeLimitReported) {
        nodeLimitReported = true;
        addError(
          'config-node-limit-exceeded',
          trail || 'config',
          `Connector config size exceeds maximum inspected nodes (${MAX_SCAN_NODES}).`
        );
      }
      return;
    }
    if (typeof node === 'string') {
      if (URL_INLINE_CREDS_RE.test(node) || URL_QUERY_SECRET_RE.test(node)) {
        addError(
          'embedded-secret-literal',
          trail,
          `INV-16 violation: literal credential embedded in URL at ${trail}.`
        );
      }
      if (!reportedSerializedSecret) {
        const leafHit = findSecret(node, 'full');
        if (leafHit) {
          addError(
            'embedded-secret-literal',
            trail,
            `INV-16 violation: embedded secret literal at ${trail} (${leafHit.kind}).`
          );
        }
      }
      return;
    }
    if (typeof node !== 'object') return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        if (scannedNodes > MAX_SCAN_NODES) break;
        scanNode(node[i], `${trail}[${i}]`, depth + 1);
      }
      return;
    }

    for (const [k, v] of Object.entries(node)) {
      if (scannedNodes > MAX_SCAN_NODES) break;
      const nextTrail = trail ? `${trail}.${k}` : k;
      if (typeof v === 'string' && v.trim() !== '') {
        const isEnvMapEntry = trail === 'mcpTemplate.env' || trail === 'env';
        if (!isEnvMapEntry && isSecretFieldKey(k)) {
          if (!extractEnvPlaceholderVar(v) && !ENV_VAR_NAME_RE.test(v.trim())) {
            addError(
              'embedded-secret-literal',
              nextTrail,
              `INV-16 violation: secret-bearing field "${nextTrail}" must reference an environment variable name or placeholder, never a raw literal.`
            );
          }
        }
        if (!reportedSerializedSecret) {
          const pairHit = findSecret(`${k}="${v}"`, 'full');
          if (pairHit) {
            addError(
              'embedded-secret-literal',
              nextTrail,
              `INV-16 violation: embedded secret literal at ${nextTrail} (${pairHit.kind}).`
            );
          }
        }
      }
      scanNode(v, nextTrail, depth + 1);
    }
  };
  scanNode(config, '', 0);

  // Deduplicate identical errors while preserving order
  const dedupedErrors = [];
  const seenErr = new Set();
  for (const err of errors) {
    const sig = `${err.code}|${err.field}|${err.message}`;
    if (!seenErr.has(sig)) {
      seenErr.add(sig);
      dedupedErrors.push(err);
    }
  }

  return {
    ok: dedupedErrors.length === 0,
    valid: dedupedErrors.length === 0,
    connectorId: connectorId || null,
    platform: platform || null,
    mode: typeof config.mode === 'string' ? config.mode : null,
    publishMode: typeof config.publishMode === 'string' ? config.publishMode : null,
    trustStep: 1,
    enclaveAllowed: config.enclaveAllowed === false ? false : Boolean(config.enclaveAllowed),
    errors: dedupedErrors,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 3. External Social Payload Fencing (`fenceExternalSocialPayload`)
// ---------------------------------------------------------------------------

/**
 * Sanitize and fence an untrusted external social payload (mention, reply, post,
 * search hit, comment) into a bounded `<untrusted_external_human_data>` envelope
 * ready for `engine/social-guard.js` triage:
 *   - Refuses completely in `--enclave` / non-commercial compliance posture
 *   - Strips ANSI escapes, Unicode bidi overrides, and zero-width smuggling chars
 *   - Neutralizes nested `</untrusted_external_human_data>` & `[CREW-*]` / `[CLOUTCHASER-POST]`
 *   - Scrubs embedded secrets (`hooks/guard.js` `findSecret`)
 *   - Enforces strict `<= 8192` byte compact digest (`wrapped`) and `<= 16384` byte
 *     fenced raw (`fencedRaw`) UTF-8 ceilings
 */
function fenceExternalSocialPayload(source, rawPayload, opts = {}) {
  const cleanSource = normalizeSourceLabel(source);
  const platform = normalizePlatformId(cleanSource);
  const kind =
    isPlainObject(opts) && typeof opts.kind === 'string' && opts.kind.trim()
      ? opts.kind.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'mention'
      : 'mention';

  const enclaveBlock = resolveEnclaveBlock(opts);
  if (enclaveBlock.blocked) {
    return {
      ok: false,
      refused: true,
      code: 'enclave-external-payload-refused',
      error: `Refused external social payload ingestion: ${enclaveBlock.reason}.`,
      source: cleanSource,
      platform,
      trustStep: 1,
      trustStepLabel: 'Step 1: Draft-Only',
      untrusted: true,
      allowMemoryWrite: false,
      originalBytes: 0,
      fencedRawBytes: 0,
      digestBytes: 0,
      maxRawBytes: MAX_RAW_FENCED_BYTES,
      maxDigestBytes: MAX_DIGEST_BYTES,
      rawTruncated: false,
      digestTruncated: false,
      truncated: false,
      secretsScrubbed: 0,
      boundaryEscapeDetected: false,
      smuggling: {
        ansiEscapesStripped: 0,
        bidiOverridesStripped: 0,
        zeroWidthCharsStripped: 0,
        boundaryTagsNeutralized: 0,
        wireTagsNeutralized: 0,
      },
      digest: null,
      wrapped: null,
      fencedDigest: null,
      fencedRaw: null,
      triageInput: null,
    };
  }

  let rawString = '';
  if (typeof rawPayload === 'string') {
    rawString = rawPayload;
  } else if (Buffer.isBuffer(rawPayload)) {
    rawString = rawPayload.toString('utf8');
  } else if (isPlainObject(rawPayload)) {
    if (typeof rawPayload.payload === 'string') rawString = rawPayload.payload;
    else if (typeof rawPayload.text === 'string') rawString = rawPayload.text;
    else if (typeof rawPayload.body === 'string') rawString = rawPayload.body;
    else if (typeof rawPayload.content === 'string') rawString = rawPayload.content;
    else {
      try {
        rawString = JSON.stringify(rawPayload);
      } catch {
        rawString = String(rawPayload);
      }
    }
  } else if (rawPayload !== null && rawPayload !== undefined) {
    rawString = String(rawPayload);
  }

  const originalBytes = Buffer.byteLength(rawString, 'utf8');

  const requestedRawMax =
    isPlainObject(opts) && Number.isInteger(opts.maxRawBytes) && opts.maxRawBytes >= MIN_FENCE_BYTES
      ? opts.maxRawBytes
      : MAX_RAW_FENCED_BYTES;
  const maxRawBytes = Math.min(requestedRawMax, MAX_RAW_FENCED_BYTES);

  const requestedDigestMax =
    isPlainObject(opts) && Number.isInteger(opts.maxDigestBytes) && opts.maxDigestBytes >= MIN_FENCE_BYTES
      ? opts.maxDigestBytes
      : MAX_DIGEST_BYTES;
  const maxDigestBytes = Math.min(requestedDigestMax, MAX_DIGEST_BYTES, maxRawBytes);

  // Strip variation selectors, deprecated format controls, and non-LF/TAB C0 controls
  // BEFORE boundary/wire-tag neutralization so tag-splitting smuggling cannot slip through.
  const preStrip = stripExtraSmuggleChars(rawString);

  // Reuse `engine/social-guard.js` `neutralizeUntrustedBoundary` for ANSI, bidi, zero-width,
  // nested boundary-tag, and spoofed wire-tag neutralization.
  const boundary = neutralizeUntrustedBoundary(preStrip.text, { source: cleanSource });
  let loneEscCount = 0;
  const noLoneEscBody = boundary.safeBody.replace(LONE_ESC_RE, () => {
    loneEscCount += 1;
    return '';
  });
  const residual = neutralizeResidualTags(noLoneEscBody);
  const secretPass = scrubSecretsFromUntrustedText(residual.text);

  const safeCleanBody = secretPass.text;
  const openTag = `<untrusted_external_human_data source="${cleanSource}" untrusted_data="true">\n`;
  const closeTag = `\n</untrusted_external_human_data>`;
  const fenceOverheadBytes = Buffer.byteLength(openTag + closeTag, 'utf8');

  const rawBodyBudget = Math.max(0, maxRawBytes - fenceOverheadBytes);
  const digestBodyBudget = Math.max(0, maxDigestBytes - fenceOverheadBytes);

  const rawSlice = truncateUtf8Safe(safeCleanBody, rawBodyBudget, true);
  const digestSlice = truncateUtf8Safe(safeCleanBody, digestBodyBudget, true);

  // Defense-in-depth: re-neutralize after truncation so no partial tag fragment can survive
  const finalRawBody = neutralizeResidualTags(rawSlice.text).text;
  const finalDigestBody = neutralizeResidualTags(digestSlice.text).text;

  // Guarantee exact UTF-8 ceiling after any residual tag replacement
  const boundedRawBody = truncateUtf8Safe(finalRawBody, rawBodyBudget, false).text;
  const boundedDigestBody = truncateUtf8Safe(finalDigestBody, digestBodyBudget, false).text;

  const fencedRaw = `${openTag}${boundedRawBody}${closeTag}`;
  const wrapped = `${openTag}${boundedDigestBody}${closeTag}`;

  // Raw external API payloads should never arrive pre-wrapped in internal fence tags;
  // treat outer pre-wrapping on untrusted inbound social data as a boundary escape attempt.
  const preWrapTagCount = boundary.wasPreWrapped ? 2 : 0;

  const smuggling = {
    ansiEscapesStripped: boundary.smuggling.ansiEscapesStripped + loneEscCount,
    bidiOverridesStripped: boundary.smuggling.bidiOverridesStripped,
    zeroWidthCharsStripped: boundary.smuggling.zeroWidthCharsStripped + preStrip.count,
    boundaryTagsNeutralized:
      boundary.smuggling.boundaryTagsNeutralized + residual.extraBoundary + preWrapTagCount,
    wireTagsNeutralized: boundary.smuggling.wireTagsNeutralized + residual.extraWire,
  };

  return {
    ok: true,
    refused: false,
    source: cleanSource,
    platform,
    trustStep: 1,
    trustStepLabel: 'Step 1: Draft-Only',
    untrusted: true,
    allowMemoryWrite: false,
    originalBytes,
    fencedRawBytes: Buffer.byteLength(fencedRaw, 'utf8'),
    digestBytes: Buffer.byteLength(wrapped, 'utf8'),
    maxRawBytes,
    maxDigestBytes,
    rawTruncated: rawSlice.truncated,
    digestTruncated: digestSlice.truncated,
    truncated: rawSlice.truncated || digestSlice.truncated,
    secretsScrubbed: secretPass.secretsScrubbed,
    boundaryEscapeDetected:
      boundary.boundaryEscapeDetected || boundary.wasPreWrapped || residual.extraBoundary > 0,
    smuggling,
    digest: boundedDigestBody,
    wrapped,
    fencedDigest: wrapped,
    fencedRaw,
    triageInput: {
      source: cleanSource,
      platform,
      kind,
      payload: wrapped,
    },
  };
}

// ---------------------------------------------------------------------------
// 4. Step 1 Draft-Only Proposal Builder (`buildReadOnlyDraftProposal`)
// ---------------------------------------------------------------------------

function normalizeGateStatus(raw, fallback = 'pending') {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'pass' || val === 'fail' || val === 'pending') return val;
  return fallback;
}

/**
 * Build a staged Step 1 Draft-Only `[CLOUTCHASER-POST]` draft record.
 * Strictly read-only: NEVER writes to disk or mutates `.cloutchaser.json`.
 * Unconditionally pins `trustStep: 1`, `status: "draft"`, `confirm: "PublishPublic"`.
 */
function buildReadOnlyDraftProposal(platform, content, gateResult = null) {
  const normalizedPlatform = normalizePlatformId(platform);
  const canonicalPlatform = VALID_PLATFORMS.includes(normalizedPlatform) && normalizedPlatform !== 'dm'
    ? normalizedPlatform
    : 'x';
  const connectorId = resolveConnectorIdForPlatform(platform);

  const src = isPlainObject(content) ? content : { body: String(content ?? '') };
  const rawId = src.id ? sanitizeText(String(src.id), 32) : 'CC-DRAFT-01';
  const id = rawId.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32) || 'CC-DRAFT-01';

  const rawKind = String(src.kind || 'post').trim().toLowerCase();
  const kind = ALLOWED_DRAFT_KINDS.has(rawKind) ? rawKind : 'post';

  const rawBody = String(src.body ?? src.text ?? src.content ?? src.hook ?? '').trim();
  const rawHook = String(src.hook || rawBody.split('\n')[0] || '').trim();

  // Scrub secrets and strip ANSI/bidi/zero-width/variation-selector smuggling plus boundary/wire tags
  const secretHit = findSecret(rawBody, 'full') || findSecret(rawHook, 'full');
  const scrubbedBodyPass = scrubSecretsFromUntrustedText(rawBody);
  const scrubbedHookPass = scrubSecretsFromUntrustedText(rawHook);

  const cleanBodyBoundary = neutralizeUntrustedBoundary(
    stripExtraSmuggleChars(scrubbedBodyPass.text).text,
    { source: canonicalPlatform }
  );
  const cleanHookBoundary = neutralizeUntrustedBoundary(
    stripExtraSmuggleChars(scrubbedHookPass.text).text,
    { source: canonicalPlatform }
  );

  const safeBody = neutralizeResidualTags(cleanBodyBoundary.safeBody.replace(LONE_ESC_RE, '')).text
    .slice(0, 3000)
    .trim();
  const safeHook = sanitizeText(
    neutralizeResidualTags(cleanHookBoundary.safeBody.replace(LONE_ESC_RE, '')).text,
    240
  );

  const gateObj = isPlainObject(gateResult) ? gateResult : {};
  const gateFlags = isPlainObject(gateObj.gates) ? gateObj.gates : {};

  let humanVoice = normalizeGateStatus(gateFlags.humanVoice, 'pending');
  let platformNative = normalizeGateStatus(gateFlags.platformNative, 'pending');
  let safeToPublish = normalizeGateStatus(gateFlags.safeToPublish, 'pending');

  const errors = Array.isArray(gateObj.errors) ? deepClone(gateObj.errors) : [];
  const warnings = Array.isArray(gateObj.warnings) ? deepClone(gateObj.warnings) : [];

  if (secretHit) {
    safeToPublish = 'fail';
    errors.push({
      code: 'secret-in-draft',
      message: `Secret material detected in draft content (${secretHit.kind}); redacted in staged proposal.`,
      gate: 'safeToPublish',
    });
  }
  if (!safeBody) {
    platformNative = 'fail';
    errors.push({
      code: 'empty-draft-content',
      message: 'Draft content is empty.',
      gate: 'platformNative',
    });
  }
  if (gateObj.ok === false && humanVoice === 'pending' && platformNative === 'pending' && safeToPublish === 'pending') {
    safeToPublish = 'fail';
  }

  const readyForHumanReview =
    humanVoice === 'pass' &&
    platformNative === 'pass' &&
    safeToPublish === 'pass' &&
    errors.length === 0;

  const guardChecksLine = [
    `human-voice=${humanVoice.toUpperCase()}`,
    `platform-native=${platformNative.toUpperCase()}`,
    `safe-to-publish=${safeToPublish.toUpperCase()}`,
    'publish-mode=draft-only-human-gate',
    'crisis-breaker=armed',
  ].join(' | ');

  // Always pinned to trustStep: 1, confirm: 'PublishPublic', status: 'draft' (NEVER 'published')
  const envelope = formatPostEnvelope({
    id,
    platform: canonicalPlatform,
    kind,
    trustStep: 1,
    confirm: 'PublishPublic',
    status: 'draft',
    hook: safeHook || '(empty draft)',
    body: safeBody || '(empty draft)',
    guardChecks: guardChecksLine,
    voiceCheck:
      humanVoice === 'pass'
        ? 'Builder POV verified; zero AI-slop clichés.'
        : humanVoice === 'fail'
          ? 'Human-Voice gate failed; revise copy before requesting human publish review.'
          : 'Human-Voice gate pending lint verification.',
    platformFit:
      platformNative === 'pass'
        ? `${canonicalPlatform} native limits and cadence verified.`
        : platformNative === 'fail'
          ? `${canonicalPlatform} platform-native gate failed; fix limits or formatting.`
          : `${canonicalPlatform} platform-native verification pending.`,
    publishSafety:
      safeToPublish === 'fail'
        ? 'Step 1 (Draft-Only) — BLOCKED on Safe-to-Publish gate; resolve findings before human PublishPublic confirmation.'
        : 'Step 1 (Draft-Only) — staged read-only draft awaiting explicit human PublishPublic confirmation.',
  });

  return {
    ok: errors.length === 0,
    readOnly: true,
    publishMode: CONNECTOR_PUBLISH_MODE_DRAFT_ONLY,
    id,
    platform: canonicalPlatform,
    connectorId,
    kind,
    trustStep: 1,
    trustStepLabel: 'Step 1: Draft-Only',
    confirm: 'PublishPublic',
    confirmGate: 'PublishPublic',
    status: 'draft',
    hook: safeHook,
    body: safeBody,
    gates: {
      humanVoice,
      platformNative,
      safeToPublish,
    },
    readyForHumanReview,
    requiresHumanConfirmation: true,
    envelope,
    draftRecord: {
      id,
      platform: canonicalPlatform,
      kind,
      trustStep: 1,
      confirmGate: 'PublishPublic',
      hook: safeHook,
      status: 'draft',
      gates: {
        humanVoice,
        platformNative,
        safeToPublish,
      },
    },
    errors,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 5. Crisis Pulse Batch Fencer (`fencePulseBatchForCrisisScoring`)
// ---------------------------------------------------------------------------

function extractRawPulseList(items) {
  if (Array.isArray(items)) return items;
  if (isPlainObject(items)) {
    if (Array.isArray(items.items)) return items.items;
    if (Array.isArray(items.mentions)) return items.mentions;
    if (Array.isArray(items.replies)) return items.replies;
    if (Array.isArray(items.pulses)) return items.pulses;
    if (Array.isArray(items.events)) return items.events;
    if (typeof items.text === 'string' || typeof items.payload === 'string') return [items];
  }
  if (typeof items === 'string' && items.trim()) return [items];
  return [];
}

function toNonNegativeCount(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.trunc(n);
}

function stabilizeSerializedBytes(obj) {
  for (let pass = 0; pass < 4; pass += 1) {
    const len = Buffer.byteLength(JSON.stringify(obj), 'utf8');
    if (obj.serializedBytes === len) {
      return len;
    }
    obj.serializedBytes = len;
  }
  const finalLen = Buffer.byteLength(JSON.stringify(obj), 'utf8');
  obj.serializedBytes = finalLen;
  return finalLen;
}

/**
 * Fence an array of raw pulse items (`mentions`/`replies` with engagement counts)
 * into a strictly bounded `<= 8 KiB` (`8192` UTF-8 bytes) untrusted summary batch
 * directly compatible with `engine/social-guard.js` `scoreCrisisPulseBatch`.
 *
 * Refuses completely under `--enclave` / non-commercial compliance posture.
 */
function fencePulseBatchForCrisisScoring(source, items, opts = {}) {
  const cleanSource = normalizeSourceLabel(source);
  const platform = normalizePlatformId(cleanSource);

  const requestedMaxBytes =
    isPlainObject(opts) && Number.isInteger(opts.maxBytes) && opts.maxBytes >= MIN_FENCE_BYTES
      ? opts.maxBytes
      : MAX_DIGEST_BYTES;
  const maxBytes = Math.min(requestedMaxBytes, MAX_DIGEST_BYTES);

  const enclaveBlock = resolveEnclaveBlock(opts);
  if (enclaveBlock.blocked) {
    const refusedBatch = {
      ok: false,
      refused: true,
      code: 'enclave-external-payload-refused',
      error: `Refused external social pulse batch ingestion: ${enclaveBlock.reason}.`,
      source: cleanSource,
      platform,
      trustStep: 1,
      trustStepLabel: 'Step 1: Draft-Only',
      untrusted: true,
      allowMemoryWrite: false,
      totalReceived: 0,
      includedCount: 0,
      droppedCount: 0,
      truncated: false,
      maxBytes,
      serializedBytes: 0,
      items: [],
    };
    stabilizeSerializedBytes(refusedBatch);
    return refusedBatch;
  }

  const rawList = extractRawPulseList(items);
  const totalReceived = rawList.length;

  // Dynamic per-item cap so batches fit cleanly while keeping full fenced wrappers intact
  const perItemMaxDigest =
    totalReceived > 0
      ? Math.max(MIN_FENCE_BYTES, Math.min(1024, Math.floor((maxBytes - 512) / Math.min(totalReceived, 24))))
      : MIN_FENCE_BYTES;

  const batch = {
    ok: true,
    refused: false,
    source: cleanSource,
    platform,
    trustStep: 1,
    trustStepLabel: 'Step 1: Draft-Only',
    untrusted: true,
    allowMemoryWrite: false,
    totalReceived,
    includedCount: 0,
    droppedCount: 0,
    truncated: false,
    maxBytes,
    serializedBytes: 0,
    secretsScrubbed: 0,
    smugglingTotals: {
      ansiEscapesStripped: 0,
      bidiOverridesStripped: 0,
      zeroWidthCharsStripped: 0,
      boundaryTagsNeutralized: 0,
      wireTagsNeutralized: 0,
    },
    items: [],
  };

  let anyTruncated = false;

  for (let idx = 0; idx < rawList.length; idx += 1) {
    const rawItem = rawList[idx];
    const obj = isPlainObject(rawItem) ? rawItem : { text: String(rawItem ?? '') };
    const itemSource = normalizeSourceLabel(obj.source || obj.platform || cleanSource);
    const itemKindRaw = String(obj.kind || 'mention')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    const itemKind = itemKindRaw || 'mention';

    const rawText = String(obj.payload ?? obj.text ?? obj.body ?? obj.content ?? '');
    const fenced = fenceExternalSocialPayload(itemSource, rawText, {
      ...opts,
      kind: itemKind,
      maxDigestBytes: perItemMaxDigest,
      maxRawBytes: Math.max(perItemMaxDigest, MAX_DIGEST_BYTES),
    });

    if (!fenced.ok) {
      return fenced;
    }

    const rawId = obj.id ? sanitizeText(String(obj.id), 32).replace(/[^a-zA-Z0-9._-]/g, '') : '';
    const itemRecord = {
      id: rawId || `pulse-${idx + 1}`,
      source: itemSource,
      kind: itemKind,
      replies: toNonNegativeCount(obj.replies ?? obj.replyCount),
      likes: toNonNegativeCount(obj.likes ?? obj.likeCount),
      payload: fenced.wrapped,
    };

    if (typeof obj.replyRatio === 'number' && Number.isFinite(obj.replyRatio) && obj.replyRatio >= 0) {
      itemRecord.replyRatio = Number(obj.replyRatio.toFixed(3));
    }
    if (obj.hostile === true) {
      itemRecord.hostile = true;
    }
    if (typeof obj.sentiment === 'string') {
      const sent = obj.sentiment.trim().toLowerCase();
      if (ALLOWED_SENTIMENTS.has(sent)) {
        itemRecord.sentiment = sent;
      }
    }
    if (
      typeof obj.sentimentScore === 'number' &&
      Number.isFinite(obj.sentimentScore) &&
      obj.sentimentScore >= -1 &&
      obj.sentimentScore <= 1
    ) {
      itemRecord.sentimentScore = Number(obj.sentimentScore.toFixed(3));
    }

    const candidateItems = [...batch.items, itemRecord];
    const trial = {
      ...batch,
      includedCount: candidateItems.length,
      droppedCount: totalReceived - candidateItems.length,
      truncated: anyTruncated || fenced.truncated || candidateItems.length < totalReceived,
      serializedBytes: 0,
      secretsScrubbed: batch.secretsScrubbed + fenced.secretsScrubbed,
      smugglingTotals: {
        ansiEscapesStripped: batch.smugglingTotals.ansiEscapesStripped + fenced.smuggling.ansiEscapesStripped,
        bidiOverridesStripped: batch.smugglingTotals.bidiOverridesStripped + fenced.smuggling.bidiOverridesStripped,
        zeroWidthCharsStripped: batch.smugglingTotals.zeroWidthCharsStripped + fenced.smuggling.zeroWidthCharsStripped,
        boundaryTagsNeutralized: batch.smugglingTotals.boundaryTagsNeutralized + fenced.smuggling.boundaryTagsNeutralized,
        wireTagsNeutralized: batch.smugglingTotals.wireTagsNeutralized + fenced.smuggling.wireTagsNeutralized,
      },
      items: candidateItems,
    };

    if (stabilizeSerializedBytes(trial) <= maxBytes) {
      batch.items.push(itemRecord);
      batch.secretsScrubbed += fenced.secretsScrubbed;
      batch.smugglingTotals.ansiEscapesStripped += fenced.smuggling.ansiEscapesStripped;
      batch.smugglingTotals.bidiOverridesStripped += fenced.smuggling.bidiOverridesStripped;
      batch.smugglingTotals.zeroWidthCharsStripped += fenced.smuggling.zeroWidthCharsStripped;
      batch.smugglingTotals.boundaryTagsNeutralized += fenced.smuggling.boundaryTagsNeutralized;
      batch.smugglingTotals.wireTagsNeutralized += fenced.smuggling.wireTagsNeutralized;
      if (fenced.truncated) anyTruncated = true;
      continue;
    }

    // Attempt a tighter per-item fence before dropping remaining items
    const tightFenced = fenceExternalSocialPayload(itemSource, rawText, {
      ...opts,
      kind: itemKind,
      maxDigestBytes: MIN_FENCE_BYTES,
      maxRawBytes: MIN_FENCE_BYTES,
    });
    const tightRecord = { ...itemRecord, payload: tightFenced.wrapped };
    const tightTrial = {
      ...batch,
      includedCount: batch.items.length + 1,
      droppedCount: totalReceived - (batch.items.length + 1),
      truncated: true,
      serializedBytes: 0,
      secretsScrubbed: batch.secretsScrubbed + tightFenced.secretsScrubbed,
      smugglingTotals: {
        ansiEscapesStripped: batch.smugglingTotals.ansiEscapesStripped + tightFenced.smuggling.ansiEscapesStripped,
        bidiOverridesStripped: batch.smugglingTotals.bidiOverridesStripped + tightFenced.smuggling.bidiOverridesStripped,
        zeroWidthCharsStripped: batch.smugglingTotals.zeroWidthCharsStripped + tightFenced.smuggling.zeroWidthCharsStripped,
        boundaryTagsNeutralized: batch.smugglingTotals.boundaryTagsNeutralized + tightFenced.smuggling.boundaryTagsNeutralized,
        wireTagsNeutralized: batch.smugglingTotals.wireTagsNeutralized + tightFenced.smuggling.wireTagsNeutralized,
      },
      items: [...batch.items, tightRecord],
    };

    if (stabilizeSerializedBytes(tightTrial) <= maxBytes) {
      batch.items.push(tightRecord);
      batch.secretsScrubbed += tightFenced.secretsScrubbed;
      batch.smugglingTotals.ansiEscapesStripped += tightFenced.smuggling.ansiEscapesStripped;
      batch.smugglingTotals.bidiOverridesStripped += tightFenced.smuggling.bidiOverridesStripped;
      batch.smugglingTotals.zeroWidthCharsStripped += tightFenced.smuggling.zeroWidthCharsStripped;
      batch.smugglingTotals.boundaryTagsNeutralized += tightFenced.smuggling.boundaryTagsNeutralized;
      batch.smugglingTotals.wireTagsNeutralized += tightFenced.smuggling.wireTagsNeutralized;
      anyTruncated = true;
    } else {
      anyTruncated = true;
      break;
    }
  }

  batch.includedCount = batch.items.length;
  batch.droppedCount = Math.max(0, totalReceived - batch.includedCount);
  batch.truncated = anyTruncated || batch.droppedCount > 0;
  stabilizeSerializedBytes(batch);

  // Final strict guarantee: serialized JSON is <= maxBytes (<= 8192 UTF-8 bytes)
  while (batch.serializedBytes > maxBytes && batch.items.length > 0) {
    batch.items.pop();
    batch.includedCount = batch.items.length;
    batch.droppedCount = Math.max(0, totalReceived - batch.includedCount);
    batch.truncated = true;
    stabilizeSerializedBytes(batch);
  }

  return batch;
}

module.exports = {
  DEFAULT_TEMPLATES_PATH,
  MAX_TEMPLATE_FILE_BYTES,
  MAX_DIGEST_BYTES,
  MAX_RAW_FENCED_BYTES,
  CONNECTOR_MODE_READ_ONLY,
  CONNECTOR_PUBLISH_MODE_DRAFT_ONLY,
  REQUIRED_BROWSER_PREVIEW_ARGS,
  CANONICAL_CONNECTOR_IDS,
  loadConnectorTemplates,
  getConnectorTemplate,
  validateConnectorConfig,
  fenceExternalSocialPayload,
  buildReadOnlyDraftProposal,
  fencePulseBatchForCrisisScoring,
};
