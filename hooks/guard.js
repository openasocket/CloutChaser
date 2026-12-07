'use strict';
const _act = require('./activation');
// PreToolUse security, publish-safety, write-protection & anti-memory-poisoning guard
// for CloutChaser (Viral Vic):
//   full:     blocks hard-coded secrets (including social/OAuth/bearer tokens & literal
//             GENERIC_SECRET assignments), unsafe shell patterns (curl|sh, disabled TLS
//             verification, chmod 777, git --no-verify), immutable VIBES .ai-audit/ &
//             .crew.json tampering (including Codex apply_patch, Grok tools, ln -s source
//             args, and fs.realpathSync symlink resolution), single-owner .cloutchaser.json
//             & sibling Crew store violations/censorship, .rainmaker-inbox.jsonl >= 4096B or
//             CRLF writes, unconfirmed or crisis-tripped outbound publishing (file + shell API),
//             and untrusted external/event/cross-effort memory poisoning on $CREW_CONFIG_DIR &
//             legacy .cloutchaser-memory/ paths.
//   paranoid: also blocks unsafe code patterns (disabled TLS verification in source files).
//   lite/off: does nothing. CLOUTCHASER_GUARD=0 disables completely.
// Zero external dependencies, Node >= 18.

const fs = require('fs');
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

const FILE_TOOLS = new Set([
  'write',
  'edit',
  'multiedit',
  'multi_edit',
  'notebookedit',
  'notebook_edit',
  'write_file',
  'edit_file',
  'create_file',
  'search_replace',
  'apply_patch',
  'patch_file',
]);

const SHELL_TOOLS = new Set([
  'bash',
  'shell',
  'run_command',
  'run_terminal_command',
  'terminal',
  'exec_command',
  'shell_command',
]);

const FULL_WRITE_TOOLS = new Set(['write', 'write_file', 'create_file']);

function normalizeTool(tool) {
  return String(tool || '').trim().toLowerCase();
}

function isFileTool(tool) {
  return FILE_TOOLS.has(normalizeTool(tool));
}

function isShellTool(tool) {
  return SHELL_TOOLS.has(normalizeTool(tool));
}

function isFullWriteTool(tool) {
  return FULL_WRITE_TOOLS.has(normalizeTool(tool));
}

const SECRETS = [
  ['private key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/],
  ['AWS access key', /\b(?:AKIA|ASIA)(?![A-Z0-9]*EXAMPLE)[A-Z0-9]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ['Stripe live key', /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{16,}\b/],
  ['OpenAI API key', /(?<![A-Za-z0-9_-])sk-(?:proj-[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]{0,64}T3BlbkFJ[A-Za-z0-9_-]{1,64})\b/],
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
  /(example|changeme|change_me|dummy|placeholder|your[_-]|xxxx|\*\*\*\*|<[^><\r\n]{1,64}>|\$\{|process\.env|os\.environ|getenv|test|fake|redacted)/i;

const UNSAFE_CODE = [
  [
    'TLS verification turned off',
    /\bverify\s*=\s*False\b|rejectUnauthorized\s*:\s*false|InsecureSkipVerify\s*:\s*true|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|CURLOPT_SSL_VERIFYPEER\s*,\s*(?:false|0)/,
  ],
];

const DESTRUCTIVE_SHELL_VERB_RE =
  /\b(?:rm|rmdir|unlink|mv|cp|truncate|dd|shred|tee|touch|chmod|chown|chattr|install|ln|sponge)\b/i;
const INPLACE_EDITOR_RE = /\b(?:sed|perl|ruby)\b/i;
const INPLACE_FLAG_RE = /(?:\s-i\S*|\s--in-place(?:=\S*)?)(?=\s|$)/i;
const GIT_MUTATE_SUBCMD_RE = /\bgit\s+(?:rm|mv|clean|checkout|restore)\b/i;
const SCRIPT_MUTATE_FN_RE =
  /\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|unlink(?:Sync)?|rm(?:Sync)?|rmdir(?:Sync)?|rename(?:Sync)?|truncate(?:Sync)?|createWriteStream|shutil\.rmtree|os\.remove|os\.unlink|os\.rename|write_text|write_bytes)\b/i;

function hasInlineWriteOpen(str) {
  const lower = String(str || '').toLowerCase();
  let pos = 0;
  while (pos < lower.length) {
    const idx = lower.indexOf('open', pos);
    if (idx === -1) return false;
    if (idx > 0 && /[a-z0-9_$]/.test(lower[idx - 1])) {
      pos = idx + 4;
      continue;
    }
    let j = idx + 4;
    while (j < lower.length && (lower[j] === ' ' || lower[j] === '\t')) j += 1;
    if (j < lower.length && lower[j] === '(') {
      const closeIdx = lower.indexOf(')', j + 1);
      const end = closeIdx === -1 ? Math.min(lower.length, j + 257) : Math.min(closeIdx, j + 257);
      if (/['"][wax+]/.test(lower.slice(j + 1, end))) return true;
      pos = closeIdx === -1 ? end : closeIdx + 1;
    } else {
      pos = idx + 4;
    }
  }
  return false;
}

function splitLineClauses(line) {
  const clauses = [];
  let start = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === ';' || ch === '&' || (ch === '|' && (i === 0 || line[i - 1] !== '>'))) {
      if (i > start) clauses.push(line.slice(start, i));
      start = i + 1;
    }
  }
  if (start < line.length) clauses.push(line.slice(start));
  return clauses;
}

function splitLinePipelines(line) {
  const pipelines = [];
  let start = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1];
    if (ch === ';') {
      if (i > start) pipelines.push(line.slice(start, i));
      start = i + 1;
    } else if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      if (i > start) pipelines.push(line.slice(start, i));
      start = i + 2;
      i += 1;
    } else if (ch === '&') {
      if (i > start) pipelines.push(line.slice(start, i));
      start = i + 1;
    }
  }
  if (start < line.length) pipelines.push(line.slice(start));
  return pipelines;
}

function extractRedirectTargetToken(clause, gtIdx) {
  let j = gtIdx + 1;
  if (j < clause.length && (clause[j] === '>' || clause[j] === '|')) j += 1;
  while (j < clause.length && (clause[j] === ' ' || clause[j] === '\t')) j += 1;
  if (j < clause.length && (clause[j] === '"' || clause[j] === "'")) j += 1;
  const tokStart = j;
  while (j < clause.length && !/[\s;&|"'`]/.test(clause[j])) j += 1;
  return clause.slice(tokStart, j);
}

function findShellTamperInCommand(normCmd, targetTokenRe, targetLineRe, includeGitSubcmds = false) {
  if (!targetLineRe.test(normCmd)) return null;
  const lines = String(normCmd || '').split('\n');
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    if (!targetLineRe.test(line)) continue;

    // 1. Inline script file-mutation calls referencing target on the same line
    const scriptMatch = SCRIPT_MUTATE_FN_RE.exec(line);
    if (scriptMatch) {
      const tMatch = targetLineRe.exec(line.slice(scriptMatch.index));
      if (tMatch) return { line: lineIdx + 1, matched: tMatch[1] || tMatch[0] };
    }
    if (hasInlineWriteOpen(line)) {
      const openIdx = line.toLowerCase().indexOf('open');
      const tMatch = targetLineRe.exec(line.slice(Math.max(0, openIdx)));
      if (tMatch) return { line: lineIdx + 1, matched: tMatch[1] || tMatch[0] };
    }

    // 2. Clause-level redirects, destructive verbs, in-place editors, and git mutations
    for (const clause of splitLineClauses(line)) {
      if (!targetLineRe.test(clause)) continue;

      let pos = 0;
      while ((pos = clause.indexOf('>', pos)) !== -1) {
        const tok = extractRedirectTargetToken(clause, pos);
        if (tok) {
          const rm = targetTokenRe.exec(tok);
          if (rm) return { line: lineIdx + 1, matched: rm[1] || rm[0] };
        }
        pos += 1;
      }

      const verbIdx = clause.search(DESTRUCTIVE_SHELL_VERB_RE);
      if (verbIdx >= 0) {
        const vm = targetTokenRe.exec(clause.slice(verbIdx));
        if (vm) return { line: lineIdx + 1, matched: vm[1] || vm[0] };
      }

      const edIdx = clause.search(INPLACE_EDITOR_RE);
      if (edIdx >= 0) {
        const afterEd = clause.slice(edIdx);
        const flagMatch = INPLACE_FLAG_RE.exec(afterEd);
        if (flagMatch) {
          const em = targetTokenRe.exec(afterEd.slice(flagMatch.index + flagMatch[0].length));
          if (em) return { line: lineIdx + 1, matched: em[1] || em[0] };
        }
      }

      if (includeGitSubcmds) {
        const gitIdx = clause.search(GIT_MUTATE_SUBCMD_RE);
        if (gitIdx >= 0) {
          const gm = targetTokenRe.exec(clause.slice(gitIdx));
          if (gm) return { line: lineIdx + 1, matched: gm[1] || gm[0] };
        }
      }
    }
  }
  return null;
}

const AI_AUDIT_TOKEN_RE = /(?:^|[\s"'`=/])(\.ai-audit)(?:\/[^\s;&|"'`]*)?(?=\s|$|[;&|"'`/])/i;
const AI_AUDIT_LINE_RE = /(\.ai-audit)/i;
const CREW_POLICY_TOKEN_RE = /(?:^|[\s"'`=/])(\.crew\.json)(?=\s|$|[;&|"'`])/i;
const CREW_POLICY_LINE_RE = /(\.crew\.json)/i;

function findUnsafeShell(text) {
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;

    // 1. Piping a download straight into a shell (curl|sh, wget|bash, etc.)
    for (const pipe of splitLinePipelines(line)) {
      if (!pipe.includes('|')) continue;
      const stages = pipe.split('|');
      for (let s = 0; s < stages.length - 1; s += 1) {
        if (/\b(?:curl|wget)\b/.test(stages[s]) && /^\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/.test(stages[s + 1])) {
          return { kind: 'piping a download straight into a shell', line: i + 1 };
        }
      }
    }

    // 2. TLS verification turned off
    if (/NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|GIT_SSL_NO_VERIFY\s*=\s*(?:1|true)/.test(line)) {
      return { kind: 'TLS verification turned off', line: i + 1 };
    }
    const gitCfgIdx = line.search(/\bgit\s+config\b/);
    if (gitCfgIdx >= 0 && /http\.sslVerify\s+false/.test(line.slice(gitCfgIdx))) {
      return { kind: 'TLS verification turned off', line: i + 1 };
    }
    for (const clause of splitLineClauses(line)) {
      const curlIdx = clause.search(/\bcurl\b/);
      if (curlIdx >= 0 && /\s(?:-k|--insecure)\b/.test(clause.slice(curlIdx))) {
        return { kind: 'TLS verification turned off', line: i + 1 };
      }
    }

    // 3. World-writable permissions
    if (/\bchmod\s+(?:-R\s+)?(?:0?777|a\+rwx|o\+w)\b/.test(line)) {
      return { kind: 'world-writable permissions', line: i + 1 };
    }

    // 4. Skipping git hooks
    for (const clause of splitLineClauses(line)) {
      const gitIdx = clause.search(/\bgit\s+(?:commit|push)\b/);
      if (gitIdx >= 0 && /\s--no-verify\b/.test(clause.slice(gitIdx))) {
        return { kind: 'skipping git hooks', line: i + 1 };
      }
    }
  }
  return null;
}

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

function buildSiblingStoreMatchers(siblingStoreSet) {
  const alt = Array.from(siblingStoreSet).map(escapeRegexLiteral).join('|');
  if (!alt) return null;
  return {
    tokenRe: new RegExp(`(?:^|[\\s"'\`=/])(${alt})(?=\\s|$|[;&|"'\`])`, 'i'),
    lineRe: new RegExp(`(${alt})`, 'i'),
  };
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
const MEMORY_MUTATE_SIMPLE_RE =
  /(?:>>?|\b(?:tee|cp|mv|rm|rmdir|unlink|truncate|dd|shred|touch|install|writeFile(?:Sync)?|appendFile(?:Sync)?|write_text)\b)/i;

function hasShellMemoryMutation(normCmd) {
  if (MEMORY_MUTATE_SIMPLE_RE.test(normCmd)) return true;
  if (hasInlineWriteOpen(normCmd)) return true;
  for (const line of String(normCmd || '').split('\n')) {
    for (const clause of splitLineClauses(line)) {
      const sedIdx = clause.search(/\bsed\b/i);
      if (sedIdx >= 0 && /(?:\s-i|\s--in-place)/i.test(clause.slice(sedIdx))) return true;
    }
  }
  return false;
}

function lineOf(text, index) {
  return String(text || '').slice(0, index).split('\n').length;
}

function normalizePosix(p, cwdPosix = '') {
  let s = stripInvisibleChars(String(p || '')).trim();
  if (!s) return '';
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1);
  }
  s = s.replace(/\\/g, '/');
  if (cwdPosix && !s.startsWith('/') && !/^[A-Za-z]:\//.test(s)) {
    return path.posix.normalize(path.posix.join(cwdPosix, s));
  }
  return path.posix.normalize(s);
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

/**
 * Resolves symlinks on existing files or nearest existing ancestor directories (`fs.realpathSync`)
 * so writing through a symlink pointing into `.ai-audit/**`, `.crew.json`, or protected stores
 * cannot evade guards (`EL-01`).
 */
function resolveRealPathBestEffort(rawPath, cwd = process.cwd()) {
  const norm = decodePathCandidate(rawPath);
  if (!norm) return '';
  const abs = path.isAbsolute(norm) ? norm : path.resolve(cwd || process.cwd(), norm);
  try {
    return fs.realpathSync(abs).replace(/\\/g, '/');
  } catch {
    // Leaf may not exist yet; walk up to nearest existing parent and resolve its realpath.
    const suffix = [];
    let cur = abs;
    for (let depth = 0; depth < 32; depth += 1) {
      const parent = path.dirname(cur);
      if (parent === cur) break;
      suffix.unshift(path.basename(cur));
      cur = parent;
      try {
        const realParent = fs.realpathSync(cur);
        return path.join(realParent, ...suffix).replace(/\\/g, '/');
      } catch {
        continue;
      }
    }
    return abs.replace(/\\/g, '/');
  }
}

function extractApplyPatchTargets(patchText) {
  const paths = [];
  const text = String(patchText || '');
  const re = /^\*\*\*\s+(?:Update File|Add File|Delete File|Move to):\s*(.+)$/gm;
  let m;
  while ((m = re.exec(text)) !== null) {
    const p = m[1].trim();
    if (p) paths.push(p);
  }
  return paths;
}

function extractFilePaths(tool, input) {
  const t = normalizeTool(tool);
  const i = input || {};
  if (t === 'apply_patch' || t === 'patch_file') {
    const rawPatch = String(i.patch ?? i.input ?? i.content ?? i.diff ?? '');
    const targets = extractApplyPatchTargets(rawPatch);
    const direct = String(i.file_path || i.filePath || i.path || i.Path || '');
    if (direct) targets.push(direct);
    return [...new Set(targets)];
  }
  const single = String(
    i.file_path || i.filePath || i.notebook_path || i.notebookPath || i.path || i.Path || i.target_file || ''
  );
  return single ? [single] : [];
}

function targetFilePath(input, tool = '') {
  const paths = extractFilePaths(tool, input);
  return paths[0] || '';
}

function splitShellSegments(command) {
  const s = String(command || '');
  const segments = [];
  let cur = '';
  let quote = null;
  let esc = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    const next = s[i + 1];
    if (esc) { cur += ch; esc = false; continue; }
    if (ch === '\\' && quote !== "'") { cur += ch; esc = true; continue; }
    if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === ';' || ch === '\n') { if (cur.trim()) segments.push(cur.trim()); cur = ''; continue; }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      i += 1;
      continue;
    }
    if (ch === '|' && next !== '>') { if (cur.trim()) segments.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

function tokenizeShell(segment) {
  const tokens = [];
  let cur = '';
  let quote = null;
  let esc = false;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (esc) { cur += ch; esc = false; continue; }
    if (ch === '\\' && quote !== "'") { esc = true; continue; }
    if (quote) { if (ch === quote) quote = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (/\s/.test(ch)) { if (cur) { tokens.push(cur); cur = ''; } continue; }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function extractShellMutatedPaths(command) {
  const targets = [];
  const seenTargets = new Set();
  const raw = String(command || '');
  if (!raw.trim()) return targets;

  const recordTarget = (op, rawTok, normTok, line) => {
    const key = `${op}\0${normTok}\0${rawTok}`;
    if (seenTargets.has(key)) return;
    seenTargets.add(key);
    targets.push({ op, raw: rawTok, norm: normTok, line });
  };

  const redirRe = /(?<![<0-9])(?:\d{1,4}|&)?(?:>>?|>\||<>)[ \t]*("[^"\r\n]+"|'[^'\r\n]+'|[^\s;&|]+)/g;
  let m;
  while ((m = redirRe.exec(raw)) !== null) {
    const t = m[1];
    if (t && !t.startsWith('&')) {
      recordTarget('redirect', t, normalizePosix(t), lineOf(raw, m.index));
    }
  }

  let simCwd = '';
  for (const seg of splitShellSegments(raw)) {
    const tokens = tokenizeShell(seg);
    if (!tokens.length) continue;
    let idx = 0;
    while (idx < tokens.length) {
      const tk = tokens[idx];
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tk)) { idx += 1; continue; }
      if (tk === 'sudo' || tk === 'env' || tk === 'command' || tk === 'nohup') {
        idx += 1;
        while (idx < tokens.length && tokens[idx].startsWith('-')) idx += 1;
        continue;
      }
      break;
    }
    if (idx >= tokens.length) continue;
    const cmd = path.posix.basename(tokens[idx]).toLowerCase();
    const args = tokens.slice(idx + 1);

    if (cmd === 'cd' && args[0]) {
      simCwd = normalizePosix(args[0], simCwd);
      continue;
    }
    const pushTarget = (op, p) => {
      if (!p || p === '-' || p === '--') return;
      recordTarget(op, p, normalizePosix(p, simCwd), 1);
    };

    if (['rm', 'unlink', 'shred', 'rmdir', 'touch', 'chmod', 'chown', 'chattr', 'sponge', 'tee'].includes(cmd)) {
      for (const a of args) if (!a.startsWith('-')) pushTarget(cmd, a);
    } else if (cmd === 'truncate') {
      for (let i = 0; i < args.length; i += 1) {
        if (['-s', '--size', '-r', '--reference'].includes(args[i])) { i += 1; continue; }
        if (!args[i].startsWith('-')) pushTarget('truncate', args[i]);
      }
    } else if (cmd === 'mv') {
      for (let i = 0; i < args.length; i += 1) {
        if (args[i] === '-t' || args[i] === '--target-directory') { if (args[i + 1]) pushTarget('mv', args[i + 1]); i += 1; continue; }
        if (args[i].startsWith('--target-directory=')) { pushTarget('mv', args[i].slice('--target-directory='.length)); continue; }
        if (!args[i].startsWith('-')) pushTarget('mv', args[i]);
      }
    } else if (cmd === 'cp' || cmd === 'install' || cmd === 'ln') {
      const pos = [];
      let targetDir = null;
      for (let i = 0; i < args.length; i += 1) {
        if (args[i] === '-t' || args[i] === '--target-directory') { targetDir = args[i + 1] || null; i += 1; continue; }
        if (args[i].startsWith('--target-directory=')) { targetDir = args[i].slice('--target-directory='.length); continue; }
        if (!args[i].startsWith('-')) pos.push(args[i]);
      }
      if (targetDir) {
        pushTarget(cmd, targetDir);
        for (const src of pos) {
          // EL-01: inspect `ln` / `ln -s` source args so symlinks pointing into `.ai-audit/` or `.crew.json` are blocked.
          if (cmd === 'ln') pushTarget('ln-source', src);
          pushTarget(cmd, path.posix.join(normalizePosix(targetDir, simCwd), path.posix.basename(normalizePosix(src))));
        }
      } else if (pos.length >= 2) {
        const dest = pos[pos.length - 1];
        pushTarget(cmd, dest);
        for (let i = 0; i < pos.length - 1; i += 1) {
          if (cmd === 'ln') pushTarget('ln-source', pos[i]);
          pushTarget(cmd, path.posix.join(normalizePosix(dest, simCwd), path.posix.basename(normalizePosix(pos[i]))));
        }
      } else if (pos.length === 1) {
        pushTarget(cmd, pos[0]);
      }
    } else if (cmd === 'dd') {
      for (const a of args) if (a.startsWith('of=')) pushTarget('dd', a.slice(3));
    } else if (cmd === 'sed' || cmd === 'gsed') {
      if (args.some((a) => a === '-i' || a.startsWith('-i') || a === '--in-place' || a.startsWith('--in-place='))) {
        for (const a of args) {
          if (!a.startsWith('-') && a !== '' && (a.includes('/') || a.includes('.ai-audit') || a.endsWith('.json') || a.endsWith('.jsonl') || a.endsWith('.yaml'))) {
            pushTarget('sed -i', a);
          }
        }
      }
    } else if (cmd === 'perl' && args.some((a) => /^-[a-zA-Z]*i/.test(a))) {
      for (const a of args) if (!a.startsWith('-')) pushTarget('perl -i', a);
    } else if (cmd === 'git') {
      const sub = (args[0] || '').toLowerCase();
      if (['rm', 'mv', 'clean', 'checkout', 'restore'].includes(sub)) {
        for (const a of args.slice(1)) if (!a.startsWith('-')) pushTarget(`git ${sub}`, a);
      }
    } else if (['node', 'python', 'python3', 'ruby'].includes(cmd)) {
      if (
        hasInlineWriteOpen(seg) ||
        /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|unlink|unlinkSync|rmSync|rmdirSync|renameSync|truncateSync|copyFileSync|symlinkSync|symlink|createWriteStream|os\.remove|os\.unlink|os\.symlink|shutil\.rmtree|Path\([^()\r\n]{1,256}\)\.write_)/i.test(seg)
      ) {
        const quoted = seg.match(/["']([^"'\n]+)["']/g) || [];
        for (const q of quoted) {
          const inner = q.slice(1, -1);
          if (inner.includes('.ai-audit') || inner.includes('.crew.json') || inner.includes('memory/') || inner.includes('enclaves/') || inner.endsWith('.json') || inner.endsWith('.jsonl')) {
            pushTarget(`${cmd}-fs`, inner);
          }
        }
      }
    }
  }
  return targets;
}

function payload(tool, input) {
  const i = input || {};
  switch (normalizeTool(tool)) {
    case 'write':
    case 'write_file':
    case 'create_file':
      return i.content ?? i.Content ?? '';
    case 'edit':
    case 'edit_file':
    case 'search_replace':
      return i.new_string ?? i.newString ?? i.replacement ?? i.Replacement ?? i.new_str ?? '';
    case 'multiedit':
    case 'multi_edit':
      return (i.edits || []).map((e) => e && (e.new_string ?? e.newString ?? e.replacement)).join('\n');
    case 'notebookedit':
    case 'notebook_edit':
      return i.new_source ?? i.newSource ?? i.content ?? '';
    case 'apply_patch':
    case 'patch_file': {
      const raw = String(i.patch ?? i.input ?? i.content ?? i.diff ?? '');
      return raw
        .split('\n')
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
        .map((l) => l.slice(1))
        .join('\n');
    }
    case 'bash':
    case 'shell':
    case 'run_command':
    case 'run_terminal_command':
    case 'terminal':
    case 'exec_command':
    case 'shell_command':
      return i.command ?? i.cmd ?? i.CommandLine ?? '';
    default:
      return '';
  }
}

function canonicalSegment(seg) {
  let s = stripInvisibleChars(String(seg || '')).normalize('NFKC');
  const colonIdx = s.indexOf(':');
  if (colonIdx >= 0) s = s.slice(0, colonIdx);
  let end = s.length;
  while (end > 0 && (s[end - 1] === '.' || s[end - 1] === ' ')) end -= 1;
  return s.slice(0, end).toLowerCase();
}

function decodePathCandidate(rawPath) {
  if (!rawPath) return '';
  const decoded = normalizeUnicodeForGuard(decodeUrlPercent(decodeJsonEscapes(String(rawPath))));
  return normalizePosix(decoded);
}

function hasPathSegment(p, targetSeg) {
  if (!p) return false;
  return String(p)
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .some((seg) => canonicalSegment(seg) === targetSeg);
}

function isAiAuditPath(rawPath, cwd = process.cwd()) {
  if (!rawPath) return false;
  const norm = decodePathCandidate(rawPath);
  if (hasPathSegment(norm, '.ai-audit')) return true;
  const real = resolveRealPathBestEffort(rawPath, cwd);
  return hasPathSegment(real, '.ai-audit');
}

function isCrewPolicyPath(rawPath, cwd = process.cwd()) {
  if (!rawPath) return false;
  const norm = decodePathCandidate(rawPath);
  if (canonicalSegment(path.posix.basename(norm)) === '.crew.json') return true;
  const real = resolveRealPathBestEffort(rawPath, cwd);
  return canonicalSegment(path.posix.basename(real)) === '.crew.json';
}

function matchSiblingStoreBase(rawPath, siblingStoreSet, cwd = process.cwd()) {
  if (!rawPath) return null;
  const stores = siblingStoreSet || getSiblingStoreSet(process.env);
  const norm = decodePathCandidate(rawPath);
  const base = canonicalSegment(path.posix.basename(norm));
  if (stores.has(base)) return base;
  const real = resolveRealPathBestEffort(rawPath, cwd);
  const realBase = canonicalSegment(path.posix.basename(real));
  return stores.has(realBase) ? realBase : null;
}

function findVibesTamper(tool, input, cwd = process.cwd()) {
  const i = input || {};
  if (isShellTool(tool)) {
    const rawCmd = String(payload(tool, i) || '');
    if (!rawCmd) return null;
    for (const hit of extractShellMutatedPaths(rawCmd)) {
      if (isAiAuditPath(hit.norm, cwd) || (hit.raw !== hit.norm && isAiAuditPath(hit.raw, cwd))) {
        return { where: `${hit.op}: ${hit.norm || hit.raw}`, line: hit.line || 1 };
      }
    }
    const normCmd = normalizeShellPaths(normalizeUnicodeForGuard(rawCmd));
    const m = findShellTamperInCommand(normCmd, AI_AUDIT_TOKEN_RE, AI_AUDIT_LINE_RE, true);
    if (m) return { where: 'this command', line: m.line };
    return null;
  }
  if (isFileTool(tool)) {
    for (const rawPath of extractFilePaths(tool, i)) {
      if (isAiAuditPath(rawPath, cwd)) return { where: rawPath, line: 1 };
    }
  }
  return null;
}

function findCrewPolicyTamper(tool, input, cwd = process.cwd()) {
  const i = input || {};
  if (isShellTool(tool)) {
    const rawCmd = String(payload(tool, i) || '');
    if (!rawCmd) return null;
    for (const hit of extractShellMutatedPaths(rawCmd)) {
      if (isCrewPolicyPath(hit.norm, cwd) || (hit.raw !== hit.norm && isCrewPolicyPath(hit.raw, cwd))) {
        return { where: `${hit.op}: ${hit.norm || hit.raw}`, line: hit.line || 1 };
      }
    }
    const normCmd = normalizeShellPaths(normalizeUnicodeForGuard(rawCmd));
    const m = findShellTamperInCommand(normCmd, CREW_POLICY_TOKEN_RE, CREW_POLICY_LINE_RE, false);
    if (m) return { where: 'this command', line: m.line };
    return null;
  }
  if (isFileTool(tool)) {
    for (const rawPath of extractFilePaths(tool, i)) {
      if (isCrewPolicyPath(rawPath, cwd)) return { where: rawPath, line: 1 };
    }
  }
  return null;
}

function findSiblingStoreTamper(tool, input, env = process.env, cwd = process.cwd()) {
  const i = input || {};
  const siblingStores = getSiblingStoreSet(env);
  if (isShellTool(tool)) {
    const rawCmd = String(payload(tool, i) || '');
    if (!rawCmd) return null;
    for (const hit of extractShellMutatedPaths(rawCmd)) {
      const store =
        matchSiblingStoreBase(hit.norm, siblingStores, cwd) ||
        (hit.raw !== hit.norm ? matchSiblingStoreBase(hit.raw, siblingStores, cwd) : null);
      if (store) {
        return { store, where: `${hit.op}: ${hit.norm || hit.raw}`, line: hit.line || 1 };
      }
    }
    const matchers = buildSiblingStoreMatchers(siblingStores);
    if (!matchers) return null;
    const normCmd = normalizeShellPaths(normalizeUnicodeForGuard(rawCmd));
    const m = findShellTamperInCommand(normCmd, matchers.tokenRe, matchers.lineRe, false);
    if (m) {
      const store = m.matched || 'sibling store';
      return { store: store.toLowerCase(), where: 'this command', line: m.line };
    }
    return null;
  }
  if (isFileTool(tool)) {
    for (const rawPath of extractFilePaths(tool, i)) {
      const store = matchSiblingStoreBase(rawPath, siblingStores, cwd);
      if (store) return { store, where: rawPath, line: 1 };
    }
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
  let cachedCrisisTripped;
  const getCrisisTripped = () => {
    if (cachedCrisisTripped === undefined) {
      cachedCrisisTripped = isWorkspaceCrisisTripped(workspaceRoot, env);
    }
    return cachedCrisisTripped;
  };
  const confirmed = Boolean(env && env.CLOUTCHASER_CONFIRM_PUBLISH === '1');

  if (isShellTool(tool)) {
    const rawCmd = String(payload(tool, i) || '');
    if (!rawCmd) return null;
    for (const [kind, re] of LIVE_SOCIAL_PUBLISH_ENDPOINTS) {
      const m = re.exec(rawCmd);
      if (m) {
        const line = lineOf(rawCmd, m.index);
        if (getCrisisTripped()) {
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

  if (isFileTool(tool)) {
    const targets = extractFilePaths(tool, i);
    const hitsCloutStore = targets.some((rawPath) => {
      const norm = decodePathCandidate(rawPath);
      if (canonicalSegment(path.posix.basename(norm)) === CLOUTCHASER_FILE) return true;
      const real = resolveRealPathBestEffort(rawPath, workspaceRoot);
      return canonicalSegment(path.posix.basename(real)) === CLOUTCHASER_FILE;
    });
    if (!hitsCloutStore) return null;

    const text = String(payload(tool, i) || '');
    if (!text) return null;

    if (isFullWriteTool(tool)) {
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        return null; // Syntax errors are caught by checkCloutchaserJson.
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

      const payloadTripped = Boolean(parsed.crisisBreaker && parsed.crisisBreaker.tripped === true);
      if (Number(parsed.trustLadderStep) > 1 && (payloadTripped || getCrisisTripped())) {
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
            if (payloadTripped || getCrisisTripped()) {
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
    const pubMatch = /"status"\s*:\s*"published"/i.exec(text);
    const stepMatch = /"trustLadderStep"\s*:\s*[23]\b/.exec(text);
    if (!pubMatch && !stepMatch) return null;

    const payloadTripped = /"tripped"\s*:\s*true\b/i.test(text);
    const effectiveTripped = payloadTripped || getCrisisTripped();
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

function findMemoryPoisoning(tool, input, env = process.env, cwd = process.cwd()) {
  const i = input || {};
  const taintedEnv = Boolean(env && env.CLOUTCHASER_UNTRUSTED_TAINT === '1');

  if (isFileTool(tool)) {
    const targets = extractFilePaths(tool, i);
    const matchedPath = targets.find((rawPath) => {
      const norm = normalizePosix(rawPath);
      if (PROTECTED_MEMORY_PATH_RE.test(norm)) return true;
      const real = resolveRealPathBestEffort(rawPath, cwd);
      return PROTECTED_MEMORY_PATH_RE.test(real);
    });
    if (!matchedPath) return null;

    const text = String(payload(tool, i) || '');
    const tagMatch = UNTRUSTED_BOUNDARY_TAG_RE.exec(text);
    if (tagMatch || taintedEnv) {
      return {
        where: matchedPath,
        line: tagMatch ? lineOf(text, tagMatch.index) : 1,
        reason: tagMatch
          ? `untrusted boundary tag (${tagMatch[0]}) detected in payload targeting protected memory`
          : 'CLOUTCHASER_UNTRUSTED_TAINT=1 is active while mutating protected memory',
      };
    }
    return null;
  }

  if (isShellTool(tool)) {
    const rawCmd = String(payload(tool, i) || '');
    if (!rawCmd) return null;
    const normCmd = normalizeShellPaths(rawCmd);
    const pathMatch = PROTECTED_MEMORY_PATH_RE.exec(normCmd);
    const hitMutated = extractShellMutatedPaths(rawCmd).some((hit) =>
      PROTECTED_MEMORY_PATH_RE.test(hit.norm) ||
      PROTECTED_MEMORY_PATH_RE.test(resolveRealPathBestEffort(hit.norm || hit.raw, cwd))
    );
    if (!pathMatch && !hitMutated) return null;
    if (!hitMutated && !hasShellMemoryMutation(normCmd)) return null;

    const tagMatch = UNTRUSTED_BOUNDARY_TAG_RE.exec(rawCmd);
    if (tagMatch || taintedEnv) {
      return {
        where: 'this command',
        line: tagMatch ? lineOf(rawCmd, tagMatch.index) : (pathMatch ? lineOf(normCmd, pathMatch.index) : 1),
        reason: tagMatch
          ? `untrusted boundary tag (${tagMatch[0]}) detected in Bash mutation of protected memory`
          : 'CLOUTCHASER_UNTRUSTED_TAINT=1 is active during Bash mutation of protected memory',
      };
    }
  }

  return null;
}

function findSecret(text, level = 'full') {
  const raw = String(text || '');
  if (!raw) return null;
  const checkGeneric = level === 'full' || level === 'paranoid' || !level;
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
    // EL-04: GENERIC_SECRET active at default `full` level (and `paranoid`), not hidden behind paranoid-only.
    if (checkGeneric) {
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
  const workspaceRoot = cwd || i.cwd || (env && env.CLOUTCHASER_CWD) || process.cwd();

  // 1. Fail-closed immutable VIBES (.ai-audit/) provenance protection
  const vibes = findVibesTamper(tool, i, workspaceRoot);
  if (vibes) {
    return (
      `cloutchaser blocked this ${tool}: it modifies or deletes an immutable VIBES provenance or evidence artifact (${vibes.where}, line ${vibes.line}). ` +
      'All files anywhere under .ai-audit/ are strictly read-only VIBES provenance records (fail-closed).'
    );
  }

  // 2. Crew Executive policy store (.crew.json) write-protection
  const crewPolicy = findCrewPolicyTamper(tool, i, workspaceRoot);
  if (crewPolicy) {
    return (
      `cloutchaser blocked this ${tool}: .crew.json is a read-only Crew Executive policy store (${crewPolicy.where}, line ${crewPolicy.line}). ` +
      'CloutChaser must never mutate or delete .crew.json.'
    );
  }

  // 3. Anti-Memory-Poisoning Gate ($CREW_CONFIG_DIR & legacy .cloutchaser-memory/)
  const poison = findMemoryPoisoning(tool, i, env, workspaceRoot);
  if (poison) {
    return (
      `cloutchaser blocked this ${tool}: Anti-Memory-Poisoning Gate (${poison.where}, line ${poison.line}) — ${poison.reason}. ` +
      'Untrusted external-human, event, and cross-effort inputs can never directly mutate preferences or learned-skills.'
    );
  }

  // 4. Outbound publish & Crisis Circuit Breaker safety gate (shell live API + .cloutchaser.json status="published")
  const unsafePub = findUnsafePublish(tool, i, env, workspaceRoot);
  if (unsafePub) {
    return `cloutchaser blocked this ${tool}: ${unsafePub.detail} (line ${unsafePub.line}).`;
  }

  // 5. Hard-block ALL sibling .<peer>.json Crew stores unconditionally (core + dynamic §4.5 registry)
  const siblingTamper = findSiblingStoreTamper(tool, i, env, workspaceRoot);
  if (siblingTamper) {
    return (
      `cloutchaser blocked this ${tool} to sibling Crew store (${siblingTamper.store}): Single-Owner Store rule unconditionally forbids direct mutation of sibling .<peer>.json stores. ` +
      'Route proposals via .rainmaker-inbox.jsonl or emit a [CREW-SYNC] envelope instead.'
    );
  }

  const text = String(payload(tool, i) || '');
  const fileTargets = isFileTool(tool) ? extractFilePaths(tool, i) : [];
  const rawPath = fileTargets[0] || '';
  const where = isShellTool(tool) ? 'this command' : rawPath || 'this file';

  // 6. Single-Owner Store protection & RT-GATE-01 multi-view censorship on .cloutchaser.json & .rainmaker-inbox.jsonl
  if (isFileTool(tool)) {
    for (const targetPath of fileTargets) {
      const normPath = decodePathCandidate(targetPath);
      const realPath = resolveRealPathBestEffort(targetPath, workspaceRoot);
      const baseName = canonicalSegment(path.posix.basename(normPath));
      const realBaseName = canonicalSegment(path.posix.basename(realPath));

      if (baseName === CLOUTCHASER_FILE || realBaseName === CLOUTCHASER_FILE) {
        if (env && env.CLOUTCHASER_ROLE === 'worker') {
          return (
            `cloutchaser blocked this ${tool} to .cloutchaser.json: only Viral Vic (CloutChaser) may mutate .cloutchaser.json. ` +
            'Append censored proposals to .rainmaker-inbox.jsonl instead.'
          );
        }
        if (isFullWriteTool(tool)) {
          const badLedger = checkCloutchaserJson(text, { enforcePublishGate: true, env });
          if (badLedger) {
            return (
              `cloutchaser blocked this ${tool} to .cloutchaser.json: ${badLedger}. ` +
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

      if (baseName === RAINMAKER_INBOX_FILE || realBaseName === RAINMAKER_INBOX_FILE) {
        const badInbox = isFullWriteTool(tool) ? checkCrewStoreJson(text, normPath) : checkInboxFragment(text);
        if (badInbox) {
          return (
            `cloutchaser blocked this ${tool} to ${RAINMAKER_INBOX_FILE}: ${badInbox}. ` +
            'Records in .rainmaker-inbox.jsonl must be strictly censored, LF-only (zero CR), and < 4096 UTF-8 bytes per line.'
          );
        }
      }
    }
  }

  if (!text) return null;

  // 7. Hardcoded secrets (including X/Twitter/social bearer & OAuth tokens + GENERIC_SECRET at full & paranoid — EL-04)
  const secret = findSecret(text, level);
  if (secret) {
    return (
      `cloutchaser blocked this ${tool}: it contains a ${secret.kind} (${where}, line ${secret.line}). ` +
      'Secrets and social API tokens never go in code, commands, logs, memory, or Crew stores. Read from the environment or secret store, or switch to /cloutchaser lite if intentional.'
    );
  }

  // 8. Unsafe shell patterns (active at default `full` AND `paranoid` — EL-04) + paranoid unsafe code patterns
  if (isShellTool(tool)) {
    const unsafeShell = findUnsafeShell(text);
    if (unsafeShell) {
      const tag = level === 'paranoid' ? 'cloutchaser (paranoid)' : 'cloutchaser';
      return `${tag} blocked this ${tool}: ${unsafeShell.kind} (${where}, line ${unsafeShell.line}).`;
    }
  } else if (level === 'paranoid') {
    const unsafeCode = findUnsafe(text, UNSAFE_CODE);
    if (unsafeCode) {
      return `cloutchaser (paranoid) blocked this ${tool}: ${unsafeCode.kind} (${where}, line ${unsafeCode.line}).`;
    }
  }

  return null;
}

module.exports = {
  FILE_TOOLS,
  SHELL_TOOLS,
  check,
  getSiblingStoreSet,
  findSecret,
  findVibesTamper,
  findCrewPolicyTamper,
  findSiblingStoreTamper,
  findUnsafePublish,
  findMemoryPoisoning,
  extractApplyPatchTargets,
  extractFilePaths,
  extractShellMutatedPaths,
  resolveRealPathBestEffort,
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
    const toolName = input.tool_name || input.toolName || input.tool || '';
    const toolInput = input.tool_input || input.toolInput || input.input || input.arguments || {};
    const reason = check(
      toolName,
      toolInput,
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
                : reason.includes('(paranoid)') ||
                    reason.includes('piping a download') ||
                    reason.includes('TLS verification') ||
                    reason.includes('world-writable') ||
                    reason.includes('skipping git hooks')
                  ? 'unsafe-op'
                  : 'secret';
      recordGuardBlock(input.session_id || input.sessionId, kind, cwd);
      emitDeny(reason);
    }
  })().finally(() => setTimeout(() => process.exit(0), 0));
}
