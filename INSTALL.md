# Installing CloutChaser

CloutChaser (`Viral Vic` — Victoria ↔ Victor) ships a zero-dependency, cross-platform installer (`scripts/install-all.js`) that discovers and syncs all **9 supported AI coding harnesses** plus the unified **Crew Presence Registry** (`$CREW_CONFIG_DIR`).

## Prerequisites

- **Node.js `>= 18`** (zero external runtime dependencies)
- At least one supported AI coding harness installed (`claude`, `codex`, `copilot`, `grok`, `agy`, `gemini`, `pi`/`omp`, `opencode`/`kilo`, or `cursor`)

## One-Command Multi-Harness Install

```bash
# Auto-discover and sync all detected harnesses + Crew Registry
node scripts/install-all.js

# Preview detected harnesses and planned actions without modifying any files
node scripts/install-all.js --dry-run

# Sync only specific harness(es)
node scripts/install-all.js --harness claude,cursor
```

## CLI Flags (`scripts/install-all.js`)

```text
--dry-run                             Preview detected harnesses and planned changes without writing files
--harness <id[,id...]>                Target specific harness(es) only (repeatable/CSV; alias: --harnesses)
                                      Allowed: claude, codex, copilot, grok, antigravity, gemini, pi, opencode, cursor
--pull                                Opt-in fast-forward update (git pull --ff-only origin main --tags)
                                      when on a clean main branch with an origin remote (default: OFF)
--no-pull                             Explicitly skip git pull before syncing harnesses
--mirror-skills                       Also mirror skills into ~/.<harness>/skills/ (default: OFF;
                                      standalone duplicate cloutchaser* skill folders in ~/.claude/skills/,
                                      ~/.codex/skills/, ~/.grok/skills/, and ~/.cursor/skills/ are pruned
                                      by default so skills are not duplicated alongside plugin installs)
--antigravity-mode=<skills|agents>    Configure Antigravity plugin mode (default: CREW_ANTIGRAVITY_MODE or skills)
--antigravity-skills                  Use Antigravity 1x skills mode (default; alias for --antigravity-mode=skills)
--antigravity-agents                  Use Antigravity 4x custom agents mode (reversible rollback; alias for --antigravity-mode=agents)
--sloptimize[=auto|enabled|disabled]  Configure SlopTimize (st) mode (default: CREW_SLOPTIMIZE_MODE or auto)
--no-sloptimize                       Disable SlopTimize (st) prefixing and prompt lazy-load
--graph-nav[=auto|enabled|disabled]   Configure RustyGraphify graph-nav mode (default: CREW_GRAPH_NAVIGATION_MODE or auto)
--no-graph-nav                        Disable graph-navigation lazy-load
--json                                Emit machine-readable JSON sync report
-h, --help                            Show usage help
```

> **Note on Skill Deduplication (`--mirror-skills`):** By default, skills are served from each harness's native plugin install, and legacy standalone duplicate `cloutchaser*` folders under `~/.claude/skills/`, `~/.codex/skills/`, `~/.grok/skills/`, and `~/.cursor/skills/` are pruned to prevent duplicate skill entries. Pass `--mirror-skills` only if you explicitly want mirrored standalone copies.

## Supported Harnesses & Install Paths (9 Harnesses + Crew Registry)

| ID | Harness | Install Destination(s) |
| :--- | :--- | :--- |
| `claude` | **Claude Code** | `$CLAUDE_CONFIG_DIR/plugins/marketplaces/cloutchaser/`, `$CLAUDE_CONFIG_DIR/plugins/cache/cloutchaser/cloutchaser/<ver>/`, `known_marketplaces.json`, `installed_plugins.json`, and `enabledPlugins` in `$CLAUDE_CONFIG_DIR/settings.json` (default `~/.claude`) |
| `codex` | **OpenAI Codex** | `$CODEX_HOME/plugins/cache/cloutchaser/cloutchaser/<ver>/` + `[marketplaces.cloutchaser]` & `[plugins."cloutchaser@cloutchaser"]` in `$CODEX_HOME/config.toml` (default `~/.codex`) |
| `copilot` | **GitHub Copilot CLI** | `~/.copilot/plugins/cloutchaser/` (+ repo `.github/copilot-instructions.md` and `.github/plugin/plugin.json`) |
| `grok` | **Grok CLI** | `~/.grok/installed-plugins/<cloutchaser-folder>/`, `~/.grok/installed-plugins/registry.json`, and `enabled` entry in `~/.grok/config.toml` |
| `antigravity` | **Antigravity CLI (`agy`)** | `~/.gemini/config/plugins/cloutchaser/` (skills-only in `1x` default mode; agents restored with `--antigravity-agents`) + fenced rule in `~/.gemini/GEMINI.md` |
| `gemini` | **Gemini CLI** | `~/.gemini/extensions/cloutchaser/` |
| `pi` | **Pi / Oh My Pi (`pi` / `omp`)** | `~/.pi/agent/extensions/cloutchaser/` |
| `opencode` | **OpenCode / Kilo Code (`opencode` / `kilo`)** | `$XDG_CONFIG_HOME/opencode/plugins/cloutchaser.mjs` (default `~/.config/opencode/plugins/cloutchaser.mjs`) |
| `cursor` | **Cursor** | `$CURSOR_CONFIG_DIR/plugins/cloutchaser/`, `$CURSOR_CONFIG_DIR/rules/cloutchaser.mdc`, `$CURSOR_CONFIG_DIR/agents/`, and merged entries in `$CURSOR_CONFIG_DIR/hooks.json` (default `~/.cursor`) |
| — | **Crew Presence Registry** | `$CREW_CONFIG_DIR/registry/personas/cloutchaser.json` (atomic write, `installerTargets` stripped) and `$CREW_CONFIG_DIR/registry/presence.jsonl` (LF-only `< 4096B` event log); standalone SlopTimize / Graph-Nav tooling policy is persisted to `$XDG_CONFIG_HOME/cloutchaser/config.json` (default `~/.config/cloutchaser/config.json`), while `$CREW_CONFIG_DIR/registry.json` is **read-only** (written by the full Crew CLI/app and read by CloutChaser to inherit `executiveModel` settings) |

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

## Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CREW_CONFIG_DIR` | `$XDG_CONFIG_HOME/crew` or `~/.config/crew` | Root directory for Crew Presence Registry (`registry/personas/cloutchaser.json`, `registry/presence.jsonl`), read-only Crew CLI/app `registry.json` (`executiveModel` inheritance only; never written by CloutChaser), and 3-tier memory (`memory/`) |
| `XDG_CONFIG_HOME` | `~/.config` | Base XDG config directory used for Crew Registry fallback, persisted standalone CloutChaser tooling policy (`$XDG_CONFIG_HOME/cloutchaser/config.json`, default `~/.config/cloutchaser/config.json`), and OpenCode (`$XDG_CONFIG_HOME/opencode/plugins/cloutchaser.mjs`) |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Override Claude Code configuration and plugin cache root |
| `CODEX_HOME` | `~/.codex` | Override OpenAI Codex configuration and plugin cache root |
| `CURSOR_CONFIG_DIR` | `~/.cursor` | Override Cursor configuration, plugin, rules, agents, and `hooks.json` root |
| `ST_DISABLED` | *(unset)* | Set to `1` to disable SlopTimize (`st`) command prefixing at runtime |
| `CREW_GIT_TRAILERS` | `1` *(enabled)* | Set to `0` to opt out of appending the single-line `Crew:` git commit trailer |
| `CREW_SLOPTIMIZE_MODE` | `auto` | Default SlopTimize mode (`auto`, `enabled`, `disabled`) when not overridden by CLI flag |
| `CREW_GRAPH_NAVIGATION_MODE` | `auto` | Default RustyGraphify graph-navigation mode (`auto`, `enabled`, `disabled`) when not overridden by CLI flag |
| `CREW_ANTIGRAVITY_MODE` | `skills` | Default Antigravity plugin mode (`skills` for 1x quota, `agents` for 4x custom agents) |
