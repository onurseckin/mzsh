# Safety Shims and Command Interception

[Previous: CLI and discovery](cli-and-discovery.md) ·
[Index: architecture](README.md) ·
[Next: profile-switcher apps](profile-switcher-apps.md)

MZSH installs a managed shim directory (`~/.config/mzsh/shims` -> `portable/zsh/shims`) at the highest priority in `$PATH`. Because `PATH` is inherited by every child process, shims cover interactive shells, non-interactive shells (`sh -c`, `zsh -c`), and direct tool invocations without adding startup overhead.

## Destructive-Operation Safety Shims

Twelve symlinks point to `portable/zsh/shims/shim-runner`, which runs `portable/zsh/shims/check-prohibited` before resolving the real binary from `PATH` with the canonical shim directory stripped:

- `rm`: Refuses recursive removal (`-r`, `-R`, `--recursive`) targeting `/`, `/Users`, `${HOME%/}`, or the resolved real home directory.
- `rsync`: Refuses `--delete` targeting `/`, `/Users`, `${HOME%/}`, or the resolved real home directory.
- `find`: Refuses `-delete` targeting `/`, `/Users`, `${HOME%/}`, or the resolved real home directory.
- `diskutil`: Refuses destructive disk operations (`eraseDisk`, `eraseVolume`, `repartitionDisk`, `zeroDisk`, `randomDisk`, `secureErase`, `partitionDisk`).
- `dd`: Refuses writes targeting raw macOS disk devices (`of=/dev/disk*`, `of=/dev/rdisk*`).
- `prisma`, `npx`, `bun`, `bunx`, `npm`, `pnpm`, `yarn`: Refuses `prisma db push` invocations.

### Real-Home Protection Inside Profile Shadow Homes

When a command executes inside an `agyp`, `claudep`, or `railwayp` shadow home, `$HOME` points to the shadow home rather than the user's real home directory. `check-prohibited` resolves the user's real home (checking `AGYP_REAL_HOME`, `CLAUDEP_REAL_HOME`, and `RAILWAYP_REAL_HOME`, then stripping the earliest `/.agyp/`, `/.claudep/`, or `/.railwayp/` segment from `$HOME`) and protects both `${HOME%/}` and the resolved real home (in raw and canonical `realpath` forms) against recursive deletion.

## Profile-Router Shims

Three symlinks (`agy`, `claude`, and `railway`) point to the POSIX `portable/zsh/shims/profile-shim-runner` script so per-shell profile overrides work consistently across interactive shells and non-interactive child processes:

- **Per-app shadow-home routing**: Routes `agy` via `AGYP_HOME` (unlocking `agyp.keychain-db`), `claude` via `CLAUDEP_HOME` (unlocking `claudep.keychain-db` and unsetting `CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_OAUTH_TOKEN`), and `railway` via `RAILWAYP_HOME` plus safe `--workspace <id>` injection from `RAILWAYP_WORKSPACE_ID` or `<realHome>/.railwayp/active-workspace-id`.
- **Fail-closed missing shadow homes**: If `AGYP_HOME`, `CLAUDEP_HOME`, or `RAILWAYP_HOME` is non-empty and its directory does not exist, `profile-shim-runner` prints an error to stderr and exits `1` instead of silently falling back to the global account.
- **Global real-home restoration**: If the invoked tool's own `*_HOME` variable is unset, `profile-shim-runner` resolves and restores `HOME` to the user's real home before `exec`, preventing an unbound tool launched inside another app's shadow home from using the foreign shadow home or foreign default keychain.
- **One-shot bypass**: Switcher internal provisioning, sync, and quota probes pass `AGYP_SHIM_BYPASS=1`, `CLAUDEP_SHIM_BYPASS=1`, or `RAILWAYP_SHIM_BYPASS=1`. `profile-shim-runner` unsets the bypass variable before `exec "$real_command" "$@"` so the current command runs with its explicit staging or probe `HOME` while grandchildren continue routing normally.

## Execution Policy

1. **Precedence**: `~/.config/mzsh/shims` is prepended to `$PATH` in `login-manifest.zsh` and `manifest.zsh`.
2. **Recursive Alias Stripping**: Both `shim-runner` and `profile-shim-runner` strip every `PATH` entry whose canonical directory matches the shim directory before calling `command -v`, exiting `127` if no underlying executable exists.
3. **Fail-Closed Interception**: Destructive safety violations exit `64` with an actionable stderr warning; missing configured profile shadow homes exit `1`.
