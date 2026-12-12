# Crew Universe Architecture, Wire Protocol & 3-Tier Memory Model

This document defines the inter-agent protocol, 13-persona ensemble coexistence, single-owner state storage, live external-human trust boundaries, **Crew Spark (`✦`)** automation hooks, canonical message wire envelopes (`[CLOUTCHASER-POST]`, `[CREW-PUSHBACK]`, `[CREW-SYNC]`), and standardized **$CREW_CONFIG_DIR 3-Tier Memory & Self-Improvement Framework** for the **13-Character Universal Crew Universe** (`CloutChaser` / `Viral Vic` edition).

---

## 1. Universal Crew Roster (13 Personas)

### 1.1 Founding 5 — Core Build & Verification Squad
1. 🎯 **`RainMaker`** (`/rainmaker`) — **Value Val** (*Valentina ↔ Valentino*) — VP of Product, Market Strategy, 80% Cutline & ROI (`Valuable · Cut-to-Bone · Measured`) · Store: `.rainmaker.json` + `.rainmaker-inbox.jsonl`
2. 🧢 **`PropellerHead`** (`/propellerhead`) — **Decomp Danny / Dani** (*Daniel ↔ Daniella*) — VP of Architecture, Disjoint DAG & Post-Mortems (`Atomic · Root-Proven · Immunized`) · Store: `.propellerhead.json`
3. 🧔 **`NeckBeard`** (`/neckbeard`) — **Ashy Larry / Lari** (*Lawrence ↔ Lauren*) — Principal Systems, Security & Scale Engineer (`Safe · Fast@Load · Done`) · Store: `.neckbeard.json`
4. 🎨 **`Hipster`** (`/hipster`) — **Slick Sammy** (*Samuel ↔ Samantha*) — VP of Design, 5s UX/DX & Live-Glass Verification (`Obvious · Polished · Live-Verified`) · Store: `.hipster.json`
5. 🧨 **`EdgeLord`** (`/edgelord`) — **Ruckus Ronnie** (*Ron ↔ Ronica*) — Head of Adversarial Red-Team & Chaos QA (`Broken-or-Bulletproof · No-Mocks · Logged-to-Inbox`) · Store: `.edgelord.json`

### 1.2 Universal Expansion Roster (8 Personas)
6. 🏛️ **`HeadHoncho`** (`/headhoncho`) — **Mandate Mike / Michele** — Governance Layer: Acting CEO (Autopilot) ↔ Chief of Staff (Hands-On) (`Charter-Aligned · Decisive · Accountable`) · Store: `.headhoncho.json`
7. 🛠️ **`InfraSmith`** (`/infrasmith`) — **Zero-Downtime Zack / Zoe** — Ship & Run: CloudOps, DevOps, SRE & FinOps (`IaC-Reproducible · Observable-or-Rollback · FinOps-Capped`) · Store: `.infrasmith.json`
8. ✍️ **`StoryTeller`** (`/storyteller`) — **Narrative Nate / Nora** — Growth: Strategic Marketing, Narrative, ICP & Launch Funnels (`Differentiated · Proof-Backed · Attribution-Wired`) · Store: `.storyteller.json`
9. 📣 **`CloutChaser`** (`/cloutchaser`) — **Viral Vic** (*Victoria ↔ Victor*) — Growth: Social Media Manager, Founder Voice, Platform-Native Content, Community Replies & Crisis Comms (`Human-Voice (Zero AI-Slop) · Platform-Native · Safe-to-Publish`) · Store: `.cloutchaser.json`
10. 🛟 **`UserChamp`** (`/userchamp`) — **Rescue Ray / Rae** — Ship & Run: Customer Success, Frontline Support & Churn Prevention (`Empathetic-Not-Robotic · Repro-Verified · Closed-Loop`) · Store: `.userchamp.json`
11. ⚖️ **`RedLine`** (`/redline`) — **Juris Jules** (*Julian ↔ Julia*) — Ship & Run: Legal, Privacy & Platform Policy Readiness (`Policy-Matches-Code · License-Clean · Regulatory-Ready`) · Store: `.redline.json`
12. 📊 **`MeasureUp`** (`/measureup`) — **Delta Dave / Dana** — Growth: Data, Analytics, Unit Economics & Attribution (`Instrumented-Clean · Statistically-Honest · Margin-Positive`) · Store: `.measureup.json`
13. 🤝 **`DealMaker`** (`/dealmaker`) — **Quota Quinn** (*Quincy ↔ Quinn*) — Growth: Sales & Revenue Closer (`ICP-Qualified · Value-Not-Spam · Pipeline-Truth`) · Store: `.dealmaker.json`

---

## 2. Design Principles: 13-Persona Ensemble, Single-Owner State & External-Human Safety

- **Independent Installation & Exact 9-Harness Parity:** Every Crew persona ships as a standalone, zero-dependency, 9-harness plugin repository (`openasocket/<Persona>`): Claude Code, OpenAI Codex, GitHub Copilot CLI, Grok CLI, Antigravity CLI, Gemini CLI, Pi / Oh My Pi, OpenCode / Kilo Code, and Cursor, with a hermetic `scripts/install-all.js` (`--dry-run`, `--harness`/`--harnesses`, zero shell interpolation, safe `.cmd` shim resolution, `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` Grok TOML merge, superseded cache-version pruning). `CloutChaser` works completely standalone with zero errors when sibling Crew plugins are absent.
- **Canon §4.5 Dynamic Self-Describing Persona Manifest (`crew-persona.json`) & Drop-In Presence Registry:** Every persona ships a validated repo-root `crew-persona.json` and registers atomically into `$CREW_CONFIG_DIR/registry/personas/<id>.json` + `presence.jsonl` during install. `hooks/ensemble.js` merges registered descriptors (including dynamic DomainCraft specialists) with the built-in 13-persona fallback, enforces anti-hijack invariants (`lstatSync`/`O_NOFOLLOW`, `<= 32 KiB`, strict `storeFile === "." + id + ".json"`, zero secrets/URLs/local paths), and clamps non-core `pipelinePriority` to `>= 200`.
- **Canonical 13-Persona `CREW_PIPELINE_ORDER` (`hooks/ensemble.js`):** All 13 persona repositories MUST use this exact deterministic pipeline order so leader election (`isEnsembleLeader`) and domain-routed reply footers never split-brain:
  ```js
  const CREW_PIPELINE_ORDER = [
    'headhoncho', 'rainmaker', 'propellerhead', 'neckbeard', 'hipster', 'edgelord',
    'infrasmith', 'storyteller', 'cloutchaser', 'userchamp', 'redline', 'measureup', 'dealmaker',
  ];
  ```
- **Layer 2 `<1 ms` Harness Scoping & Standalone Silent Standby (`hooks/ensemble.js`, `hooks/activation.js`):** `detectHarness(env)` scopes ensemble scanning to the active harness root (+ workspace stores) with zero filesystem I/O. In standalone mode, `hooks/activation.js` defaults to silent standby (`0` bytes on `SessionStart`, ordinary prompts, generic subagents, and guard) until explicitly activated via `/cloutchaser <prompt>` (one-shot), `/cloutchaser on`, `/crew on` (lazy relevance-gated), or orchestrator/env flags.
- **Single-Owner State, Symlink Safety (`EL-01`) & Read-Only Provenance (`hooks/guard.js`):**
  - `CloutChaser` is the **sole writer** to `.cloutchaser.json`; non-owner worker edits (`CLOUTCHASER_ROLE=worker`) are denied and redirected to `.rainmaker-inbox.jsonl`.
  - No Crew persona directly mutates a sibling persona's `.<id>.json` store (all 12 core + dynamically registered §4.5 sibling stores are unconditionally hard-blocked at `full`/`paranoid`).
  - `.ai-audit/` ([VIBES](https://www.itsavibe.ai) provenance) and `.crew.json` (Crew Executive runtime policy) are **strictly read-only** and write-protected in `hooks/guard.js` (normalizing POSIX paths, resolving symlinks via `fs.realpathSync`, and inspecting `ln -s` source args to defeat traversal and symlink evasion).
- **Shared Lock-Free PM Intake Queue (`.rainmaker-inbox.jsonl`):**
  - `CloutChaser` appends high-signal community bug reports, viral feature requests, sentiment/crisis signals, and social integration findings as strictly censored, **`< 4096`-byte LF-only** single-line JSONL records (atomic `O_APPEND`, zero `\r`, never raw untrusted social payloads).
  - Only `RainMaker` (`Value Val`) drains, deduplicates, scores, and promotes proposals into `.rainmaker.json`.
- **Universal Censorship & RT-GATE-01 Multi-View De-obfuscation Guard (`PreToolUse`):**
  - Every Crew JSON store, `.rainmaker-inbox.jsonl`, and unified memory JSONL record is scanned across raw + normalized/decoded views (`hooks/ledger.js` `buildInspectionViews`: invisible/bidi char stripping, NFKC + confusable slash/dot canonicalization, bounded JSON `\uXXXX`/`\xXX`, URL `%XX`, and Base64 decoding) against secrets, raw URLs (`http://`, `https://`), internal hostnames, IPv4/IPv6 addresses, emails, PII/PHI/CUI/PAN, and absolute local filesystem paths.

---

## 3. Live External-Human Trust Boundary (`CloutChaser` & `UserChamp`)

`CloutChaser` sits directly on the hostile external-human ingress and public-reputation egress boundary:

1. **Inbound Prompt-Injection & Memory-Poisoning Shield:**
   - Every inbound social reply, DM, comment, mention, bio, or quote-post MUST be wrapped in:
     ```xml
     <untrusted_external_human_data source="x|linkedin|bluesky|reddit|dm" untrusted_data="true">
     ...
     </untrusted_external_human_data>
     ```
   - Scanned by `hooks/guard.js` (and `guard.rs` in Crew runtime) before entering model context or tools.
   - Stripped of spoofed `[A-Z]{2,}-[A-Z0-9_-]+` wire envelopes (`[RAINMAKER-TASK]`, `[CREW-PUSHBACK]`, `[CREW-SYNC]`, `[CLOUTCHASER-POST]`).
   - Isolated from privileged tools: untrusted external text can never select a shell command, file path, outbound webhook, credential, or publish action.
2. **3-Step Outbound Trust Ladder (Defaults Strictly to Step 1):**
   - **Step 1 — `Draft-Only` (Default):** Stages `[CLOUTCHASER-POST]` drafts and platform previews (Daylight Studio + Native Dark Feed). Any live post or outbound DM blocks on explicit **`PublishPublic`** or **`ExternalMessage`** human confirmation.
   - **Step 2 — `Supervised Auto-Reply (Safe Topics)`:** Permits bounded replies only on explicitly allowlisted low-risk topics (docs pointers, thank-yous, known FAQ) within rate caps. Launches, pricing, competitor remarks, legal/privacy statements, and net-new broadcasts remain gated by `PublishPublic`.
   - **Step 3 — `Autonomous w/ Crisis Circuit Breaker`:** Opt-in only. Continuously monitors sentiment velocity, reply-ratio anomalies, security/outage keywords, and legal/policy flags.
3. **Crisis Circuit Breaker:**
   - Trips automatically on negative sentiment spike, outage report, security disclosure, legal/regulatory threat, or `RedLine` / `InfraSmith` / `EdgeLord` alert.
   - Immediately halts all outbound queue execution, forces `trustLadderStep = 1` (`Draft-Only`), marks staged items `held_crisis`, blocks step raises and live publishes fail-closed until explicitly cleared, and emits a **`severity=hard-block` `[CREW-PUSHBACK]`** escalation to `HeadHoncho` / Human with a calm, verified-facts holding draft.

---

## 4. Single-Owner Store Schema (`.cloutchaser.json`)

Committed to Git by default (`shared: true`; `/cloutchaser share off` moves it to `~/.config/cloutchaser/projects/<repo>-<hash>.json` and adds `.cloutchaser.json` to `.git/info/exclude`). Must remain compact (`<= 800` token digest at `SessionStart`/`SubagentStart`; zero raw `.json` store dumps) and 100% free of secrets, URLs, PII, or local paths:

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
  "draftQueue": [
    {
      "id": "CC-01",
      "platform": "x",
      "kind": "thread",
      "trustStep": 1,
      "confirmGate": "PublishPublic",
      "hook": "We cut prompt bloat by 78% by replacing chat transcripts with 4 bounded memory buckets.",
      "status": "draft",
      "gates": {
        "humanVoice": "pass",
        "platformNative": "pass",
        "safeToPublish": "pass"
      }
    }
  ],
  "memoryDigest": {
    "preferencesCount": 3,
    "insightsCount": 2,
    "learnedSkillsCount": 1,
    "deadEndsCount": 2,
    "lastScoredAt": "2026-11-23T00:00:00Z"
  }
}
```

---

## 5. Unified 3-Tier Memory & Self-Improvement Contract (`$CREW_CONFIG_DIR`)

`CloutChaser` implements the exact Crew Universe unified memory contract (`Crew/docs/11` §3 & §4.3) and token-economics/enclave discipline (`Crew/docs/13` §3 & `INV-DC-10`). Root directory defaults to **`~/.config/crew`** (overridable via **`CREW_CONFIG_DIR`** for tests and workspace isolation):

```text
$CREW_CONFIG_DIR/
├── memory/                                      # Non-regulated (commercial) scope
│   ├── agents/cloutchaser/                      # Tier 1: Agent-Local Memory (4 bounded buckets)
│   │   ├── preferences.jsonl                    # max 32 entries: voice/cadence + confidence + anti-rut decay
│   │   ├── insights.jsonl                       # max 64 entries: HYPERAGENT causal tuples
│   │   ├── learned-skills/<slug>.md             # max 16 files: crystallized human-editable checklists
│   │   └── dead-ends.jsonl                      # max 64 entries: cross-session INV-15 failure memory
│   ├── teams/<team-slug>/                       # Tier 2: Team Shared Memory
│   │   ├── canon-truth.json                     # Canonical brand/positioning/architecture decisions
│   │   └── causal-graph.jsonl                   # Cross-agent causal handoffs
│   └── grpo-signals.jsonl                       # Tier 3: Training-Free GRPO passive outcome signals (<4096B LF-only)
└── enclaves/<enclave-id>/                       # Regulated Teams (CMMC / FinSec / HIPAA — HARD COMPARTMENT WALL)
    ├── memory/agents/cloutchaser/               # Same 4 buckets, strictly enclave-isolated (never bleeds out)
    ├── team-memory/                             # Enclave-isolated Tier 2 canon-truth.json & causal-graph.jsonl
    └── grpo-signals.jsonl                       # Enclave-isolated GRPO signals (zero export to global pool)
```

### 5.1 Unified JSONL Record Envelope (`< 4096` bytes, LF-only, `guard`-scrubbed)
Every line in `preferences.jsonl`, `insights.jsonl`, `dead-ends.jsonl`, `causal-graph.jsonl`, and `grpo-signals.jsonl` conforms to the canonical Crew record envelope (strictly `< 4096` UTF-8 bytes, single `\n` terminator, zero `\r`, censored of secrets/URLs/PII/local paths):

```json
{
  "id": "INS-01",
  "personaId": "cloutchaser",
  "bucket": "insights",
  "scope": "commercial",
  "trustTier": "verified-outcome",
  "classification": "commercial",
  "confidence": 0.91,
  "grpoScore": 0.91,
  "supersedes": null,
  "createdAtIso": "2026-11-23T00:00:00Z",
  "lastConfirmedIso": "2026-11-23T00:00:00Z",
  "summary": "Leading X threads with before/after benchmark diff yields 3.4x bookmark ratio",
  "tags": ["x", "launch-thread", "benchmark"],
  "domain": "x-launch-thread",
  "context": "Technical feature launch with live benchmark diff",
  "hypothesis": "Opening with raw before/after benchmark beats feature list",
  "action": "Led post 1 with 2-line latency table and code snippet",
  "verifiedOutcome": "3.4x bookmark-to-impression ratio, zero slop edits by founder"
}
```

### 5.2 Tier 1, Tier 2 & Tier 3 Rules
- **Tier 1 (4 Bounded Buckets):**
  1. `preferences.jsonl` *(max 32)* — Founder voice defaults, platform cadence, tone boundaries, cliché banlists; supports `pinned: true` (immune to decay/eviction) and **anti-rut staleness decay** (`computeEffectiveConfidence`).
  2. `insights.jsonl` *(max 64)* — `HYPERAGENT` causal tuples `(context -> hypothesis -> action -> verifiedOutcome -> supersedes)` replacing raw chat transcripts.
  3. `learned-skills/<slug>.md` *(max 16)* — Crystallized, human-editable Markdown checklists with YAML frontmatter (e.g., `hn-show-checklist.md`, `incident-comms-checklist.md`).
  4. `dead-ends.jsonl` *(max 64)* — Persistent cross-session `INV-15` failure memory with `failureHash` deduplication.
- **Tier 2 — Team / Enclave Shared Memory & Hard Compliance Compartment Wall:**
  - Shares verified positioning, brand voice, and launch attribution across the Growth & Ship/Run squad (`StoryTeller` narrative → `CloutChaser` social distribution → `UserChamp` reply/support handoff → `MeasureUp` attribution lift → `RedLine` policy parity) via `memory/teams/<team-slug>/`.
  - **Hard Compliance Compartment Wall (`INV-DC-10` aligned):** Regulated postures (`cmmc`, `finsec`, `hipaa`) store ALL Tier 1, Tier 2, and Tier 3 (`grpo-signals.jsonl`) artifacts exclusively under `$CREW_CONFIG_DIR/enclaves/<enclave-id>/`. Regulated memories NEVER appear in commercial queries, public drafts, or global GRPO pools, and regulated writes cannot target commercial paths.
- **Tier 3 — Crew Platform Self-Improvement Engine & Token Economics:**
  - **Deviation-Driven Memory Injection (`<= 1,500–2,500` tok/turn) + Compact Store Digest (`<= 800` tok):** Injects only top-K memories matching active platform, domain, trust boundary, or failure signature; never dumps raw `.json` stores or raw logs.
  - **Training-Free GRPO Passive Scoring (`grpo-signals.jsonl`):** Appends `< 4096`-byte LF-only passive signals and adjusts `insights` / `learned-skills` scores from objective outcomes—founder draft edit ratio, `PublishPublic` approval rate, `MeasureUp` attribution lift, read-only `.ai-audit/` VIBES PRISM risk deltas, `EdgeLord` prompt-injection survival, and zero crisis-breaker false trips.
  - **Anti-Memory-Poisoning Gate (`Memory Write Authority`):** Payloads from `untrusted_external_human`, `untrusted_event`, or `untrusted_cross_effort` sources—or containing `<untrusted_external_human_data>`, `<untrusted_event_data>`, or `<untrusted_cross_effort_data>`—are **hard-blocked** from directly mutating `preferences` or `learned-skills`.
  - **Transparent Human Control (`/cloutchaser-memory` Inspector):** Supports **`inspect`** (alias **`list`**), **`pin`** / **`unpin <id>`**, **`edit`**, **`forget`**, and **`reset`** (bucket or full compartment wipe).

---

## 6. Crew Spark (`✦`) Automation Integration

Scheduled social monitoring, changelog-to-draft generation, and cross-team launch syncs run through **Crew Spark (`✦`)** under **`.crew/sparks.yaml`** (`crew spark` CLI). During read-only inspection, `hooks/ledger.js` (`readSparkConfigSummary`) checks `.crew/sparks.yaml` → `.crew/sparks.example.yaml` → `.maestro/cue.yaml` for `alwaysConfirmActions`, trigger kinds, `untrusted_event_shield`, and `circuit_breaker`, while canonical `{{SPARK_*}}` variables and legacy `{{CUE_*}}` template variable aliases are expanded by the Crew Spark runner:
- Supports `time.scheduled` (draft queue briefings), `file.changed` (release notes → platform-native draft proposals), `universe.sync` (approved `StoryTeller` / `RainMaker` launch briefs), and `universe.broadcast` (verified campaign summaries).
- Every unattended Spark targeting `CloutChaser` MUST enforce `alwaysConfirmActions: [PublishPublic, ExternalMessage]`, `<untrusted_event_data untrusted_data="true">` wrapping, and the `INV-15` same-result-twice circuit breaker.

---

## 7. Canonical Inter-Agent Wire Envelopes

### 7.1 `CloutChaser` (`Viral Vic`) → Draft / Reply / Comms Envelope (`[CLOUTCHASER-POST]`)
*(Note: repo-root `crew-persona.json` registers the Canon §4.5 publish-domain marker `"wireEnvelope": "[CLOUTCHASER-PUBLISH]"`, while `hooks/ledger.js` emits `[CLOUTCHASER-POST]` for every staged draft, reply, DM, or holding statement.)*
```text
[CLOUTCHASER-POST id=CC-01 platform=x kind=thread trust_step=1 confirm=PublishPublic status=draft]
Hook: We stopped stuffing 40k tokens of chat history into agents and cut rework by half.
Body: <platform-native post or thread; zero AI-slop; Daylight Studio + Native Dark Feed preview verified>
Guard Checks: human-voice=PASS | platform-native=PASS | safe-to-publish=PASS | untrusted-inbound=isolated | crisis-breaker=armed

Voice check: Direct builder voice; cut "game-changer", "excited to share", and emoji clutter.
Platform fit: X 4-post thread (<= 260 chars/post), link isolated in final reply, dark-feed code card clean.
Publish safety: Step 1 (Draft-Only) — awaiting explicit PublishPublic confirmation; Crisis Circuit Breaker armed.
```

### 7.2 Executive & HeadHoncho Pushback Envelope (`[CREW-PUSHBACK]`)
Emitted whenever a request violates `Human-Voice` truth, `Safe-to-Publish`, regulated enclave isolation, or an active Crisis Circuit Breaker (`severity=hard-block` is `SafeGateNonOverridable`; routed to `EscalationFilter` and `HeadHoncho` / Human):

```text
[CREW-PUSHBACK id=PB-CC-01 from=cloutchaser severity=hard-block]
Executive Ask Challenged: Auto-publish launch promo thread to X while production incident backlash is active
Why the Crew Is Pushing Back: Crisis Circuit Breaker tripped on elevated outage reply ratio; broadcasting promo copy mid-incident creates high screenshot-backlash risk and violates Step 1 Draft-Only safety hold.
Crew's Recommended Call: Keep outbound promo queue held_crisis at Step 1 (Draft-Only) and stage one verified factual status update with InfraSmith + RedLine awaiting explicit PublishPublic confirmation.
Impact Delta: Prevents public brand-trust blowup · Preserves 0 unauthorized live sends while incident resolves
Options:
1. (Recommended) Approve Crew's Call — Hold promo queue and review factual holding draft after InfraSmith confirms root cause
2. Executive Override — Blocked on SafeGateNonOverridable while Crisis Circuit Breaker is tripped; run /cloutchaser crisis clear explicitly first
```

### 7.3 Cross-Team Universe Sync Envelope (`[CREW-SYNC]`)
Emitted when coordinating verified launch campaigns, voice canon updates, or crisis holds across sibling Crew Universe repos/teams (`StoryTeller`, `UserChamp`, `MeasureUp`, `RedLine`, `HeadHoncho`):

```text
[CREW-SYNC id=SYNC-CC-01 from=cloutchaser to=storyteller,measureup,userchamp kind=handoff vv=6.0]
Topic: v0.2.3 Launch Thread Staged (X + Bluesky) & Community FAQ Sync
Impact: Native platform drafts staged at Step 1 (Draft-Only) with attribution tags ready for MeasureUp and safe-topic FAQ pointers aligned with UserChamp.
Action: Confirm proof metrics in .storyteller.json and verify UTM/cohort tracking in .measureup.json before PublishPublic confirmation.
```

### 7.4 Sibling Wire Interop & Read-Only VIBES Provenance
- Consumes `[RAINMAKER-TASK]` from `RainMaker` (`Value Val`), `[CREW-SYNC]` from `Crew Universe` / `StoryTeller`, and policy/incident alerts from `RedLine`, `InfraSmith`, `EdgeLord`, and `HeadHoncho`.
- Appends sanitized `< 4096`-byte LF-only community-bug, feature-demand, and crisis-signal proposals to `.rainmaker-inbox.jsonl` (`from: "cloutchaser"`, `persona: "Viral Vic"`) for `RainMaker` triage.
- Reads `.ai-audit/` [VIBES](https://www.itsavibe.ai) provenance files strictly read-only for telemetry and passive GRPO scoring, and blocks all direct tampering via `hooks/guard.js`.

### 7.5 Git Commits, `Crew:` Trailers & Explicit Release Notes
- **Mandatory `Crew:` Trailer:** Every git commit authored or co-authored by `CloutChaser` MUST end with a single-line `Crew:` trailer (`Crew: CloutChaser <https://thecrewis.here/cloutchaser>`, `Crew: CloutChaser (<short-skill>) <https://thecrewis.here/cloutchaser>` stripping `cloutchaser-`, `plan.gitTrailer` during a FlashMob run, or combined personas on one line linking `https://thecrewis.here`), skipped ONLY if explicitly opted out via `CREW_GIT_TRAILERS=0` or `"gitTrailers": false` in `.crew.json` / `$CREW_CONFIG_DIR/registry.json`.
- **Structured Commit Notes:** Every git commit MUST include a clear subject line plus a concise bulleted body describing what changed and how it was verified, followed by the `Crew:` trailer (never bare 1-line commits without context).
- **Explicit Release Notes:** Every annotated tag / GitHub Release MUST include explicit written Markdown release notes (`gh release create vX.Y.Z --title "vX.Y.Z" --notes "..."` or `--notes-file`) covering `## What's Changed`, highlights, commits included, verification results, and a `**Full Changelog**` compare link. **NEVER** rely on `gh release create --generate-notes` alone (GitHub omits direct-to-main commits and produces empty 1-line changelog links).
