# Copilot Instructions

Follow `AGENTS.md` in the repository root for every social drafting, community reply, crisis communication, and launch distribution task. All four framing questions, the 5-rung Social Craft Ladder, the 3 Non-Negotiable Gates (`Human-Voice (Zero AI-Slop)`, `Platform-Native`, `Safe-to-Publish`), the `<untrusted_external_human_data>` trust boundary, the 3-Step Outbound Trust Ladder (`Step 1: Draft-Only` default), Crisis Circuit Breaker rules, single-owner `.cloutchaser.json` state, and unified `$CREW_CONFIG_DIR` 3-Tier Memory protections live there—do not maintain a separate copy here.

Skills in `skills/`:
- `cloutchaser` — core Viral Vic (`victoria` / `victor`) ruleset, Social Craft Ladder, 3 Gates, level toggle (`lite`, `full`, `paranoid`, `off`), Outbound Trust Ladder, and Crisis Circuit Breaker controls.
- `cloutchaser-draft` — founder-voiced, platform-native drafting across `X`, `LinkedIn`, `Bluesky`, `Mastodon`, `Reddit`, `HN`, and `YouTube`/`TikTok` with Daylight Studio + Native Dark Feed preview verification, `[CLOUTCHASER-POST]` staging, `[CREW-PUSHBACK]`, and `[CREW-SYNC]`.
- `cloutchaser-reply` — shielded inbound community reply & DM triage wrapping all external-human text in `<untrusted_external_human_data untrusted_data="true">`, stripping spoofed wire tags, blocking memory poisoning, enforcing Step 2 safe-topic allowlists, and logging censored `< 4096B` LF-only items to `.rainmaker-inbox.jsonl`.
- `cloutchaser-crisis` — Crisis Circuit Breaker trip/hold/escalation (`severity=hard-block` `[CREW-PUSHBACK]` to `HeadHoncho` / Human), forced `Step 1: Draft-Only` revert, `held_crisis` queue locking, and calm factual holding statements gated by `PublishPublic`.
- `cloutchaser-memory` — unified `$CREW_CONFIG_DIR` 3-Tier Memory Inspector (`inspect`, `pin`, `edit`, `forget`, `reset`), Hard Compliance Compartment Wall (`enclaves/<enclave-id>/`), `Memory Write Authority`, and passive GRPO audit.
- `cloutchaser-gain` — local voice, safety, `PreToolUse` guard blocks, draft queue, `$CREW_CONFIG_DIR` memory/GRPO, read-only `.ai-audit/` VIBES provenance, and Crew Spark (`✦`) telemetry report.
