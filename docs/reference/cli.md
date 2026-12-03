# CLI Reference

[Previous: reference index](README.md) ·
[Index: reference](README.md) ·
[Next: audit findings](audit-findings.md)

MZSH provides a strictly parsed, catalog-driven command-line interface.

## Command Catalog Syntax

```text
bun run mzsh -- audit [--source /absolute/checkout] [--json]
bun run mzsh -- bootstrap --source /absolute/checkout [--legacy-source /absolute/file] [--apply] [--plan-id reviewed-plan-id] [--confirm APPLY]
bun run mzsh -- update [--apply] [--plan-id reviewed-plan-id] [--confirm APPLY]
bun run mzsh -- rollback receipt-id [--apply] [--plan-id reviewed-plan-id] [--confirm APPLY]
bun run mzsh -- setup [--apply] [--plan-id reviewed-plan-id] [--confirm APPLY]
bun run mzsh -- inventory [category] [--json]
bun run mzsh -- env <list|get|set> [name] [--json]
bun run mzsh -- dag [workflow] [options]
bun run mzsh -- config [--open-type <type>]
bun run mzsh -- tui
bun run mzsh -- accounts [subcommand] [options]
```

## Commands and Options

### `audit`

Inspects host environment, shell loaders, runtime paths, and tool discovery.

- `--source <path>`: Specify an absolute checkout root.
- `--json`: Output report as JSON.

### `bootstrap`

Plans or applies initial managed shell adoption.

- `--source <path>`: (Required) Absolute path to MZSH checkout.
- `--legacy-source <path>`: Optional path to legacy configuration file to extract variables from.
- `--apply`: Apply the adoption transaction.
- `--plan-id <id>`: Reviewed plan ID.
- `--confirm APPLY`: Literal confirmation token.

### `update`

Plans or applies a local checkout update.

- `--apply`: Apply the update transaction.
- `--plan-id <id>`: Reviewed plan ID.
- `--confirm APPLY`: Literal confirmation token.

### `rollback`

Restores backed-up configuration files from a previous adoption.

- `<receipt-id>`: (Required) Target receipt identifier.
- `--apply`: Apply restoration.

### `setup`

Plans or executes the global MZSH installation and shell reconciliation lifecycle.

- `--apply`: Apply setup transaction.

### `inventory`

Inspects observational machine inventory.

- `[category]`: Optional category filter (e.g. `applications`, `runtimes`, `managers`, `shell`, `scripts`, `path`, `environment`).
- `--json`: Output as JSON.

### `env`

Manages private environment variable names securely.

- `list`: List defined environment variable names.
- `get <name>`: Check whether variable exists.
- `set <name>`: Open secure interactive boundary to update variable.
- `--json`: Output metadata as JSON.

### `dag`

Inspects predefined task dependency graphs and simulates parallel execution waves (defaults to `mzsh-bootstrap` when `[workflow]` is omitted).

- `--workflow <id>`: Select a predefined workflow identifier.
- `--format <box|tree|compact>`: Choose visual graph layout (`box` by default).
- `--critical-path`: Highlight tasks along the critical execution path.
- `--simulate`: Simulate wave-by-wave parallel execution timing.
- `--filter <status>`: Filter graph tasks by status.
- `--json`: Render execution plan or simulation trace as JSON.

### `config`

Launches the interactive configuration file navigator screen in the TUI.

- `--open-type <type>`: Specify the editor or open method.

### `tui`

Launches full-screen interactive terminal interface.

### `accounts`

Coordinates multi-provider accounts, cross-tool bundles, isolated config directories, and diagnostics across Tier-1 vault switchers (`agyp`, `claudep`, `railwayp`), Tier-2 built-in native tools (`git`, `gh`, `aws`, `gcloud`, `vercel`, `kube`, `docker`, `npm`, `codex`, `stripe`), and Tier-3 custom providers.

In interactive Zsh sessions with `portable/zsh/modules/accounts.zsh` loaded, the `mzsh()` wrapper accepts `mzsh accounts` (or `mzsh account`) and applies emitted `export`/`unset` lines via `typeset -gx` and `unset` without `eval`. Checkout-local invocations (`bun run mzsh -- accounts ...`) print shell exports to stdout and status notes to stderr (or a single JSON object with `--json`).

#### Core Subcommands

| Command                              | Aliases          | Purpose                                                                                                                                                                                   |
| ------------------------------------ | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `menu` (or bare `accounts`)          | none             | Open the interactive two-tab `/dev/tty` selector (`Bundles` and `Providers`, drilling into `Profiles` or Tier-1 vault menus). Exits `2` without a TTY or when `MZSH_ACCOUNTS_NO_TUI=1`.   |
| `status [provider]`                  | `current`, `st`  | Show effective active bundle (`shell` vs `global`), bundle drift overrides, and per-provider Tier, CLI availability, shell, global, and account counts.                                   |
| `list [provider]`                    | `ls`             | List configured bundles and accounts/profiles across all or one provider (`S` shell and `G` global badges, CLI install status).                                                           |
| `use <bundle>`                       | none             | Validate every bundle binding fail-fast, switch shell exports (setting `MZSH_ACCOUNT_BUNDLE`), optionally clear unlisted providers (`-c`), and optionally update globals (`-g`).          |
| `use -p <provider> <account>`        | none             | Override one provider in the current shell (`use <provider> <account>` also works). Supports `-g` and Railway `-w`/`--clear-workspace`.                                                   |
| `global <bundle>`                    | none             | Set the persistent global default bundle (`activeGlobalBundle`) and update each bound provider's global default without emitting shell exports.                                           |
| `global -p <provider> <account>`     | none             | Update one provider's persistent global default (`global <provider> <account>` also works; supports Railway `-w`/`--clear-workspace`).                                                    |
| `clear [provider]`                   | `unset`, `reset` | Emit `unset` lines clearing shell-scoped overrides across all managed providers (plus `MZSH_ACCOUNT_BUNDLE`) or one named provider.                                                       |
| `bundle <action> [name]`             | see below        | Manage named multi-provider bundles (`list`, `show`, `add`, `edit`, `remove`, `use`, `global`).                                                                                           |
| `profile <action> [provider] [name]` | see below        | Manage Tier-2 native and Tier-3 custom tool profiles (`list`, `show`, `add`, `edit`, `remove`, `use`, `global`).                                                                          |
| `provider <action> [id]`             | see below        | Inspect built-in providers (`list`, `show`) or register/remove custom providers (`add`, `remove`).                                                                                        |
| `doctor [provider]`                  | none             | Inspect Tier-1 vault health (including `claudep` Homebrew install drift and Claude Desktop symlink state), isolated config paths, global references, and bundle integrity (`-r` repairs). |
| `help [topic]`                       | none             | Print overview help or command/provider-specific usage and examples.                                                                                                                      |

Shared action aliases accepted across `bundle`, `profile`, and `provider`: `ls` -> `list`, `create` / `set` -> `add`, `update` -> `edit` (`bundle`/`profile`), `rm` / `delete` -> `remove`.

#### `bundle`, `profile`, and `provider` Actions

- **Bundles**:
  - `bundle list`
  - `bundle show <name>`
  - `bundle add <name> -s <provider>=<account[:workspace]>... [-d <description>]`
  - `bundle edit <name> [-s <provider>=<account[:workspace]>...] [-u <provider>...] [-d <description>]`
  - `bundle remove <name>`
  - `bundle use <name> [-c|--clean] [-g|--global]`
  - `bundle global <name>`
- **Profiles** (Tier-2 and custom providers):
  - `profile list [provider]` (or `-p <provider>`)
  - `profile show <provider> <profile>`
  - `profile add <provider> <profile> [-e KEY=VALUE...] [-d <description>] [-i] [--config-dir <path>] [-g]`
  - `profile edit <provider> <profile> [-e KEY=VALUE...] [-u KEY...] [-d <description>] [-i] [--config-dir <path>] [-g]`
  - `profile remove <provider> <profile>`
  - `profile use <provider> <profile> [-g] [-w <workspace>] [--clear-workspace]`
  - `profile global <provider> <profile> [-w <workspace>] [--clear-workspace]`
- **Providers**:
  - `provider list`
  - `provider show <id>`
  - `provider add <id> [-n <display>] [-b <binary>] [-e VAR...] [-d <description>] [-i]`
  - `provider remove <id>` (removes a custom provider and its profiles/global default; rejects built-in providers)

#### Tier-1 Vault Passthroughs

When the first token after `accounts` matches a Tier-1 provider or alias, `mzsh accounts` forwards all remaining arguments directly to that switcher's CLI (`AgypCli`, `ClaudepCli`, or `RailwaypCli`) before `accounts` flag parsing:

- `agyp` (aliases: `agy`, `antigravity`)
- `claudep` (aliases: `claude`, `claude-code`)
- `railwayp` (alias: `railway`)

#### Tier-2 and Custom Provider Shorthands

For any Tier-2 built-in provider (`git`, `gh` / `github`, `aws`, `gcloud` / `gcp`, `vercel`, `kube` / `kubectl` / `k8s`, `docker`, `npm`, `codex`, `stripe`) or user-registered custom provider `<id>`:

- `<provider>` or `<provider> list` (or `ls`): list profiles for that provider.
- `<provider> status` (or `st`): show scope summary for that provider.
- `<provider> clear` (or `unset`): clear shell-scoped exports for that provider.
- `<provider> <profile>`: shorthand for `profile use <provider> <profile>` (accepts `-g`).
- `<provider> <show|add|edit|remove|use|global> <profile> [options]`: delegates to `profile <action>` with `<provider>` fixed.

#### `accounts` Options

| Short | Long                | Value                              | Meaning                                                                                                 |
| ----- | ------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `-h`  | `--help`            | none                               | Show help for `accounts` or the selected command/provider topic                                         |
| `-j`  | `--json`            | none                               | Emit machine-readable JSON output                                                                       |
| `-p`  | `--provider`        | `<provider>`                       | Target a specific provider ID                                                                           |
| `-g`  | `--global`          | none                               | Persist global machine default alongside shell switching or profile creation                            |
| `-w`  | `--workspace`       | `<workspace>`                      | Workspace name or ID (for Railway)                                                                      |
|       | `--clear-workspace` | none                               | Clear Railway shell or global workspace                                                                 |
| `-c`  | `--clean`           | none                               | Unset shell overrides for providers absent from the target bundle                                       |
| `-s`  | `--set`             | `<provider>=<account[:workspace]>` | Repeatable bundle binding entry (`bundle add` / `bundle edit`)                                          |
| `-u`  | `--unset`           | `<provider-or-env-key>`            | Repeatable removal of a provider binding (`bundle edit`) or env variable (`profile edit`)               |
| `-e`  | `--env`             | `<KEY=VALUE>` or `<VAR[,VAR...]>`  | Repeatable profile assignment (`profile add`/`edit`) or allowed env var (`provider add`)                |
| `-d`  | `--description`     | `<text>`                           | Optional human description (`bundle`, `profile`, `provider`)                                            |
| `-i`  | `--isolated`        | none                               | Provision an isolated config directory/file (`profile`) or enable config-dir isolation (`provider add`) |
|       | `--config-dir`      | `<path>`                           | Custom isolated config directory or file path (`profile add`/`edit`)                                    |
| `-n`  | `--name`            | `<display>`                        | Display name for a custom provider (`provider add`)                                                     |
| `-b`  | `--bin`             | `<binary>`                         | CLI executable name checked on `PATH` (`provider add`)                                                  |
| `-r`  | `--repair`          | none                               | Attempt safe automated repairs (`doctor`)                                                               |

#### Common `accounts` Examples

```sh
bun run mzsh -- accounts status
bun run mzsh -- accounts list --json
bun run mzsh -- accounts provider add fly -n "Fly.io CLI" -b flyctl -e FLY_API_TOKEN -i
bun run mzsh -- accounts profile add git work -e GIT_AUTHOR_NAME="Alice Example" -e GIT_AUTHOR_EMAIL=alice@example.com
bun run mzsh -- accounts bundle add work -s claudep=alice@example.com -s git=work -d "Work stack"
bun run mzsh -- accounts use work --clean
bun run mzsh -- accounts doctor --repair
```

## Exit Codes

- `0`: Success.
- `1`: Operation failure (safety check stopped execution, transaction aborted, or `accounts doctor` found issues).
- `2`: Usage error (unknown command, missing required argument, invalid flag syntax, or `accounts menu` invoked without a TTY / with `MZSH_ACCOUNTS_NO_TUI=1`).
- `3`: No matching candidate (returned when Tier-1 `agyp`/`claudep`/`railwayp` passthrough queries find no eligible account or workspace).

## Retired Flags

Passing `--update`, `--reinstall`, or `--uninst` outputs migration guidance and halts without making changes.
