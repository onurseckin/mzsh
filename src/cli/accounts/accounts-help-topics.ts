import {
  JSON_HELP_OPTS,
  PROFILE_TOPIC_SPECS,
  QUERY_OPTS,
  WORKSPACE_OPTS,
  topic,
  type HelpFlagOverride,
  type HelpOptionRef,
  type HelpSection,
  type TopicHelpSpec,
} from './accounts-help-profile-topics';

export type { HelpOptionRef, HelpSection, TopicHelpSpec };

const BLOCKED_SAFETY_VARS_NOTE =
  'Blocked safety vars rejected: PATH, HOME, SHELL, USER, LOGNAME, IFS, ENV, BASH_ENV, ZDOTDIR, FPATH, LD_*, DYLD_*, NODE_OPTIONS, BUN_OPTIONS, PYTHONSTARTUP, PYTHONPATH, PROMPT_COMMAND, PERL5OPT, RUBYOPT, GIT_EXEC_PATH.';

const ENV_NAME_OPT: HelpFlagOverride = {
  long: 'env',
  valueHint: '<VAR>',
  description:
    'Allowed env variable name (repeatable or comma-separated; rejects PATH, HOME, LD_*, DYLD_*, etc.)',
};

const UNSET_BINDING_OPT: HelpFlagOverride = {
  long: 'unset',
  valueHint: '<provider>',
  description: 'Remove a provider binding from the bundle (repeatable)',
};

const ISOLATED_PROVIDER_OPT: HelpFlagOverride = {
  long: 'isolated',
  description: 'Enable isolated per-profile config dir (exports MZSH_CUSTOM_<ID>_CONFIG_DIR)',
};

const PROVIDER_ADD_OPTS: readonly HelpOptionRef[] = [
  'name',
  'bin',
  ENV_NAME_OPT,
  ISOLATED_PROVIDER_OPT,
  'description',
  ...JSON_HELP_OPTS,
];

export const TOPIC_HELP_SPECS: Readonly<Record<string, TopicHelpSpec>> = {
  menu: topic(
    ['mzsh accounts', 'mzsh accounts menu [-j|--json]'],
    'Open the interactive two-tab bundle and provider selector (writes UI to /dev/tty; keeps stdout for shell exports).',
    JSON_HELP_OPTS,
    ['mzsh accounts menu', 'MZSH_ACCOUNTS_NO_TUI=1 mzsh accounts menu --json'],
    [
      {
        title: 'KEYBINDINGS',
        lines: [
          'Tab            Switch between Bundles and Providers tabs',
          'Up/Down, j/k   Move selection cursor (1-9 jumps directly to item)',
          'Enter, Space   Apply selected bundle/profile in shell, or open provider profiles',
          'g              Persist selected bundle or profile as global default',
          'c              Clear shell overrides (all on Bundles; selected provider otherwise)',
          'Left, Esc      Return from provider Profiles to Providers (Esc/q quits top tabs)',
          'q              Quit without changing shell exports',
        ],
      },
      {
        title: 'ENVIRONMENT',
        lines: ['MZSH_ACCOUNTS_NO_TUI=1   Disable interactive TUI and exit with usage code 2'],
      },
    ]
  ),
  help: topic(
    ['mzsh accounts help [topic] [action]', 'mzsh accounts <command> [action] --help'],
    'Show overview help or detailed documentation for a command, nested action, or built-in/custom provider.',
    ['help'],
    [
      'mzsh accounts help menu',
      'mzsh accounts help bundle add',
      'mzsh accounts provider add --help',
      'mzsh accounts git --help',
    ],
    [
      {
        title: 'TOPICS',
        lines: [
          'Commands   menu, status, list, use, global, clear, bundle, profile, provider, doctor, help',
          'Actions    bundle <action>, profile <action>, provider <action>',
          'Providers  agyp, claudep, railwayp, git, gh, aws, gcloud, vercel, kube, docker, npm, codex, stripe, or custom IDs',
        ],
      },
    ]
  ),
  status: topic(
    ['mzsh accounts status [provider] [-p <provider>] [-j|--json]'],
    'Show active bundle, bundle drift detection, and per-provider shell vs global state.',
    QUERY_OPTS,
    ['mzsh accounts status', 'mzsh accounts status -p git --json']
  ),
  list: topic(
    ['mzsh accounts list [provider] [-p <provider>] [-j|--json]'],
    'List configured bundles and registered accounts/profiles across providers.',
    QUERY_OPTS,
    ['mzsh accounts list', 'mzsh accounts list vercel']
  ),
  use: topic(
    [
      'mzsh accounts use <bundle> [-c|--clean] [-g|--global] [-j|--json]',
      'mzsh accounts use <provider> <account> [-g|--global] [-w <workspace>] [--clear-workspace] [-j|--json]',
      'mzsh accounts use -p <provider> <account> [-g|--global] [-w <workspace>] [--clear-workspace] [-j|--json]',
    ],
    'Validate bindings fail-fast and emit shell exports for a bundle or single provider override.',
    ['provider', 'clean', 'global', 'workspace', 'clear-workspace', ...JSON_HELP_OPTS],
    [
      'mzsh accounts use work -c',
      'mzsh accounts use personal -g',
      'mzsh accounts use -p railwayp alice@example.com -w team-prod',
    ]
  ),
  global: topic(
    [
      'mzsh accounts global <bundle> [-j|--json]',
      'mzsh accounts global <provider> <account> [-w <workspace>] [--clear-workspace] [-j|--json]',
      'mzsh accounts global -p <provider> <account> [-w <workspace>] [--clear-workspace] [-j|--json]',
    ],
    'Update persistent machine-wide default bundle or single provider default.',
    WORKSPACE_OPTS,
    ['mzsh accounts global work', 'mzsh accounts global -p git personal']
  ),
  clear: topic(
    ['mzsh accounts clear [provider] [-p <provider>] [-j|--json]'],
    'Clear shell-scoped exports across all providers or one named provider.',
    QUERY_OPTS,
    ['mzsh accounts clear', 'mzsh accounts clear -p gh']
  ),
  doctor: topic(
    ['mzsh accounts doctor [provider] [-p <provider>] [-r|--repair] [-j|--json]'],
    'Audit vault health, Claude Homebrew/Desktop links, isolated tool config paths, and bundle integrity.',
    ['provider', 'repair', ...JSON_HELP_OPTS],
    ['mzsh accounts doctor', 'mzsh accounts doctor -p git --repair']
  ),
  bundle: topic(
    ['mzsh accounts bundle <list|show|add|edit|remove|use|global> [args] [options]'],
    'Create, inspect, update, remove, or activate multi-provider account bundles.',
    ['set', UNSET_BINDING_OPT, 'description', 'clean', 'global', ...JSON_HELP_OPTS],
    [
      'mzsh accounts bundle add work -s git=work -s gh=work -d "Work stack"',
      'mzsh accounts bundle use work -c',
    ],
    [
      {
        title: 'SUBCOMMANDS',
        lines: [
          'list           List configured bundles and bindings',
          'show <name>    Show bindings and metadata for one bundle',
          'add <name>     Create a bundle with -s <provider>=<account[:workspace]>',
          'edit <name>    Update or remove bindings on an existing bundle',
          'remove <name>  Delete a bundle definition',
          'use <name>     Switch shell (and optionally -g global, -c clean) to a bundle',
          'global <name>  Set the persistent machine-wide default bundle',
        ],
      },
    ]
  ),
  'bundle list': topic(
    ['mzsh accounts bundle list [-j|--json]'],
    'List all configured account bundles and their provider bindings.',
    JSON_HELP_OPTS,
    ['mzsh accounts bundle list', 'mzsh accounts bundle list --json']
  ),
  'bundle show': topic(
    ['mzsh accounts bundle show <name> [-j|--json]'],
    'Display bindings and description for a single named bundle.',
    JSON_HELP_OPTS,
    ['mzsh accounts bundle show work', 'mzsh accounts bundle show personal --json']
  ),
  'bundle add': topic(
    [
      'mzsh accounts bundle add <name> [-s|--set <provider=account[:workspace]>...] [-d|--description <text>] [-j|--json]',
    ],
    'Create a named multi-provider bundle with one or more provider bindings.',
    ['set', 'description', ...JSON_HELP_OPTS],
    [
      'mzsh accounts bundle add work -s git=work -s gh=work -d "Work stack"',
      'mzsh accounts bundle add personal -s git=personal -s railwayp=alice@example.com:personal',
    ]
  ),
  'bundle edit': topic(
    [
      'mzsh accounts bundle edit <name> [-s|--set <provider=account[:workspace]>...] [-u|--unset <provider>...] [-d|--description <text>] [-j|--json]',
    ],
    'Add, update, or remove provider bindings on an existing bundle.',
    ['set', UNSET_BINDING_OPT, 'description', ...JSON_HELP_OPTS],
    [
      'mzsh accounts bundle edit work -u gh -s vercel=work',
      'mzsh accounts bundle edit personal -s git=personal -d "Personal stack"',
    ]
  ),
  'bundle remove': topic(
    ['mzsh accounts bundle remove <name> [-j|--json]'],
    'Remove a named bundle from the registry (clears active global bundle if matched).',
    JSON_HELP_OPTS,
    ['mzsh accounts bundle remove work']
  ),
  'bundle use': topic(
    ['mzsh accounts bundle use <name> [-c|--clean] [-g|--global] [-j|--json]'],
    'Switch shell exports (and optionally global defaults) to a named bundle.',
    ['clean', 'global', ...JSON_HELP_OPTS],
    ['mzsh accounts bundle use work -c', 'mzsh accounts bundle use personal -g']
  ),
  'bundle global': topic(
    ['mzsh accounts bundle global <name> [-j|--json]'],
    'Set a named bundle as the persistent machine-wide default.',
    JSON_HELP_OPTS,
    ['mzsh accounts bundle global work']
  ),
  ...PROFILE_TOPIC_SPECS,
  provider: topic(
    ['mzsh accounts provider <list|show|add|remove> [args] [options]'],
    'Inspect built-in providers or register custom local CLI tools without modifying code.',
    PROVIDER_ADD_OPTS,
    [
      'mzsh accounts provider list',
      'mzsh accounts provider add fly -n "Fly.io" -b fly -e FLY_ACCESS_TOKEN -i',
    ],
    [
      {
        title: 'SUBCOMMANDS',
        lines: [
          'list           List built-in and custom providers with CLI and config-dir support',
          'show <id>      Show tier, binary, allowed env vars, and isolation settings',
          'add <id>       Register or update a custom CLI provider (-n/-b/-e/-i/-d)',
          'remove <id>    Delete a custom provider and its profiles',
        ],
      },
      { title: 'SAFETY', lines: [BLOCKED_SAFETY_VARS_NOTE] },
    ]
  ),
  'provider list': topic(
    ['mzsh accounts provider list [-j|--json]'],
    'List all built-in (vault/native) and user-registered custom providers.',
    JSON_HELP_OPTS,
    ['mzsh accounts provider list', 'mzsh accounts provider list --json']
  ),
  'provider show': topic(
    ['mzsh accounts provider show <id> [-j|--json]'],
    'Inspect provider metadata, binary availability, primary env var, and allowed env vars.',
    JSON_HELP_OPTS,
    ['mzsh accounts provider show vercel', 'mzsh accounts provider show fly']
  ),
  'provider add': topic(
    [
      'mzsh accounts provider add <id> [-n|--name <display>] [-b|--bin <binary>] [-e|--env <VAR>...] [-i|--isolated] [-d|--description <text>] [-j|--json]',
    ],
    'Register a custom local CLI provider; auto-grants MZSH_CUSTOM_<ID>_PROFILE (and MZSH_CUSTOM_<ID>_CONFIG_DIR when -i is set).',
    PROVIDER_ADD_OPTS,
    [
      'mzsh accounts provider add fly -n "Fly.io" -b fly -e FLY_ACCESS_TOKEN,FLY_ORG -i -d "Fly CLI"',
      'mzsh accounts provider add linear -n "Linear CLI" -b linear -e LINEAR_API_KEY -e LINEAR_TEAM',
    ],
    [
      {
        title: 'SAFETY & ENV VARS',
        lines: [
          'Pass -e/--env multiple times or as a comma-separated list (e.g. -e TOKEN_A,TOKEN_B).',
          BLOCKED_SAFETY_VARS_NOTE,
        ],
      },
    ]
  ),
  'provider remove': topic(
    ['mzsh accounts provider remove <id> [-j|--json]'],
    'Remove a custom provider and its stored profiles (built-in providers cannot be removed).',
    JSON_HELP_OPTS,
    ['mzsh accounts provider remove fly']
  ),
};
