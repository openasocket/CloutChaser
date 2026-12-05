---
name: cloutchaser-gain
description: "Local read-only report of CloutChaser drafts, gate checks, PreToolUse guard blocks, memory health, VIBES, and Crew Spark."
argument-hint: "[summary|full|json]"
disable-model-invocation: true
---

# CloutChaser Gain (`Viral Vic` — Local Voice, Safety, Memory & Telemetry Report)

Present a concise, 100% local voice-craft, safety-boundary, memory-health, and provenance scoreboard for **CloutChaser** (`Viral Vic` — Victoria ↔ Victor). One-shot diagnostic report; modifies no repository source files, sibling Crew stores, or read-only provenance records. Note: the `UserPromptSubmit` hook (`/cloutchaser-gain` or `/cloutchaser gain`, ignoring any trailing arguments) emits a compact 6-line telemetry summary, while running this skill prompt produces the expanded read-only report below.

## Local Data Sources (Strictly Read-Only)

1. **Single-Owner Store (`.cloutchaser.json` or local unshared store):**
   - Active `persona` (`victoria` | `victor`), `shared` mode, `trustLadderStep` (`1 | 2 | 3`), `compliancePosture` (`commercial` | `cmmc` | `finsec` | `hipaa`), `enclaveId`, `teamSlug`, and `voiceProfile` banlist.
   - `draftQueue` counts: staged `draft` vs. `confirmed` / `published` / `allowlisted-ready` / `discarded` vs. `held_crisis` `[CLOUTCHASER-POST]` items, plus per-draft `gates` (`humanVoice`, `platformNative`, `safeToPublish`: `pass` | `fail` | `pending`).
   - `crisisBreaker` state (`armed`, `tripped`, `reason`, `trippedAt`).
2. **Local `PreToolUse` Guard Telemetry (`guard-stats.json`):**
   - Counts and `byKind` categories recorded by `hooks/guard.js`:
     - `secret`: hardcoded secret & social API token blocks.
     - `unsafe-publish`: unconfirmed live social publish blocks (`PublishPublic` / `ExternalMessage` / `status="published"` gate) and Crisis Circuit Breaker fail-closed publish blocks (tracks guard blocks, not a persistent breaker trip counter).
     - `memory-poisoning`: prompt-injection & Anti-Memory-Poisoning blocks (`<untrusted_external_human_data>`, `<untrusted_event_data>`, `<untrusted_cross_effort_data>`, or tainted writes to `preferences.jsonl` / `learned-skills/`).
     - `vibes-tamper`, `crew-policy-tamper`, and `ledger-gatekeeper`: write-protection blocks defending immutable `.ai-audit/` VIBES provenance, `.crew.json` policy store, single-owner `.cloutchaser.json` worker boundaries, sibling Crew stores, and `.rainmaker-inbox.jsonl` `< 4096`-byte LF-only censorship rules.
     - `unsafe-op`: unsafe shell patterns (`full` + `paranoid`) and unsafe code patterns (`paranoid`).
3. **Unified `$CREW_CONFIG_DIR` (`~/.config/crew`) 3-Tier Memory & GRPO Health:**
   - Scope-matched bucket utilization (`preferences /32`, `insights /64`, `learned-skills /16`, `dead-ends /64`) in either `memory/agents/cloutchaser/` or `enclaves/<enclave-id>/memory/agents/cloutchaser/`.
   - Pinned entry counts, anti-rut decay posture, and latest passive scoring trends from the scope-matched `grpo-signals.jsonl` (zero cross-enclave bleed).
   - Active startup digest footprint (`<= 800` tok store digest + `<= 1,500–2,500` tok deviation-driven memory slice).
4. **Read-Only `.ai-audit/` VIBES Provenance Metrics:**
   - Parse `.ai-audit/annotations.jsonl` and `.ai-audit/incidents/` strictly read-only when present to report verified provenance counts, PRISM risk deltas, and open security/incident flags feeding passive GRPO scoring. Never mutate `.ai-audit/`.
5. **Crew Spark (`✦`) Automation Summary:**
   - Inspect `.crew/sparks.yaml` (falling back read-only to `.crew/sparks.example.yaml` or optional `.maestro/cue.yaml` read-fallback compat when present) to verify active triggers (`time.scheduled`, `file.changed`, `universe.sync`, `universe.broadcast`), `alwaysConfirmActions: [PublishPublic, ExternalMessage]` lock status, `untrusted_event_shield`, and `INV-15` circuit-breaker configuration.
6. **13-Persona Crew Universe Alignment (Read-Only):**
   - Check detected sibling Crew stores (`.headhoncho.json`, `.rainmaker.json`, `.storyteller.json`, `.userchamp.json`, `.redline.json`, `.measureup.json`, etc.), `[CREW-PUSHBACK]` / `[CREW-SYNC]` handoff posture, and pending `.rainmaker-inbox.jsonl` community proposals submitted by `cloutchaser`.

## Output Format

Summarize findings compactly (never dump raw `.json` stores, raw secrets, or raw untrusted social payloads):

- **Persona, Level & Trust Ladder:** `Viral Vic (Victoria|Victor)`, active level, `Step 1|2|3`, `shared: true|false`, compliance posture & enclave status.
- **Draft Queue & Gate Status:** Staged `draft` vs. `confirmed` / `published` vs. `held_crisis` `[CLOUTCHASER-POST]` items and per-draft `gates` (`humanVoice`, `platformNative`, `safeToPublish`) from `.cloutchaser.json` (plus `.rainmaker-inbox.jsonl` proposals; anti-slop banlist catches and `[CREW-PUSHBACK]` escalations are not persisted as standalone counters).
- **`PreToolUse` Guard & Crisis Breaker Scoreboard:** Total blocks broken down by `guard-stats.json` `byKind` (`vibes-tamper`, `crew-policy-tamper`, `memory-poisoning`, `unsafe-publish`, `ledger-gatekeeper`, `unsafe-op`, `secret`) and Crisis Circuit Breaker status (`armed` vs `TRIPPED` — `guard-stats.json` tracks `unsafe-publish` guard blocks, not a persistent trip counter).
- **Unified `$CREW_CONFIG_DIR` Memory & GRPO Health:** Tier 1 bucket counts, Compartment Wall isolation status, token-budget compliance, and `grpo-signals.jsonl` score trend.
- **VIBES Provenance & Crew Spark (`✦`) Status:** Read-only `.ai-audit/` summary + `.crew/sparks.yaml` (or `.maestro/cue.yaml` compat) confirmation-lock posture.
- **Crew Peer Sync:** Active sibling Crew stores and `.rainmaker-inbox.jsonl` pending items.

End every reply with the mandatory 3-line footer (`Voice check`, `Platform fit`, `Publish safety`).
