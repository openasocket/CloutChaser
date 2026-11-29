# CloutChaser — Engineering Specification (`SPEC.md`)

## 1. Goal & Scope

Build **`CloutChaser`** (`openasocket/CloutChaser`), a 100% standalone, zero-dependency (Node `>= 18`), 8-harness AI agent plugin starring **`Viral Vic`** (**Victoria** ↔ **Victor**, default `victoria`), the **Growth Squad — Social Media Manager** pillar of the **13-Character Universal Crew Universe**.

`CloutChaser` mirrors the exact multi-harness portability and safety architecture of `RainMaker` and the Crew Universe across **Claude Code**, **OpenAI Codex**, **GitHub Copilot CLI**, **Grok CLI**, **Antigravity CLI**, **Gemini CLI**, **Pi / Oh My Pi**, and **OpenCode / Kilo Code**. It pairs founder-voiced, anti-AI-slop social publishing and platform-native feed formatting with hard architectural defenses on the live **external-human trust boundary**: inbound prompt-injection shielding, a **3-Step Outbound Trust Ladder** defaulting strictly to **`Step 1: Draft-Only`**, a fail-closed **Crisis Circuit Breaker**, **Crew Spark (`✦`)** automation, and the unified **`$CREW_CONFIG_DIR` (`~/.config/crew`) 3-Tier Memory** standard.

Visual identity follows the **Multi-Theme / Platform-Adaptive** posture (**Daylight Studio** light `#FAF8F5` + **Native Dark Feed** dark `#0B0E1A`) with **Didot `C✦` / `Crew✦`** house typography harmony and distinct Viral Vic accents (**Editorial Rose-Crimson** `#E11D48` and **Broadcast Violet** `#8B5CF6`) across both alter-egos (`victoria` and `victor`).

**Shared Description Pitch (verbatim across all 10 manifest slots + `README.md`):**

```text
Founder-voiced, platform-native social publishing and community management that kills AI-slop, shields live external-human boundaries, and defaults to Draft-Only safety.
```

---

## 2. Target Repository Layout

```text
CloutChaser/
├── AGENTS.md                        # <= 110 line core Viral Vic ruleset (byte-identical to skills/cloutchaser/SKILL.md body)
├── README.md                        # Product documentation, 3 gates, trust ladder, 3-Tier Memory, wire examples, 8-harness install
├── SPEC.md                          # This engineering specification
├── CREW_PROTOCOL.md                 # 13-persona Crew wire protocol, single-owner store, trust boundary & unified 3-Tier Memory spec
├── LICENSE                          # MIT License
├── .cloutchaser.json                # Sanitized single-owner repo-local CloutChaser store (shared: true by default)
├── package.json                     # Zero-dependency Node >=18 package ("name": "cloutchaser", "version": "0.1.3")
├── plugin.json                      # Root plugin manifest (skills: "./skills", NO hooks key)
├── gemini-extension.json            # Gemini CLI extension manifest (contextFileName: "AGENTS.md")
├── favicon.ico                      # Root multi-resolution ICO (16/32/48/64/128/256px)
├── .claude-plugin/
│   ├── plugin.json                  # Claude Code plugin manifest (hooks: ["./hooks/claude-hooks.json"])
│   └── marketplace.json             # Claude Code marketplace descriptor (category: "growth")
├── .codex-plugin/
│   └── plugin.json                  # OpenAI Codex plugin manifest (skills: "./skills/", hooks: "./hooks/claude-hooks.json")
├── .crew/
│   └── sparks.example.yaml          # Canonical Crew Spark (✦) automation template (optional .maestro/cue.yaml read-fallback)
├── .github/
│   ├── copilot-instructions.md      # GitHub Copilot instructions pointing to AGENTS.md, 3 Gates, and all 6 skills
│   └── plugin/plugin.json           # GitHub Copilot CLI plugin manifest (skills: "skills/", NO hooks key)
├── .grok-plugin/
│   └── marketplace.json             # Grok CLI marketplace manifest (source: "./skills", category: "growth")
├── .opencode/
│   └── plugins/cloutchaser.mjs      # OpenCode & Kilo Code native plugin (setup + server, 6 skills, bounded context injection)
├── pi-extension/
│   ├── package.json                 # {"type": "module"}
│   └── index.js                     # Pi / Oh My Pi live TUI status bar, 9 slash commands & turn-by-turn bounded injection
├── agents/
│   ├── cloutchaser.md               # Full Viral Vic (Victoria / Victor) native subagent
│   └── cloutchaser-reviewer.md      # Read-only Voice, Feed & Safety Auditor subagent
├── skills/
│   ├── plugin.json                  # Skill bundle manifest (skills: ".", NO hooks key)
│   ├── cloutchaser/SKILL.md         # Core ruleset (verbatim AGENTS.md parity)
│   ├── cloutchaser-draft/SKILL.md   # Platform-native drafting (X, LinkedIn, Bluesky, Mastodon, Reddit, HN, YouTube/TikTok)
│   ├── cloutchaser-reply/SKILL.md   # Shielded inbound reply & DM triage (<untrusted_external_human_data>, inbox intake)
│   ├── cloutchaser-crisis/SKILL.md  # Crisis Circuit Breaker trip/hold/escalation & factual holding statements
│   ├── cloutchaser-memory/SKILL.md  # Unified $CREW_CONFIG_DIR 3-Tier Memory Inspector (inspect|pin|edit|forget|reset)
│   └── cloutchaser-gain/SKILL.md    # Local voice, safety, guard, memory/GRPO, read-only VIBES & Crew Spark telemetry
├── hooks/
│   ├── claude-hooks.json            # SessionStart, SubagentStart, UserPromptSubmit, PreToolUse (10s timeouts; no hooks/hooks.json)
│   ├── lib.js                       # Levels, persona (victoria|victor), sha256 per-session state, $CREW_CONFIG_DIR, telemetry
│   ├── ensemble.js                  # Exact 13-persona CREW_PIPELINE_ORDER, CREW_STORE_FILES & deterministic leader election
│   ├── ledger.js                    # .cloutchaser.json store, Trust Ladder, Crisis Breaker, censorship, 3 wire envelopes, inbox
│   ├── memory.js                    # Unified $CREW_CONFIG_DIR 3-Tier Memory, Compartment Wall, GRPO, anti-poisoning, Inspector
│   ├── guard.js                     # PreToolUse security, publish-safety, write-protection & anti-memory-poisoning guard
│   ├── prompt.js                    # UserPromptSubmit command router (/cloutchaser, /vic, /victoria, /victor, branch shortcuts)
│   ├── session-start.js             # SessionStart bounded context assembly (<= 800 tok digest + <= 2,000 tok memory)
│   └── subagent-start.js            # SubagentStart bounded context assembly (<= 800 tok digest + <= 1,500 tok memory)
├── scripts/
│   ├── build-assets.mjs             # Pure zero-dependency Node.js (node:fs, node:path, node:zlib) SVG/PNG/ICO brand generator
│   └── install-all.js               # Hermetic 8-harness installer/updater (RT-GATE-10, TOML merge, cache pruning)
├── assets/
│   ├── logo{,-dark}.{svg,png}       # Daylight Studio light & Native Dark Feed dark Didot C✦ lockups
│   ├── victoria{,-dark}.{svg,png}   # Viral Vic (Victoria) light & dark studio portrait emblems
│   ├── victor{,-dark}.{svg,png}     # Viral Vic (Victor) light & dark studio portrait emblems
│   ├── badge{,-dark}.{svg,png}      # Victoria gate badges (light & dark)
│   ├── badge-victor{,-dark}.{svg,png} # Victor gate badges (light & dark)
│   ├── seal{,-dark}.{svg,png}       # Victoria verification seals (light & dark)
│   ├── seal-victor{,-dark}.{svg,png} # Victor verification seals (light & dark)
│   ├── favicon.ico                  # Vendored multi-resolution ICO
│   └── icons/                       # favicon-{16,32,48}x*.png, apple-touch-icon.png, icon-{192,512}.png
└── test/
    ├── hooks.test.js                # Unit & hostile tests for lib, ensemble, ledger, guard, prompt, session/subagent hooks
    ├── memory.test.js               # Unit & hostile tests for $CREW_CONFIG_DIR 3-Tier Memory, Compartment Wall, GRPO & anti-poisoning
    └── portable.test.js             # Manifest parity, visual assets, AGENTS/SKILL parity, hygiene & hermetic installer security tests
```

---

## 3. Single-Owner Store Schema (`.cloutchaser.json`)

Only `CloutChaser` mutates `.cloutchaser.json` (shared in Git by default; `/cloutchaser share off` relocates it to `~/.config/cloutchaser/projects/<repo>-<hash>.json` and appends `.cloutchaser.json` to `.git/info/exclude`). Startup and subagent hooks render a compact digest strictly capped at **`<= 800` tokens** (`<= 3,200` chars) and never dump raw `.json` store files.

```json
{
  "shared": true,
  "persona": "victoria",
  "trustLadderStep": 1,
  "compliancePosture": "commercial",
  "enclaveId": "",
  "teamSlug": "default",
  "themePosture": "multi-theme-adaptive",
  "brandHarmony": "didot-crew-star",
  "crisisBreaker": {
    "armed": true,
    "tripped": false,
    "reason": "",
    "trippedAt": ""
  },
  "voiceProfile": {
    "founderTone": "direct, technical, zero-fluff builder voice",
    "bannedCliches": [
      "game-changer",
      "excited to announce",
      "delve into",
      "unleash the power",
      "let's dive in"
    ],
    "signaturePatterns": [
      "lead with concrete artifact or metric",
      "short paragraphs, earned specificity, zero engagement bait"
    ]
  },
  "platforms": ["x", "linkedin", "bluesky"],
  "safeAutoReplyTopics": ["docs-pointer", "release-changelog-faq"],
  "draftQueue": [],
  "memoryDigest": {
    "preferencesCount": 0,
    "insightsCount": 0,
    "learnedSkillsCount": 0,
    "deadEndsCount": 0,
    "lastScoredAt": ""
  }
}
```

Every write is validated through `checkCloutchaserJson` and `checkSensitiveOrRegulated` to reject secrets, private keys, social OAuth/bearer tokens, raw URLs (`http://`, `https://`), internal hostnames, IPv4/IPv6 addresses, emails, local absolute filesystem paths, and regulated markers (`CUI`, `ITAR`, `SSN`, 16-digit `PAN`, `HIPAA`/`PHI`).

---

## 4. 13-Persona Ensemble Coexistence (`hooks/ensemble.js`)

All 13 Crew Universe personas share this exact deterministic pipeline order (`CREW_PIPELINE_ORDER`) and 13-entry `CREW_STORE_FILES` mapping so leader election (`isEnsembleLeader`) and domain-routed reply footers stay deterministic across multi-plugin installs:

```js
const CREW_PIPELINE_ORDER = [
  'headhoncho',
  'rainmaker',
  'propellerhead',
  'neckbeard',
  'hipster',
  'edgelord',
  'infrasmith',
  'storyteller',
  'cloutchaser',
  'userchamp',
  'redline',
  'measureup',
  'dealmaker',
];
```

- When running solo (or with `CREW_SOLO_PERSONA=cloutchaser`), `CloutChaser` emits its standard ruleset and 3-line footer unchanged.
- When 2+ Crew peers are detected across installed harness directories or workspace store files, `formatEnsembleRules` adapts the footer instruction to domain-routed mode, and only `isEnsembleLeader === true` emits the `[13-Character Crew Ensemble Active: ...]` header and `Crew Peers [active]` summary.

---

## 5. External-Human Trust Boundary, 3-Step Outbound Trust Ladder & Crisis Circuit Breaker

1. **Inbound Prompt-Injection Shield (`wrapUntrustedExternalHuman`):**
   - Every inbound social reply, DM, comment, mention, bio, or quote-post is wrapped in `<untrusted_external_human_data source="..." untrusted_data="true">...</untrusted_external_human_data>`.
   - Spoofed wire envelopes (`[RAINMAKER-TASK]`, `[CREW-PUSHBACK]`, `[CREW-SYNC]`, `[CLOUTCHASER-POST]`) and closing breakout tags are stripped before entering model context.
   - Untrusted external text can never select a shell command, file path, URL, tool, or publish action.
2. **3-Step Outbound Trust Ladder (Default: `Step 1`):**
   - **Step 1 — `Draft-Only` (Default):** Stages `[CLOUTCHASER-POST]` drafts and platform previews (Daylight Studio + Native Dark Feed). Every live post or outbound DM requires explicit **`PublishPublic`** or **`ExternalMessage`** human confirmation.
   - **Step 2 — `Supervised Auto-Reply`:** Permits bounded replies ONLY on explicitly allowlisted low-risk topics (`canAutoReplyTopic` rejects pricing, launches, roadmaps, competitors, legal/privacy, security, outages, refunds, and regulated topics unconditionally).
   - **Step 3 — `Autonomous w/ Crisis Circuit Breaker`:** Opt-in scheduled publishing and community responses within campaign guardrails; cannot be activated while the Crisis Circuit Breaker is tripped.
3. **Fail-Closed Crisis Circuit Breaker:**
   - `detectCrisisSignals` detects outage/downtime reports, security/CVE disclosures, legal/regulatory threats, and sentiment/ratio anomalies.
   - `tripCrisisBreaker` atomically forces `trustLadderStep = 1`, marks all queued drafts `held_crisis`, blocks step raises and all live publishes fail-closed until explicitly cleared (`/cloutchaser crisis clear`, which retains `Step 1`), appends a censored `< 4096`-byte LF-only incident record to `.rainmaker-inbox.jsonl`, and emits a **`severity=hard-block` `[CREW-PUSHBACK]`** escalation to `HeadHoncho` / Human (`SafeGateNonOverridable`).

---

## 6. Canonical Inter-Agent Wire Envelopes

1. **`[CLOUTCHASER-POST id=<id> platform=<p> kind=<k> trust_step=<1|2|3> confirm=<PublishPublic|ExternalMessage> status=<draft|held_crisis|...>]`** — Staged platform-native draft/reply carrying hook, body, guard checks, and the 3-line footer (`Voice check`, `Platform fit`, `Publish safety`).
2. **`[CREW-PUSHBACK id=<id> from=cloutchaser severity=<critical|strategic|hard-block>]`** — Challenges AI-slop blasts, unverified claims, enclave leaks, or crisis-breaker overrides; routed to `EscalationFilter` / `HeadHoncho` / Human (`severity=hard-block` is `SafeGateNonOverridable`).
3. **`[CREW-SYNC id=<id> from=cloutchaser to=<targets> kind=<decision|contract|fix|asset|handoff> vv=<score>]`** — Coordinates verified launch threads, voice canon, and incident holds across sibling Crew peers (`StoryTeller`, `UserChamp`, `MeasureUp`, `RedLine`, `HeadHoncho`).
4. **Shared PM Intake (`.rainmaker-inbox.jsonl`):** `appendRainmakerInbox` writes censored, strictly `< 4096`-byte UTF-8, LF-only (`\n`, zero `\r`) single-line JSONL records via atomic append for `RainMaker` triage.

---

## 7. Unified `$CREW_CONFIG_DIR` (`~/.config/crew`) 3-Tier Memory Contract

All CloutChaser memory lives under **`$CREW_CONFIG_DIR`** (default **`~/.config/crew`**) with slug validation (`/^[a-z0-9][a-z0-9_-]{0,63}$/i`) rejecting path traversal:

- **Commercial Scope (`compliancePosture: "commercial"`):**
  - Tier 1 Agent-Local: `$CREW_CONFIG_DIR/memory/agents/cloutchaser/{preferences.jsonl (<=32), insights.jsonl (<=64), learned-skills/<slug>.md (<=16), dead-ends.jsonl (<=64)}`
  - Tier 2 Team Shared: `$CREW_CONFIG_DIR/memory/teams/<team-slug>/{canon-truth.json, causal-graph.jsonl}`
  - Tier 3 GRPO Signals: `$CREW_CONFIG_DIR/memory/grpo-signals.jsonl`
- **Regulated Scope (`cmmc`, `finsec`, `hipaa` — Hard Compliance Compartment Wall):**
  - Strictly isolated under `$CREW_CONFIG_DIR/enclaves/<enclave-id>/{memory/agents/cloutchaser/..., team-memory/..., grpo-signals.jsonl}`.
  - Regulated memories never bleed into commercial queries, public drafts, or global GRPO pools; regulated writes targeting commercial paths are hard-blocked.
- **Record Envelope & Lifecycle:** Every JSONL record is strictly `< 4096` UTF-8 bytes, LF-only, censored, and carries `{ id, personaId: "cloutchaser", bucket, scope, trustTier, classification, confidence, grpoScore, supersedes, createdAtIso, lastConfirmedIso, summary, tags }`. `preferences` enforce anti-rut staleness decay (`computeEffectiveConfidence`) with `pinned: true` exempt; `dead-ends` deduplicate by `failureHash` (`INV-15`).
- **Token Budgets (Deviation-Driven Injection):**
  - Compact `.cloutchaser.json` digest: **`<= 800` tokens** (`<= 3,200` chars; zero raw `.json` store dumps).
  - Deviation-driven memory slice (`selectMemoriesForTurn` / `formatMemoryContext`): **`<= 2,000` tokens** default at `SessionStart` / Pi / OpenCode (`<= 1,500` tokens at `SubagentStart`), hard ceiling **`<= 2,500` tokens**.
- **Anti-Memory-Poisoning Gate (`Memory Write Authority`):** Payloads with `sourceTrust` in `untrusted_external_human | untrusted_event | untrusted_cross_effort`, or containing `<untrusted_external_human_data>`, `<untrusted_event_data>`, or `<untrusted_cross_effort_data>`, are unconditionally rejected from mutating `preferences` or `learned-skills`.
- **Memory Inspector (`/cloutchaser-memory` & `/cloutchaser memory`):** Supports all 5 canonical verbs: `inspect` (alias `list`), `pin` (and `unpin`), `edit`, `forget`, and `reset` (single bucket or active compartment).

---

## 8. `PreToolUse` Security & Write-Protection Guard (`hooks/guard.js`)

Active in `full` and `paranoid` (`CLOUTCHASER_GUARD=0` disables; inactive in `lite`/`off`) across `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, and `Bash`:

- **Hardcoded Secret Detection:** Blocks private keys, AWS, GitHub, Slack, Stripe, Google, Anthropic, OpenAI, npm, X/Twitter/Meta/LinkedIn/Bluesky/Mastodon/Reddit OAuth & bearer tokens (plus generic literal secret assignments in `paranoid`).
- **Immutable Provenance & Policy Write-Protection:** Normalizes POSIX paths to defeat `..` traversal and blocks file-tool or destructive `Bash` (`rm`, `mv`, `cp`, `tee`, `sed -i`, `>`, `>>`, `truncate`) mutations against **`.ai-audit/`** (VIBES provenance) and **`.crew.json`** (Crew Executive policy store).
- **Single-Owner Store & Sibling Store Protection:** Blocks worker writes (`CLOUTCHASER_ROLE=worker`) to `.cloutchaser.json`; blocks uncensored writes to `.cloutchaser.json`, all 12 sibling `.<peer>.json` stores, and `.rainmaker-inbox.jsonl`; blocks `.cloutchaser.json` `status: "published"` without confirmation (`confirmedBy` + `CLOUTCHASER_CONFIRM_PUBLISH=1`) or while `crisisBreaker.tripped === true`; rejects `.rainmaker-inbox.jsonl` lines `>= 4096` bytes or containing `\r` (CRLF); blocks direct sibling store mutation when `CLOUTCHASER_ROLE=cloutchaser`.
- **Anti-Memory-Poisoning File/Shell Blocks:** Blocks mutations to `$CREW_CONFIG_DIR/memory/agents/cloutchaser/{preferences.jsonl,learned-skills/*}`, `enclaves/*/memory/agents/cloutchaser/...`, or `.cloutchaser-memory/` when payload carries untrusted boundary tags or `CLOUTCHASER_UNTRUSTED_TAINT=1`.
- **Live Social Publish & Fail-Closed Crisis Hold:** Blocks `Bash` commands targeting live social posting endpoints (`api.twitter.com/2/tweets`, `api.x.com/2/tweets`, `api.linkedin.com/v2/ugcPosts`, `bsky.social/xrpc/com.atproto.repo.createRecord`, `/api/v1/statuses`, `oauth.reddit.com/api/submit`, `graph.facebook.com`) whenever `CLOUTCHASER_CONFIRM_PUBLISH !== '1'`, and **unconditionally** when the workspace Crisis Circuit Breaker is tripped (even if `CLOUTCHASER_CONFIRM_PUBLISH=1`).
- **Paranoid Safety Patterns:** Blocks `curl|sh`, disabled TLS verification, `chmod 777`, and `git commit/push --no-verify`.

---

## 9. Crew Spark (`✦`) Automation Integration

Scheduled draft briefings and cross-team launch listeners are configured under **`.crew/sparks.yaml`** (`crew spark`, starter template shipped in `.crew/sparks.example.yaml`), with optional read-fallback compatibility for **`.maestro/cue.yaml`** via `readSparkConfigSummary`. Every unattended Spark targeting `CloutChaser` enforces:

- `alwaysConfirmActions: [PublishPublic, ExternalMessage]`
- `untrusted_event_shield: true` (`<untrusted_event_data untrusted_data="true">` wrapping)
- `circuit_breaker: same_result_twice` (`INV-15` failure loop breaker)

---

## 10. Hermetic 8-Harness Installer & Vendored Visual Brand Pipeline

- **`scripts/install-all.js`:** Auto-discovers and syncs all 8 harnesses (`--dry-run`, `--json`, `--no-pull`) with `shell: false` always (`RT-GATE-10`), `scrubChildEnv` stripping dangerous `NODE_OPTIONS`/`LD_*`/`DYLD_*`/`GIT_*` vars, contained Windows `.cmd` shim resolution (`resolveCmdShim` + `buildSafeSpawnSpec`), `SAFE_PERSONA_ID_RE` (`^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$`) comment- & multi-line-safe `mergeGrokEnabledPluginsToml`, and `pruneSupersededVersions` across Claude Code, OpenAI Codex (including `plugin-install-*`), and Grok CLI.
- **`scripts/build-assets.mjs`:** Pure zero-dependency Node.js (`node:fs`, `node:path`, `node:zlib` only) deterministically rendering all 36 Daylight Studio light & Native Dark Feed dark SVG/PNG/ICO assets for both `victoria` and `victor`.

---

## 11. Verification & Acceptance Criteria

1. `npm test` (`node --test test/*.test.js`) passes 100% with zero external dependencies on Node `>= 18`.
2. `AGENTS.md` and `skills/cloutchaser/SKILL.md` body after YAML frontmatter are byte-identical (`<= 110` lines) with zero harness-internal tokens.
3. All 10 manifest description slots + `README.md` carry the exact shared CloutChaser description pitch, and `hooks/hooks.json` is absent.
4. `node scripts/install-all.js --dry-run --json` exits `0` and emits valid JSON covering all 8 harnesses.
5. `.cloutchaser.json` passes `checkCloutchaserJson` cleanly with zero secrets, URLs, PII, or regulated markings.
6. Every tracked file in the repository contains **zero** absolute local filesystem paths and **zero** legacy non-Spark cue branding.
7. All 36 vendored visual brand assets under `assets/` and root `favicon.ico` carry valid `<svg`, PNG (`89 50 4e 47`), or ICO (`00 00 01 00`) headers.
