# Profile-Switcher Apps

[Previous: safety shims](safety-shims.md) ·
[Index: architecture](README.md) ·
[Next: guide index](../guide/README.md)

MZSH ships standalone profile-switcher CLIs (`agyp`, `claudep`, and `railwayp`) alongside interactive Zsh wrappers so a developer can hold multiple accounts for external CLI tools, switch accounts per terminal without affecting other shells, or switch the machine-wide global default. Portable tool code and Zsh integration live in Git inside MZSH, while private credentials stay in owner-only per-machine vaults outside the repository.

For the exact comparison matrix of all registered switchers, shared JSON envelope fields, exit codes, and the complete `railwayp` CLI and TUI specification, see [Profile Switchers](../reference/profile-switchers.md). For step-by-step instructions to add a new switcher app, see [Register a profile-switcher app](../guide/register-a-profile-switcher-app.md). For the architectural rationale behind standalone compiled binaries and shared primitives, see [ADR-002](../decisions/002-profile-switcher-architecture.md).

## Three-Layer Runtime Design

A child process cannot modify its parent shell's environment variables, while non-interactive child processes (`sh -c`, `zsh -c`, direct `exec`/`spawn`, MCP servers, `railway run`, and subshells inside an active `agy` or `claude` session) do not load interactive Zsh functions. Each profile switcher therefore combines an interactive Zsh wrapper, a POSIX PATH profile-router shim, and a standalone compiled Bun CLI:

```text
+---------------------------------------------------------------------------+
| Shell and Child-Process Invocation Layer                                  |
|                                                                           |
|   User invokes: <app> [args]          Any process invokes: <tool> [args]  |
|        |                                         |                        |
|        v                                         v                        |
|   <app>() interactive Zsh fn          Interactive <tool>() fn (stty for   |
|   - Resolves binary (_<app>_binary)   agy/claude), delegating when shim   |
|   - Captures stdout; TUI uses         is on PATH ->                       |
|     /dev/tty                          portable/zsh/shims/<tool>           |
|   - Evaluates ONLY allowlisted        (symlink -> profile-shim-runner)    |
|     export/unset lines                - Strips shim dir from PATH         |
|   - Prints all other lines verbatim   - Honors one-shot *_SHIM_BYPASS=1   |
|        |                              - Fails closed if *_HOME missing    |
|        |                              - Restores real_home when unbound   |
|        |                              - Unlocks shadow keychain / injects |
|        |                                safe --workspace / unsets Claude  |
|        |                                overrides on shadow HOME          |
+--------|-----------------------------------------|------------------------+
         |                                         |
         v                                         v
+--------------------------------------+  +---------------------------------+
| Standalone Compiled Bun CLI          |  | External CLI Binary             |
| (bin/<app>.ts -> dist/<app>)         |  | (agy / claude / railway)        |
|                                      |  |                                 |
| - Domain: paths, vault, matcher      |  | Reads auth and config from:     |
| - Infrastructure: storage, backups,  |  | - Shadow HOME when bound in     |
|   provisioning, recovery, TUI        |  |   this shell                    |
| - CLI: parser, handlers, JSON/text   |  | - Global target in real HOME    |
+------------------+-------------------+  +----------------+----------------+
                   |                                       |
                   v                                       v
+---------------------------------------------------------------------------+
| Local Machine State (owner-only, outside Git)                             |
|                                                                           |
|   Vault root: ~/.<app>/                                                   |
|     registry.json or vault.json     (mode 0600, atomic rename)            |
|     accounts/<id>/home/             (per-account shadow HOME, mode 0700)  |
|     backups/ or backup.keychain-db  (recovery copies, mode 0600)          |
|     staging/                        (ephemeral login staging, mode 0700)  |
|                                                                           |
|   Global target in real HOME:                                             |
|     agyp/claudep: login keychain (+ ~/.claude.json for claudep)           |
|     railwayp:     ~/.railway -> ~/.railwayp/accounts/<slug>/home/.railway |
+---------------------------------------------------------------------------+
```

## Directory Layout

Every profile switcher follows the same layered layout across `bin/`, `src/`, `portable/zsh/`, and `tests/`. Shared logic lives under `profile-switcher/` subfolders so new apps reuse the core contracts without duplicating boilerplate:

```text
bin/
  agyp.ts                            Bun entrypoint with terminal cleanup traps
  claudep.ts                         Bun entrypoint with terminal cleanup traps
  railwayp.ts                        Bun entrypoint with terminal cleanup traps

src/
  domain/
    profile-switcher/                Shared pure domain primitives (3 files)
      real-home.ts                   Cross-app real-home and vault exclusion registry
      query-matcher.ts               Tiered exact -> prefix -> substring query matcher
      owner-json-store.ts            0700 dirs, atomic 0600 JSON writes, safe corrupt quarantine
    agyp/                            Antigravity domain layer
    claudep/                         Claude domain layer
    railwayp/                        Railway domain layer (types, paths, matcher, config, vault, export)
  infrastructure/
    profile-switcher/                Shared terminal and stdio primitives (2 files)
      tty-menu.ts                    Alt-screen, raw-mode, signal-trapped /dev/tty menu loop
      terminal-stdio.ts              Controlling /dev/tty stdio handle for spawned login CLIs
    agyp/                            Antigravity keychain, shadow-home, quota, recovery, TUI
    claudep/                         Claude keychain, shadow-home, quota, recovery, TUI
    railwayp/                        Railway config-store, backups, CLI adapter, provisioning,
                                     workspaces, recovery, service, TUI renderer and controller
  cli/
    profile-switcher/                Shared CLI grammar, help, and output envelope (4 files)
      cli-spec.ts                    Command, argument, and option metadata contracts
      argument-parser.ts             Strict flag and positional parser
      help-renderer.ts               Consistent overview and per-command help formatter
      outcome-envelope.ts            PROFILE_EXIT_CODES, JSON envelope, stdout/stderr emitter
    agyp/                            Antigravity CLI adapters
    claudep/                         Claude CLI adapters
    railwayp/                        Railway CLI commands, help, output, interactive, handlers, CLI

portable/zsh/
  modules/
    agyp.zsh                         Interactive agyp() and agy() wrappers
    claudep.zsh                      Interactive claudep() and claude() wrappers
    railwayp.zsh                     Interactive railwayp() and railway() wrappers
  shims/
    profile-shim-runner              POSIX profile-router shim for all shells/children
    agy -> profile-shim-runner       Non-interactive and delegated agy router
    claude -> profile-shim-runner    Non-interactive and delegated claude router
    railway -> profile-shim-runner   Non-interactive and delegated railway router

tests/
  fixtures/
    fake-security.sh                 Isolated fake macOS security binary
    fake-sign-in.sh                  Isolated fake Antigravity sign-in fixture
    fake-claude-sign-in.sh           Isolated fake Claude sign-in fixture
    fake-railway.sh                  Isolated fake Railway CLI v5.71.0 fixture
  unit/
    profile-switcher/                Unit tests for shared primitives
    agyp/                            Unit tests for agyp
    claudep/                         Unit tests for claudep
    railwayp/                        Unit tests for railwayp
  integration/
    agyp-integration.test.ts         End-to-end agyp integration tests
    claudep-integration.test.ts      End-to-end claudep integration tests
    portable-zsh-boundaries.test.ts  Zsh loader order, whitelist eval, and routing tests
    profile-combinations/            Multi-app combination, shim, and safety tests
    railwayp/                        End-to-end railwayp integration tests
```

## Shared `profile-switcher` Primitives

New profile switchers build directly on nine shared modules across the three architecture layers:

- `src/domain/profile-switcher/real-home.ts`: Holds the central `PROFILE_VAULT_DIRS` and `PROFILE_REAL_HOME_ENV_VARS` lists, computes `buildExcludedHomeEntries()`, and implements `resolveRealHome()`.
- `src/domain/profile-switcher/query-matcher.ts`: Implements `matchByQuery<T>()` with deterministic `exact`, `prefix`, and `substring` tiers, returning structured `empty`, `ambiguous`, or `not_found` failures.
- `src/domain/profile-switcher/owner-json-store.ts`: Provides `ensureOwnerDir()` (`0700`), `writeOwnerJsonAtomic()` (unique temp file, `0600` chmod, atomic rename), and `readOwnerJsonSafe()` (quarantines unreadable JSON to `<file>.corrupt-<timestamp>` with `0600` permissions rather than silently discarding evidence).
- `src/infrastructure/profile-switcher/tty-menu.ts`: Provides `isTtyAvailable()`, `openControllingTty()`, `decodeTtyKey()`, `decodeTtyKeys()`, and `runTtyMenu<TResult>()`. It manages alternate-screen entry, raw mode, resize redraws, signal traps via `src/infrastructure/terminal-cleanup.ts`, and guaranteed terminal restoration.
- `src/infrastructure/profile-switcher/terminal-stdio.ts`: Provides `openInteractiveTerminal()` so interactive child CLIs such as `railway login` connect to `/dev/tty` even while the parent Zsh wrapper captures stdout with `$(...)`.
- `src/cli/profile-switcher/cli-spec.ts`: Declares `ProfileOptionSpec`, `ProfileArgumentSpec`, `ProfileCommandSpec`, shared `PROFILE_JSON_OPTION` and `PROFILE_HELP_OPTION`, and command lookup helpers.
- `src/cli/profile-switcher/argument-parser.ts`: Provides `parseProfileArguments()`, `readStringFlag()`, and `readNumericFlag()`. Unknown flags, misplaced values, and unexpected positional arguments fail cleanly with usage errors.
- `src/cli/profile-switcher/help-renderer.ts`: Renders aligned command and overview help text from the command specs.
- `src/cli/profile-switcher/outcome-envelope.ts`: Defines `PROFILE_EXIT_CODES` (`0`, `1`, `2`, `3`), `CommandOutcome`, `renderJsonEnvelope()`, and `emitCommandOutcome()`.

## Cross-App Real-Home Resolution, Mutual Vault Exclusion, and Multi-App Combinations

A user may activate `agyp`, `claudep`, and `railwayp` simultaneously in one terminal (`agyp accA`, `claudep accB`, and `railwayp accC -w wsC`), or invoke one wrapped CLI from inside another (`agy` spawning `railway` or `claude`, `claude` spawning `agy` or `railway`, or `railway run` / `railway shell` spawning `claude` or `agy`). The shell's own `$HOME` always stays at the user's real home, and each app owns a persistent per-account shadow home rather than a combined per-shell home.

### Why Per-App Shadow Homes Plus PATH Shims Are Required

macOS allows only a single `default-keychain` per `$HOME` in `com.apple.security.plist`. Both `agy` and `claude` write refreshed OAuth tokens to the default keychain; sharing one composed home across keychain-backed apps causes token refreshes for one app to write into the other app's keychain, losing rotated refresh tokens and contaminating other shells. In addition, Claude Code rewrites `~/.claude.json` via temporary file plus atomic `rename`, which detaches file symlinks, and composed homes cannot inject `railway --workspace <id>` or unset `CLAUDE_CONFIG_DIR`/`CLAUDE_CODE_OAUTH_TOKEN` selectively.

Instead, MZSH keeps one isolated shadow home per account per app and places `portable/zsh/shims/profile-shim-runner` (with `agy`, `claude`, and `railway` symlinks) in `~/.config/mzsh/shims`, which already leads `$PATH` in login shells, interactive shells, and all inherited child processes:

1. **Symmetric real-home exports and resolution**: All three switchers export their real-home variable (`AGYP_REAL_HOME`, `CLAUDEP_REAL_HOME`, `RAILWAYP_REAL_HOME`) on shell activation and unset it when clearing or removing an active account. `src/domain/profile-switcher/real-home.ts`, `portable/zsh/shims/profile-shim-runner`, `portable/zsh/shims/check-prohibited`, and the Zsh helper `_mzsh_profile_real_home` all resolve the real home identically: check `AGYP_REAL_HOME`, `CLAUDEP_REAL_HOME`, and `RAILWAYP_REAL_HOME` in order, then strip the earliest `/.agyp/`, `/.claudep/`, or `/.railwayp/` segment (or trailing vault suffix) from `$HOME`.
2. **Mutual vault exclusion, `Library` linking, and stale symlink pruning**: Every shadow home mirrors entries from the real home as symlinks so everyday dotfiles (`~/.ssh`, `~/.gitconfig`, `~/.config`) stay accessible. `buildExcludedHomeEntries(extra, options)` always excludes `PROFILE_VAULT_DIRS` (`.agyp`, `.claudep`, `.railwayp`) plus tool-specific isolated paths (`.claude` and `.claude.json` for `claudep`; `.railway` for `railwayp`). Keychain-backed switchers (`agyp` and `claudep`) exclude `Library` (`excludeLibrary: true`, the default) so they can create isolated `Library/Keychains` and `Library/Preferences` directories. Because `railwayp` is file-only and does not touch macOS Keychain, `RailwaypPaths` passes `{ excludeLibrary: false }` so `Library` is symlinked directly to `<realHome>/Library`, preserving macOS Keychain, `git` osxkeychain, and `~/Library` caches inside `railway run` and `railway shell`. All three shadow-home builders prune pre-existing symlinks matching excluded entries (symlinks only, never real files or directories), and `doctor` / `doctor --repair` detect and prune stale excluded symlinks across vaults.
3. **Fail-closed routing**: If `AGYP_HOME`, `CLAUDEP_HOME`, or `RAILWAYP_HOME` is non-empty and its target directory does not exist, `profile-shim-runner` (and the standalone fallback in `{agyp,claudep,railwayp}.zsh`) prints an error to stderr and exits `1` rather than silently falling back to the global account.
4. **Global `real_home` restoration in nested tools**: When a wrapped tool runs with its own `*_HOME` variable unset (for example `claude` or `railway` invoked from a process whose `$HOME` is `$AGYP_HOME`), `profile-shim-runner` resolves `real_home` and restores `HOME="$real_home"` before `exec`. For `railway`, global `active-workspace-id` is read from `$real_home/.railwayp/active-workspace-id`; for `claude`, user-supplied `CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_OAUTH_TOKEN` are preserved on global invocations while escaping the foreign shadow home and foreign default keychain.
5. **One-shot `*_SHIM_BYPASS=1` consumption**: Internal switcher subprocesses (`agyp`, `claudep`, and `railwayp` login staging, sync, and quota probes) set `AGYP_SHIM_BYPASS=1`, `CLAUDEP_SHIM_BYPASS=1`, or `RAILWAYP_SHIM_BYPASS=1` so the shim executes the underlying CLI with the switcher's explicit staging or account `HOME`. `profile-shim-runner` immediately unsets the bypass variable before `exec` so grandchildren spawned by that process continue routing normally.
6. **Direct-file caveat**: Routing intercepts CLI executions (`agy`, `claude`, `railway`). A custom third-party script running inside an `agy` or `claude` process that opens `$HOME/.railway/config.json` directly instead of calling the `railway` CLI or using `RAILWAY_API_TOKEN` reads the global `~/.railway` symlink because `AGYP_HOME` and `CLAUDEP_HOME` are shared across shells bound to the same `agy` or `claude` account.

## Scoping, Whitelisted `eval`, and `/dev/tty` Boundaries

Each profile switcher supports two orthogonal scopes:

- **This shell**: The CLI prints shell `export` or `unset` lines to stdout. The Zsh wrapper evaluates only whitelisted lines so the new environment variables take effect immediately in the active terminal without affecting other terminals or desktop apps.
- **Global**: The CLI updates the machine-wide target in the real home directory (keychain for `agyp`/`claudep`, or the `~/.railway` directory symlink and `active-workspace-id` file for `railwayp`). Unbound shells and GUI applications follow the global default.

The Zsh wrapper enforces a strict security boundary between CLI stdout and shell evaluation:

- **Whitelisted shell mutations**: `portable/zsh/modules/agyp.zsh`, `portable/zsh/modules/claudep.zsh`, and `portable/zsh/modules/railwayp.zsh` each validate every candidate line with regular expressions before applying it. Only `export` lines matching that app's exact variable allowlist (`AGYP_ACCOUNT`, `AGYP_HOME`, `AGYP_REAL_HOME`; `CLAUDEP_ACCOUNT`, `CLAUDEP_HOME`, `CLAUDEP_REAL_HOME`; or the five `RAILWAYP_*` variables) with strictly safe POSIX quoting are passed to `eval`, and only `unset` lines naming those exact variables are passed to `unset` directly. Any other output (tables, help text, `--json` envelopes, or untrusted lines) is printed verbatim with `print -r --`.
- **Single-pass shim delegation**: Each interactive `<tool>()` function (`agy`, `claude`, `railway`) applies any interactive-only terminal setup (`stty` line-discipline protection for `agy` and `claude`), then checks `_mzsh_uses_profile_shim <tool>`. When `whence -p <tool>` resolves to a symlink targeting `profile-shim-runner`, the wrapper delegates directly to `command <tool> "$@"` so routing executes once inside the shim without double keychain unlocks, duplicate `--workspace` flags, or `*_SHIM_BYPASS` leakage. When a module is sourced standalone without shims on `$PATH`, `<tool>()` runs the identical fail-closed, bypass, keychain-unlock, workspace-injection, and global `real_home` restoration logic inline.
- **Stdout separation via `/dev/tty`**: Because the Zsh wrapper captures stdout with `$(...)`, interactive TUI menus draw directly on `/dev/tty` through `tty-menu.ts`, and interactive sign-in subprocesses attach stdin and stdout to `/dev/tty` through `terminal-stdio.ts`. Human notes and errors travel on stderr (or inside the JSON envelope under `--json`), leaving stdout clean for shell assignments or pipeable output such as `railwayp doctor --json | jq`.
- **Interactive-only loading**: Every switcher module in `portable/zsh/modules/` guards entry with `[[ -o interactive ]] || return 0` and registers all of its functions (`_mzsh_profile_real_home`, `_mzsh_uses_profile_shim`, `_<app>_binary`, `<app>`, `<tool>`) in `mzsh_init_owned_functions` inside `portable/zsh/init.zsh` so shell rollback removes them cleanly if initialization fails.

## Storage, Symlinks, Workspaces, Backups, and Recovery

Different external CLIs store credentials differently, and each switcher adapts its storage layer to the target CLI's real filesystem behavior:

- **Keychain-backed switchers (`agyp`, `claudep`)**: Create an unlocked per-account macOS keychain inside each shadow home (`Library/Keychains/<app>.keychain-db`) and mirror `Library/Preferences` while isolating `com.apple.security.plist`. Global switches copy credentials into the real login keychain (`agyp` also invalidates Antigravity IDE auth caches; `claudep` also syncs `oauthAccount` in `~/.claude.json` while sharing `~/.claude` conversations, skills, and rules across accounts).
- **File-backed switcher with atomic-write directory symlink (`railwayp`)**: The Railway CLI stores authentication and linked project mappings solely in `$HOME/.railway/config.json` (`0600`) without macOS Keychain calls, and writes `config.json` via temporary file plus atomic `rename`. Because atomic rename replaces a file symlink with a regular file and silently detaches it from a vault, `railwayp` never symlinks `config.json`. Instead:
  - Each Railway account owns one shadow home at `~/.railwayp/accounts/<slug>/home/` containing a real `.railway/` directory (`0700`) and regular `config.json` (`0600`).
  - Switching the global account points `~/.railway` itself as a **directory symlink** to `~/.railwayp/accounts/<slug>/home/.railway`. Atomic writes to `config.json` inside that directory preserve the directory symlink and persist OAuth token refreshes directly into the vault.
  - Because `agyp` and `claudep` shadow homes symlink `.railway` to the real home's `.railway`, global `railwayp` switches automatically stay visible inside `agyp` and `claudep` sessions, while per-shell `RAILWAYP_HOME` isolates `railway` in the current shell.
- **Two-tier account and workspace model (`railwayp`)**: Railway accounts can belong to multiple workspaces while sharing one OAuth refresh-token lifecycle. Duplicating `config.json` across workspace profiles would cause token rotation in one copy to invalidate another. `railwayp` therefore models accounts as the first tier (one shadow home per account) and workspaces as the second tier stored in `~/.railwayp/vault.json` (with per-account cached workspaces and an optional `defaultWorkspaceId`, plus `globalAccount` and `globalWorkspaceId`). Whenever `vault.json` saves, `RailwaypVault` atomically updates or removes `~/.railwayp/active-workspace-id` (`0600`, single line). Both `profile-shim-runner` (via the `railway` PATH shim) and the standalone `railway()` Zsh wrapper fallback read `RAILWAYP_WORKSPACE_ID` (or `active-workspace-id` when no shell account is bound) without spawning a subprocess and inject `--workspace <id>` only on Railway subcommands that safely accept it. See [Profile Switchers](../reference/profile-switchers.md) for the exact injection table.
- **Staging, backups, and `doctor --repair`**:
  - `railwayp login` runs inside an isolated staging home under `~/.railwayp/staging/login-*` (swept automatically after 10 minutes), verifies authentication via `railway whoami --json` with telemetry and auto-update disabled, merges any prior linked `projects` map on re-authentication, and copies `.railway/` into the account shadow home.
  - Before replacing a real `~/.railway` directory on first global activation or import, `RailwaypBackups` copies it to `~/.railwayp/backups/initial-global-railway`. Per-account config backups live at `~/.railwayp/backups/<slug>.config.json` and refuse to overwrite a valid authenticated backup with missing, corrupt, or unauthenticated data.
  - `railwayp doctor` inspects vault JSON validity, `~/.railway` symlink health, forbidden file-symlinked `config.json`, `active-workspace-id` sync, shadow-home readiness, auth/backup health, and workspace validity. `railwayp doctor --repair` quarantines corrupt vault files, rebuilds shadow homes, replaces file-symlinked `config.json` with regular files, restores missing auth from backups, repoints `~/.railway`, and resynchronizes `active-workspace-id`.

## Machine Portability and Migration Model

MZSH keeps portable shell configuration and tool source code separate from machine-local authentication state:

- **Portable in Git**: `bin/<app>.ts`, `src/{domain,infrastructure,cli}/{profile-switcher,<app>}/`, `portable/zsh/modules/<app>.zsh`, `package.json` build/install scripts, tests, and documentation travel with the repository.
- **Local per machine (never committed)**: `~/.agyp/`, `~/.claudep/`, and `~/.railwayp/` hold OAuth tokens, keychains, linked local repo paths, and backups with `0700`/`0600` owner-only permissions.
- **Migrating to a new machine**: Clone MZSH, run `bun install`, adopt the managed shell (`bun run mzsh -- bootstrap --source "$PWD" --apply`), compile and install each switcher binary (`bun run install:agyp`, `bun run install:claudep`, `bun run install:railwayp`), and enroll accounts locally with `<app> login` or `<app> import`. No secrets ever cross Git.

## Test-Isolation Defense-in-Depth

Because profile switchers manage real home directories, keychains, and authentication files, MZSH enforces three independent layers of test isolation:

1. **Process-wide sandbox preload (`bunfig.toml` -> `tests/preload-isolation.ts`)**: Every `bun test` process creates a disposable temporary directory, redirects `HOME`, `XDG_CONFIG_HOME`, and `XDG_CACHE_HOME` into it, sets `AGYP_NO_TUI=1`, `CLAUDEP_NO_TUI=1`, `RAILWAYP_NO_TUI=1`, `RAILWAY_NO_TELEMETRY=1`, and `RAILWAY_NO_AUTO_UPDATE=1`, clears `AGYP_*`, `CLAUDEP_*`, `RAILWAYP_*` (including `*_REAL_HOME` and `*_SHIM_BYPASS`), and `RAILWAY_*` variables from the inherited environment, and removes the temp directory on exit.
2. **Static isolation guard (`scripts/check/check-test-environment-isolation.ts`)**: Runs during `bun run safety:check` and `bun run validate`. It verifies `bunfig.toml` preloads `tests/preload-isolation.ts`, rejects bare constructor calls that would default to the real home (`new AgypPaths()`, `new ClaudepPaths()`, `new RailwaypPaths()`, `new RailwaypService()`, `new RailwaypConfigStore()`, `new RailwaypCliAdapter()`, `new RailwaypBackups()`, `new RailwaypRecovery()`, and related services), enforces explicit stand-in binary arguments for provisioning/adapter classes (`agyBinary`, `claudeBinary`, `railwayBinary`), and forbids real binary literals (`/usr/bin/security`, `'agy'`, `agy models`, `/opt/homebrew/bin/railway`) in tests.
3. **Isolated fake executables (`tests/fixtures/fake-*.sh`)**: Integration and unit tests execute POSIX shell stand-ins such as `tests/fixtures/fake-railway.sh` that reproduce real CLI JSON schemas, exit codes, and atomic-rename config writes inside temporary directories without touching network services or real credentials.
