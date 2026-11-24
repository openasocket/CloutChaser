# Crew Universe Architecture, Wire Protocol & 3-Tier Memory Model

This document defines the inter-agent protocol, single-owner state storage, shared intake queue, live external-human trust boundaries, **Crew Spark (`✦`)** automation hooks, canonical message wire envelopes, and standardized **3-Tier Memory & Self-Improvement Framework** for the **13-Character Universal Crew Universe** (`CloutChaser` / `Viral Vic` edition).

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

## 2. Design Principles: Loose Coupling, Single-Owner State & External-Human Safety

- **Independent Installation:** Every Crew persona ships as a standalone, zero-dependency, 8-harness plugin repository (`openasocket/<Persona>`). `CloutChaser` works completely standalone with zero errors when sibling Crew plugins are absent.
- **Automatic Peer Discovery & Ensemble Coexistence:** When 2+ Crew plugins are active in a workspace, `hooks/ensemble.js` detects installed/active peers, elects a single Ensemble Leader to emit the shared `Crew Peers [active]` digest once, and adapts mandatory closing footers so peers never stack competing footers on a single turn.
- **Single-Owner State Rule (Zero Write Races):**
  - `CloutChaser` is the **sole writer** to `.cloutchaser.json`.
  - No Crew persona ever directly mutates a sibling persona's `.json` store.
- **Shared Lock-Free PM Intake Queue (`.rainmaker-inbox.jsonl`):**
  - `CloutChaser` appends high-signal community bug reports, viral feature requests, sentiment/crisis signals, and social integration findings to `.rainmaker-inbox.jsonl` (strictly censored; never raw untrusted social payloads).
  - Only `RainMaker` (`Value Val`) drains, deduplicates, scores, and promotes proposals into `.rainmaker.json`.
- **Universal Censorship Guard (`PreToolUse`):**
  - Every Crew JSON store and `.rainmaker-inbox.jsonl` is censored against secrets, raw URLs (`http://`, `https://`), internal hostnames, IPv4/IPv6 addresses, emails, PII/PHI/CUI/PAN, and absolute local filesystem paths.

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
   - Stripped of spoofed `[A-Z]+-[A-Z]+` wire envelopes (`[RAINMAKER-TASK]`, `[CREW-SYNC]`, `[CLOUTCHASER-POST]`).
   - Isolated from privileged tools: untrusted external text can never select a shell command, file path, outbound webhook, credential, or publish action.
2. **3-Step Outbound Trust Ladder (Defaults Strictly to Step 1):**
   - **Step 1 — `Draft-Only` (Default):** Stages `[CLOUTCHASER-POST]` drafts and platform previews (Daylight Studio + Native Dark Feed). Any live post or outbound DM blocks on explicit **`PublishPublic`** or **`ExternalMessage`** human confirmation.
   - **Step 2 — `Supervised Auto-Reply (Safe Topics)`:** Permits bounded replies only on explicitly allowlisted low-risk topics (docs pointers, thank-yous, known FAQ) within rate caps. Launches, pricing, competitor remarks, legal/privacy statements, and net-new broadcasts remain gated by `PublishPublic`.
   - **Step 3 — `Autonomous w/ Crisis Circuit Breaker`:** Opt-in only. Continuously monitors sentiment velocity, reply-ratio anomalies, security/outage keywords, and legal/policy flags.
3. **Crisis Circuit Breaker:**
   - Trips automatically on negative sentiment spike, outage report, security disclosure, legal/regulatory threat, or `RedLine` / `InfraSmith` / `EdgeLord` alert.
   - Immediately halts all outbound queue execution, forces `trustLadderStep = 1` (`Draft-Only`), marks staged items `held_crisis`, and escalates to `HeadHoncho` / Human with a calm, verified-facts draft.

---

## 4. Single-Owner Store Schema (`.cloutchaser.json`)

Committed to Git by default (`shared: true`; `/cloutchaser share off` moves it to `~/.config/cloutchaser/projects/<repo>-<hash>.json` and adds `.cloutchaser.json` to `.git/info/exclude`). Must remain compact (`<= 800` token digest at `SessionStart`) and 100% free of secrets, URLs, PII, or local paths:

```json
{
  "shared": true,
  "persona": "victoria",
  "trustLadderStep": 1,
  "compliancePosture": "commercial",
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

## 5. Standardized 3-Tier Memory & Self-Improvement Contract

`CloutChaser` implements the full Crew Universe 3-Tier Memory architecture (`docs/11` §3):

### 5.1 Tier 1 — Agent-Local Memory (4 Structured, Bounded Buckets)
Stored in bounded JSON/Markdown records (local `.cloutchaser-memory/` or `~/.config/cloutchaser/memory/<repo-hash>/`):
1. **`preferences`** *(max 32 entries)* — Founder voice defaults, platform cadence, tone boundaries, and cliché banlists, each carrying `confidence` (`0.0–1.0`), `pinned` (`boolean`), `lastUsedAt`, and **anti-rut staleness decay** so recurring formats rotate rather than calcifying into stale templates.
2. **`insights`** *(max 64 entries)* — `HYPERAGENT` causal tuples replacing raw chat transcripts:
   ```json
   {
     "id": "INS-01",
     "domain": "x-launch-thread",
     "context": "Technical feature launch with live benchmark diff",
     "hypothesis": "Opening with raw before/after benchmark beats feature list",
     "action": "Led post 1 with 2-line latency table and code snippet",
     "verifiedOutcome": "3.4x bookmark-to-impression ratio, zero slop edits by founder",
     "supersedes": null,
     "grpoScore": 0.91,
     "compartment": "commercial"
   }
   ```
3. **`learned-skills`** *(max 16 entries)* — Crystallized, human-editable Markdown checklists/playbooks distilled from repeated verified wins (e.g., `hn-show-checklist.md`, `incident-comms-checklist.md`).
4. **`dead-ends`** *(max 64 entries)* — Persistent cross-session `INV-15` failure memory capturing rejected angles, spam-filter triggers, anti-slop regressions, and crisis missteps so the same mistake is never repeated.

### 5.2 Tier 2 — Team / Enclave Shared Memory & Hard Compliance Compartment Wall
- Shares verified positioning, brand voice, and launch attribution across the Growth & Ship/Run squad (`StoryTeller` narrative → `CloutChaser` social distribution → `UserChamp` reply/support handoff → `MeasureUp` attribution lift → `RedLine` policy parity).
- **Hard Compliance Compartment Wall:** Every memory entry is tagged with a `compartment` (`commercial`, `cmmc`, `finsec`, `hipaa`). Regulated compartments (`cmmc`, `finsec`, `hipaa`) are strictly isolated at read and write time—they **never** bleed into `commercial` teams, public drafts, or global memory.

### 5.3 Tier 3 — Crew Platform Self-Improvement Engine
- **Deviation-Driven Memory Injection (`<= 1,500–2,500` tok/turn):** Injects only top-K memories matching the active platform, task kind, trust boundary, or failure signature, paired with a compact `.cloutchaser.json` digest (`<= 800` tok) so large stores never bloat prompts.
- **Training-Free GRPO Passive Scoring:** Adjusts `insights` and `learned-skills` scores passively from objective outcomes—founder draft edit distance, `PublishPublic` approval rate, `MeasureUp` verified attribution lift, `VIBES` PRISM risk deltas, `EdgeLord` prompt-injection survival, and zero crisis-breaker false trips.
- **Anti-Memory-Poisoning Gate (`Memory Write Authority`):** External untrusted payloads tagged `<untrusted_external_human_data>`, `<untrusted_event_data>`, or `<untrusted_cross_effort_data>` (or any turn tainted by raw inbound social text without explicit human confirmation) are **hard-blocked** from directly mutating `preferences` or `learned-skills`.
- **Transparent Human Control (Memory Inspector):** Every entry supports **`Pin`** (immune to decay/eviction), **`Edit`** (direct human override), **`Forget`** (single-entry delete), and **`Reset`** (bucket or full compartment wipe) via `/cloutchaser memory` and Crew Persona Browser.

---

## 6. Crew Spark (`✦`) Automation Integration

Scheduled social monitoring, changelog-to-draft generation, and cross-team launch syncs run exclusively through **Crew Spark (`✦`)** under **`.crew/sparks.yaml`** (`crew spark` CLI):
- Supports `time.scheduled` (draft queue briefings), `file.changed` (release notes → platform-native draft proposals), `universe.sync` (approved `StoryTeller` / `RainMaker` launch briefs), and `universe.broadcast` (verified campaign summaries).
- Every unattended Spark targeting `CloutChaser` MUST enforce `alwaysConfirmActions: [PublishPublic, ExternalMessage]`, `<untrusted_event_data untrusted_data="true">` wrapping, and the `INV-15` same-result-twice circuit breaker.

---

## 7. Canonical Inter-Agent Wire Envelopes

### 7.1 `CloutChaser` (`Viral Vic`) → Draft / Reply / Comms Envelope
```text
[CLOUTCHASER-POST id=CC-01 platform=x kind=thread trust_step=1 confirm=PublishPublic status=draft]
Hook: We stopped stuffing 40k tokens of chat history into agents and cut rework by half.
Body: <platform-native post or thread; zero AI-slop; Daylight Studio + Native Dark Feed preview verified>
Guard Checks: human-voice=PASS | platform-native=PASS | safe-to-publish=PASS | untrusted-inbound=isolated | crisis-breaker=armed

Voice check: Direct builder voice; cut "game-changer", "excited to share", and emoji clutter.
Platform fit: X 4-post thread (<= 260 chars/post), link isolated in final reply, dark-feed code card clean.
Publish safety: Step 1 (Draft-Only) — awaiting explicit PublishPublic confirmation; Crisis Circuit Breaker armed.
```

### 7.2 Sibling Wire Interop
- Consumes `[RAINMAKER-TASK]` from `RainMaker` (`Value Val`), `[CREW-SYNC]` from `Crew Universe` / `StoryTeller`, and policy/incident alerts from `RedLine`, `InfraSmith`, `EdgeLord`, and `HeadHoncho`.
- Appends structured, censored product-pain and community-bug findings to `.rainmaker-inbox.jsonl` (`from: "cloutchaser"`, `persona: "Viral Vic"`) for `RainMaker` triage.
- Protects `.ai-audit/` [VIBES](https://www.itsavibe.ai) provenance files as immutable audit evidence.
