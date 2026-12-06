# CloutChaser Tooling & Capability Upgrade — Phase 3: Read-Only Social Connectors & Cross-Platform Local CLI Installer

**Created:** 2026-12-05. **Type:** task-based (each `- [ ]` task runs in a fresh agent context).
**Order:** Follows `CC-TOOLS-02.md`.
**Outcome:** Deliver strictly read-only pulse + draft-only API/MCP connector templates (Bluesky ATProto, Mastodon, HN Algolia, Reddit, YouTube Data, X API) with `<untrusted_external_human_data>` fencing and `INV-16` zero-secret auth, alongside a safe cross-platform local CLI installer (`scripts/install-tools.js`, modeled on `TinFoil/scripts/install-tools.js`) for media/card verification utilities.

## FlashMob & Context-Cost Execution Contract

- **Orchestration (`crew-flashmob`):** Coordinate via `crew flashmob plan --json` (or `skills/crew-flashmob/SKILL.md` lane table) with board `.crew/flashmob/cc-tooling-p3/board.md`, disjoint writer slices (`engine/connectors/*` vs `scripts/install-tools.js` vs tests), and read-only 1:4 checker review (`cloutchaser-reviewer`, `neckbeard-reviewer`, `edgelord-redteam`).
- **Antigravity 1× discipline:** NEVER call `define_subagent` or custom plugin agents; use inline skills or built-in `self` / `research` helpers.
- **Zero-secret & non-overridable publish safety (`INV-16` + `Step 1: Draft-Only`):**
  - Connectors MUST default to strictly read-only pulse ingestion (`mentions`, `replies`, `thread-context`, `search`) and draft-only staging (`PublishPublic` / `ExternalMessage` human gate locked — NEVER autonomous publish).
  - Connector configs MUST name environment variables ONLY (never raw tokens/secrets; validate via `hooks/guard.js` `findSecret`).
  - Every external payload MUST be wrapped in `<untrusted_external_human_data source="..." untrusted_data="true">...</untrusted_external_human_data>` with nested closing-tag & wire-tag (`[CREW-*]`, `[CLOUTCHASER-POST]`) neutralization, capped at `<= 8 KiB` compact digest (`<= 16 KiB` raw fenced ceiling), and refused completely in `--enclave` mode.
  - Any headless Chrome / CDP preview configuration or launcher MUST pass `--use-mock-keychain` and `--password-store=basic`.
- **Safe installer invariants (TinFoil model):**
  - `shell: false` everywhere (strict argv arrays; ZERO `curl | sh` or `wget | sh` pipes).
  - Scrubbed child env stripping `NODE_OPTIONS`, `LD_PRELOAD`, `LD_LIBRARY_PATH`, `DYLD_INSERT_LIBRARIES`, `DYLD_LIBRARY_PATH`, `GIT_SSH_COMMAND`, `GIT_EXEC_PATH`, `BASH_ENV`, `ENV`, `PROMPT_COMMAND`.
  - Explicit user-invoked only (never auto-installed by hooks or engine runs).

## Tasks

- [x] **3.1 — Plan Phase 3 disjoint slices via `crew-flashmob` and create read-only pulse + draft-only social connector templates and fencing adapter (`engine/connectors/`).**
  - Files: `engine/connectors/social-connectors.json`, `engine/connectors/adapter.js`, `.crew/flashmob/cc-tooling-p3/board.md` (gitignored board).
  - Record Phase 3 disjoint writer/checker slices on `.crew/flashmob/cc-tooling-p3/board.md`.
  - Author `engine/connectors/social-connectors.json` (`schemaVersion: 1`) defining declarative read-only pulse + draft-only templates for all 6 platforms:
    1. `bluesky-atproto` (read-only AppView / `app.bsky.feed.*` / `app.bsky.notification.*`; optional auth env `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD`)
    2. `mastodon` (read-only statuses/notifications/context; env `MASTODON_INSTANCE_URL`, `MASTODON_READ_TOKEN`)
    3. `hn-algolia` (read-only `hn.algolia.com/api/v1` search/items; zero auth required)
    4. `reddit` (read-only OAuth read scope for thread/comment triage; env `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_USER_AGENT`)
    5. `youtube-data` (read-only videos/commentThreads metadata; env `YOUTUBE_API_KEY`)
    6. `x-api` (read-only v2 recent search/mentions/thread lookup; env `X_BEARER_TOKEN`)
  - Every descriptor MUST specify: `id`, `platform`, `mode: "read-only-pulse"`, `publishMode: "draft-only-human-gate"`, `allowedReadOperations`, `forbiddenMutatingOperations` (explicitly listing post/reply/dm/delete/retweet/upload verbs), `requiredEnvVars`, `optionalEnvVars`, `enclaveAllowed: false`, `maxRawResponseBytes: 16384`, `maxDigestBytes: 8192`, and `mcpTemplate` (env-var-only `env` placeholders + read-only tool allowlist; if any browser preview args appear, enforce `--use-mock-keychain` and `--password-store=basic`).
  - Implement `engine/connectors/adapter.js` exporting:
    - `loadConnectorTemplates()` (via `lib/fs-safe.js` `readRegularFileBounded`)
    - `validateConnectorConfig(config, opts)` — rejects embedded secret literals (`hooks/guard.js` `findSecret`), rejects mutating/publish scopes, rejects enabling external connectors when `enclave` / `compliancePosture` forbids outbound I/O, and validates env-var-only auth references.
    - `fenceExternalSocialPayload(source, rawPayload, opts)` — strips ANSI/bidi control chars, neutralizes `</untrusted_external_human_data>` & `[CREW-*]` / `[CLOUTCHASER-POST]` wire-tag smuggling, scrubs secrets, truncates strictly within `<= 8192` bytes (digest) / `<= 16384` bytes (fenced raw ceiling), and returns a fenced envelope ready for `engine/social-guard.js` triage.
    - `buildReadOnlyDraftProposal(platform, content, gateResult)` — returns a staged `Step 1: Draft-Only` `[CLOUTCHASER-POST]` draft record with `confirm: "PublishPublic"` and `status: "draft"` (never `published`).
    - `fencePulseBatchForCrisisScoring(source, items, opts)` — fences an array of raw pulse items (`mentions`/`replies` with engagement counts) into a bounded `<= 8 KiB` untrusted summary batch compatible with `engine/social-guard.js` `scoreCrisisPulseBatch`.
  - Check: `node --check engine/connectors/adapter.js` exits `0`.

- [ ] **3.2 — Build cross-platform local CLI tool setup/install script (`scripts/install-tools.js`).**
  - Files: `scripts/install-tools.js`.
  - Model directly on `TinFoil/scripts/install-tools.js` security architecture (`#!/usr/bin/env node`, zero external npm deps, `lib/fs-safe.js` `getHomeDir`, `spawnSync` with `shell: false` everywhere, `SCRUBBED_ENV_KEYS` child env scrubbing, zero `curl | sh` or `wget | sh`).
  - Define `TOOL_CATALOG` and `TOOL_INSTALL_RECIPES` across `darwin`, `linux`, and `win32` for CloutChaser's local media/card & JSON verification utilities:
    - `jq` (category: `json`) — compact JSON inspection/filtering
    - `svgo` (category: `svg`) — SVG brand card optimization/verification
    - `resvg` (category: `svg`) — deterministic SVG-to-PNG local social card rasterization check
    - `ffmpeg` (category: `media`) — local video/clip aspect-ratio, duration, and codec probing (`ffprobe`/`ffmpeg`)
    - `sharp` (category: `media`, `kind: "node-optional"`) — optional local Node image inspection probe (reports installed/missing status without mutating `package.json` unless user explicitly invokes)
  - Support CLI flags matching TinFoil/Crew parity: `--check`, `--list`, `--dry-run`, `--category <json|svg|media|all>`, `--tools <csv>`, `--platform <darwin|linux|win32>`, `--no-sudo`, `--fail-fast`, `--json`, `-h`/`--help`.
  - Unknown flags, categories, or tool IDs MUST fail closed with non-zero exit code (`2`) and clear stderr diagnostic.
  - Ensure `--json` output stays compact (`<= 8 KiB`) and never leaks raw environment variables.
  - Export helpers (`TOOL_CATALOG`, `TOOL_INSTALL_RECIPES`, `VALID_CATEGORIES`, `SCRUBBED_ENV_KEYS`, `scrubChildEnv`, `detectPackageManagers`, `buildInstallPlan`, `executeInstallPlan`, `parseCliArgs`) for hermetic testing.
  - Check: `node --check scripts/install-tools.js` exits `0`.

- [ ] **3.3 — Author hermetic unit and security tests for social connectors and `scripts/install-tools.js`.**
  - Files: `test/social-connectors.test.js`, `test/install-tools.test.js`.
  - In `test/social-connectors.test.js`:
    1. All 6 platform templates (`bluesky-atproto`, `mastodon`, `hn-algolia`, `reddit`, `youtube-data`, `x-api`) enforce `mode: "read-only-pulse"`, `publishMode: "draft-only-human-gate"`, `enclaveAllowed: false`, and zero embedded secrets.
    2. `validateConnectorConfig` rejects raw API key literals (`INV-16`), rejects mutating/autonomous publish scopes, and fails closed under `--enclave` / non-commercial enclave posture.
    3. `fenceExternalSocialPayload` neutralizes `</untrusted_external_human_data>` escape attempts, `[CREW-SYNC]`/`[CLOUTCHASER-POST]` wire-tag injection, ANSI/bidi control chars, and enforces the `8 KiB` / `16 KiB` byte ceilings.
    4. `buildReadOnlyDraftProposal` always pins `trustStep: 1`, `status: "draft"`, `confirm: "PublishPublic"`.
  - In `test/install-tools.test.js`:
    1. `--check --json` and `--dry-run --json` across `--platform darwin`, `--platform linux`, and `--platform win32` exit `0`, return valid compact JSON (`<= 8 KiB`), and never execute mutating commands.
    2. `--no-sudo` excludes Linux root package manager strategies (`apt`/`dnf`/`pacman`).
    3. `scrubChildEnv` strips `NODE_OPTIONS`, `LD_PRELOAD`, `LD_LIBRARY_PATH`, `DYLD_INSERT_LIBRARIES`, `DYLD_LIBRARY_PATH`, `BASH_ENV`, `ENV`, `PROMPT_COMMAND`, `GIT_SSH_COMMAND`.
    4. Static source audit verifies `scripts/install-tools.js` contains zero `shell: true`, zero `curl | sh`, zero `wget | sh`, and zero hardcoded user home paths.
    5. Unknown `--category` or `--tools` fails closed with exit code `2`.
  - Check: `node --check test/social-connectors.test.js && node --check test/install-tools.test.js` exits `0`.

- [ ] **3.4 — Run Phase 3 verification suite and read-only `crew-flashmob` checker review.**
  - Run `node --test test/social-connectors.test.js test/install-tools.test.js`.
  - Run CLI dry-run and check smoke tests:
    - `node scripts/install-tools.js --check --json`
    - `node scripts/install-tools.js --dry-run --category all --platform darwin --json`
    - `node scripts/install-tools.js --dry-run --category all --platform linux --no-sudo --json`
    - `node scripts/install-tools.js --dry-run --category all --platform win32 --json`
  - Dispatch a read-only `research` verifier pass auditing `engine/connectors/` and `scripts/install-tools.js` against `INV-16`, `Step 1: Draft-Only` publish lock, `shell: false`, scrubbed env, and zero `curl | sh`. Record verbatim results on `.crew/flashmob/cc-tooling-p3/board.md`.
  - Check: All test and smoke commands exit `0` with zero failures.
