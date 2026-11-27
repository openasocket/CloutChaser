'use strict';
const _act = require('./activation');
// PreToolUse security, publish-safety, write-protection & anti-memory-poisoning guard
// for CloutChaser (Viral Vic):
//   full:     blocks hard-coded secrets (including social/OAuth/bearer tokens), immutable VIBES
//             .ai-audit/ tampering, .crew.json policy tampering, single-owner .cloutchaser.json
//             & 12-sibling Crew store violations/censorship, .rainmaker-inbox.jsonl >= 4096B or
//             CRLF writes, unconfirmed or crisis-tripped outbound publishing (file + Bash API),
//             and untrusted external/event/cross-effort memory poisoning on $CREW_CONFIG_DIR &
//             legacy .cloutchaser-memory/ paths.
//   paranoid: also blocks literal generic secret assignments and unsafe shell/code patterns
//             (curl|sh, disabled TLS verification, chmod 777, git commit/push --no-verify).
//   lite/off: does nothing. CLOUTCHASER_GUARD=0 disables completely.
// Zero external dependencies, Node >= 18.

const path = require('path');
const { readInput, readLevel, recordGuardBlock, emitDeny,   stateDir,
  defaultLevel,
} = require('./lib');
const {
  CLOUTCHASER_FILE,
  RAINMAKER_INBOX_FILE,
  MAX_JSONL_BYTES,
  CREW_PEER_FILES,
  stripInvisibleChars,
  normalizeUnicodeForGuard,
  decodeJsonEscapes,
  decodeUrlPercent,
  buildInspectionViews,
  checkSensitiveOrRegulated,
  checkCloutchaserJson,
  checkCrewStoreJson,
  readLedger,
} = require('./ledger');
const { getDynamicSiblingStores } = require('./ensemble');
const { UNTRUSTED_BOUNDARY_TAG_RE } = require('./memory');

const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

const SECRETS = [
  ['private key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/],
  ['AWS access key', /\b(?:AKIA|ASIA)(?![A-Z0-9]*EXAMPLE)[A-Z0-9]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ['Stripe live key', /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{16,}\b/],
  ['OpenAI API key', /\bsk-(?:proj-[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]*T3BlbkFJ[A-Za-z0-9_-]+)\b/],
  ['npm token', /\bnpm_[A-Za-z0-9]{20,}\b/],
  ['X/Twitter bearer token', /\bAAAAAAAAAAAAAAAAAAAAA[A-Za-z0-9%+/=-]{12,}\b/],
  ['X/Twitter OAuth access token', /\b\d{8,20}-[A-Za-z0-9]{25,}\b/],
  ['Meta/Facebook access token', /\bEAA[A-Za-z0-9]{24,}\b/],
  [
    'social OAuth/bearer token',
    /\b(?:x_bearer_token|twitter_bearer(?:_token)?|twitter_api_secret|twitter_access_token|oauth_token_secret|linkedin_access_token|bluesky_app_password|mastodon_access_token|reddit_client_secret|social_api_token)\b\s*[:=]\s*["'`]?(?!example|changeme|dummy|placeholder|your[_-]|xxxx|test|fake|redacted|\$)([A-Za-z0-9._~+/=-]{10,})["'`]?/i,
  ],
  [
    'hardcoded Bearer token',
    /\bBearer\s+(?!example|changeme|dummy|placeholder|your[_-]|xxxx|test|fake|redacted|\$|\{|<)[A-Za-z0-9._~+/=-]{24,}\b/i,
  ],
];

const GENERIC_SECRET =
  /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|oauth[_-]?token|bearer[_-]?token|app[_-]?password|client[_-]?secret)\b\s*[:=]\s*["'`]([^"'`\s]{12,})["'`]/i;
const PLACEHOLDER =
  /(example|changeme|change_me|dummy|placeholder|your[_-]|xxxx|\*\*\*\*|<[^>]+>|\$\{|process\.env|os\.environ|getenv|test|fake|redacted)/i;

const UNSAFE_CODE = [
  [
    'TLS verification turned off',
    /\bverify\s*=\s*False\b|rejectUnauthorized\s*:\s*false|InsecureSkipVerify\s*:\s*true|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|CURLOPT_SSL_VERIFYPEER\s*,\s*(?:false|0)/,
  ],
];

const UNSAFE_SHELL = [
  [
    'piping a download straight into a shell',
    /\b(?:curl|wget)\b[^|;&\n]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/,
  ],
  [
    'TLS verification turned off',
    /\bcurl\b[^\n;&|]*\s(?:-k|--insecure)\b|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|GIT_SSL_NO_VERIFY\s*=\s*(?:1|true)|\bgit\s+config\b[^\n]*http\.sslVerify\s+false/,
  ],
  ['world-writable permissions', /\bchmod\s+(?:-R\s+)?(?:0?777|a\+rwx|o\+w)\b/],
  ['skipping git hooks', /\bgit\s+(?:commit|push)\b[^\n;&|]*\s--no-verify\b/],
];

// Fail-closed immutable VIBES (.ai-audit/) provenance protection (blocks ALL writes/deletions anywhere under .ai-audit/).
const VIBES_TAMPER_SHELL = new RegExp(
  [
    '\\b(?:rm|rmdir|unlink|mv|cp|truncate|dd|shred|tee|touch|chmod|chown|chattr|install|ln|sponge)\\b[^\\n;&|]*(?:^|[\\s"\'`=/])\\.ai-audit(?:\\/[^\\s;&|"\'`]*)?(?=\\s|$|[;&|"\'`/])',
    '(?:>>?\\|?)\\s*[\'"]?(?:[^\\s;&|\'"]*\\/)?\\.ai-audit(?:\\/[^\\s;&|"\'`]*)?(?=\\s|$|[;&|"\'`])',
    '\\b(?:sed|perl|ruby)\\b[^\\n;&|]*(?:\\s-i\\S*|\\s--in-place(?:=\\S*)?)(?=\\s)[^\\n;&|]*(?:^|[\\s"\'`/])\\.ai-audit(?:\\/[^\\s;&|"\'`]*)?',
    '\\bgit\\s+(?:rm|mv|clean|checkout|restore)\\b[^\\n;&|]*(?:^|[\\s"\'`/])\\.ai-audit(?:\\/[^\\s;&|"\'`]*)?',
    '\\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|unlink(?:Sync)?|rm(?:Sync)?|rmdir(?:Sync)?|rename(?:Sync)?|truncate(?:Sync)?|createWriteStream|shutil\\.rmtree|os\\.remove|os\\.unlink|os\\.rename|write_text|write_bytes|open\\s*\\([^)]*[\'"][wax+]+[\'"])\\b[^\\n]*\\.ai-audit',
  ].join('|'),
  'i'
);

// Crew Executive policy store (.crew.json) write-protection across file tools & destructive Bash.
const CREW_POLICY_TAMPER_SHELL = new RegExp(
  [
    '\\b(?:rm|rmdir|unlink|mv|cp|truncate|dd|shred|tee|touch|chmod|chown|chattr|install|ln|sponge)\\b[^\\n;&|]*(?:^|[\\s"\'`=/])\\.crew\\.json(?=\\s|$|[;&|"\'`])',
    '(?:>>?\\|?)\\s*[\'"]?(?:[^\\s;&|\'"]*\\/)?\\.crew\\.json(?=\\s|$|[;&|"\'`])',
    '\\b(?:sed|perl|ruby)\\b[^\\n;&|]*(?:\\s-i\\S*|\\s--in-place(?:=\\S*)?)(?=\\s)[^\\n;&|]*(?:^|[\\s"\'`/])\\.crew\\.json(?=\\s|$|[;&|"\'`])',
    '\\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|unlink(?:Sync)?|rm(?:Sync)?|rename(?:Sync)?|truncate(?:Sync)?|createWriteStream|write_text|write_bytes|open\\s*\\([^)]*[\'"][wax+]+[\'"])\\b[^\\n]*\\.crew\\.json',
  ].join('|'),
  'i'
);

// Dynamic sibling Crew store protection: combines the built-in 12-sibling fallback
// with every OTHER registered persona's `storeFile` in `$CREW_CONFIG_DIR/registry/personas/*.json`.
const FALLBACK_SIBLING_STORES = Object.values(CREW_PEER_FILES).map((f) => f.toLowerCase());

function escapeRegexLiteral(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getSiblingStoreSet(env = process.env) {
  const stores = new Set(FALLBACK_SIBLING_STORES);
  try {
    for (const storeFile of getDynamicSiblingStores('cloutchaser', env)) {
      if (storeFile && storeFile !== CLOUTCHASER_FILE) {
        stores.add(storeFile.toLowerCase());
      }
    }
  } catch {
    // Fall back safely to the 12 core sibling stores if registry cannot be inspected.
  }
  stores.delete(CLOUTCHASER_FILE);
  return stores;
}

function buildSiblingStoreTamperShell(siblingStoreSet) {
  const alt = Array.from(siblingStoreSet).map(escapeRegexLiteral).join('|');
  if (!alt) return null;
  return new RegExp(
    [
      `\\b(?:rm|rmdir|unlink|mv|cp|truncate|dd|shred|tee|touch|chmod|chown|chattr|install|ln|sponge)\\b[^\\n;&|]*(?:^|[\\s"'\`=/])(${alt})(?=\\s|$|[;&|"'\`])`,
      `(?:>>?\\|?)\\s*['"]?(?:[^\\s;&|'"]*\\/)?(${alt})(?=\\s|$|[;&|"'\`])`,
      `\\b(?:sed|perl|ruby)\\b[^\\n;&|]*(?:\\s-i\\S*|\\s--in-place(?:=\\S*)?)(?=\\s)[^\\n;&|]*(?:^|[\\s"'\`/])(${alt})(?=\\s|$|[;&|"'\`])`,
      `\\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|unlink(?:Sync)?|rm(?:Sync)?|rename(?:Sync)?|truncate(?:Sync)?|createWriteStream|write_text|write_bytes|open\\s*\\([^)]*['"][wax+]+['"])\\b[^\\n]*(${alt})`,
    ].join('|'),
    'i'
  );
}

// Live social API publish endpoints blocked when unconfirmed OR when Crisis Circuit Breaker is tripped.
const LIVE_SOCIAL_PUBLISH_ENDPOINTS = [
  ['X / Twitter API v2 publish', /\bapi\.(?:twitter|x)\.com\/2\/(?:tweets|dm_conversations)\b/i],
  ['Twitter legacy status update', /\bapi\.twitter\.com\/1\.1\/statuses\/update\b/i],
  ['LinkedIn UGC publish', /\bapi\.linkedin\.com\/(?:v2\/ugcPosts|rest\/posts)\b/i],
  [
    'Bluesky ATProto createRecord',
    /(?:\bbsky\.social)?\/xrpc\/com\.atproto\.repo\.createRecord\b/i,
  ],
  ['Mastodon / Fediverse status publish', /\/api\/v1\/statuses\b/i],
  ['Reddit API submit', /\boauth\.reddit\.com\/api\/(?:submit|comment)\b/i],
  ['Meta / Facebook Graph API', /\bgraph\.facebook\.com\b/i],
];

// Protected memory buckets (preferences.jsonl & learned-skills/) across $CREW_CONFIG_DIR commercial,
// regulated enclaves, and legacy .cloutchaser-memory/ paths.
const PROTECTED_MEMORY_PATH_RE =
  /(?:^|[\s"'`=<>\/])(?:(?:enclaves\/[^/\s;&|"'`]+\/)?memory\/agents\/cloutchaser\/(?:preferences\.jsonl|learned-skills(?:\/|$|[\s;&|"'`]))|\.cloutchaser-memory\/(?:preferences|learned-skills)[^\s;&|"'`]*)/i;
const MEMORY_MUTATE_SHELL_RE =
  /(?:>>?|\b(?:tee|cp|mv|rm|rmdir|unlink|truncate|dd|shred|touch|install)\b|\bsed\b[^\n;&|]*(?:\s-i|\s--in-place)|\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|write_text|open\s*\([^)]*['"][wa]))/i;

function lineOf(text, index) {
  return String(text || '').slice(0, index).split('\n').length;
}

function normalizePosix(p) {
  return path.posix.normalize(String(p || '').replace(/\\/g, '/').trim());
}

// Normalizes path-like tokens inside a shell command to defeat `..` traversal while preserving URLs.
function normalizeShellPaths(cmd) {
  return String(cmd || '').replace(/[^\s;&|<>'"`()]+/g, (tok) => {
    if (!tok.includes('/') && !tok.includes('\\')) return tok;
    if (/^[a-z]+:\/\//i.test(tok)) return tok;
    const eqIdx = tok.indexOf('=');
    if (eqIdx > 0 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(tok.slice(0, eqIdx))) {
      return tok.slice(0, eqIdx + 1) + normalizePosix(tok.slice(eqIdx + 1));
    }
    return normalizePosix(tok);
  });
}

function targetFilePath(input) {
  const i = input || {};
  return String(i.file_path || i.notebook_path || '');
}

function payload(tool, input) {
  const i = input || {};
  switch (tool) {
    case 'Write':
      return i.content;
    case 'Edit':
      return i.new_string;
    case 'MultiEdit':
      return (i.edits || []).map((e) => e && e.new_string).join('\n');
    case 'NotebookEdit':
      return i.new_source;
    case 'Bash':
      return i.command;
    default:
      return '';
  }
}

function canonicalSegment(seg) {
  return stripInvisibleChars(String(seg || ''))
    .normalize('NFKC')
    .replace(/:.*$/, '')
    .replace(/[. ]+$/, '')
    .toLowerCase();
}

function decodePathCandidate(rawPath) {
  if (!rawPath) return '';
  const decoded = normalizeUnicodeForGuard(decodeUrlPercent(decodeJsonEscapes(String(rawPath))));
  return normalizePosix(decoded);
}

function isAiAuditPath(rawPath) {
  if (!rawPath) return false;
  const norm = decodePathCandidate(rawPath);
  const segments = norm.split('/').filter(Boolean);
  return segments.some((seg) => canonicalSegment(seg) === '.ai-audit');
}

function isCrewPolicyPath(rawPath) {
  if (!rawPath) return false;
  const norm = decodePathCandidate(rawPath);
  return canonicalSegment(path.posix.basename(norm)) === '.crew.json';
}

function matchSiblingStoreBase(rawPath, siblingStoreSet) {
  if (!rawPath) return null;
  const stores = siblingStoreSet || getSiblingStoreSet(process.env);
  const norm = decodePathCandidate(rawPath);
  const base = canonicalSegment(path.posix.basename(norm));
  return stores.has(base) ? base : null;
}

function findVibesTamper(tool, input) {
  const i = input || {};
  if (tool === 'Bash') {
    const rawCmd = String(i.command || '');
    if (!rawCmd) return null;
    const normCmd = normalizeShellPaths(normalizeUnicodeForGuard(rawCmd));
    const m = VIBES_TAMPER_SHELL.exec(normCmd);
    if (m) return { where: 'this command', line: lineOf(normCmd, m.index) };
    return null;
  }
  if (FILE_TOOLS.has(tool)) {
    const rawPath = targetFilePath(i);
    if (!rawPath) return null;
    if (isAiAuditPath(rawPath)) return { where: rawPath, line: 1 };
  }
  return null;
}

function findCrewPolicyTamper(tool, input) {
  const i = input || {};
  if (tool === 'Bash') {
    const rawCmd = String(i.command || '');
    if (!rawCmd) return null;
    const normCmd = normalizeShellPaths(normalizeUnicodeForGuard(rawCmd));
    const m = CREW_POLICY_TAMPER_SHELL.exec(normCmd);
    if (m) return { where: 'this command', line: lineOf(normCmd, m.index) };
    return null;
  }
  if (FILE_TOOLS.has(tool)) {
    const rawPath = targetFilePath(i);
    if (!rawPath) return null;
    if (isCrewPolicyPath(rawPath)) return { where: rawPath, line: 1 };
  }
  return null;
}

function findSiblingStoreTamper(tool, input, env = process.env) {
  const i = input || {};
  const siblingStores = getSiblingStoreSet(env);
  if (tool === 'Bash') {
    const rawCmd = String(i.command || '');
    if (!rawCmd) return null;
    const shellRe = buildSiblingStoreTamperShell(siblingStores);
    if (!shellRe) return null;
    const normCmd = normalizeShellPaths(normalizeUnicodeForGuard(rawCmd));
    const m = shellRe.exec(normCmd);
    if (m) {
      const store = m[1] || m[2] || m[3] || m[4] || 'sibling store';
      return { store: store.toLowerCase(), where: 'this command', line: lineOf(normCmd, m.index) };
    }
    return null;
  }
  if (FILE_TOOLS.has(tool)) {
    const rawPath = targetFilePath(i);
    if (!rawPath) return null;
    const store = matchSiblingStoreBase(rawPath, siblingStores);
    if (store) return { store, where: rawPath, line: 1 };
  }
  return null;
}

function isWorkspaceCrisisTripped(cwd, env = process.env) {
  if (env && env.CLOUTCHASER_CRISIS_TRIPPED === '1') return true;
  try {
    const ledger = readLedger(cwd || process.cwd(), env);
    return Boolean(ledger && ledger.crisisBreaker && ledger.crisisBreaker.tripped === true);
  } catch {
    return false;
  }
}

function findUnsafePublish(tool, input, env = process.env, cwd = null) {
  const i = input || {};
  const workspaceRoot =
    cwd || i.cwd || (env && env.CLOUTCHASER_CWD) || process.cwd();
  const crisisTripped = isWorkspaceCrisisTripped(workspaceRoot, env);
  const confirmed = Boolean(env && env.CLOUTCHASER_CONFIRM_PUBLISH === '1');

  if (tool === 'Bash') {
    const rawCmd = String(i.command || '');
    if (!rawCmd) return null;
    for (const [kind, re] of LIVE_SOCIAL_PUBLISH_ENDPOINTS) {
      const m = re.exec(rawCmd);
      if (m) {
        const line = lineOf(rawCmd, m.index);
        if (crisisTripped) {
          return {
            kind,
            line,
            code: 'crisis-breaker-tripped',
            detail:
              `Crisis Circuit Breaker is TRIPPED (SafeGateNonOverridable): direct live social publish to ${kind} is unconditionally blocked even with CLOUTCHASER_CONFIRM_PUBLISH=1 until cleared via /cloutchaser crisis clear`,
          };
        }
        if (!confirmed) {
          return {
            kind,
            line,
            code: 'unconfirmed-publish',
            detail:
              `direct live social publish to ${kind} requires explicit human PublishPublic / ExternalMessage confirmation (CLOUTCHASER_CONFIRM_PUBLISH=1); stage a Step 1 Draft-Only [CLOUTCHASER-POST] instead`,
          };
        }
        return null;
      }
    }
    return null;
  }

  if (FILE_TOOLS.has(tool)) {
    const rawPath = targetFilePath(i);
    if (!rawPath) return null;
    const norm = decodePathCandidate(rawPath);
    if (canonicalSegment(path.posix.basename(norm)) !== CLOUTCHASER_FILE) return null;

    const text = String(payload(tool, i) || '');
    if (!text) return null;

    if (tool === 'Write') {
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        return null; // Syntax errors are caught by checkCloutchaserJson.
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

      const payloadTripped = Boolean(parsed.crisisBreaker && parsed.crisisBreaker.tripped === true);
      const effectiveTripped = crisisTripped || payloadTripped;
      if (effectiveTripped && Number(parsed.trustLadderStep) > 1) {
        return {
          kind: '.cloutchaser.json trust step raise during crisis',
          line: 1,
          code: 'crisis-breaker-tripped',
          detail:
            'cannot raise trustLadderStep above 1 while Crisis Circuit Breaker is tripped (SafeGateNonOverridable)',
        };
      }
      if (Array.isArray(parsed.draftQueue)) {
        for (const draft of parsed.draftQueue) {
          if (!draft || typeof draft !== 'object') continue;
          if (String(draft.status || '').toLowerCase() === 'published') {
            if (effectiveTripped) {
              return {
                kind: `.cloutchaser.json publish during crisis (${draft.id || 'draft'})`,
                line: 1,
                code: 'crisis-breaker-tripped',
                detail: `cannot mark draft "${draft.id || 'unknown'}" as status="published" while Crisis Circuit Breaker is tripped`,
              };
            }
            const confirmedBy = String(draft.confirmedBy || '').trim();
            if (!confirmedBy || !confirmed) {
              return {
                kind: `.cloutchaser.json unconfirmed publish (${draft.id || 'draft'})`,
                line: 1,
                code: 'unconfirmed-publish',
                detail: `cannot mark draft "${draft.id || 'unknown'}" as status="published" without non-empty confirmedBy metadata and CLOUTCHASER_CONFIRM_PUBLISH=1`,
              };
            }
          }
        }
      }
      return null;
    }

    // Edit / MultiEdit / NotebookEdit fragment check on .cloutchaser.json
    const payloadTripped = /"tripped"\s*:\s*true\b/i.test(text);
    const effectiveTripped = crisisTripped || payloadTripped;
    const pubMatch = /"status"\s*:\s*"published"/i.exec(text);
    if (pubMatch) {
      const line = lineOf(text, pubMatch.index);
      if (effectiveTripped) {
        return {
          kind: '.cloutchaser.json publish during crisis',
          line,
          code: 'crisis-breaker-tripped',
          detail:
            'cannot set status="published" in .cloutchaser.json while Crisis Circuit Breaker is tripped',
        };
      }
      const hasConfirmedBy = /"confirmedBy"\s*:\s*"[^"\s][^"]*"/.test(text);
      if (!hasConfirmedBy || !confirmed) {
        return {
          kind: '.cloutchaser.json unconfirmed publish',
          line,
          code: 'unconfirmed-publish',
          detail:
            'cannot set status="published" in .cloutchaser.json without non-empty confirmedBy metadata and CLOUTCHASER_CONFIRM_PUBLISH=1',
        };
      }
    }
    const stepMatch = /"trustLadderStep"\s*:\s*[23]\b/.exec(text);
    if (stepMatch && effectiveTripped) {
      return {
        kind: '.cloutchaser.json trust step raise during crisis',
        line: lineOf(text, stepMatch.index),
        code: 'crisis-breaker-tripped',
        detail:
          'cannot raise trustLadderStep above 1 while Crisis Circuit Breaker is tripped (SafeGateNonOverridable)',
      };
    }
  }

  return null;
}

function findMemoryPoisoning(tool, input, env = process.env) {
  const i = input || {};
  const taintedEnv = Boolean(env && env.CLOUTCHASER_UNTRUSTED_TAINT === '1');

  if (FILE_TOOLS.has(tool)) {
    const rawPath = targetFilePath(i);
    if (!rawPath) return null;
    const norm = normalizePosix(rawPath);
    if (!PROTECTED_MEMORY_PATH_RE.test(norm)) return null;

    const text = String(payload(tool, i) || '');
    const tagMatch = UNTRUSTED_BOUNDARY_TAG_RE.exec(text);
    if (tagMatch || taintedEnv) {
      return {
        where: rawPath,
        line: tagMatch ? lineOf(text, tagMatch.index) : 1,
        reason: tagMatch
          ? `untrusted boundary tag (${tagMatch[0]}) detected in payload targeting protected memory`
          : 'CLOUTCHASER_UNTRUSTED_TAINT=1 is active while mutating protected memory',
      };
    }
    return null;
  }

  if (tool === 'Bash') {
    const rawCmd = String(i.command || '');
    if (!rawCmd) return null;
    const normCmd = normalizeShellPaths(rawCmd);
    const pathMatch = PROTECTED_MEMORY_PATH_RE.exec(normCmd);
    if (!pathMatch) return null;
    if (!MEMORY_MUTATE_SHELL_RE.test(normCmd)) return null;

    const tagMatch = UNTRUSTED_BOUNDARY_TAG_RE.exec(rawCmd);
    if (tagMatch || taintedEnv) {
      return {
        where: 'this command',
        line: tagMatch ? lineOf(rawCmd, tagMatch.index) : lineOf(normCmd, pathMatch.index),
        reason: tagMatch
          ? `untrusted boundary tag (${tagMatch[0]}) detected in Bash mutation of protected memory`
          : 'CLOUTCHASER_UNTRUSTED_TAINT=1 is active during Bash mutation of protected memory',
      };
    }
  }

  return null;
}

function findSecret(text, level) {
  const raw = String(text || '');
  if (!raw) return null;
  const views = buildInspectionViews(raw);
  for (const { view, text: viewText } of views) {
    for (const [kind, re] of SECRETS) {
      const m = re.exec(viewText);
      if (m) {
        return {
          kind: view === 'raw' ? kind : `${kind} (${view} view)`,
          line: view === 'raw' ? lineOf(raw, m.index) : 1,
          view,
        };
      }
    }
    if (level === 'paranoid') {
      const m = GENERIC_SECRET.exec(viewText);
      if (m && !PLACEHOLDER.test(m[1])) {
        return {
          kind:
            view === 'raw'
              ? 'credential assigned a literal value'
              : `credential assigned a literal value (${view} view)`,
          line: view === 'raw' ? lineOf(raw, m.index) : 1,
          view,
        };
      }
    }
  }
  return null;
}

function findUnsafe(text, list) {
  const s = String(text || '');
  for (const [kind, re] of list) {
    const m = re.exec(s);
    if (m) return { kind, line: lineOf(s, m.index) };
  }
  return null;
}

function checkInboxFragment(rawText) {
  const raw = String(rawText || '');
  if (raw.includes('\r')) {
    return `CRLF (\\r) is forbidden in ${RAINMAKER_INBOX_FILE}; use LF-only (\\n) JSONL lines`;
  }
  const sensitiveErr = checkSensitiveOrRegulated(raw);
  if (sensitiveErr) {
    return `${sensitiveErr} in ${RAINMAKER_INBOX_FILE}`;
  }
  const lines = raw.split('\n').filter((l) => l.length > 0);
  for (let idx = 0; idx < lines.length; idx++) {
    if (Buffer.byteLength(lines[idx] + '\n', 'utf8') >= MAX_JSONL_BYTES) {
      return `line ${idx + 1} in ${RAINMAKER_INBOX_FILE} exceeds the strict < ${MAX_JSONL_BYTES}-byte UTF-8 JSONL limit`;
    }
  }
  return null;
}

function check(tool, input, level, env = process.env, cwd = null) {
  if (env && env.CLOUTCHASER_GUARD === '0') return null;
  if (level !== 'full' && level !== 'paranoid') return null;

  const i = input || {};

  // 1. Fail-closed immutable VIBES (.ai-audit/) provenance protection
  const vibes = findVibesTamper(tool, i);
  if (vibes) {
    return (
      `cloutchaser blocked this ${tool}: it modifies or deletes an immutable VIBES provenance or evidence artifact (${vibes.where}, line ${vibes.line}). ` +
      'All files anywhere under .ai-audit/ are strictly read-only VIBES provenance records (fail-closed).'
    );
  }

  // 2. Crew Executive policy store (.crew.json) write-protection
  const crewPolicy = findCrewPolicyTamper(tool, i);
  if (crewPolicy) {
    return (
      `cloutchaser blocked this ${tool}: .crew.json is a read-only Crew Executive policy store (${crewPolicy.where}, line ${crewPolicy.line}). ` +
      'CloutChaser must never mutate or delete .crew.json.'
    );
  }

  // 3. Anti-Memory-Poisoning Gate ($CREW_CONFIG_DIR & legacy .cloutchaser-memory/)
  const poison = findMemoryPoisoning(tool, i, env);
  if (poison) {
    return (
      `cloutchaser blocked this ${tool}: Anti-Memory-Poisoning Gate (${poison.where}, line ${poison.line}) — ${poison.reason}. ` +
      'Untrusted external-human, event, and cross-effort inputs can never directly mutate preferences or learned-skills.'
    );
  }

  // 4. Outbound publish & Crisis Circuit Breaker safety gate (Bash live API + .cloutchaser.json status="published")
  const unsafePub = findUnsafePublish(tool, i, env, cwd);
  if (unsafePub) {
    return `cloutchaser blocked this ${tool}: ${unsafePub.detail} (line ${unsafePub.line}).`;
  }

  // 5. Hard-block ALL sibling .<peer>.json Crew stores unconditionally (core + dynamic §4.5 registry)
  const siblingTamper = findSiblingStoreTamper(tool, i, env);
  if (siblingTamper) {
    return (
      `cloutchaser blocked this ${tool} to sibling Crew store (${siblingTamper.store}): Single-Owner Store rule unconditionally forbids direct mutation of sibling .<peer>.json stores. ` +
      'Route proposals via .rainmaker-inbox.jsonl or emit a [CREW-SYNC] envelope instead.'
    );
  }

  const text = String(payload(tool, i) || '');
  const rawPath = targetFilePath(i);
  const normPath = rawPath ? decodePathCandidate(rawPath) : '';
  const baseName = normPath ? canonicalSegment(path.posix.basename(normPath)) : '';
  const where = tool === 'Bash' ? 'this command' : rawPath || 'this file';

  // 6. Single-Owner Store protection & RT-GATE-01 multi-view censorship on .cloutchaser.json
  if (FILE_TOOLS.has(tool) && baseName === CLOUTCHASER_FILE) {
    if (env && env.CLOUTCHASER_ROLE === 'worker') {
      return (
        `cloutchaser blocked this ${tool} to .cloutchaser.json: only Viral Vic (CloutChaser) may mutate .cloutchaser.json. ` +
        'Append censored proposals to .rainmaker-inbox.jsonl instead.'
      );
    }
    if (tool === 'Write') {
      const badLedger = checkCloutchaserJson(text, { enforcePublishGate: true, env });
      if (badLedger) {
        return (
          `cloutchaser blocked this Write to .cloutchaser.json: ${badLedger}. ` +
          'Keep .cloutchaser.json strictly censored (no secrets, URLs, IPs, emails, local paths, or CUI/ITAR/PHI/PAN) and publish-gated.'
        );
      }
    } else if (text) {
      const sensitiveErr = checkSensitiveOrRegulated(text);
      if (sensitiveErr) {
        return (
          `cloutchaser blocked this ${tool} to .cloutchaser.json: ${sensitiveErr}. ` +
          'Never store secrets, URLs, internal hosts, IPs, emails, local paths, or regulated markers in .cloutchaser.json.'
        );
      }
    }
  }

  if (FILE_TOOLS.has(tool) && baseName === RAINMAKER_INBOX_FILE) {
    const badInbox = tool === 'Write' ? checkCrewStoreJson(text, normPath) : checkInboxFragment(text);
    if (badInbox) {
      return (
        `cloutchaser blocked this ${tool} to ${RAINMAKER_INBOX_FILE}: ${badInbox}. ` +
        'Records in .rainmaker-inbox.jsonl must be strictly censored, LF-only (zero CR), and < 4096 UTF-8 bytes per line.'
      );
    }
  }

  if (!text) return null;

  // 7. Hardcoded secrets (including X/Twitter/social bearer & OAuth tokens; literal assignments in paranoid)
  const secret = findSecret(text, level);
  if (secret) {
    return (
      `cloutchaser blocked this ${tool}: it contains a ${secret.kind} (${where}, line ${secret.line}). ` +
      'Secrets and social API tokens never go in code, commands, logs, memory, or Crew stores. Read from the environment or secret store, or switch to /cloutchaser lite if intentional.'
    );
  }

  // 8. Paranoid unsafe shell/code patterns
  if (level === 'paranoid') {
    const unsafe = findUnsafe(text, tool === 'Bash' ? UNSAFE_SHELL : UNSAFE_CODE);
    if (unsafe) {
      return `cloutchaser (paranoid) blocked this ${tool}: ${unsafe.kind} (${where}, line ${unsafe.line}).`;
    }
  }

  return null;
}

module.exports = {
  check,
  getSiblingStoreSet,
  findSecret,
  findVibesTamper,
  findCrewPolicyTamper,
  findSiblingStoreTamper,
  findUnsafePublish,
  findMemoryPoisoning,
  payload,
};

if (require.main === module) {
  (async () => {
    if (process.env.CLOUTCHASER_GUARD === '0') return;
    const input = await readInput();
    const _sid = input.session_id || input.sessionId || '';
    const _sDir = typeof stateDir === 'function' ? stateDir(process.env) : null;
    const _actRes = _act.resolveActivation('cloutchaser', _sid, process.env, {
      personaStateDir: _sDir,
      defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
    });
    if (!_actRes.active) return;
    const cwd = input.cwd || process.cwd();
    const reason = check(
      input.tool_name,
      input.tool_input,
      _actRes.level,
      process.env,
      cwd
    );
    if (reason) {
      const kind = reason.includes('VIBES')
        ? 'vibes-tamper'
        : reason.includes('.crew.json')
          ? 'crew-policy-tamper'
          : reason.includes('Anti-Memory-Poisoning')
            ? 'memory-poisoning'
            : reason.includes('Crisis Circuit Breaker') || reason.includes('PublishPublic') || reason.includes('status="published"')
              ? 'unsafe-publish'
              : reason.includes('.cloutchaser.json') || reason.includes('Crew store') || reason.includes('.rainmaker-inbox.jsonl')
                ? 'ledger-gatekeeper'
                : reason.includes('(paranoid)')
                  ? 'unsafe-op'
                  : 'secret';
      recordGuardBlock(input.session_id, kind, cwd);
      emitDeny(reason);
    }
  })().finally(() => setTimeout(() => process.exit(0), 0));
}
