# ADR-002: Standalone profile-switcher apps with interactive Zsh wrappers

[Previous: ADR 001](001-managed-dotfiles.md) ·
[Index: decisions](README.md) ·
[Repository README](../../README.md)

## Status

Accepted

## Date

2026-11-26

## Context

Developers using MZSH frequently switch between multiple accounts for external CLI tools (`agy`, `claude`, `railway`, and future tools) across concurrent terminal sessions while keeping a stable machine-wide default for GUI apps and unbound shells.

These tools have conflicting credential stores (macOS keychains, JSON identity files, atomic-rename config files) and require fast interactive terminal switching. Because child processes cannot mutate their parent shell environment directly, per-shell switching requires cooperation with Zsh. At the same time, profile-switching logic involves complex vault state, query matching, backup recovery, and raw-mode TTY interaction that is fragile to maintain in shell script or to duplicate separately per tool.

## Decision

Implement each profile switcher as a standalone compiled Bun CLI paired with an interactive Zsh wrapper module, built on shared `profile-switcher` primitives:

- **Standalone compiled binaries (`bin/<app>.ts` -> `dist/<app>`)**: Profile switchers expose their own top-level commands (`agyp`, `claudep`, `railwayp`) rather than subcommands under `mzsh`. Compiling with `bun build --compile` provides low startup latency for interactive menu and shell-switch invocations while retaining checkout-local fallback (`bin/<app>.ts`) during development.
- **POSIX PATH profile-router shims (`portable/zsh/shims/profile-shim-runner`) plus thin interactive Zsh wrappers (`portable/zsh/modules/<app>.zsh`)**: Each wrapped tool (`agy`, `claude`, `railway`) symlinks to `profile-shim-runner` inside the managed shim directory that already leads `$PATH`. Interactive `<app>()` functions capture CLI stdout and evaluate only strictly allowlisted `export`/`unset` lines (including symmetric `*_REAL_HOME` variables) while rendering TUI menus and login flows on `/dev/tty`. Interactive `<tool>()` functions apply terminal discipline guards (for `agy` and `claude`) and delegate directly to `profile-shim-runner` when present on `$PATH`, with identical standalone fallback logic when sourced without shims. Every invocation routes each tool to its own per-account shadow home, fails closed when a configured shadow home is missing, restores the user's real home when unbound inside another app's shadow home, and consumes one-shot `*_SHIM_BYPASS=1` flags used by internal switcher subprocesses.
- **Shared `profile-switcher` primitives (`src/{domain,infrastructure,cli}/profile-switcher/`)**: Centralize cross-app real-home resolution and mutual vault exclusions (`real-home.ts`), tiered query matching (`query-matcher.ts`), atomic owner-only JSON storage (`owner-json-store.ts`), `/dev/tty` menu and stdio lifecycle (`tty-menu.ts`, `terminal-stdio.ts`), strict CLI parsing and help rendering (`cli-spec.ts`, `argument-parser.ts`, `help-renderer.ts`), and the uniform JSON/exit-code envelope (`outcome-envelope.ts`).
- **App-owned storage adapters**: Each app keeps its own domain, infrastructure, and CLI folders (`src/{domain,infrastructure,cli}/<app>/`) so storage mechanics match the wrapped CLI faithfully (keychain sandboxes for `agyp` and `claudep`; directory-symlinked `.railway/` and two-tier account/workspace vaulting for `railwayp`).
- **Per-machine private vaults**: Credentials, backups, and shadow homes remain outside Git under `~/.<app>/` with `0700`/`0600` owner-only permissions.

## Alternatives considered

### Embed profile switching as `mzsh` subcommands

Rejected because daily account switching (`agyp`, `claudep`, `railwayp`) is a high-frequency ergonomic workflow that benefits from short dedicated commands, independent compiled binaries, and isolated Zsh wrapper functions without coupling external tool lifecycles into `mzsh`'s core managed-dotfiles command catalog (`src/catalog/`).

### Duplicate standalone stacks per switcher without shared primitives

Rejected because maintaining separate implementations of real-home resolution, mutual vault exclusions, atomic JSON persistence, strict argument parsing, JSON envelopes, and `/dev/tty` signal cleanup creates drift and hidden bugs whenever a new switcher is added—especially cross-app shadow-home recursion when one switcher runs inside another's shadow home.

### Implement profile switching purely in Zsh or via config file symlinks

Rejected because complex JSON vault management, backup verification, `doctor --repair`, and two-view interactive menus are hard to test and verify safely in shell script. File-level symlinks to configuration files (such as `config.json`) also break silently when external CLIs persist changes via temp-file plus atomic rename.

### Compose a single multi-app per-shell shadow home directory

Rejected in favor of per-app persistent shadow homes routed by `portable/zsh/shims/profile-shim-runner`:

- **Single macOS `default-keychain` per `$HOME`**: `com.apple.security.plist` allows only one default keychain per home directory. Both `agy` and `claude` write refreshed OAuth tokens to the default keychain; sharing one home causes one tool's token refresh to write into the other tool's keychain, losing rotated single-use refresh tokens from its vault and polluting other shells. Creating a per-combination keychain diverges from account vaults and creates combinatorial directory sprawl.
- **Atomic-rename detachment of `.claude.json` symlinks**: Claude Code rewrites `~/.claude.json` via temporary file and atomic `rename`, which replaces a file symlink in a composed home with a detached regular file.
- **Per-tool command adjustments still require shims**: A composed `$HOME` cannot inject `railway --workspace <id>` on safe subcommands or unset `CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_OAUTH_TOKEN` only for bound `claude` invocations, and mutating the shell's own `$HOME` breaks prompt tilde expansion, `mzsh` adoption, and stray-file placement.

## Consequences

- Adding a new profile switcher follows a documented, repeatable touchpoint checklist with shared cross-app home isolation, CLI grammar, JSON envelopes, and TTY handling.
- Interactive shell startup stays fast and deterministic because Zsh modules define lightweight functions without spawning Bun or external CLIs during shell initialization.
- Each switcher still requires explicit registration in `real-home.ts`, `portable-module-order.ts`, `manifest.zsh`, `init.zsh`, `package.json`, and test-isolation guards; these touchpoints are enforced by automated unit, boundary, and safety checks.
- Compiling standalone binaries adds an explicit `bun run install:<app>` step for optimal interactive speed on a workstation, though checkout-local execution via `bun` remains available as a fallback.
