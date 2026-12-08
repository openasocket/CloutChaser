# Installing CloutChaser

CloutChaser (`Viral Vic` — Victoria ↔ Victor) ships a zero-dependency, cross-platform installer ([`scripts/install-all.js`](scripts/install-all.js)) that discovers and syncs all **9 supported AI coding harnesses**, registers the Canon §4.5 **Crew Presence Registry** (`$CREW_CONFIG_DIR`), and persists standalone tooling policy (`$XDG_CONFIG_HOME/cloutchaser/config.json`).

## Prerequisites

- **Node.js `>= 18`** (zero external runtime dependencies)
- At least one supported AI coding harness installed (`claude`, `codex`, `copilot`, `grok`, `agy`, `gemini`, `pi`/`omp`, `opencode`/`kilo`, or `cursor`/`cursor-agent`)

## One-Command Multi-Harness Install

The installer can be run directly via Node, via npm scripts (`package.json`), or via the `cloutchaser-sync` bin:

```bash
# Auto-discover and sync all detected harnesses + Crew Presence Registry
node scripts/install-all.js
# Equivalents:
npm run sync
npm run install:all
npx cloutchaser-sync

# Preview detected harnesses and planned actions without modifying any files
node scripts/install-all.js --dry-run

# Sync only specific harness(es) (lowercase CSV or repeatable)
node scripts/install-all.js --harness claude,cursor
```

## CLI Flags (`scripts/install-all.js`)

```text
--dry-run                             Preview detected harnesses and planned changes without writing files
--harness <id[,id...]>                Target specific harness(es) only (repeatable/CSV; alias: --harnesses;
--harness=<id[,id...]>                also accepts --harnesses=<id[,id...]>). Lowercase IDs only (uppercase rejected):
                                      claude, codex, copilot, grok, antigravity, gemini, pi, opencode, cursor
--pull                                Opt-in fast-forward update (git pull --ff-only origin main --tags)
                                      when on a clean main branch with an origin remote (default: OFF)
--no-pull                             Explicitly skip git pull before syncing harnesses (default)
--mirror-skills                       Also mirror standalone skills/* dirs into ~/.<harness>/skills/ (default: OFF;
                                      duplicate standalone cloutchaser* folders in ~/.claude/skills/, ~/.codex/skills/,
                                      ~/.grok/skills/, and ~/.cursor/skills/ are pruned by default)
--antigravity-mode=<skills|agents>    Configure Antigravity plugin mode (REQUIRES '='; space-separated throws).
                                      Default: CREW_ANTIGRAVITY_MODE or skills (1x).
                                      Skills aliases: skills, skill, 1x, off, disabled, false, 0
                                      Agents aliases: agents, agent, custom, 4x, on, enabled, true, 1
--antigravity-skills                  Shorthand for --antigravity-mode=skills (1x skills-only default)
--antigravity-agents                  Shorthand for --antigravity-mode=agents (reversible 4x custom agents mode)
--sloptimize[=auto|enabled|disabled]  Configure SlopTimize (st) mode (bare --sloptimize sets enabled;
                                      default: CREW_SLOPTIMIZE_MODE or auto)
--no-sloptimize                       Disable SlopTimize (st) prefixing and prompt lazy-load
--graph-nav[=auto|enabled|disabled]   Configure CrewGraph (crew-graph) graph-nav mode (bare --graph-nav sets enabled;
                                      default: CREW_GRAPH_NAVIGATION_MODE or auto)
--no-graph-nav                        Disable graph-navigation lazy-load
--json                                Emit machine-readable JSON sync report
-h, --help                            Show usage help
```

> **Flag Parsing Notes:**
> - `--antigravity-mode=<val>` **requires `=`**; passing `--antigravity-mode skills` (space-separated) throws `Invalid --antigravity-mode: expected skills or agents`. Use `--antigravity-mode=skills`, `--antigravity-mode=agents`, `--antigravity-skills`, or `--antigravity-agents`.
> - `--harness` / `--harnesses` validates strictly against lowercase IDs (`claude`, `codex`, `copilot`, `grok`, `antigravity`, `gemini`, `pi`, `opencode`, `cursor`) and rejects uppercase or unknown values fail-closed.
> - **Skill Deduplication (`--mirror-skills`):** By default, skills are served from each harness's native plugin install, and standalone duplicate `cloutchaser*` folders under `~/.claude/skills/`, `~/.codex/skills/`, `~/.grok/skills/`, and `~/.cursor/skills/` are pruned while preserving unrelated user skills. Pass `--mirror-skills` only when you explicitly need standalone copies.

## Supported Harnesses, Detection & Sync Behavior (9 Harnesses + Crew Registry)

| ID | Harness | Detection Criteria | Destinations, Pruning & Migration Behavior |
| :--- | :--- | :--- | :--- |
| `claude` | **Claude Code** | Binary `claude` on `PATH` **or** dir `$CLAUDE_CONFIG_DIR` (`~/.claude`) | Syncs marketplace (`plugins/marketplaces/cloutchaser/`) & versioned cache (`plugins/cache/cloutchaser/cloutchaser/<ver>/`), updates `known_marketplaces.json`, `installed_plugins.json`, and writes `enabledPlugins["cloutchaser@cloutchaser"] = true` + `extraKnownMarketplaces.cloutchaser` in `settings.json`. Prunes superseded cache versions in `$CLAUDE_CONFIG_DIR/plugins/cache/cloutchaser/cloutchaser/` and duplicate standalone skills unless `--mirror-skills`. |
| `codex` | **OpenAI Codex** | Binary `codex` on `PATH` **or** dir `$CODEX_HOME` (`~/.codex`) | Syncs cache (`plugins/cache/cloutchaser/cloutchaser/<ver>/`) and merges `[marketplaces.cloutchaser]` & `[plugins."cloutchaser@cloutchaser"]` into `$CODEX_HOME/config.toml` via strict state-machine TOML parser. Prunes superseded cache versions + `plugin-install-*` temp dirs, migrates legacy `features.multi_agent` via `codex app-server` ([`scripts/codex-config.js`](scripts/codex-config.js)), and prunes duplicate standalone skills unless `--mirror-skills`. |
| `copilot` | **GitHub Copilot CLI** | Binary `copilot` on `PATH` **or** dir `~/.copilot` (or `~/.copilot/plugins`) | Always uses `~/.copilot` (**does not** read `COPILOT_HOME`). Syncs `~/.copilot/plugins/cloutchaser/` (plus repo `.github/copilot-instructions.md` and `.github/plugin/plugin.json`). |
| `grok` | **Grok CLI** | Binary `grok` on `PATH` **or** dir `~/.grok` | Syncs plugin into `~/.grok/installed-plugins/<folder>/` (fallback folder `cloutchaser-local`), updates `installed-plugins/registry.json` and `[plugins].enabled` in `~/.grok/config.toml`. Prunes stale duplicate `cloutchaser-*` folders & stale registry keys, and prunes duplicate standalone skills unless `--mirror-skills`. |
| `antigravity` | **Google Antigravity (`agy`)** | Binary `agy` on `PATH` **or** dir `~/.gemini/config/plugins` | Syncs `~/.gemini/config/plugins/cloutchaser/`. Defaults to **`1x` skills-only mode** ([`scripts/antigravity-mode.js`](scripts/antigravity-mode.js)): swaps `agents/` ↔ `agents.disabled/`, tracks manifest state in `agents.disabled/.manifest-agents.json`, strips/restores `"agents"` in `plugin.json` & `.cursor-plugin/plugin.json` (leaving CloutChaser's `.claude-plugin/plugin.json` untouched), and writes/removes a fenced `<!-- crew-antigravity-1x:start -->` … `<!-- crew-antigravity-1x:end -->` block in `~/.gemini/GEMINI.md`. |
| `gemini` | **Gemini CLI** | Binary `gemini` on `PATH` **or** dir `~/.gemini/extensions` | Syncs `~/.gemini/extensions/cloutchaser/` (uses `gemini-extension.json` with `contextFileName: "AGENTS.md"`). |
| `pi` | **Pi / Oh My Pi (`pi` / `omp`)** | Binary `pi` or `omp` on `PATH` **or** dir `~/.pi/agent/extensions` | Runs `pi install <repo>` (or `omp install <repo>` when `pi` is absent and `omp` is on `PATH`) and syncs `~/.pi/agent/extensions/cloutchaser/`. |
| `opencode` | **OpenCode / Kilo Code (`opencode` / `kilo`)** | Binary `opencode` or `kilo` on `PATH` **or** dir `$XDG_CONFIG_HOME/opencode` (`~/.config/opencode`) | Atomically copies `.opencode/plugins/cloutchaser.mjs` to `$XDG_CONFIG_HOME/opencode/plugins/cloutchaser.mjs`. |
| `cursor` | **Cursor** | Binary `cursor` or `cursor-agent` on `PATH` **or** dir `$CURSOR_CONFIG_DIR` (`~/.cursor`) | Installs plugin (`plugins/cloutchaser/`), agents (`agents/*.md`), and rules (`rules/cloutchaser.mdc` with `alwaysApply: false`), idempotently merges `hooks.json` preserving sibling hooks ([`scripts/cursor-sync.js`](scripts/cursor-sync.js)), and prunes duplicate standalone skills unless `--mirror-skills`. |
| — | **Crew Presence Registry & Tooling Policy** | Always runs (skipped on `--dry-run`) | Atomically writes `$CREW_CONFIG_DIR/registry/personas/cloutchaser.json` (with repo-local `installerTargets` and `tooling` stripped for Rust `deny_unknown_fields` compatibility) and appends an LF-only `< 4096B` event to `$CREW_CONFIG_DIR/registry/presence.jsonl`. Persists standalone SlopTimize/Graph-Nav policy to `$XDG_CONFIG_HOME/cloutchaser/config.json`. `$CREW_CONFIG_DIR/registry.json` is strictly **read-only** (for `executiveModel` inheritance only). |

### Atomic Symlink-Safe Writes (`lib/fs-safe.js`)

The installer and hooks create **zero symlinks** and never invoke a shell (`shell: false` unconditionally, RT-GATE-10):

- `writeAtomicNoFollow` writes to an exclusive sibling `.tmp` file (`O_CREAT | O_EXCL | O_NOFOLLOW`), calls `fsyncSync`, atomically renames into place, and cleans up `.tmp` on any failure.
- `copyTreeSafe` stages into a temporary directory with `dereference: false` and refuses to read or overwrite any leaf, ancestor, or nested symlink (fail-closed).
- `--dry-run` performs zero writes across harnesses, `GEMINI.md`, `$CREW_CONFIG_DIR/registry/`, and `$XDG_CONFIG_HOME/cloutchaser/config.json`.

## Direct Per-Harness Install Commands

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

# Pi / Oh My Pi
pi install /path/to/CloutChaser
# or via the installer:
node scripts/install-all.js --harness pi

# OpenCode / Kilo Code
node scripts/install-all.js --harness opencode

# Cursor
node scripts/install-all.js --harness cursor
```

## Optional Local Tooling, Offline Datasets & Read-Only Connectors

CloutChaser's core runtime requires only **Node.js `>= 18`** with zero npm dependencies. For local deterministic verification, card rasterization, media probing, offline datasets, and read-only social pulse ingestion, CloutChaser exposes four opt-in surfaces declared in [`crew-persona.json`](crew-persona.json) `"tooling"` (`engine`, `toolInstaller`, `datasets`, `connectors`, `foundryBuiltins`):

### 1. Optional CLI Tools Installer ([`scripts/install-tools.js`](scripts/install-tools.js))

Strictly user-invoked (never auto-run by hooks or engine calls). Uses `shell: false`, strict argv arrays, scrubbed child environments, and `<= 8 KiB` bounded `--json` output across macOS (`brew`/`npm`/`cargo`), Linux (`brew`/`npm`/`cargo`/`apt`/`dnf`/`pacman`), and Windows (`winget`/`scoop`/`choco`/`npm`/`cargo`):

```bash
# Inspect installed vs. missing tools without installing (alias: npm run check:tools -- --json)
node scripts/install-tools.js --check --json

# Preview exact package-manager plan without executing commands
node scripts/install-tools.js --dry-run --category all --json

# Install selected categories or tool IDs (alias: npm run install:tools -- ...)
node scripts/install-tools.js --category svg,media --no-sudo
node scripts/install-tools.js --tools jq,svgo,resvg,ffmpeg
```

| Flag | Purpose |
| :--- | :--- |
| `--check`, `--list` | Report installed vs. missing status without installing anything. |
| `--dry-run` | Preview exact install plan without executing package managers. |
| `--category <list>` | Filter by category CSV: `json` (`jq`), `svg` (`svgo`, `resvg`), `media` (`ffmpeg`/`ffprobe`, optional Node `sharp`), or `all`. |
| `--tools <id[,id...]>` | Target specific tool IDs (`jq`, `svgo`, `resvg`, `ffmpeg`, `sharp`). `--check`/`--dry-run` probes `sharp` read-only; install mode runs `npm install --no-save sharp` (never mutating `package.json`). |
| `--platform <darwin\|linux\|win32>` | Override target OS for `--check` / `--dry-run` inspection. |
| `--no-sudo` | Exclude Linux root package managers (`apt`, `dnf`, `pacman`). |
| `--fail-fast` | Stop on first install failure (default continues remaining tools). |
| `--json` | Emit compact bounded JSON summary (`<= 8 KiB`). |

### 2. Local Social Guard CLI ([`engine/social-guard.js`](engine/social-guard.js))

On-demand deterministic validator (alias: `npm run social:guard -- …`) covering `lint`, `split`, `card`, `og`, `cadence`, `triage`, `crisis-score`, `inbox-draft`, and `check`:

```bash
# Combined Human-Voice, Platform-Native & Safe-to-Publish check (<= 8 KiB compact JSON)
node engine/social-guard.js check --platform x --text "Built local zero-dep social guard with 8 KiB JSON cap." --json

# Dual-theme Daylight Studio (#FAF8F5) + Native Dark Feed (#0B0E1A) card contrast & alt-text audit
node engine/social-guard.js card --platform x --media <path/to/card.svg> --alt "Architecture diff card" --json

# Write full untruncated report atomically to gitignored .local/ while keeping stdout <= 8 KiB
node engine/social-guard.js check --platform linkedin --file .local/draft.txt --out .local/report.json --json
```

- **Crew Foundry + Local Fallbacks:** Calls `crew-foundry` builtins `copy_readability_slop_lint` and `apca_wcag_contrast` (`shell: false`, scrubbed env) when `crew` is present, falling back to deterministic pure-JS implementations in [`engine/social-guard-core.js`](engine/social-guard-core.js) when `crew` is absent or `--offline` / `--enclave` is set.
- **Anti-Rut & OpenGraph Auditing:** `cadence` detects opener ruts and cross-platform copy-paste overlap (`--compare-json`); `og` audits HTML OpenGraph/card meta tags (`--html <path>`).
- **Safe Output Containment:** `--out <path>` writes atomically via `lib/fs-safe.js` `writeAtomicNoFollow` inside the workspace (recommended: gitignored `.local/`) and refuses `..` traversal, symlinks, `.git/`, `.ai-audit/`, `.crew.json`, `.cloutchaser.json`, `.rainmaker-inbox.jsonl`, and sibling Crew stores.

### 3. External Specs & SHA-256-Verified Offline Datasets ([`engine/spec-loader.js`](engine/spec-loader.js))

- Bundled specs and adversarial fixtures live in [`engine/specs/platforms.json`](engine/specs/platforms.json) and [`engine/specs/injection-fixtures.json`](engine/specs/injection-fixtures.json) (never inlined inside `skills/`, `agents/`, `rules/`, or `AGENTS.md`).
- When online with the Crew CLI installed, run `crew datasets sync --all` to populate `$CREW_CONFIG_DIR/datasets/` (or `$CREW_CONFIG_DIR/enclaves/<enclaveId>/datasets/` for regulated enclaves). At runtime `engine/spec-loader.js` stays strictly offline, verifies SHA-256 digests in constant time (`crypto.timingSafeEqual`) before parsing, enforces `--enclave` compartment isolation, rejects symlinks/path traversal fail-closed, and falls back to bundled `engine/specs/*.json` when external datasets are absent.

### 4. Read-Only Pulse & Draft-Only Social Connectors ([`engine/connectors/social-connectors.json`](engine/connectors/social-connectors.json))

- Declarative templates for `bluesky-atproto`, `mastodon`, `hn-algolia`, `reddit`, `youtube-data`, and `x-api`, validated and fenced by [`engine/connectors/adapter.js`](engine/connectors/adapter.js).
- Strictly read-only (`mode: "read-only-pulse"`, `publishMode: "draft-only-human-gate"`, `trustStep: 1`, `confirmGate: "PublishPublic"`, `enclaveAllowed: false`): autonomous publishing and all mutating verbs/tools are rejected fail-closed.
- Auth uses `INV-16` environment-variable references only (never hardcoded tokens); all inbound payloads are fenced inside `<untrusted_external_human_data source="..." untrusted_data="true">` (`<= 16 KiB` raw fenced / `<= 8 KiB` compact digest), and headless browser preview args require `--use-mock-keychain` and `--password-store=basic`.

### 5. Standby Context-Cost Guarantees

- **Zero-Byte Standby Hooks:** `hooks/session-start.js` (`off` posture), `hooks/prompt.js` (ordinary non-trigger prompts), `hooks/subagent-start.js` (generic subagents), and `hooks/guard.js` emit `0` bytes while in standalone standby.
- **Minimal Skill Footprint:** Every `skills/*/SKILL.md` keeps a single-line `description <= 140` UTF-8 bytes, `disable-model-invocation: true`, a sibling `agents/openai.yaml` (`policy.allow_implicit_invocation: false`), and `<= 24 KiB` file size, referencing `engine/social-guard.js` and `engine/connectors/adapter.js` through compact 2-line on-demand pointers with zero inline JSON/CSV datasets.

## Environment Variables

### Installer & Config Path Overrides

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CREW_CONFIG_DIR` | `$XDG_CONFIG_HOME/crew` or `~/.config/crew` | Root directory for Crew Presence Registry (`registry/personas/cloutchaser.json`, `registry/presence.jsonl`), read-only Crew CLI/app `registry.json` (`executiveModel` inheritance only), session state fallback, and 3-tier memory (`memory/`, `enclaves/`). |
| `XDG_CONFIG_HOME` | `~/.config` | Base XDG config directory for Crew Registry fallback, persisted CloutChaser config (`$XDG_CONFIG_HOME/cloutchaser/config.json`), local unshared ledger (`$XDG_CONFIG_HOME/cloutchaser/projects/`), and OpenCode (`$XDG_CONFIG_HOME/opencode/plugins/cloutchaser.mjs`). |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Override Claude Code configuration, plugin marketplace/cache, and `settings.json` root. |
| `CODEX_HOME` | `~/.codex` | Override OpenAI Codex configuration, plugin cache, and `config.toml` root. |
| `CURSOR_CONFIG_DIR` | `~/.cursor` | Override Cursor configuration, plugin, rules, agents, and `hooks.json` root. |
| `CREW_ANTIGRAVITY_MODE` | `skills` | Default Antigravity plugin mode (`skills` for `1x` quota, `agents` for `4x` custom agents) when not overridden by CLI flag. |

### Runtime, Activation & Safety Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CREW_ACTIVE_PERSONA` | *(unset)* | Crew orchestrator target persona ID; when set to `cloutchaser`, activates CloutChaser in `orchestrated` mode (all other personas stay standby). |
| `CREW_SOLO_PERSONA` | *(unset)* | Forces singleton persona mode when set to `cloutchaser` (skips ensemble peer scanning and emits full solo rules/footer). |
| `CREW_ENABLED` | *(unset)* | Set to `1`/`true` to start sessions in whole-Crew lazy relevance-gated mode immediately. |
| `CREW_EAGER_LOAD` | *(unset)* | Set to `1`/`true` for legacy upfront eager activation on `SessionStart`. |
| `CREW_HARNESS` | *(auto-detected)* | Explicit override for Layer 2 (`<1 ms`) runtime harness scoping (`claude`, `codex`, `copilot`, `grok`, `antigravity`, `gemini`, `pi`, `opencode`, `cursor`, `crew`). |
| `CREW_SESSION_STATE_DIR` | `$CREW_CONFIG_DIR/session-state` or tmpdir | Directory for shared `/crew on|off` and per-persona activation state files. |
| `CREW_SLOPTIMIZE_MODE` | `auto` | SlopTimize (`st`) policy (`auto`, `enabled`, `disabled`); overrides persisted config and Crew registry. |
| `CREW_SLOPTIMIZE_ENABLED` | *(unset)* | Crew runtime boolean (`1` = `enabled`, `0` = `disabled`) when `CREW_SLOPTIMIZE_MODE` is unset. |
| `CREW_SLOPTIMIZE_PROMPT` | *(unset)* | Verified regular-file path to `sloptimize.md` for environment-validated lazy-loading when `st` is active. |
| `CREW_GRAPH_NAVIGATION_MODE` | `auto` | CrewGraph (`crew-graph`) graph-navigation policy (`auto`, `enabled`, `disabled`); overrides persisted config and Crew registry. Reads `.crew/graph.json` (with read-only legacy fallback to `.propellerhead-graph/graph.json` and `rustygraphify-out/graph.json`) and yields writes to `crew-flashmob` when `$CREW_CONFIG_DIR/graph-owner.json` claims ownership. |
| `CREW_GRAPH_NAVIGATION_ENABLED` | *(unset)* | Crew runtime boolean (`1` = `enabled`, `0` = `disabled`) when `CREW_GRAPH_NAVIGATION_MODE` is unset. |
| `CREW_GRAPH_NAVIGATION_PROMPT` | *(unset)* | Verified regular-file path to `graph-navigation.md` for environment-validated lazy-loading when a repo graph is active. |
| `ST_DISABLED` | *(unset)* | Set to `1`/`true` as a hard opt-out disabling SlopTimize (`st`) command prefixing and prompt lazy-load. |
| `CREW_GIT_TRAILERS` | `1` *(enabled)* | Set to `0` to opt out of appending the single-line `Crew:` git commit trailer. |
| `CLOUTCHASER_LEVEL` | *(standby; `full` when active)* | Explicit scrutiny level override (`lite`, `full`, `paranoid`, `ultra`, or `off`). Non-`off` values also auto-activate CloutChaser. |
| `CLOUTCHASER_PERSONA` | `victoria` | Default alter ego (`victoria` or `victor`) when not set in `.cloutchaser.json`. |
| `CLOUTCHASER_AUTO_ACTIVATE` | *(unset)* | Set to `1`/`true` to opt out of standalone silent standby and activate CloutChaser automatically on session start. |
| `CLOUTCHASER_GUARD` | `1` *(enabled when active)* | Set to `0` to disable `hooks/guard.js` (`PreToolUse`) checks completely. |
| `CLOUTCHASER_SUBAGENTS` | `1` *(enabled when active)* | Set to `0` to disable `hooks/subagent-start.js` context injection into child subagents. |
| `CLOUTCHASER_CONFIRM_PUBLISH` | `0` *(unconfirmed)* | Set to `1` only after explicit human `PublishPublic` / `ExternalMessage` confirmation to permit live social API publishes or `status: "published"` transitions (still hard-blocked if Crisis Circuit Breaker is tripped). |
| `CLOUTCHASER_CRISIS_TRIPPED` | `0` | Set to `1` to force Crisis Circuit Breaker tripped state in `hooks/guard.js` regardless of `.cloutchaser.json` (`SafeGateNonOverridable`). |
| `CLOUTCHASER_UNTRUSTED_TAINT` | `0` | Set to `1` when handling untrusted external-human/event/cross-effort payloads so `hooks/guard.js` hard-blocks any write to `preferences.jsonl` or `learned-skills/`. |
| `CLOUTCHASER_ROLE` | *(unset)* | Set to `worker` for delegated worker subagents to block direct writes to `.cloutchaser.json` (single-owner store rule; route proposals to `.rainmaker-inbox.jsonl`). |
| `CLOUTCHASER_STATE_DIR` | `<tmpdir>/cloutchaser-<uid>` | Directory for per-session hashed level state, hydration markers, and `guard-stats.json`. |
| `CLOUTCHASER_MEMORY_TOKENS` | `2000` *(ceiling `2500`)* | Override `SessionStart` deviation-driven memory slice token budget (clamped to `100..2500`). |
| `CLOUTCHASER_CONTEXT_CHARS` | `2400` *(ceiling `3200`)* | Override `.cloutchaser.json` store digest character cap (clamped to `256..3200`, enforcing `<= 800` tokens). |

### Optional Read-Only Social Connector Variables (`INV-16`)

Configure only the read-only credentials you intend to use in your local shell or secret manager (never commit secrets or grant write/publish scopes; ignored/refused under `--enclave`):

| Variable | Connector | Scope Posture |
| :--- | :--- | :--- |
| `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD` | `bluesky-atproto` | Optional; unauthenticated public reads supported (`app.bsky.*.readonly`). |
| `MASTODON_INSTANCE_URL`, `MASTODON_READ_TOKEN` | `mastodon` | Read-only (`read:statuses`, `read:notifications`, `read:search`). |
| `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_USER_AGENT` | `reddit` | OAuth2 read-only (`read` scope only). |
| `YOUTUBE_API_KEY` | `youtube-data` | Read-only metadata & comment lookup (`youtube.readonly`). |
| `X_BEARER_TOKEN` | `x-api` | Read-only search, mentions & thread lookup (`tweet.read`, `users.read`). |
