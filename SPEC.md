# CloutChaser — Engineering Specification (`SPEC.md`)

## 1. Goal & Scope

Build **`CloutChaser`** (`openasocket/CloutChaser`), a 100% standalone, zero-dependency (Node `>= 18`), 9-harness AI agent plugin starring **`Viral Vic`** (**Victoria** ↔ **Victor**, default `victoria`), the **Growth Squad — Social Media Manager** pillar of the **13-Character Universal Crew Universe**.

`CloutChaser` mirrors the exact multi-harness portability and safety architecture of `RainMaker` and the Crew Universe across **Claude Code**, **OpenAI Codex**, **GitHub Copilot CLI**, **Grok CLI**, **Antigravity CLI**, **Gemini CLI**, **Pi / Oh My Pi**, **OpenCode / Kilo Code**, and **Cursor**. It pairs founder-voiced, anti-AI-slop social publishing and platform-native feed formatting with hard architectural defenses on the live **external-human trust boundary**: inbound prompt-injection shielding, a **3-Step Outbound Trust Ladder** defaulting strictly to **`Step 1: Draft-Only`**, a fail-closed **Crisis Circuit Breaker**, **Crew Spark (`✦`)** automation, and the unified **`$CREW_CONFIG_DIR` (`~/.config/crew`) 3-Tier Memory** standard.

Visual identity follows the **Multi-Theme / Platform-Adaptive** posture (**Daylight Studio** light `#FAF8F5` + **Native Dark Feed** dark `#0B0E1A`) with **Didot `C✦` / `Crew✦`** house typography harmony and distinct Viral Vic accents (**Editorial Rose-Crimson** `#E11D48` and **Broadcast Violet** `#8B5CF6`) across both alter-egos (`victoria` and `victor`).

**Shared Description Pitch (verbatim across all 12 manifest description slots + `README.md`):**

```text
Founder-voiced, platform-native social publishing and community management that kills AI-slop, shields live external-human boundaries, and defaults to Draft-Only safety.
```

---

## 2. Target Repository Layout

```text
CloutChaser/
├── AGENTS.md                        # <= 110 line core Viral Vic ruleset (byte-identical to skills/cloutchaser/SKILL.md body)
├── README.md                        # Product documentation, 3 gates, trust ladder, 3-Tier Memory, wire examples, 9-harness install
├── INSTALL.md                       # Standalone 9-harness installation, upgrade & uninstall guide
├── SPEC.md                          # This engineering specification
├── CREW_PROTOCOL.md                 # 13-persona Crew wire protocol, single-owner store, trust boundary & unified 3-Tier Memory spec
├── LICENSE                          # GNU AGPL-3.0-only License
├── crew-persona.json                # Canon §4.5 self-describing persona manifest (id, pipelinePriority, storeFile, installerTargets)
├── .cloutchaser.json                # Sanitized single-owner repo-local CloutChaser store (shared: true by default)
├── package.json                     # Zero-dependency Node >=18 package ("name": "cloutchaser", "version": "0.2.4")
├── plugin.json                      # Root plugin manifest ("skills": "./skills", "agents": "./agents", NO hooks key)
├── gemini-extension.json            # Gemini CLI extension manifest (contextFileName: "AGENTS.md")
├── favicon.ico                      # Root multi-resolution ICO (16/32/48/64/128/256px)
├── .claude-plugin/
│   ├── plugin.json                  # Claude Code plugin manifest (hooks: ["./hooks/claude-hooks.json"])
│   └── marketplace.json             # Claude Code marketplace descriptor (category: "growth")
├── .codex-plugin/
│   └── plugin.json                  # OpenAI Codex plugin manifest ("skills": "./skills/", NO hooks key)
├── .cursor-plugin/
│   ├── plugin.json                  # Cursor plugin manifest (rules, skills, agents, hooks: "./hooks/cursor-hooks.json")
│   └── marketplace.json             # Cursor marketplace descriptor (source: "./")
├── .crew/
│   └── sparks.example.yaml          # Canonical Crew Spark (✦) automation template (optional .maestro/cue.yaml read-fallback)
├── .github/
│   ├── copilot-instructions.md      # GitHub Copilot instructions pointing to AGENTS.md, 3 Gates, and all 6 skills
│   ├── plugin/plugin.json           # GitHub Copilot CLI plugin manifest (skills: "skills/", NO hooks key)
│   └── workflows/ci.yml             # Least-privilege CI workflow (permissions: contents: read, Node >=18 test matrix)
├── .grok-plugin/
│   └── marketplace.json             # Grok CLI marketplace manifest ("source": "./", category: "growth")
├── .opencode/
│   └── plugins/cloutchaser.mjs      # OpenCode & Kilo Code native plugin (setup + server, 6 skills, bounded context injection)
├── rules/
│   └── cloutchaser.mdc              # Cursor lazy agent rule (alwaysApply: false)
├── pi-extension/
│   ├── package.json                 # {"type": "module"}
│   └── index.js                     # Pi / Oh My Pi live TUI status bar, 9 slash commands & turn-by-turn bounded injection
├── agents/
│   ├── cloutchaser.md               # Full Viral Vic (Victoria / Victor) native subagent (maxTurns: 500)
│   └── cloutchaser-reviewer.md      # Read-only Voice, Feed & Safety Auditor subagent (maxTurns: 500)
├── skills/                          # Each skill declares `disable-model-invocation: true` in SKILL.md + `agents/openai.yaml` (`allow_implicit_invocation: false`)
│   ├── cloutchaser/{SKILL.md,agents/openai.yaml}        # Core ruleset (verbatim AGENTS.md parity)
│   ├── cloutchaser-draft/{SKILL.md,agents/openai.yaml}  # Platform-native drafting (X, LinkedIn, Bluesky, Mastodon, Reddit, HN, YouTube/TikTok)
│   ├── cloutchaser-reply/{SKILL.md,agents/openai.yaml}  # Shielded inbound reply & DM triage (<untrusted_external_human_data>, inbox intake)
│   ├── cloutchaser-crisis/{SKILL.md,agents/openai.yaml} # Crisis Circuit Breaker trip/hold/escalation & factual holding statements
│   ├── cloutchaser-memory/{SKILL.md,agents/openai.yaml} # Unified $CREW_CONFIG_DIR 3-Tier Memory Inspector (inspect|list|pin|unpin|edit|forget|reset)
│   └── cloutchaser-gain/{SKILL.md,agents/openai.yaml}   # Local voice, safety, guard, memory/GRPO, read-only VIBES & Crew Spark telemetry
├── lib/
│   ├── fs-safe.js                   # Fail-closed lstatSync symlink checks, O_NOFOLLOW bounded reads, atomic writes & safe tree copy
│   └── auto-update.js               # Solo-mode 24h CLI auto-updater (defers to CrewFlashMob, 0o600 atomic state, wx lock, hardened git/HTTPS)
├── hooks/
│   ├── claude-hooks.json            # SessionStart, SubagentStart, UserPromptSubmit, PreToolUse (10s timeouts; no hooks/hooks.json)
│   ├── cursor-hooks.json            # Cursor v1 hooks (sessionStart, subagentStart, beforeSubmitPrompt, preToolUse -> cursor-adapter.js)
│   ├── cursor-adapter.js            # Shell-free Cursor v1 stdin/stdout bridge (fail-closed exit code 2 on PreToolUse deny)
│   ├── activation.js                # Standalone silent-standby default, one-shot, /<persona> on, and /crew on lazy activation coordinator
│   ├── tooling.js                   # Tri-state SlopTimize (`st`) & CrewGraph (`crew-graph`) graph-navigation policy, FlashMob ownership handoff & lazy prompt loader
│   ├── lib.js                       # Levels, persona (victoria|victor), sha256 per-session state, $CREW_CONFIG_DIR, telemetry
│   ├── ensemble.js                  # Canon §4.5 dynamic registry discovery, 13-persona CREW_PIPELINE_ORDER, Layer 2 detectHarness & leader election
│   ├── ledger.js                    # .cloutchaser.json store, Trust Ladder, Crisis Breaker, RT-GATE-01 censorship, 3 wire envelopes, inbox
│   ├── memory.js                    # Unified $CREW_CONFIG_DIR 3-Tier Memory, Compartment Wall, GRPO, anti-poisoning, Inspector
│   ├── guard.js                     # PreToolUse security, publish-safety, write-protection & anti-memory-poisoning guard
│   ├── prompt.js                    # UserPromptSubmit command router (/cloutchaser, /vic, /victoria, /victor, /crew, branch shortcuts)
│   ├── session-start.js             # SessionStart bounded context assembly (<= 800 tok digest + <= 2,000 tok memory)
│   └── subagent-start.js            # SubagentStart bounded context assembly (<= 800 tok digest + <= 1,500 tok memory)
├── scripts/
│   ├── build-assets.mjs             # Zero-dependency Node.js (node:fs, node:module, node:path, node:zlib + lib/fs-safe.js) SVG/PNG/ICO generator
│   ├── antigravity-mode.js          # Reversible Antigravity 1x skills vs. 4x custom-agents mode helper
│   ├── codex-config.js              # Safe Codex TOML config migration helper
│   ├── cursor-sync.js               # Cross-platform Cursor plugin/agent/rule/hook sync & idempotent hooks.json merger
│   └── install-all.js               # Hermetic 9-harness installer/updater (RT-GATE-10, TOML merge, §4.5 registry write, cache pruning)
├── assets/                          # 35 deterministic portrait-derived assets (34 in assets/ + root favicon.ico) + 8 illustrated source PNGs = 43 total
│   ├── logo{,-dark}.{svg,png}       # Daylight Studio light & Native Dark Feed dark portrait emblems & wordmarks
│   ├── victoria{,-dark}.{svg,png}   # Viral Vic (Victoria) light & dark studio portraits (illustrated PNG + generated SVG)
│   ├── victor{,-dark}.{svg,png}     # Viral Vic (Victor) light & dark studio portraits (illustrated PNG + generated SVG)
│   ├── badge{,-dark}.{svg,png}      # Victoria portrait gate badges (light & dark)
│   ├── badge-victor{,-dark}.{svg,png} # Victor portrait gate badges (light & dark)
│   ├── seal{,-dark}.{svg,png}       # Victoria portrait verification seals (light & dark)
│   ├── seal-victor{,-dark}.{svg,png} # Victor portrait verification seals (light & dark)
│   ├── hero-dual{,-dark}.png        # Illustrated dual-alter-ego light & dark hero banners
│   ├── victoria-sticker.png         # Illustrated Victoria character sticker (source PNG)
│   ├── victor-sticker.png           # Illustrated Victor character sticker (source PNG)
│   ├── favicon.ico                  # Vendored multi-resolution ICO (6 sizes: 16/32/48/64/128/256)
│   └── icons/                       # Derived favicon-{16,32,48}x*.png, apple-touch-icon.png, icon-{192,512,1024}.png, icon-{victoria,victor}-512.png
└── test/                            # 13 test files (118 tests / 23 suites via `npm test`)
    ├── activation.test.js           # Standalone standby, one-shot, /cloutchaser on, /crew on & disable-model-invocation tests
    ├── antigravity-mode.test.js     # Reversible Antigravity 1x skills / 4x agents mode & symlink-hardening tests
    ├── assets-xml.test.js           # Vendored SVG XML well-formedness, escaping & asset-generator symlink security tests
    ├── cursor.test.js               # Cursor manifests, lazy .mdc rule, cursor-adapter.js & cursor-sync.js tests
    ├── fs-safe.test.js              # lib/fs-safe.js symlink rejection, bounded reads, atomic writes & safe tree copy tests
    ├── graph-navigation.test.js     # SlopTimize & CrewGraph (`crew-graph`) tooling policy, FlashMob ownership deferral, lazy-load & prompt bloat guardrail tests
    ├── harness-targeting.test.js    # crew-persona.json installerTargets & --harness/--harnesses selective targeting tests
    ├── hooks-fs-hardening.test.js   # Hook filesystem, symlink, oversized-file & atomic-write hardening tests
    ├── hooks.test.js                # Unit & hostile tests for lib, ensemble, ledger, guard, prompt, session/subagent hooks
    ├── install-hardening.test.js    # Installer security regressions (Classes 1, 2, 4, 5, 6, 7 & --mirror-skills)
    ├── memory.test.js               # Unit & hostile tests for $CREW_CONFIG_DIR 3-Tier Memory, Compartment Wall, GRPO & anti-poisoning
    ├── portable.test.js             # 9-harness manifest parity, 12-slot pitch, visual assets, AGENTS/SKILL parity & hygiene tests
    └── registry.test.js             # Canon §4.5 crew-persona.json validation, drop-in registry, dynamic peer discovery & anti-hijack tests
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

## 4. 13-Persona Ensemble Coexistence, Canon §4.5 Discovery & Activation (`hooks/ensemble.js`, `hooks/activation.js`)

All 13 Crew Universe personas share this exact deterministic pipeline order (`CREW_PIPELINE_ORDER`, canonical priority floors `10..130` by step `10`) and 13-entry `CREW_STORE_FILES` mapping so leader election (`isEnsembleLeader`) and domain-routed reply footers stay deterministic across multi-plugin installs:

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

- **Canon §4.5 Dynamic Registry Discovery & Anti-Hijack Invariants:** `loadRegisteredPersonas` merges all valid `*.json` descriptors under `$CREW_CONFIG_DIR/registry/personas/` (complemented by append-only `presence.jsonl` written by `scripts/install-all.js`) with the built-in 13-persona core map and sorts deterministically by `(pipelinePriority ASC, id ASC)`. Every descriptor is validated fail-closed: rejects symlinks (`lstatSync` + `O_NOFOLLOW`), files `> 32,768` bytes, invalid JSON, secrets/URLs/local paths, invalid IDs (`^[a-z][a-z0-9-]{1,47}$`), reserved IDs (`crew`, `ai-audit`, `git`, `env`, `maestro`), and any `storeFile !== "." + id + ".json"` spoofing. Non-core/DomainCraft descriptors with `pipelinePriority < 200` are clamped to `>= 200` (and core IDs cannot drop below their canonical floor).
- **Layer 2 `<1 ms` Harness Scoping (`detectHarness`):** Resolves the active harness with zero filesystem I/O (`CREW_HARNESS` override > active harness env vars across all 9 harnesses + `crew`) so `detectCrewEnsemble` scans only the active harness's plugin directory plus current workspace stores instead of stat'ing all 9 harnesses.
- **Standalone Silent-Standby Default (`hooks/activation.js`):** Standalone sessions default to silent standby (`0` bytes on `SessionStart`, ordinary prompts, generic subagents, and `PreToolUse` guard) until the user triggers a turn-scoped one-shot (`/cloutchaser <prompt>`), enables CloutChaser for the session (`/cloutchaser on|lite|full|paranoid`), enables whole-Crew lazy relevance-gated mode (`/crew on`), or opts in via orchestrator/env flags (`CREW_ACTIVE_PERSONA`, `CREW_SOLO_PERSONA`, `CREW_ENABLED=1`, `CREW_EAGER_LOAD=1`, `CLOUTCHASER_LEVEL`, `CLOUTCHASER_AUTO_ACTIVATE=1`).
- **Singleton vs. Multi-Peer Ensemble Mode:** When running solo (or with `CREW_SOLO_PERSONA=cloutchaser`), `CloutChaser` emits its standard ruleset and 3-line footer unchanged. When 2+ Crew peers are detected across the §4.5 registry, scoped harness directories, or workspace store files, `formatEnsembleRules` adapts the footer instruction to domain-routed mode, and only `isEnsembleLeader === true` emits the `[<N>-Character Crew Ensemble Active: ...]` header and `Crew Peers [active]` summary.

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

1. **`[CLOUTCHASER-POST id=<id> platform=<p> kind=<k> trust_step=<1|2|3> confirm=<PublishPublic|ExternalMessage> status=<draft|held_crisis|...>]`** — Emitted draft/reply/comms wire envelope (`hooks/ledger.js` `formatPostEnvelope`) carrying hook, body, guard checks, and the 3-line footer (`Voice check`, `Platform fit`, `Publish safety`). *(Registry reconciliation: repo-root `crew-persona.json` declares the Canon §4.5 manifest marker `"wireEnvelope": "[CLOUTCHASER-PUBLISH]"` for Crew-level publish-domain routing, while runtime staged drafts and replies emit `[CLOUTCHASER-POST]`.)*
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

Active in `full` and `paranoid` (`CLOUTCHASER_GUARD=0` disables; inactive in `lite`/`off` or standalone standby) across **12 file tool names** (`write`, `edit`, `multiedit`, `multi_edit`, `notebookedit`, `notebook_edit`, `write_file`, `edit_file`, `create_file`, `search_replace`, `apply_patch`, `patch_file`) and **7 shell tool names** (`bash`, `shell`, `run_command`, `run_terminal_command`, `terminal`, `exec_command`, `shell_command`):

- **Hardcoded Secret Detection & RT-GATE-01 Multi-View De-obfuscation:** Blocks private keys, AWS, GitHub, Slack, Stripe, Google, Anthropic, OpenAI, npm, X/Twitter/Meta/LinkedIn/Bluesky/Mastodon/Reddit OAuth & bearer tokens, plus literal `GENERIC_SECRET` assignments—active at **default `full` AND `paranoid`** (`EL-04`). Runs across `hooks/ledger.js` `buildInspectionViews` (zero-width/bidi/Trojan Source stripping, Unicode NFKC + confusable slash/backslash/dot canonicalization, bounded multi-pass JSON `\uXXXX`/`\xXX` and URL `%XX` decoding, and bounded standard/URL-safe Base64 decoding).
- **Immutable Provenance, Symlink Resolution (`EL-01`) & Policy Write-Protection:** Normalizes POSIX paths, resolves existing files and nearest existing ancestor directories via `fs.realpathSync` (`resolveRealPathBestEffort`), and inspects `ln` / `ln -s` source arguments so symlinks cannot evade write-protection. Blocks file-tool or destructive shell (`rm`, `mv`, `cp`, `tee`, `sed -i`, `>`, `>>`, `truncate`, `ln`, inline `node`/`python`/`ruby` fs writes) mutations against **`.ai-audit/`** (VIBES provenance) and **`.crew.json`** (Crew Executive policy store).
- **Single-Owner Store & Unconditional Sibling Store Protection:** Blocks worker writes (`CLOUTCHASER_ROLE=worker`) to `.cloutchaser.json`; **unconditionally hard-blocks** ALL direct file or shell mutations to ANY sibling `.<peer>.json` store (all 12 core siblings plus every dynamically registered Canon §4.5 persona store) at `full`/`paranoid` regardless of `CLOUTCHASER_ROLE`; blocks uncensored writes to `.cloutchaser.json` and `.rainmaker-inbox.jsonl`; blocks `.cloutchaser.json` `status: "published"` without `confirmedBy` + `CLOUTCHASER_CONFIRM_PUBLISH=1` or while `crisisBreaker.tripped === true`; rejects `.rainmaker-inbox.jsonl` lines `>= 4096` bytes or containing `\r` (CRLF).
- **Anti-Memory-Poisoning File/Shell Blocks:** Blocks mutations to `$CREW_CONFIG_DIR/memory/agents/cloutchaser/{preferences.jsonl,learned-skills/*}`, `enclaves/*/memory/agents/cloutchaser/...`, or `.cloutchaser-memory/` when payload carries untrusted boundary tags or `CLOUTCHASER_UNTRUSTED_TAINT=1`.
- **Live Social Publish & Fail-Closed Crisis Hold:** Blocks shell commands targeting live social posting/DM endpoints (`api.twitter.com/2/tweets`, `api.x.com/2/tweets`, `api.twitter.com/2/dm_conversations`, `api.x.com/2/dm_conversations`, `api.twitter.com/1.1/statuses/update`, `api.linkedin.com/v2/ugcPosts`, `api.linkedin.com/rest/posts`, `bsky.social/xrpc/com.atproto.repo.createRecord` / `/xrpc/com.atproto.repo.createRecord`, `/api/v1/statuses`, `oauth.reddit.com/api/submit`, `oauth.reddit.com/api/comment`, `graph.facebook.com`) whenever `CLOUTCHASER_CONFIRM_PUBLISH !== '1'`, and **unconditionally** when the workspace Crisis Circuit Breaker is tripped (even if `CLOUTCHASER_CONFIRM_PUBLISH=1`).
- **Unsafe Shell (`full` & `paranoid`) & Unsafe Code (`paranoid`-only):** `UNSAFE_SHELL` (`curl|sh` / `wget|sh`, disabled TLS verification in `curl`/`git`/`NODE_TLS_REJECT_UNAUTHORIZED=0`, `chmod 777`, `git commit/push --no-verify`) is active at **default `full` AND `paranoid`** (`EL-04`). `UNSAFE_CODE` (disabled TLS verification in source files) is **`paranoid`-only**.

---

## 9. Crew Spark (`✦`) Automation Integration

Scheduled draft briefings and cross-team launch listeners are configured under **`.crew/sparks.yaml`** (`crew spark`, starter template shipped in `.crew/sparks.example.yaml`), with optional read-fallback compatibility for **`.maestro/cue.yaml`** via `readSparkConfigSummary`. Every unattended Spark targeting `CloutChaser` enforces:

- `alwaysConfirmActions: [PublishPublic, ExternalMessage]`
- `untrusted_event_shield: true` (`<untrusted_event_data untrusted_data="true">` wrapping)
- `circuit_breaker: same_result_twice` (`INV-15` failure loop breaker)

---

## 10. Hermetic 9-Harness Installer & Vendored Visual Brand Pipeline

- **`scripts/install-all.js`:** Auto-discovers and syncs all 9 harnesses (Claude Code, OpenAI Codex, GitHub Copilot CLI, Grok CLI, Antigravity CLI, Gemini CLI, Pi / Oh My Pi, OpenCode / Kilo Code, Cursor) via CLI flags `--pull` / `--no-pull` (default `--no-pull`; `--pull` fast-forwards only on a clean `main` branch), `--harness` / `--harnesses` (repeatable/CSV selective targeting), `--mirror-skills` (default off: prunes duplicate standalone skills), `--antigravity-mode=<skills|agents>` / `--antigravity-skills` / `--antigravity-agents`, `--sloptimize[=auto|enabled|disabled]` / `--no-sloptimize`, `--graph-nav[=auto|enabled|disabled]` / `--no-graph-nav`, `--dry-run`, `--json`, and `-h`/`--help`. Enforces `shell: false` unconditionally (`RT-GATE-10`), `scrubChildEnv` stripping dangerous `NODE_OPTIONS`/`LD_*`/`DYLD_*`/`GIT_*` vars, contained Windows `.cmd` shim resolution (`resolveCmdShim` + `buildSafeSpawnSpec`), `SAFE_PERSONA_ID_RE` (`^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$`) comment- & multi-line-safe `mergeGrokEnabledPluginsToml`, `pruneSupersededVersions` across Claude Code, OpenAI Codex (`plugin-install-*`), and Grok CLI, and atomic Canon §4.5 presence registration (`$CREW_CONFIG_DIR/registry/personas/cloutchaser.json` + `presence.jsonl`, omitting `installerTargets` from drop-in JSON and writing nothing on `--dry-run`).
- **Helper Modules (`scripts/`, `lib/`, `hooks/`):** Delegates reversible Antigravity 1x-skills/4x-agents toggles to `scripts/antigravity-mode.js`, safe Codex TOML migration to `scripts/codex-config.js`, Cursor plugin/rule/agent/hook syncing to `scripts/cursor-sync.js`, symlink-safe bounded reads and atomic writes to `lib/fs-safe.js`, and persisted tri-state SlopTimize/Graph-Navigation configuration to `hooks/tooling.js`.
- **`scripts/build-assets.mjs`:** Pure zero-dependency Node.js (`node:fs`, `node:module`, `node:path`, `node:zlib` + `lib/fs-safe.js`) decoding the 8 canonical illustrated source PNGs (`victoria{,-dark,-sticker}.png`, `victor{,-dark,-sticker}.png`, `hero-dual{,-dark}.png`) and deterministically building all **35 derived** Daylight Studio light & Native Dark Feed dark SVG/PNG/ICO assets (`logo*`, `victoria*.svg`, `victor*.svg`, `badge*`, `seal*`, `icons/*`, `favicon.ico`) for **43 total visual brand assets**.

---

## 11. Verification & Acceptance Criteria

1. `npm test` (`node --test`) passes 100% (**118 tests / 23 suites / 13 test files**) with zero external dependencies on Node `>= 18`.
2. `AGENTS.md` and `skills/cloutchaser/SKILL.md` body after YAML frontmatter are byte-identical (`<= 110` lines) with zero harness-internal tokens.
3. All **12 manifest description slots** + `README.md` carry the exact shared CloutChaser description pitch, and `hooks/hooks.json` is absent.
4. `node scripts/install-all.js --dry-run --json` exits `0` and emits valid JSON covering all **9 harnesses**.
5. `.cloutchaser.json` passes `checkCloutchaserJson` cleanly with zero secrets, URLs, PII, or regulated markings.
6. Every tracked file in the repository contains **zero** absolute local filesystem paths and **zero** legacy non-Spark cue branding.
7. All **35 deterministically derived assets (+ 8 illustrated source PNGs = 43 total)** under `assets/` and root `favicon.ico` carry valid `<svg`, PNG (`89 50 4e 47`), or ICO (`00 00 01 00`) headers.
8. Every commit enforces a clear subject + concise bulleted body (changes & verification; never bare 1-line commits) + single-line `Crew:` trailer (`Crew: CloutChaser <https://thecrewis.here/cloutchaser>` or `plan.gitTrailer` in FlashMob, skipped ONLY if `CREW_GIT_TRAILERS=0` or `"gitTrailers": false`), and every tag / GitHub Release publishes explicit written Markdown release notes (`gh release create vX.Y.Z --title "vX.Y.Z" --notes` / `--notes-file` with `## What's Changed`, highlights, commits, verification, and `**Full Changelog**` compare link—NEVER bare `--generate-notes`).
