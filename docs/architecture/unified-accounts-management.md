# Unified Accounts Management Architecture

[Index: architecture](README.md) ·
[CLI Reference](../reference/cli.md) ·
[Profile Switchers Reference](../reference/profile-switchers.md)

This document explains how MZSH separates personal, work, and arbitrary multi-project accounts across local developer CLIs, desktop apps, and interactive Zsh shells without leaking credentials across contexts.

## Design Options Considered

| Approach                                        | Summary                                                                                                                                                                                                                      | Pros                                                                                                                                                                                                                   | Cons                                                                                                                                                                                                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full shadow-HOME farm for every CLI             | Give every tool (`git`, `aws`, `gh`, `kubectl`, `vercel`, ...) a full symlinked shadow `HOME` directory.                                                                                                                     | Uniform mental model.                                                                                                                                                                                                  | Unnecessary filesystem churn for tools with native config-dir or profile env vars (`GH_CONFIG_DIR`, `KUBECONFIG`, `AWS_PROFILE`, `DOCKER_CONFIG`), breaks editor/tool expectations around shared dotfiles, and duplicates existing isolation mechanisms. |
| Separate standalone switchers per CLI           | Build `gitp`, `ghp`, `awsp`, `vercelp`, etc.                                                                                                                                                                                 | Independently deployable scripts.                                                                                                                                                                                      | Fragments UX (`13+` commands to remember), requires duplicating CLI/TUI/Zsh boilerplate, and lacks cross-tool bundle switching or unified drift detection.                                                                                               |
| Three-tier hybrid coordinator (`mzsh accounts`) | Keep `agyp`, `claudep`, and `railwayp` as encrypted/symlinked Tier-1 switchers, manage Tier-2 native env/config tools and Tier-3 custom providers inside a shared registry, and unify shell switching under `mzsh accounts`. | Matches each tool's native isolation mechanism, supports unlimited providers and custom bundles alongside manual per-tool overrides, avoids `eval`, and keeps standalone `agyp`/`claudep`/`railwayp` binaries working. | Requires one lightweight POSIX shim (`vercel`) where a CLI lacks a native global-config env var.                                                                                                                                                         |

MZSH implements the **three-tier hybrid coordinator** (`mzsh accounts`).

## System Topology

```text
  Interactive Zsh (`portable/zsh/modules/accounts.zsh`)
         │  captures stdout ONLY for state-changing `mzsh accounts` commands
         │  decodes strictly validated literals via `typeset -gx` / `unset` (zero `eval`)
         ▼
  MZSH CLI (`bin/run-standalone.ts` / `src/cli/accounts/accounts-cli.ts`)
         │
         ▼
  AccountsService + AccountsProviderBridge (`src/infrastructure/accounts/`)
   ├── Tier 1 (Encrypted Vaults & Shadow Homes — pass-through & bundle targets)
   │    ├── `agyp`     ──▶ `~/.agyp/` (`agy` shim + login keychain / shadow keychain)
   │    ├── `claudep`  ──▶ `~/.claudep/` (`claude` shim + Claude Desktop + install drift fix)
   │    └── `railwayp` ──▶ `~/.railwayp/` (`railway` shim + workspace injection)
   │
   ├── Tier 2 (Native Env & Isolated Config-Dir Profiles — `~/.config/mzsh/accounts/`)
   │    ├── `git`     (`GIT_CONFIG_GLOBAL`, author/committer/SSH env)
   │    ├── `gh`      (`GH_CONFIG_DIR`, `GH_HOST`)
   │    ├── `aws`     (`AWS_PROFILE`, region, optional `AWS_CONFIG_FILE` / `AWS_SHARED_CREDENTIALS_FILE`)
   │    ├── `gcloud`  (`CLOUDSDK_ACTIVE_CONFIG_NAME`, `CLOUDSDK_CORE_PROJECT`, `CLOUDSDK_CONFIG`)
   │    ├── `vercel`  (`MZSH_VERCEL_CONFIG_DIR` + `portable/zsh/shims/vercel` `--global-config`)
   │    ├── `kube`    (`KUBECONFIG` isolated per-profile file)
   │    ├── `docker`  (`DOCKER_CONFIG` isolated per-profile dir)
   │    ├── `npm`     (`NPM_CONFIG_USERCONFIG` isolated `.npmrc`)
   │    ├── `codex`   (`CODEX_HOME` isolated dir)
   │    └── `stripe`  (`STRIPE_PROJECT_NAME`)
   │
   └── Tier 3 (User-Registered Custom Providers)
        └── arbitrary `<id>` with explicit safe `allowedEnvVars` + optional isolated `CONFIG_DIR`
```

## Bundles vs. Manual Overrides

All bundle definitions, custom providers, Tier-2 profiles, and global defaults live in `${XDG_CONFIG_HOME:-~/.config}/mzsh/accounts/registry.json` (`0600` owner-only atomic writes with corrupt-file quarantine backups).

- **Bundles** map one or more providers to specific accounts/profiles (and optional workspaces for Railway): e.g. `work` or `personal`, with unlimited custom bundle names. `mzsh accounts use <bundle>` validates every binding fail-fast before emitting shell assignments, sets `MZSH_ACCOUNT_BUNDLE`, optionally unsets providers omitted from the bundle (`--clean`), and optionally updates persistent global defaults (`--global`).
- **Manual overrides** switch a single provider independently (`mzsh accounts <provider> <profile>` or `mzsh accounts use -p <provider> <profile>`), leaving the rest of the shell untouched. `mzsh accounts status` compares active provider scopes against the effective bundle and reports any overridden providers cleanly.
- **Clearing** overrides unsets either one provider (`mzsh accounts clear <provider>`) or all managed shell exports (`mzsh accounts clear`).

## `claudep` Homebrew Install Drift & Claude Desktop Isolation

### Why `claude update` Warned About `~/.local/bin/claude`

When Claude Code CLI transitions from its native installer (`~/.local/bin/claude`) to a Homebrew cask (`brew install --cask claude-code`), stale fields (`"installMethod": "native"` and `"autoUpdatesProtectedForNative": true`) can remain inside `~/.claude.json` and account shadow `.claude.json` files. `claudep` inspects the resolved `claude` executable outside MZSH shims and checks whether `~/.local/bin/claude` exists:

- During `syncClaudeState` (`claudep use` / login), `syncGlobalClaudeState` (`claudep global` / `claudep sync`), and `claudep doctor --repair`, MZSH automatically updates `installMethod` to `"homebrew"` (or deletes stale native-only flags when Homebrew is active and no native installer binary exists).
- Because Homebrew updates Claude globally via `brew upgrade`, Homebrew-managed installs no longer trigger misleading `native` repair warnings across isolated shadow homes.

### Claude Desktop Global Isolation

Claude Desktop does not honor `CLAUDEP_HOME` when launched from macOS Finder or Spotlight; it always opens `~/Library/Application Support/Claude`.

- Shadow homes isolate `.claude.json` and `Library/Application Support/Claude` from the real user home so per-account sessions stay separate.
- Each vault account receives its own `~/.claudep/accounts/<email>/desktop/Claude` state directory, while non-credential MCP configuration (`claude_desktop_config.json`) links to a shared `~/.claudep/shared-claude-desktop-config.json` file (`0600`).
- On `claudep global` / `claudep sync` / `mzsh accounts claudep global`, MZSH verifies whether the Claude Desktop process (`pgrep -x Claude`) is running. If running, switching Claude Desktop is safely skipped with guidance rather than corrupting Chromium/Electron LevelDB files; otherwise MZSH atomically symlinks `~/Library/Application Support/Claude` to the global account's desktop profile (adopting any pre-existing directory on first switch).

## Registering Future Applications / Extending Providers

MZSH supports extending `mzsh accounts` to new developer CLIs in two ways depending on whether the tool uses standard environment variables or needs code-level completions and shim routing.

### Zero-Code Runtime Registration (`provider add`)

Any CLI tool configured via environment variables or an isolated directory can be registered at runtime without modifying TypeScript or Zsh code:

```sh
# 1. Register the custom provider (repeatable or comma-separated -e vars; -i adds an isolated CONFIG_DIR)
bun run mzsh -- accounts provider add fly -n "Fly.io CLI" -b flyctl -e FLY_API_TOKEN -i -d "Fly.io accounts"

# 2. Create per-context profiles (creates 0700 isolated dir when -i is active)
bun run mzsh -- accounts profile add fly work -e FLY_API_TOKEN=example-work-token
bun run mzsh -- accounts profile add fly personal -e FLY_API_TOKEN=example-personal-token

# 3. Bind profiles into multi-provider bundles and switch shells
bun run mzsh -- accounts bundle add work -s claudep=alice@example.com -s git=work -s fly=work
bun run mzsh -- accounts use work --clean
```

Runtime registration enforces strict boundary checks in `src/domain/accounts/accounts-providers.ts` and `src/infrastructure/accounts/accounts-crud.ts`:

- **Provider and profile slugs**: Must match `^[a-z0-9][a-z0-9._-]{0,63}$` without `..`, cannot contain control characters, and cannot collide with built-in provider IDs, aliases, or reserved `accounts` subcommand names (`RESERVED_CUSTOM_PROVIDER_IDS`).
- **Environment variable allowlisting**: Every variable passed to `provider add -e` must match `^[A-Z][A-Z0-9_]{1,63}$` and is rejected if it matches `BLOCKED_ENV_VARS` or `^(?:LD|DYLD)_` (`PATH`, `HOME`, `SHELL`, `USER`, `LOGNAME`, `IFS`, `ENV`, `BASH_ENV`, `ZDOTDIR`, `FPATH`, `LD_*`, `DYLD_*`, `NODE_OPTIONS`, `BUN_OPTIONS`, `PYTHONSTARTUP`, `PYTHONPATH`, `PROMPT_COMMAND`, `PERL5OPT`, `RUBYOPT`, `GIT_EXEC_PATH`). MZSH automatically synthesizes `MZSH_CUSTOM_<UPPER_ID>_PROFILE` and, when `-i` is set, `MZSH_CUSTOM_<UPPER_ID>_CONFIG_DIR`.
- **Profile assignment validation**: `profile add` and `profile edit` only accept variables listed in the provider's `allowedEnvVars` (never `primaryEnvVar` or blocked vars), reject `-i`/`--config-dir` when `supportsConfigDir` is `false`, and reject `\r`, `\n`, and NUL bytes across env keys/values, `--config-dir`, descriptions, custom-provider metadata, and bundle bindings.
- **Owner-only storage (`0700` / `0600`)**: `registry.json` is written atomically with `0600` permissions inside `0700` `${XDG_CONFIG_HOME:-~/.config}/mzsh/accounts/`. Isolated profile directories under `${XDG_CONFIG_HOME:-~/.config}/mzsh/accounts/profiles/<id>/<profile>` are created with mode `0700`, and isolated config files for file-based built-in providers (`git`, `aws`, `kube`, `npm`) are initialized with mode `0600`.

### Adding a New Built-In Provider in Code

When a tool warrants built-in discovery, Zsh tab completion, or a POSIX PATH shim (for CLIs that accept only a CLI flag rather than an environment variable), update these files:

1. `src/domain/accounts/accounts-providers.ts` (and `BuiltInProviderId` in `src/domain/accounts/accounts-types.ts`): Add a `ProviderDescriptor` to `BUILT_IN_PROVIDERS` defining `id`, `aliases`, `tier: 'native'`, `displayName`, `cliBinary`, `summary`, `primaryEnvVar` (`MZSH_<TOOL>_PROFILE`), `allowedEnvVars`, `supportsConfigDir`, and optional `configDirEnvVar`, `configFileSuffix`, or `defaultIsolated`. `BUILT_IN_ALLOWED_SHELL_EXPORT_VARS` updates automatically.
2. **Automatic Zsh completion & help**: `src/catalog/completion.ts` derives `accounts` provider subcommands, help topics, and shorthand cases automatically from `BUILT_IN_PROVIDERS` (no manual `completion.ts` edit is required; optionally update the overview `profile` summary line in `src/cli/accounts/accounts-help.ts`).
3. `tests/preload-isolation.ts`: Add `MZSH_<TOOL>_PROFILE` and all tool-specific environment variables (including any `*_CONFIG_DIR` or `*_SHIM_BYPASS` flags) to the cleared-variable list so unit and integration tests stay isolated from the developer's active shell.
4. **Optional POSIX shim (when a CLI lacks a native config-dir env var — follow `vercel` as the reference pattern)**:
   - `src/domain/accounts/accounts-paths.ts` and `src/domain/accounts/accounts-store.ts`: Add an owner-only (`0600`) active-path marker under `${XDG_CONFIG_HOME:-~/.config}/mzsh/accounts/` synced in `writeRegistry` whenever the global profile changes (matching `activeVercelConfigPath` / `syncActiveVercelConfigMarker`).
   - `portable/zsh/shims/profile-shim-runner`: Add a `<tool>)` `case` branch that honors one-shot `MZSH_<TOOL>_SHIM_BYPASS=1`, skips injection when help/version/explicit override flags or `--` appear, resolves `MZSH_<TOOL>_CONFIG_DIR` or the global marker file under `real_home`, and `exec`s the real binary with the CLI's config flag prepended.
   - `portable/zsh/shims/<tool>`: Add a relative symlink `<tool> -> profile-shim-runner`.

Only tools requiring macOS Keychain isolation, symlinked shadow-`HOME` farms, or separate Desktop/login symlink management (Tier-1 switchers) need the standalone binary workflow in [Register a profile-switcher app](../guide/register-a-profile-switcher-app.md).

## macOS Desktop and Non-Destructive Guarantees

MZSH is structured so adding accounts, switching contexts, or running `doctor` never silently overwrites or corrupts real vaults, dotfiles, or running macOS applications:

- **Non-destructive dotfiles and registry storage**: Tier-2 and custom profiles live exclusively under `${XDG_CONFIG_HOME:-~/.config}/mzsh/accounts/`. Existing `~/.gitconfig`, `~/.aws`, `~/.kube/config`, `~/.docker/config.json`, or `~/.npmrc` files are untouched; switching affects only shell exports (`typeset -gx`) or global marker/vault pointers. Corrupt JSON files are quarantined to timestamped backups rather than discarded (`readOwnerJsonSafe`), and updates use temp-file atomic renames (`writeOwnerJsonAtomic`).
- **Symlink boundary safety in shadow homes**: `ClaudepShadowHome` mirrors host directories into `~/.claudep/accounts/<email>/home/` using `linkSymlinkEntry`, which refuses to overwrite real non-symlink entries. Top-level `Library`, `.agyp`, `.claudep`, `.railwayp`, `.claude`, and `.claude.json*`, `Library/{Keychains,Preferences,Application Support}`, and `Library/Application Support/Claude` are excluded so shadow homes hold real `0700` directories for those scopes and never write into real `~/Library/Keychains` or `~/Library/Application Support/Claude`. `pruneExcludedSymlinks` removes only stale symlinks on rebuild without touching real files or real home folders.
- **Running macOS Desktop guard and initial adoption**: Before changing `~/Library/Application Support/Claude`, `ClaudepDesktopProfile` checks `pgrep -x Claude`. If Claude Desktop is running, desktop switching is skipped cleanly so live SQLite/LevelDB state cannot be corrupted, and `claudep logout`/`removeAccount` refuses removing an account whose Desktop profile is currently linked while Claude Desktop is open (detaching or relinking Desktop before removing directory state when closed). When Claude Desktop is closed on the first global switch, any pre-existing real `~/Library/Application Support/Claude` directory is moved intact via `renameSync` into the account's `~/.claudep/accounts/<email>/desktop/Claude` directory (or a timestamped backup under `~/.claudep/` if a populated profile already exists) before creating an atomic symlink. `syncGlobal` also checks `~/.claude.json` account ownership before snapshotting `login.keychain-db` back to the prior global account so an unwrapped sign-in never overwrites another account's stored credential.
- **Safe Homebrew install reconciliation**: `install-health.ts` inspects the resolved `claude` executable outside MZSH shims and only updates stale `installMethod` / `autoUpdatesProtectedForNative` keys inside existing `.claude.json` files when Homebrew (`Cellar`/`Caskroom`) is active and `~/.local/bin/claude` does not exist.

## Security Boundaries

- **Zero `eval` in Zsh**: `portable/zsh/modules/accounts.zsh` parses each `export` / `unset` line using strict identifier patterns and applies changes via `typeset -gx` and `unset`. Blocked variables (`PATH`, `HOME`, `SHELL`, `USER`, `LOGNAME`, `IFS`, `ENV`, `BASH_ENV`, `ZDOTDIR`, `FPATH`, `LD_*`, `DYLD_*`, `NODE_OPTIONS`, `BUN_OPTIONS`, `PYTHONSTARTUP`, `PYTHONPATH`, `PROMPT_COMMAND`, `PERL5OPT`, `RUBYOPT`, `GIT_EXEC_PATH`) and unquoted shell metacharacters are ignored cleanly.
- **Registry allowlisting**: Custom provider registration and profile editing reject `BLOCKED_ENV_VARS`, variable names outside `provider.allowedEnvVars`, and values containing newlines or NUL bytes.
- **Minimal owner-only storage**: Registry and config artifacts (`gitconfig`, `.npmrc`, `kube/config`, `active-vercel-config-dir`) are written with `0600` files inside `0700` directories.
