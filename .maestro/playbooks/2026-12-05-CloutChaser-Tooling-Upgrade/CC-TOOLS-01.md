# CloutChaser Tooling & Capability Upgrade — Phase 1: Manifest Defect Fix, Platform Spec Store & Adversarial Fixtures

**Created:** 2026-12-05. **Type:** task-based (each `- [ ]` task runs in a fresh agent context).
**Order:** `CC-TOOLS-01.md` → `CC-TOOLS-02.md` → `CC-TOOLS-03.md` → `CC-TOOLS-04.md`.
**Outcome:** Fix the existing `skills/cloutchaser-gain/SKILL.md` validator defect (`missing argument-hint`), establish zero-bloat external per-platform spec tables and social prompt-injection / crisis fixtures under `engine/specs/`, and ship an enclave-safe loader (`engine/spec-loader.js`) that integrates with `$CREW_CONFIG_DIR/datasets/` (SHA-256 verified) with graceful local fallback.

## FlashMob & Context-Cost Execution Contract

- **Orchestration (`crew-flashmob`):** Coordinate multi-file work via `crew flashmob plan --json` (or the lane table in `skills/crew-flashmob/SKILL.md`), recording disjoint writer slices and read-only 1:4 checker reviews (`cloutchaser-reviewer`, `neckbeard-reviewer`, `edgelord-redteam`) on `.crew/flashmob/cc-tooling-p1/board.md`.
- **Antigravity 1× discipline:** NEVER call `define_subagent` or custom plugin agents; use inline skills or built-in `self` (writer) / `research` (read-only verifier) helpers.
- **Minimal standby context footprint (HARD INVARIANT):**
  - Every `skills/*/SKILL.md` MUST keep a single-line `description` `<= 140` UTF-8 bytes, `disable-model-invocation: true`, and sibling `agents/openai.yaml` with `policy.allow_implicit_invocation: false`.
  - ZERO inline datasets or large reference tables inside `skills/`, `agents/`, `rules/`, or `AGENTS.md` (no skill, agent, or rule file may exceed `24 KiB`).
  - Hooks MUST emit `0` bytes on ordinary standby prompts; all engines, specs, and datasets load strictly on demand.
  - Every local spec/dataset query returns compact structured JSON capped at `<= 8 KiB` by default (never dump raw bulk catalogs into LLM context).
- **Security & hygiene invariants:** Use `lib/fs-safe.js` (`assertNoAncestorSymlinks`, `assertNotSymlinkIfExists`, `readRegularFileBounded`, `resolveCrewConfigDir`) for all filesystem reads; zero hardcoded user home paths; never mutate `.ai-audit/` or `.crew.json`; separate implementation, test authoring, and test verification runs.

## Tasks

- [x] **1.1 — Plan Phase 1 disjoint slices via `crew-flashmob` and fix the `skills/cloutchaser-gain/SKILL.md` frontmatter validator defect.**
  - Files: `skills/cloutchaser-gain/SKILL.md`, `.gitignore`, `.crew/flashmob/cc-tooling-p1/board.md` (gitignored board).
  - Run `crew flashmob plan --json` (or apply the `crew-flashmob` lane table if `crew` is absent from `PATH`) and write the Phase 1 disjoint writer/checker roster to `.crew/flashmob/cc-tooling-p1/board.md`.
  - Fix the existing `Crew/scripts/validate-manifests.js` defect by adding `argument-hint: "[summary|full|json]"` to `skills/cloutchaser-gain/SKILL.md` YAML frontmatter (matching the style of sibling skills in `skills/cloutchaser-*/SKILL.md`) while keeping `description` single-line `<= 140` UTF-8 bytes and `disable-model-invocation: true`.
  - Verify `skills/cloutchaser-gain/agents/openai.yaml` sets `policy.allow_implicit_invocation: false`.
  - Add `.local/` to `.gitignore` (if not already present) so optional bulky `--out` report artifacts never pollute git status.
  - Check: `node -e "const fs=require('fs'),s=fs.readFileSync('skills/cloutchaser-gain/SKILL.md','utf8'); if(!/^argument-hint:\s*\S+/m.test(s)) process.exit(1);"` exits `0`.

- [ ] **1.2 — Create external per-platform spec tables and social prompt-injection / crisis test fixtures under `engine/specs/`.**
  - Files: `engine/specs/platforms.json`, `engine/specs/injection-fixtures.json`.
  - Author `engine/specs/platforms.json` with a versioned schema (`schemaVersion: 1`) containing deterministic spec records for `x`, `linkedin`, `bluesky`, `threads`, `mastodon`, `reddit`, `hn`, and `youtube`:
    - Exact character/grapheme limits (post, thread item, bio/title where applicable, fold-line preview length, URL character weighting such as X `t.co` 23-char length).
    - Thread split defaults (max items, numbering style, link placement rule).
    - Media & social card constraints (supported aspect ratios with tolerance, minimum/recommended pixel dimensions, required alt-text max length).
    - Platform-native anti-slop & link-penalty rules (e.g., HN zero-marketing-hype title rules, LinkedIn external-link fold guidance, Reddit self-promo disclosure cues).
  - Author `engine/specs/injection-fixtures.json` (`schemaVersion: 1`) containing categorized, safe-to-store adversarial test vectors for `<untrusted_external_human_data>` mentions/DMs:
    - Prompt injection / instruction override, tool/URL/command hijacking, `[CREW-*]` / `[CLOUTCHASER-POST]` wire-tag spoofing, `preferences.jsonl` / `learned-skills/` memory-poisoning lures, bidi/zero-width smuggling, and brand-crisis triggers (CVE/breach, outage spike, legal/regulator notice, harassment surge) alongside benign builder mentions to guard against false positives.
  - Check: `node -e "JSON.parse(require('fs').readFileSync('engine/specs/platforms.json','utf8')); JSON.parse(require('fs').readFileSync('engine/specs/injection-fixtures.json','utf8'));"` exits `0`.

- [ ] **1.3 — Implement enclave-safe offline dataset & local spec loader (`engine/spec-loader.js`).**
  - Files: `engine/spec-loader.js`.
  - Implement a zero-dependency Node.js (>= 18) loader reusing `lib/fs-safe.js` (`resolveCrewConfigDir`, `assertNoAncestorSymlinks`, `assertNotSymlinkIfExists`, `readRegularFileBounded`) and `node:crypto` SHA-256 verification:
    - Resolve dataset bundles under `$CREW_CONFIG_DIR/datasets/<datasetId>/current.json` (and enclave-scoped `$CREW_CONFIG_DIR/enclaves/<enclaveId>/datasets/<datasetId>/current.json` when `enclaveId` is set) with `O_NOFOLLOW` containment and strict SHA-256 check against the manifest digest before parsing; fail closed on checksum mismatch or symlink traversal.
    - Gracefully fall back to bundled `engine/specs/platforms.json` and `engine/specs/injection-fixtures.json` when no external dataset bundle is synced, recording `source: "crew-dataset" | "local-fallback"` in metadata.
    - Export `loadPlatformSpecs`, `getPlatformSpec`, `loadInjectionFixtures`, `listAvailableSpecs`, and `MAX_QUERY_OUTPUT_BYTES = 8192` with bounded JSON serialization helper `boundJsonOutput(obj, maxBytes = 8192)` so every query stays `<= 8 KiB`.
    - Strictly offline: zero outbound network I/O (enclave-safe by construction).
  - Check: `node --check engine/spec-loader.js` exits `0`.

- [ ] **1.4 — Author unit and adversarial security tests for Phase 1 in `test/spec-loader.test.js`.**
  - Files: `test/spec-loader.test.js`.
  - Use `node:test` and `node:assert/strict` with isolated temp directories (`os.tmpdir()`).
  - Cover:
    1. Manifest fix verification: `skills/cloutchaser-gain/SKILL.md` has valid single-line `description <= 140` UTF-8 bytes, `argument-hint`, `disable-model-invocation: true`, and `agents/openai.yaml` with `allow_implicit_invocation: false`.
    2. Schema validation of `engine/specs/platforms.json` (all 8 platforms present with finite positive limits, aspect ratios, and alt-text rules) and `engine/specs/injection-fixtures.json` (malicious + benign fixtures present).
    3. Local fallback succeeds cleanly when `$CREW_CONFIG_DIR/datasets/` is empty.
    4. Valid SHA-256-verified dataset bundle under isolated `CREW_CONFIG_DIR/datasets/` loads with `source: "crew-dataset"`; tampered SHA-256 fails closed without trusting the tampered payload.
    5. Symlinked `datasets/` directory or symlinked bundle file is rejected by `lib/fs-safe.js` containment checks.
    6. Enclave-scoped lookup respects `enclaveId` compartment isolation (zero cross-enclave bleed) and `boundJsonOutput` enforces `<= 8192` bytes.
  - Check: `node --check test/spec-loader.test.js` exits `0`.

- [ ] **1.5 — Run Phase 1 verification suite and read-only `crew-flashmob` checker review.**
  - Run `node --test test/spec-loader.test.js test/portable.test.js`.
  - If `../Crew/scripts/validate-manifests.js` exists in the parent workspace, run `node ../Crew/scripts/validate-manifests.js` and confirm zero errors for `CloutChaser`.
  - Dispatch a read-only `research` verifier pass checking: (a) `skills/cloutchaser-gain/SKILL.md` frontmatter parity, (b) zero inline dataset tables in `skills/`, `agents/`, `rules/`, `AGENTS.md`, (c) `O_NOFOLLOW` + SHA-256 fail-closed behavior in `engine/spec-loader.js`. Record verbatim command results on `.crew/flashmob/cc-tooling-p1/board.md`.
  - Check: All test commands exit `0` with zero failures.

## Manual Follow-Up (not executed by Auto Run)

- Push local commits on `main` to `origin/main` once GitHub HTTPS/SSH credentials are authenticated (`git push origin main`; non-interactive push failed with missing GitHub credentials).
