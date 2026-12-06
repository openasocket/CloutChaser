# CloutChaser Tooling & Capability Upgrade — Phase 4: Packaging, On-Demand Skill Wiring, Context-Budget Tests & Full Verification

**Created:** 2026-12-05. **Type:** task-based (each `- [ ]` task runs in a fresh agent context).
**Order:** Final phase; follows `CC-TOOLS-03.md`.
**Outcome:** Wire `engine/` and `scripts/install-tools.js` into `package.json`, declare optional `"tooling"` auto-discovery metadata in `crew-persona.json`, add compact on-demand skill pointers without increasing standby token footprint, document the upgraded local tooling stack in `README.md` / `INSTALL.md`, add automated standby context-budget regression tests, and pass the full CloutChaser + Crew manifest verification matrix.

## FlashMob & Context-Cost Execution Contract

- **Orchestration (`crew-flashmob`):** Coordinate via `crew flashmob plan --json` (or `skills/crew-flashmob/SKILL.md` lane table) with board `.crew/flashmob/cc-tooling-p4/board.md`, disjoint writer slices (`package.json` + skills vs docs vs tests), and read-only 1:4 checker review (`cloutchaser-reviewer`, `neckbeard-reviewer`, `edgelord-redteam`).
- **Antigravity 1× discipline:** NEVER call `define_subagent` or custom plugin agents; use inline skills or built-in `self` / `research` helpers.
- **Minimal standby context footprint (HARD INVARIANT):**
  - Preserve every `skills/*/SKILL.md` single-line `description <= 140` UTF-8 bytes, `disable-model-invocation: true`, sibling `agents/openai.yaml` (`policy.allow_implicit_invocation: false`), and `<= 24 KiB` file size.
  - NEVER inline platform spec tables, prompt-injection fixtures, or connector JSON inside `skills/`, `agents/`, `rules/`, or `AGENTS.md` — add only crisp 2–4 line on-demand CLI pointers.
  - Verify `hooks/session-start.js` and `hooks/prompt.js` emit `0` bytes in standby/`off` posture.
- **Commit & release discipline:** Keep `package.json` version and all lockstep manifests untouched unless performing an explicit version bump; any landing commit MUST include a bulleted change + verification body and single-line `Crew: CloutChaser <https://thecrewis.here/cloutchaser>` trailer, and releases MUST use explicit written Markdown notes (never bare `--generate-notes`).

## Tasks

- [x] **4.1 — Plan Phase 4 disjoint slices via `crew-flashmob`, declare optional `"tooling"` metadata in `crew-persona.json`, update `package.json`, and add compact on-demand skill pointers.**
  - Files: `crew-persona.json`, `package.json`, `skills/cloutchaser-draft/SKILL.md`, `skills/cloutchaser-reply/SKILL.md`.
  - Record Phase 4 disjoint writer/checker slices on `.crew/flashmob/cc-tooling-p4/board.md`.
  - In `crew-persona.json`: add compact optional `"tooling"` auto-discovery metadata using strictly relative repo-contained paths only (no `..`, no absolute paths, staying well within `hooks/ensemble.js` `MAX_DESCRIPTOR_BYTES`):
    - `"engine": "engine/social-guard.js"`
    - `"toolInstaller": "scripts/install-tools.js"`
    - `"datasets": ["engine/specs/platforms.json", "engine/specs/injection-fixtures.json"]`
    - `"connectors": "engine/connectors/social-connectors.json"`
    - `"foundryBuiltins": ["copy_readability_slop_lint", "apca_wcag_contrast"]`
    - Confirm `hooks/ensemble.js` `validatePersonaDescriptor(..., { strictManifest: true })` and `scripts/install-all.js` `readAndValidateOwnPersonaManifest()` continue to pass cleanly without leaking repo-only fields into drop-in registry descriptors.
  - In `package.json`:
    - Add `"engine/"` and `"scripts/install-tools.js"` to `"files"` (preserving existing `version`, `name`, `pi`, and `bin` entries).
    - Add npm scripts: `"social:guard": "node engine/social-guard.js"`, `"check:tools": "node scripts/install-tools.js --check"`, and `"install:tools": "node scripts/install-tools.js"`.
  - Add a compact on-demand tooling pointer (at most 4 lines, zero inline spec tables) to:
    - `skills/cloutchaser-draft/SKILL.md`: point to `node engine/social-guard.js check --platform <id> --json` (plus `card`, `og`, `cadence`, `split`) for deterministic character limits, thread splitting, dual-theme card contrast/alt-text & OG meta linting, anti-rut/copy-paste checks, and `copy_readability_slop_lint`.
    - `skills/cloutchaser-reply/SKILL.md`: point to `node engine/social-guard.js triage|crisis-score|inbox-draft --platform <id> --json` and `engine/connectors/adapter.js` read-only pulse fencing for untrusted inbound mentions/DMs and sanitized `.rainmaker-inbox.jsonl` routing.
  - Preserve existing frontmatter (`description <= 140` UTF-8 bytes, `disable-model-invocation: true`, `argument-hint`) and `agents/openai.yaml` intact.
  - Check: `node -e "const p=require('./package.json'), m=require('./crew-persona.json'); if(!p.files.includes('engine/')||!p.files.includes('scripts/install-tools.js')||!p.scripts['check:tools']||!m.tooling||m.tooling.engine!=='engine/social-guard.js') process.exit(1);"` exits `0`.

- [x] **4.2 — Update `README.md` and `INSTALL.md` to document local tooling, offline datasets, read-only connectors, and standby context-cost guarantees.**
  - Files: `README.md`, `INSTALL.md`.
  - Document concisely:
    - `engine/social-guard.js` subcommands (`lint`, `split`, `card`, `og`, `cadence`, `triage`, `crisis-score`, `inbox-draft`, `check`), `<= 8 KiB` compact JSON output cap, `.local/` / `--out` option, dual-theme Daylight Studio + Native Dark Feed card contrast & OG meta auditing, anti-rut/copy-paste detection, and `crew-foundry` `copy_readability_slop_lint` + `apca_wcag_contrast` integration with local fallbacks.
    - `crew-persona.json` `"tooling"` auto-discovery metadata (`engine`, `toolInstaller`, `datasets`, `connectors`, `foundryBuiltins`).
    - External spec & fixture store (`engine/specs/`) + `$CREW_CONFIG_DIR/datasets/` SHA-256-verified offline integration (`--enclave` safe).
    - Read-only pulse + draft-only connector templates (`engine/connectors/social-connectors.json`) with `INV-16` env-var-only auth and `<untrusted_external_human_data>` fencing (never autonomous publish).
    - `scripts/install-tools.js` (`--check`, `--dry-run`, `--category`, `--tools`, `--no-sudo`, `--json`) for optional `jq`, `svgo`, `resvg`, `ffmpeg`, and `sharp` checks.
  - Ensure zero hardcoded personal filesystem paths (`~` or `$CREW_CONFIG_DIR` placeholders only) and verify every relative file link added resolves on disk.
  - Check: `node -e "const fs=require('fs'); for (const f of ['README.md','INSTALL.md']) { const s=fs.readFileSync(f,'utf8'); if(!s.includes('social-guard.js')||!s.includes('install-tools.js')) process.exit(1); }"` exits `0`.

- [x] **4.3 — Author standby context-cost, hook zero-byte, and packaging regression tests in `test/context-budget.test.js`.**
  - Files: `test/context-budget.test.js`.
  - Cover:
    1. Every `skills/*/SKILL.md` has single-line `description <= 140` UTF-8 bytes, `disable-model-invocation: true`, `argument-hint` present on all `*-gain` skills, and sibling `agents/openai.yaml` setting `policy.allow_implicit_invocation: false`.
    2. Every file in `skills/`, `agents/`, `rules/`, and `AGENTS.md` is strictly `<= 24 KiB` (`24576` bytes) and no `.json`/`.csv` dataset files exist inside `skills/`, `agents/`, or `rules/`.
    3. Standby hook silence: `hooks/session-start.js` (`buildSessionContext(cwd, 'off', env)`) and `hooks/prompt.js` on an ordinary non-trigger prompt in standby mode emit `0` bytes of injected context.
    4. `package.json` `files` includes `engine/` and `scripts/install-tools.js`, `crew-persona.json` `"tooling"` paths are strictly relative repo-contained paths that exist on disk (no `..` or absolute paths) and pass `hooks/ensemble.js` `validatePersonaDescriptor(..., { strictManifest: true })`, and every file under `engine/` and `scripts/` contains zero hardcoded local home-directory paths and zero `shell: true` / `curl | sh` / `wget | sh` patterns.
    5. Any Chrome/CDP launcher reference in the repository includes `--use-mock-keychain` and `--password-store=basic`.
  - Check: `node --check test/context-budget.test.js` exits `0`.

- [ ] **4.4 — Run the complete CloutChaser verification matrix and read-only `crew-flashmob` checkers.**
  - Execute sequentially:
    1. `npm test` (runs the full `node --test` suite across all existing and new tests)
    2. `node scripts/install-tools.js --check --json`
    3. `node scripts/install-tools.js --dry-run --category all --json`
    4. `node engine/social-guard.js check --platform x --text "Built local zero-dep social guard engine with 8 KiB bounded JSON output." --json`
    5. `npm pack --dry-run` (confirm `engine/`, `scripts/install-tools.js`, `skills/`, `hooks/`, and `lib/` are packaged and `.local/` is excluded)
    6. If `../Crew/scripts/validate-manifests.js` exists, run `node ../Crew/scripts/validate-manifests.js` and verify zero errors for `CloutChaser`.
    7. Path & secret hygiene check: `node -e "const cp=require('child_process'); const pat=['/Use'+'rs/[A-Za-z0-9._-]+/','C:\\\\Use'+'rs\\\\[A-Za-z0-9._-]+\\\\'].join('|'); const r=cp.spawnSync('git',['grep','-n','-E',pat,'--',':!.maestro/playbooks'],{encoding:'utf8'}); if(r.status===0){console.error(r.stdout); process.exit(1);}"` exits `0` with zero matches.
  - Dispatch read-only `research` verifiers (`cloutchaser-reviewer` + `edgelord-redteam` checklist) to audit the final diff against all 3 Gates (Human-Voice, Platform-Native, Safe-to-Publish) and standby context-cost invariants; record verbatim command pass counts on `.crew/flashmob/cc-tooling-p4/board.md`.
  - Check: Every verification command exits `0` with zero test failures and zero manifest errors.

## Manual Follow-Up (not executed by Auto Run)

- Run `node scripts/install-tools.js --category all` (or `--tools jq,svgo,resvg,ffmpeg`) interactively on your workstation to install optional local media/card CLI verification tools.
- Run `crew datasets sync --all` when online to populate `$CREW_CONFIG_DIR/datasets/` for offline/enclave verification.
- Configure any desired read-only social API environment variables (`BLUESKY_HANDLE`/`BLUESKY_APP_PASSWORD`, `MASTODON_INSTANCE_URL`/`MASTODON_READ_TOKEN`, `REDDIT_CLIENT_ID`/`REDDIT_CLIENT_SECRET`, `YOUTUBE_API_KEY`, `X_BEARER_TOKEN`) in your local shell or secret manager — never commit secrets to the repository and never grant autonomous write/publish scopes.
- Review the completed changes, bump lockstep version manifests if cutting a release, commit with a bulleted change + verification body and single-line `Crew: CloutChaser <https://thecrewis.here/cloutchaser>` trailer, tag, push, and publish explicit written Markdown release notes (`gh release create vX.Y.Z --title "vX.Y.Z" --notes-file ...`).
