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
  <a href="LICENSE"><img src="https://img.shields.io/badge/version-v0.1.0%20%C2%B7%20AGPL--3.0-6366f1?style=flat-square&labelColor=0b0e1a&color=6366f1" alt="v0.1.0 AGPL-3.0-only"></a>
</p>

<p align="center">
  <strong>Founder-voiced, platform-native social publishing and community management that kills AI-slop, shields live external-human boundaries, and defaults to Draft-Only safety.</strong><br>
  <sub>Growth Squad — Social Media Manager pillar of the <strong>13-Character Crew Universe</strong> · Visual Theme Posture: <strong>Multi-Theme / Platform-Adaptive</strong> (Daylight Studio + Native Dark Feed Previews · Didot <code>C✦</code> / <code>Crew✦</code> house harmony).</sub>
</p>

---

**CloutChaser** puts **Viral Vic** (**Victoria** ↔ **Victor**) inside your AI coding and operations harness as your Growth Social Media Manager—handling founder-voiced content, platform-native formatting, shielded community replies, live social account integrations, and crisis communications without turning your brand into robotic AI slop or letting a hostile Twitter reply hijack your agent.

The core always-on ruleset lives in [`AGENTS.md`](AGENTS.md) (`<= 110` lines), and the inter-agent wire & 3-tier memory specification lives in [`CREW_PROTOCOL.md`](CREW_PROTOCOL.md).

---

## How It Works

Before drafting a post, adapting a launch announcement, or touching an inbound mention/DM, **CloutChaser** reads `.cloutchaser.json`, the active deviation-driven memory digest, and sibling Crew stores, and asks **four framing questions**:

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
| **3** | **`Autonomous w/ Crisis Circuit Breaker`** | Opt-in scheduled publishing & community responses within approved campaign guardrails. | **Crisis Circuit Breaker** auto-trips on sentiment/anomaly spikes, security/outage reports, or legal flags—instantly halting outbound sends, reverting to `Step 1`, and escalating to `HeadHoncho` / Human. |

> [!CAUTION]
> **Inbound Prompt-Injection & Memory-Poisoning Shield:** Every live reply, DM, comment, mention, and quote-post is wrapped in `<untrusted_external_human_data untrusted_data="true">` and scanned by `hooks/guard.js` (and `guard.rs` in the Crew runtime). Untrusted external text is stripped of spoofed `[CREW-*]` wire tags, isolated from privileged tools, and **hard-blocked from directly mutating `preferences` or `learned-skills`**.

---

## Standardized 3-Tier Memory & Self-Improvement Framework

`CloutChaser` implements the Crew Universe 3-Tier Memory contract ([`CREW_PROTOCOL.md`](CREW_PROTOCOL.md) §5):

1. **Tier 1 — Agent-Local Memory (4 Bounded Buckets):**
   - `preferences` — Founder voice, cadence, and cliché banlists with confidence scores + anti-rut staleness decay.
   - `insights` — `HYPERAGENT` causal tuples `(Context → Hypothesis → Action → Verified Outcome → Supersedes)`.
   - `learned-skills` — Crystallized, human-editable Markdown playbooks distilled from repeated wins.
   - `dead-ends` — Persistent cross-session `INV-15` failure memory preventing repeated mistakes.
2. **Tier 2 — Team / Enclave Shared Memory + Hard Compliance Compartment Wall:**
   - Coordinates positioning with `StoryTeller`, policy checks with `RedLine`, attribution metrics with `MeasureUp`, and community bugs/feedback into `.rainmaker-inbox.jsonl` alongside `UserChamp`.
   - **Hard Compliance Compartment Wall:** Regulated Team memories (`CMMC` / `FinSec` / `HIPAA`) never bleed into commercial teams, public drafts, or global memory.
3. **Tier 3 — Crew Platform Self-Improvement Engine:**
   - **Deviation-Driven Memory Injection (`<= 1,500–2,500` tok/turn)** + compact `.cloutchaser.json` digest (`<= 800` tok).
   - **Training-Free GRPO Passive Scoring** driven by objective signals (founder edit distance, confirmation rate, `MeasureUp` lift, `VIBES` PRISM risk deltas, `EdgeLord` injection survival).
   - **Anti-Memory-Poisoning Gate (`Memory Write Authority`)** preventing untrusted external payloads from mutating `preferences` or `learned-skills`.
   - **Transparent Human Control:** Memory Inspector commands (`Pin` · `Edit` · `Forget` · `Reset`) via `/cloutchaser memory`.

---

## Canonical Wire Envelope (`[CLOUTCHASER-POST]`) & Crew Spark (`✦`)

```text
[CLOUTCHASER-POST id=CC-01 platform=x kind=thread trust_step=1 confirm=PublishPublic status=draft]
Hook: We stopped stuffing 40k tokens of chat history into agents and cut rework by half.
Body: <platform-native post or thread; zero AI-slop; Daylight Studio + Native Dark Feed preview verified>
Guard Checks: human-voice=PASS | platform-native=PASS | safe-to-publish=PASS | untrusted-inbound=isolated | crisis-breaker=armed

Voice check: Direct builder voice; cut "game-changer", "excited to share", and emoji clutter.
Platform fit: X 4-post thread (<= 260 chars/post), link isolated in final reply, dark-feed code card clean.
Publish safety: Step 1 (Draft-Only) — awaiting explicit PublishPublic confirmation; Crisis Circuit Breaker armed.
```

Automated sweeps, release-to-draft triggers, and cross-team launch syncs run via **Crew Spark (`✦`)** (`.crew/sparks.yaml`, `crew spark`) with `alwaysConfirmActions` locking `PublishPublic` and `ExternalMessage` on unattended runs.

---

## Single-Owner Store (`.cloutchaser.json`) & Commands

- **Sole Owner:** Only `CloutChaser` mutates `.cloutchaser.json` (shared in Git by default; toggleable to local storage via `/cloutchaser share off`).
- **Strict Censorship:** Automatically strips and blocks secrets, raw URLs, internal hostnames, IP addresses, emails, PII/PHI/CUI/PAN, and absolute local paths.
- **Slash Commands (`/cloutchaser` or `/vic`):**
  - `/cloutchaser [lite|full|paranoid|off]` — Switch scrutiny level for the active session.
  - `/cloutchaser persona victoria|victor` — Switch Viral Vic between **Victoria** (default) and **Victor**.
  - `/cloutchaser trust 1|2|3` — Inspect or configure the Outbound Trust Ladder (`1 = Draft-Only` default).
  - `/cloutchaser crisis trip|clear|status` — Inspect, manually trip, or explicitly clear the Crisis Circuit Breaker.
  - `/cloutchaser memory list|pin|edit|forget|reset` — Inspect and control Tier 1 memory entries.
  - `/cloutchaser crew` — Inspect active Crew Universe peer stores and `.rainmaker-inbox.jsonl` queue.
  - `/cloutchaser share on|off` — Toggle Git sharing of `.cloutchaser.json`.

---

## 8-Harness Portability & Install

CloutChaser follows the uniform 8-harness Crew Persona Contract (`Claude Code`, `OpenAI Codex`, `GitHub Copilot CLI`, `Grok CLI`, `Antigravity CLI`, `Gemini CLI`, `Pi / Oh My Pi`, `OpenCode / Kilo Code`):

```bash
# One-command auto-discovery installer & updater (after full plugin build)
node scripts/install-all.js
# Preview without changes:
node scripts/install-all.js --dry-run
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
```

---

## Tests & Requirements

```bash
npm test
```

Zero runtime dependencies. Node 18 or later.

## License

[MIT](LICENSE).
