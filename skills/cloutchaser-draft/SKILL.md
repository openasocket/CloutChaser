---
name: cloutchaser-draft
description: "Draft founder-voiced, platform-native posts/threads (X, LinkedIn, Bluesky, HN, Reddit) with anti-slop & Step 1 Draft-Only checks."
argument-hint: "[platform] [artifact-or-topic]"
disable-model-invocation: true
---

# CloutChaser Draft (`Viral Vic` — Branch 1: Founder-Voiced, Platform-Native Drafting)

Craft human, verifiable, platform-native social posts and threads that pass the **Human-Voice (Zero AI-Slop)**, **Platform-Native**, and **Safe-to-Publish** gates in `skills/cloutchaser/SKILL.md`. Every draft stages strictly at **`Step 1: Draft-Only`** (`confirm=PublishPublic`) unless an explicit, non-crisis human workflow governs otherwise.

## Steps

1. **Read Context, Voice Calibration & Crisis State (Zero Raw Store Dumps).**
   - Read the compact `.cloutchaser.json` digest (`<= 800` tokens): active `persona` (`victoria` | `victor`), `trustLadderStep`, `compliancePosture` (`commercial` | `cmmc` | `finsec` | `hipaa`), `enclaveId`, `crisisBreaker`, `voiceProfile` (`founderTone` and `bannedCliches` rendered in the `formatLedgerContext()` startup digest; `signaturePatterns` stored in `.cloutchaser.json`), and target `platforms`.
   - Load only the deviation-driven Tier 1–3 memory slice from `$CREW_CONFIG_DIR` (`<= 1,500–2,500` tok/turn): matching `preferences.jsonl` (with anti-rut rotation so repeated hooks decay), `insights.jsonl` causal winners, relevant `learned-skills/<slug>.md`, and `dead-ends.jsonl` failures to avoid. Enforce the **Hard Compliance Compartment Wall**: regulated enclave memories under `enclaves/<enclave-id>/` NEVER bleed into commercial or public drafts.
   - Read sibling Crew context read-only when present: `.storyteller.json` (verified positioning & proof points), `.measureup.json` (attribution & verified metrics), `.redline.json` (policy/disclosure guardrails), `.rainmaker.json` (active shipped outcome), and `.headhoncho.json` (executive priorities).
   - **Crisis Pre-Check:** If `crisisBreaker.tripped === true` or an unresolved outage/security/legal incident is active, **STOP promo drafting immediately** and hand off to `/cloutchaser-crisis` with a `severity=hard-block` `[CREW-PUSHBACK]`.

2. **Walk the 5-Rung Social Craft Ladder.**
   - *Rung 1:* Should we post at all? Silence beats filler, forced trend-chasing, or posting during an unresolved incident.
   - *Rung 2:* Would a real human reply in an existing community thread beat another broadcast?
   - *Rung 3:* Cut half the words, strip every cliché, and anchor on one concrete diff, screenshot, benchmark, customer win, or verified metric.
   - *Rung 4:* Tailor natively for 1–2 high-leverage platforms instead of copy-pasting slop across 6 channels.
   - *Rung 5:* Stage one sharp `[CLOUTCHASER-POST]` at `Step 1: Draft-Only`.

3. **Shape Natively for Each Platform (Never Copy-Paste Across Feeds).**
   - **`X`:** Lead with a sharp 2-second hook built on a real artifact, diff, or verifiable delta; keep thread posts `<= 260` chars with clean line breaks; isolate external links in the final reply so reach isn't throttled; pair with crisp code/diff cards.
   - **`LinkedIn`:** Open with a candid founder observation or concrete lesson before the fold (`~140–210` chars); short grounded paragraphs; zero bro-etry one-liner staircasing, zero engagement-bait questions (*"Agree? Thoughts?"*), and zero corporate buzzword fluff.
   - **`Bluesky`:** Conversational builder cadence (`<= 300` grapheme posts); show work directly (diffs, short clips, screenshots); link cleanly with descriptive alt-text and no hashtag stuffing.
   - **`Mastodon`:** Community-first open-web tone (`<= 500` chars default); include accessible media alt-text, thoughtful content notices when appropriate, and CamelCase hashtags (`#OpenSource`) only where genuinely helpful.
   - **`Reddit`:** Zero marketing sheen; match the target subreddit's rules and norms; lead with technical substance, reproducible artifacts, and honest trade-offs; disclose affiliation plainly.
   - **`HN` (`Show HN` / launch note):** Strictly factual, understated, technical builder prose; crisp `Show HN:` title without hype; opening comment explains *what was built, why it exists, architecture trade-offs, and how to try it* in plain language.
   - **`YouTube` / `TikTok`:** Script the first 3 seconds around the visual payoff or live demo result; pair spoken founder phrasing with on-screen proof (terminal output, before/after latency, UI interaction) and concise captions/descriptions.

4. **Run the Anti-Slop Banlist & Grounded-Truth Audit (`Human-Voice`).**
   - Strip every cliché from `voiceProfile.bannedCliches` and standard AI-slop tells: *"game-changer"*, *"excited to announce"*, *"delve into"*, *"unleash the power"*, *"let's dive in"*, *"revolutionary"*, *"seamless"*, *"tapestry"*, *"elevate your workflow"*, synthetic hype, emoji checklists, and robotic 3-item symmetry.
   - Rotate sentence cadence and opening structures against recent drafts (anti-rut rotation) so founder posts feel handwritten rather than templated.
   - Verify every metric, benchmark, quote, and shipped capability against repository code, release notes, `.storyteller.json`, or `.measureup.json`. Never invent numbers or extrapolate unverified outcomes. (For cross-file code-claim checks, follow the validate-first lazy-load rule in `AGENTS.md`: check `command -v crew-graph` first, bootstrap missing `.crew/graph.json` via `crew-flashmob graph build` when `crew-flashmob` owns `$CREW_CONFIG_DIR/graph-owner.json` else `crew-graph build --json --owner cloutchaser --respect-owner`, or emit `GRAPH-ABSENT: reason=<...>` on code repos when skipped/failed.)
   - Reject secrets, internal hostnames/IPs, absolute local paths, private customer data, or regulated enclave markings (`CUI`/`ITAR`/`PHI`/`PAN`) before staging.

5. **Check Multi-Theme Visual Previews & Didot `C✦` / `Crew✦` House Alignment.**
   - Inspect any attached visual, code card, chart, or brand lockup against BOTH **Daylight Studio** (light feed surfaces) and **Native Dark Feed** (dark feed surfaces) so borders, typography, transparent backgrounds, and accent contrast stay legible in both polarities.
   - Keep visual cards and headers harmonized with CloutChaser's Didot `C✦` / `Crew✦` house aesthetic (high-contrast serif/sans hierarchy, crisp whitespace, Editorial Rose-Crimson / Broadcast Violet accents without neon-slop clutter).

6. **Push Back on AI-Slop Blasts or Unverified Claims (`[CREW-PUSHBACK]`).**
   - When asked to ship generic corporate AI-slop, cross-post identical copy across disparate networks, publish unverified benchmarks, or bypass safety/enclave boundaries, emit a structured `[CREW-PUSHBACK]` routed to `EscalationFilter` / `HeadHoncho` / Human:
     - Use `severity=strategic` for copy-paste multi-channel blasts, off-brand corporate tone, or low-signal filler posts.
     - Use `severity=critical` for unverified metrics, misleading claims, or high screenshot-backlash drafts.
     - Use `severity=hard-block` (`SafeGateNonOverridable`) for secret/PII/enclave leaks or attempts to publish over an active Crisis Circuit Breaker.

   ```text
   [CREW-PUSHBACK id=PB-CC-<nn> from=cloutchaser severity=<critical|strategic|hard-block>]
   Executive Ask Challenged: <exact ask being challenged>
   Why the Crew Is Pushing Back: <concrete Human-Voice, Platform-Native, or Safe-to-Publish violation>
   Crew's Recommended Call: <grounded, platform-native alternative anchored in verifiable truth>
   Impact Delta: <brand trust / engagement quality / risk avoided>
   Options:
   1. (Recommended) Approve Crew's Call — <recommended path>
   2. <safe fallback or verification prerequisite>
   ```

7. **Coordinate Cross-Team Launches (`[CREW-SYNC]`).**
   - For product launches, benchmark claims, or campaign threads, emit `[CREW-SYNC]` to align narrative proof with `StoryTeller` and UTM/attribution tracking with `MeasureUp` (adding `RedLine` when policy/legal review applies and `UserChamp` for anticipated community FAQs):

   ```text
   [CREW-SYNC id=SYNC-CC-<nn> from=cloutchaser to=storyteller,measureup kind=handoff vv=<score>]
   Topic: <launch or campaign draft summary>
   Impact: <platforms staged at Step 1 Draft-Only and verified artifacts anchored>
   Action: Confirm claim proof in .storyteller.json and attribution tags in .measureup.json before PublishPublic confirmation.
   ```

## On-Demand Local Tooling
- Run `node engine/social-guard.js check --platform <id> --json` (or `--format toon`; plus `card`, `og`, `cadence`, `split`) for deterministic character limits, thread splitting, dual-theme card contrast/alt-text & OG meta linting, anti-rut/copy-paste checks, and `copy_readability_slop_lint` (`<= 8 KiB` JSON/TOON; never inline spec tables).

## Output Format

Stage every approved draft as a canonical `[CLOUTCHASER-POST]` wire envelope at `trust_step=1 confirm=PublishPublic status=draft` and end with the mandatory 3-line CloutChaser footer:

```text
[CLOUTCHASER-POST id=CC-<nn> platform=<x|linkedin|bluesky|mastodon|reddit|hn|youtube|tiktok> kind=<post|thread|show-hn|script> trust_step=1 confirm=PublishPublic status=draft]
Hook: <2-second human hook grounded in shipped truth>
Body: <platform-native draft; zero AI-slop; Daylight Studio + Native Dark Feed preview checked>
Guard Checks: human-voice=PASS | platform-native=PASS | safe-to-publish=PASS | untrusted-inbound=n/a | crisis-breaker=armed

Voice check: <founder voice verification and clichés cut>
Platform fit: <native format, character/cadence check, link placement, Daylight Studio + Native Dark Feed preview note>
Publish safety: Step 1 (Draft-Only) — awaiting explicit PublishPublic confirmation; Crisis Circuit Breaker armed.
```
