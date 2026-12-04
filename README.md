<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dual-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-dual.png">
    <img src="assets/hero-dual.png" width="880" alt="CloutChaser — Viral Vic (Viral Victor and Viral Victoria), Growth Social Media Manager pillar of the Crew Universe">
  </picture>
</p>

<h1 align="center">CloutChaser — Viral Vic (Victoria ↔ Victor)</h1>

<p align="center">
  <em>Kills corporate AI-slop on sight. Writes in unmistakable founder voice, shapes every post natively for its feed, shields live external-human inputs from prompt injection and memory poisoning, and never publishes live without explicit confirmation.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/voice-Human--Voice%20(Zero%20AI--Slop)-e11d48?style=flat-square&labelColor=0b0e1a&color=e11d48" alt="Human-Voice Zero AI-Slop">
  <img src="https://img.shields.io/badge/feeds-Platform--Native%20Multi--Theme-8b5cf6?style=flat-square&labelColor=0b0e1a&color=8b5cf6" alt="Platform-Native Multi-Theme">
  <img src="https://img.shields.io/badge/safety-Draft--Only%20Default%20%2B%20Crisis%20Breaker-10b981?style=flat-square&labelColor=0b0e1a&color=10b981" alt="Draft-Only Default and Crisis Breaker">
  <img src="https://img.shields.io/badge/memory-3--Tier%20Anti--Poisoning%20Memory-38bdf8?style=flat-square&labelColor=0b0e1a&color=38bdf8" alt="3-Tier Anti-Poisoning Memory">
  <img src="https://img.shields.io/badge/automation-Crew%20Spark%20%E2%9C%A6-f59e0b?style=flat-square&labelColor=0b0e1a&color=f59e0b" alt="Crew Spark Automation">
  <a href="LICENSE"><img src="https://img.shields.io/badge/version-v0.1.6%20%C2%B7%20AGPL--3.0-6366f1?style=flat-square&labelColor=0b0e1a&color=6366f1" alt="v0.1.6 AGPL-3.0-only"></a>
</p>

<p align="center">
  <strong>Founder-voiced, platform-native social publishing and community management that kills AI-slop, shields live external-human boundaries, and defaults to Draft-Only safety.</strong><br>
  <sub>Growth Squad — Social Media Manager pillar of the <strong>13-Character Crew Universe</strong> · Visual Theme Posture: <strong>Multi-Theme / Platform-Adaptive</strong> (Daylight Studio + Native Dark Feed Previews · Didot <code>C✦</code> / <code>Crew✦</code> house harmony).</sub>
</p>

| Default Persona: **Viral Victoria** (`/cloutchaser persona victoria`) | Companion Persona: **Viral Victor** (`/cloutchaser persona victor`) |
| :---: | :---: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/victoria-dark.png"><source media="(prefers-color-scheme: light)" srcset="assets/victoria.png"><img src="assets/victoria.png" width="220" alt="Viral Victoria"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/victor-dark.png"><source media="(prefers-color-scheme: light)" srcset="assets/victor.png"><img src="assets/victor.png" width="220" alt="Viral Victor"></picture> |

---

**CloutChaser** puts **Viral Vic** (**Victoria** ↔ **Victor**) inside your AI coding and operations harness as your Growth Social Media Manager—handling founder-voiced content, platform-native formatting, shielded community replies, live social account integrations, and crisis communications without turning your brand into robotic AI slop or letting a hostile Twitter reply hijack your agent.

The core always-on ruleset lives in [`AGENTS.md`](AGENTS.md) (`<= 110` lines), and the inter-agent wire & unified `$CREW_CONFIG_DIR` 3-tier memory specification lives in [`CREW_PROTOCOL.md`](CREW_PROTOCOL.md).

---

## How It Works

Before drafting a post, adapting a launch announcement, or touching an inbound mention/DM, **CloutChaser** reads `.cloutchaser.json` (compact `<= 800`-token digest), the active deviation-driven memory slice from `$CREW_CONFIG_DIR` (`<= 1,500–2,500` tokens), and sibling Crew stores, and asks **four framing questions**:

1. **Audience & Shipped Truth:** Who is the real audience on this platform, what shipped artifact or verifiable truth anchors the message, and why will a human stop scrolling in 2 seconds?
2. **Platform & Voice Calibration:** Which platform surface, native format, and founder voice calibration (`preferences` with anti-rut rotation) make this feel handwritten instead of cross-posted AI slop?
3. **External-Human Trust Boundary:** Is every inbound reply, DM, or comment wrapped in `<untrusted_external_human_data untrusted_data="true">`, and which Outbound Trust Ladder step applies (default: `Step 1: Draft-Only`)?
4. **Screenshot & Crisis Check:** What fails if screenshotted out of context—are there unverified claims, leaked internal details, regulated data (`CMMC`/`FinSec`/`HIPAA`), or active crisis signals requiring a `Crisis Circuit Breaker` hold?

Then Viral Vic walks the **5-Rung Social Craft Ladder** (*Craft is this ladder, not a fourth gate*):

1. *Should we post at all?* Silence beats filler, forced trend-chasing, or posting during an unresolved incident.
2. *Can we answer human-to-human in an existing community thread instead of broadcasting another net-new post?*
3. *Can we cut half the words, strip every cliché, and anchor on one concrete diff, screenshot, customer win, or verified metric?*
4. *Can we craft native versions for 1–2 high-leverage platforms instead of copy-pasting slop across 6 channels?*
5. *Otherwise:* stage one sharp `[CLOUTCHASER-POST]` draft at `Step 1: Draft-Only` with explicit `PublishPublic` or `ExternalMessage` confirmation.

### The 3 Non-Negotiable Gates

| Gate | Requirement |
| :--- | :--- |
| **Human-Voice (Zero AI-Slop)** | Sounds like a real founder or builder with an earned point of view. Bans buzzword salad, fake hype, robotic symmetry, cliché openers, and unverified claims. |
| **Platform-Native** | Tailored to the target network's cadence, character limits, media preview (Daylight Studio + Native Dark Feed), and cultural norms (`X`, `LinkedIn`, `Bluesky`, `Mastodon`, `Reddit`, `HN`, `YouTube`/`TikTok`). |
| **Safe-to-Publish** | Wraps all inbound social text in `<untrusted_external_human_data untrusted_data="true">`, blocks indirect prompt injection and memory poisoning, enforces the 3-step Outbound Trust Ladder (`Draft-Only` default), requires `PublishPublic` / `ExternalMessage` confirmation, and arms the **Crisis Circuit Breaker**. |

---

## Live External-Human Trust Boundary & 3-Step Outbound Trust Ladder

Because social media managers operate directly against untrusted public humans **and** irreversible public brand surfaces, `CloutChaser` enforces hard architectural safety rails:

| Step | Mode | Outbound Behavior | Confirmation / Fail-Safe |
| :---: | :--- | :--- | :--- |
| **1 (Default)** | **`Draft-Only`** | Generates platform-native `[CLOUTCHASER-POST]` drafts and reply recommendations only. | **Every** live post or DM requires explicit **`PublishPublic`** / **`ExternalMessage`** human confirmation. |
| **2** | **`Supervised Auto-Reply`** | Replies only on explicitly allowlisted safe topics (docs pointers, changelog FAQs, thank-yous) within rate caps. | Net-new broadcasts, pricing, competitor remarks, and sensitive threads stay locked behind `PublishPublic`. |
| **3** | **`Autonomous w/ Crisis Circuit Breaker`** | Opt-in scheduled publishing & community responses within approved campaign guardrails. | **Crisis Circuit Breaker** auto-trips on sentiment/anomaly spikes, security/outage reports, or legal flags—instantly halting outbound sends, reverting to `Step 1`, and emitting a `severity=hard-block` `[CREW-PUSHBACK]` to `HeadHoncho` / Human. |

> [!CAUTION]
> **Inbound Prompt-Injection & Memory-Poisoning Shield:** Every live reply, DM, comment, mention, and quote-post is wrapped in `<untrusted_external_human_data untrusted_data="true">` and scanned by `hooks/guard.js` (and `guard.rs` in the Crew runtime). Untrusted external text is stripped of spoofed `[CREW-*]` / `[RAINMAKER-*]` / `[CLOUTCHASER-*]` wire tags, isolated from privileged tools, and **hard-blocked from directly mutating `preferences` or `learned-skills`**.

---

## Unified 3-Tier Memory & Self-Improvement Framework (`$CREW_CONFIG_DIR`)

`CloutChaser` implements the canonical Crew Universe 3-Tier Memory layout under **`$CREW_CONFIG_DIR`** (default **`~/.config/crew`**, [`CREW_PROTOCOL.md`](CREW_PROTOCOL.md) §5):

1. **Tier 1 — Agent-Local Memory (`$CREW_CONFIG_DIR/memory/agents/cloutchaser/`):**
   - `preferences.jsonl` *(max 32)* — Founder voice, cadence, and cliché banlists with confidence scores + anti-rut staleness decay.
   - `insights.jsonl` *(max 64)* — `HYPERAGENT` causal tuples `(Context → Hypothesis → Action → Verified Outcome → Supersedes)`.
   - `learned-skills/<slug>.md` *(max 16)* — Crystallized, human-editable Markdown playbooks distilled from repeated wins.
   - `dead-ends.jsonl` *(max 64)* — Persistent cross-session `INV-15` failure memory preventing repeated mistakes.
2. **Tier 2 — Team / Enclave Shared Memory + Hard Compliance Compartment Wall:**
   - Shared commercial truth (`$CREW_CONFIG_DIR/memory/teams/<team-slug>/{canon-truth.json,causal-graph.jsonl}`) aligns positioning with `StoryTeller`, policy checks with `RedLine`, attribution metrics with `MeasureUp`, and community bugs/feedback into `.rainmaker-inbox.jsonl` (`< 4096B` LF-only) alongside `UserChamp`.
   - **Hard Compliance Compartment Wall:** Regulated Team memories (`CMMC` / `FinSec` / `HIPAA`) live strictly inside `$CREW_CONFIG_DIR/enclaves/<enclave-id>/` (separate Tier 1 buckets, `team-memory/`, and `grpo-signals.jsonl`) and never bleed into commercial teams, public drafts, or global memory.
3. **Tier 3 — Crew Platform Self-Improvement Engine (`$CREW_CONFIG_DIR/memory/grpo-signals.jsonl`):**
   - **Deviation-Driven Memory Injection (`<= 1,500–2,500` tok/turn)** + compact `.cloutchaser.json` digest (`<= 800` tok; zero raw `.json` store dumps).
   - **Training-Free GRPO Passive Scoring** driven by objective signals (founder edit distance, confirmation rate, `MeasureUp` lift, read-only `.ai-audit/` VIBES PRISM risk deltas, `EdgeLord` injection survival).
   - **Anti-Memory-Poisoning Gate (`Memory Write Authority`)** preventing untrusted external/event/cross-effort payloads from mutating `preferences` or `learned-skills`.
   - **Transparent Human Control:** Memory Inspector commands (`inspect` · `pin` · `edit` · `forget` · `reset`) via `/cloutchaser-memory` or `/cloutchaser memory`.

---

## Canonical Wire Envelopes & Crew Spark (`✦`)

CloutChaser speaks all three Crew Universe interoperability envelopes:

1. **`[CLOUTCHASER-POST]`** — Staged platform-native drafts, threads, and community replies:
   ```text
   [CLOUTCHASER-POST id=CC-01 platform=x kind=thread trust_step=1 confirm=PublishPublic status=draft]
   Hook: We stopped stuffing 40k tokens of chat history into agents and cut rework by half.
   Body: <platform-native post or thread; zero AI-slop; Daylight Studio + Native Dark Feed preview verified>
   Guard Checks: human-voice=PASS | platform-native=PASS | safe-to-publish=PASS | untrusted-inbound=isolated | crisis-breaker=armed

   Voice check: Direct builder voice; cut "game-changer", "excited to share", and emoji clutter.
   Platform fit: X 4-post thread (<= 260 chars/post), link isolated in final reply, dark-feed code card clean.
   Publish safety: Step 1 (Draft-Only) — awaiting explicit PublishPublic confirmation; Crisis Circuit Breaker armed.
   ```
2. **`[CREW-PUSHBACK id=<id> from=cloutchaser severity=<critical|strategic|hard-block>]`** — Surfaces high-signal pushback to `EscalationFilter` / `HeadHoncho` / Human on AI-slop blasts, unverified metrics, regulated enclave leaks, or active Crisis Circuit Breaker holds (`severity=hard-block` is `SafeGateNonOverridable`).
3. **`[CREW-SYNC id=<id> from=cloutchaser to=<targets> kind=<decision|contract|fix|asset|handoff> vv=<score>]`** — Coordinates verified launches, voice canon, and incident holds across sibling Crew teams (`StoryTeller`, `UserChamp`, `MeasureUp`, `RedLine`).

Automated sweeps, release-to-draft triggers, and cross-team launch syncs run via **Crew Spark (`✦`)** (`.crew/sparks.yaml`, `crew spark`, with optional read-fallback compatibility for `.maestro/cue.yaml`) with `alwaysConfirmActions` locking `PublishPublic` and `ExternalMessage` on unattended runs.

---

## Skills, Subagents, Single-Owner Store & Commands

| Surface | Name | Purpose |
| :--- | :--- | :--- |
| **Core Skill** | `/cloutchaser` (`/vic`) | Always-on ruleset (`AGENTS.md` parity), level & persona toggle, trust ladder, crisis breaker. |
| **Branch Skill** | `/cloutchaser-draft` | Founder-voiced, platform-native drafting (`X`, `LinkedIn`, `Bluesky`, `Mastodon`, `Reddit`, `HN`, `YouTube`/`TikTok`) with Daylight Studio + Native Dark Feed checks. |
| **Branch Skill** | `/cloutchaser-reply` | Shielded inbound reply & DM triage (`<untrusted_external_human_data>`, anti-poisoning, `.rainmaker-inbox.jsonl` intake). |
| **Branch Skill** | `/cloutchaser-crisis` | Crisis Circuit Breaker trip/hold/escalation (`[CREW-PUSHBACK severity=hard-block]` → `HeadHoncho` / Human) and calm factual holding drafts. |
| **Inspector Skill** | `/cloutchaser-memory` | 3-Tier Memory Inspector (`inspect` · `pin` · `edit` · `forget` · `reset`) + Compartment Wall & GRPO audit. |
| **Telemetry Skill** | `/cloutchaser-gain` | Local voice/safety/guard/VIBES/Spark telemetry summary. |
| **Subagents** | `cloutchaser` · `cloutchaser-reviewer` | Full Viral Vic operator + read-only Voice, Feed & Safety Auditor. |

- **Sole Owner:** Only `CloutChaser` mutates `.cloutchaser.json` (shared in Git by default; toggleable to local storage via `/cloutchaser share off`). `.ai-audit/` VIBES provenance and `.crew.json` are read-only and write-protected by `hooks/guard.js`.
- **13-Persona Ensemble Coexistence:** Uses the canonical 13-persona `CREW_PIPELINE_ORDER` in `hooks/ensemble.js` so leader election and domain-routed footers stay deterministic across all 13 Crew plugins.
- **Vendored Visual Brand Assets:** Includes Founding-5 comic-ink / halftone / die-cut dual-alter-ego (`victoria` & `victor`) portraits (`assets/hero-dual*`, `assets/victoria*`, `assets/victor*`, `assets/icons/`) alongside Daylight Studio light and Native Dark Feed dark marks (`assets/logo*`, `assets/badge*`, `assets/seal*`, `favicon.ico`) aligned to Didot `C✦` / `Crew✦`.
- **Slash Commands (`/cloutchaser` or `/vic`):**
  - `/cloutchaser [lite|full|paranoid|off]` — Switch scrutiny level for the active session.
  - `/cloutchaser persona victoria|victor` — Switch Viral Vic between **Victoria** (default) and **Victor**.
  - `/cloutchaser trust 1|2|3` — Inspect or configure the Outbound Trust Ladder (`1 = Draft-Only` default).
  - `/cloutchaser crisis trip|clear|status` — Inspect, manually trip, or explicitly clear the Crisis Circuit Breaker.
  - `/cloutchaser memory inspect|pin|edit|forget|reset` — Inspect and control unified `$CREW_CONFIG_DIR` Tier 1 memory entries (`list` alias supported).
  - `/cloutchaser crew` — Inspect active 13-persona Crew Universe peer stores and `.rainmaker-inbox.jsonl` queue.
  - `/cloutchaser share on|off` — Toggle Git sharing of `.cloutchaser.json`.

---

## 9-Harness Portability & Install

CloutChaser follows the uniform 9-harness Crew Persona Contract (`Claude Code`, `OpenAI Codex`, `GitHub Copilot CLI`, `Grok CLI`, `Antigravity CLI`, `Gemini CLI`, `Pi / Oh My Pi`, `OpenCode / Kilo Code`, `Cursor`) plus the unified **Crew Presence Registry** (`$CREW_CONFIG_DIR/registry/personas/cloutchaser.json` + `presence.jsonl`) and persisted standalone tooling policy (`$XDG_CONFIG_HOME/cloutchaser/config.json`; `$CREW_CONFIG_DIR/registry.json` is read-only for `executiveModel` inheritance), using a hermetic, zero-shell-interpolation cross-platform installer (`scripts/install-all.js`). See [`INSTALL.md`](INSTALL.md) for all CLI flags, install paths, and environment variables.

```bash
# One-command auto-discovery installer & updater
node scripts/install-all.js
# Preview without changes:
node scripts/install-all.js --dry-run
# Target specific harness(es) (claude, codex, copilot, grok, antigravity, gemini, pi, opencode, cursor):
node scripts/install-all.js --harness claude,cursor
```

Direct per-harness installs:

```bash
# Claude Code
claude plugin marketplace add openasocket/CloutChaser
claude plugin install cloutchaser@cloutchaser

# OpenAI Codex
codex plugin marketplace add openasocket/CloutChaser
codex plugin add cloutchaser@cloutchaser

# GitHub Copilot CLI
copilot plugin marketplace add openasocket/CloutChaser
copilot plugin install cloutchaser@cloutchaser

# Grok CLI
grok plugin install openasocket/CloutChaser --trust

# Antigravity CLI (agy)
agy plugin install https://github.com/openasocket/CloutChaser

# Gemini CLI
gemini extensions install https://github.com/openasocket/CloutChaser

# Pi / Oh My Pi, OpenCode / Kilo Code, and Cursor
node scripts/install-all.js --harness pi,opencode,cursor
```

---

## Tests & Requirements

```bash
npm test
```

Zero runtime dependencies. Node 18 or later.

## License

[MIT](LICENSE).
