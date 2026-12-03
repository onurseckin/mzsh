import {
  ACCOUNTS_FLAGS,
  BUNDLE_ACTIONS,
  PROFILE_ACTIONS,
  PROVIDER_ACTIONS,
  PROVIDER_SHORTHAND_ACTIONS,
} from '../cli/accounts/accounts-commands';
import { BUILT_IN_PROVIDERS } from '../domain/accounts/accounts-providers';
import { catalog } from './command-catalog';

function escapeZsh(value: string): string {
  return value.replaceAll("'", "'\\''");
}

function zshEntries(items: ReadonlyArray<readonly [string, string]>): string {
  return items.map(([name, desc]) => `'${escapeZsh(name)}:${escapeZsh(desc)}'`).join(' ');
}

function flagEntries(longNames?: readonly string[]): string {
  const selected =
    longNames === undefined
      ? ACCOUNTS_FLAGS
      : ACCOUNTS_FLAGS.filter((flag) => longNames.includes(flag.long));
  return zshEntries(selected.map((flag) => [`--${flag.long}`, flag.description]));
}

const CORE_ACCOUNT_TOPICS: ReadonlyArray<readonly [string, string]> = [
  ['menu', 'Open interactive bundle and provider selector'],
  ['status', 'Show active bundle and provider states'],
  ['list', 'List configured bundles and profiles'],
  ['use', 'Switch shell to a bundle or manual provider'],
  ['global', 'Persist global default bundle or provider'],
  ['clear', 'Unset shell-scoped account overrides'],
  ['bundle', 'Create edit list or remove account bundles'],
  ['profile', 'Manage native tool and custom profiles'],
  ['provider', 'List inspect or register custom providers'],
  ['doctor', 'Inspect and repair vaults desktop links and configs'],
  ['help', 'Show accounts help'],
];

const ACTION_DESCRIPTIONS: Readonly<Record<string, string>> = {
  list: 'List configured entries',
  show: 'Show entry details',
  add: 'Create a new entry',
  edit: 'Modify an existing entry',
  remove: 'Remove an existing entry',
  use: 'Apply to current shell',
  global: 'Persist as global default',
  status: 'Show active status',
  clear: 'Clear shell overrides',
};

function renderAccountsHelperFunction(): string {
  const providerEntries: Array<readonly [string, string]> = BUILT_IN_PROVIDERS.map((p) => [
    p.id,
    p.summary,
  ]);
  const accountCmds = zshEntries([...CORE_ACCOUNT_TOPICS, ...providerEntries]);
  const helpTopics = zshEntries([...CORE_ACCOUNT_TOPICS, ...providerEntries]);
  const providers = zshEntries(providerEntries);
  const bundleActions = zshEntries(BUNDLE_ACTIONS.map((a) => [a, ACTION_DESCRIPTIONS[a] ?? a]));
  const profileActions = zshEntries(PROFILE_ACTIONS.map((a) => [a, ACTION_DESCRIPTIONS[a] ?? a]));
  const providerActions = zshEntries(PROVIDER_ACTIONS.map((a) => [a, ACTION_DESCRIPTIONS[a] ?? a]));
  const shorthandActions = zshEntries(
    PROVIDER_SHORTHAND_ACTIONS.map((a) => [a, ACTION_DESCRIPTIONS[a] ?? a])
  );
  const nativePattern = BUILT_IN_PROVIDERS.filter((p) => p.tier === 'native')
    .flatMap((p) => [p.id, ...p.aliases])
    .join('|');

  return `_mzsh_accounts() {
  local -a account_cmds bundle_actions profile_actions provider_actions provider_shorthand_actions account_providers account_help_topics account_flags bundle_flags profile_flags provider_flags use_flags global_flags query_flags doctor_flags menu_flags
  account_cmds=(${accountCmds})
  bundle_actions=(${bundleActions})
  profile_actions=(${profileActions})
  provider_actions=(${providerActions})
  provider_shorthand_actions=(${shorthandActions})
  account_providers=(${providers})
  account_help_topics=(${helpTopics})
  account_flags=(${flagEntries()})
  bundle_flags=(${flagEntries(['set', 'unset', 'description', 'clean', 'global', 'json', 'help'])})
  profile_flags=(${flagEntries(['provider', 'env', 'unset', 'description', 'isolated', 'config-dir', 'global', 'workspace', 'clear-workspace', 'json', 'help'])})
  provider_flags=(${flagEntries(['name', 'bin', 'env', 'isolated', 'description', 'json', 'help'])})
  use_flags=(${flagEntries(['provider', 'clean', 'global', 'workspace', 'clear-workspace', 'json', 'help'])})
  global_flags=(${flagEntries(['provider', 'workspace', 'clear-workspace', 'json', 'help'])})
  query_flags=(${flagEntries(['provider', 'json', 'help'])})
  doctor_flags=(${flagEntries(['provider', 'repair', 'json', 'help'])})
  menu_flags=(${flagEntries(['json', 'help'])})

  if (( CURRENT == 3 )); then
    _describe -t subcommands 'accounts command' account_cmds
    if [[ "\${words[CURRENT]:-}" == -* ]]; then
      _describe -t options 'accounts options' account_flags
    fi
    return
  fi

  case "$words[3]" in
    bundle)
      if (( CURRENT == 4 )) && [[ "\${words[CURRENT]:-}" != -* ]]; then
        _describe -t actions 'bundle action' bundle_actions
      else
        _describe -t options 'bundle options' bundle_flags
      fi
      ;;
    profile)
      if (( CURRENT == 4 )) && [[ "\${words[CURRENT]:-}" != -* ]]; then
        _describe -t actions 'profile action' profile_actions
      elif (( CURRENT == 5 )) && [[ "\${words[CURRENT]:-}" != -* ]]; then
        _describe -t providers 'provider' account_providers
      else
        _describe -t options 'profile options' profile_flags
      fi
      ;;
    provider)
      if (( CURRENT == 4 )) && [[ "\${words[CURRENT]:-}" != -* ]]; then
        _describe -t actions 'provider action' provider_actions
      elif (( CURRENT == 5 )) && [[ "\${words[CURRENT]:-}" != -* ]] && [[ "$words[4]" == "show" || "$words[4]" == "remove" ]]; then
        _describe -t providers 'provider' account_providers
      else
        _describe -t options 'provider options' provider_flags
      fi
      ;;
    help)
      if (( CURRENT == 4 )) && [[ "\${words[CURRENT]:-}" != -* ]]; then
        _describe -t topics 'help topic' account_help_topics
      elif (( CURRENT == 5 )) && [[ "\${words[CURRENT]:-}" != -* ]]; then
        case "$words[4]" in
          bundle)
            _describe -t actions 'bundle action' bundle_actions
            ;;
          profile)
            _describe -t actions 'profile action' profile_actions
            ;;
          provider)
            _describe -t actions 'provider action' provider_actions
            ;;
        esac
      fi
      ;;
    menu)
      _describe -t options 'menu options' menu_flags
      ;;
    status|current|st|list|ls|clear|unset|reset)
      if (( CURRENT == 4 )) && [[ "\${words[CURRENT]:-}" != -* ]]; then
        _describe -t providers 'provider' account_providers
      fi
      _describe -t options 'accounts options' query_flags
      ;;
    doctor)
      if (( CURRENT == 4 )) && [[ "\${words[CURRENT]:-}" != -* ]]; then
        _describe -t providers 'provider' account_providers
      fi
      _describe -t options 'doctor options' doctor_flags
      ;;
    use)
      _describe -t options 'use options' use_flags
      ;;
    global)
      _describe -t options 'global options' global_flags
      ;;
    ${nativePattern})
      if (( CURRENT == 4 )) && [[ "\${words[CURRENT]:-}" != -* ]]; then
        _describe -t actions 'provider action' provider_shorthand_actions
      else
        _describe -t options 'profile options' profile_flags
      fi
      ;;
    *)
      _describe -t options 'accounts options' account_flags
      ;;
  esac
}`;
}

export function renderZshCompletion(): string {
  const commandCandidates = catalog.commands
    .map((command) => `'${command.name}:${escapeZsh(command.summary)}'`)
    .join(' ');
  const flagCases = catalog.commands
    .filter((command) => command.parser.flags.length > 0)
    .map((command) => {
      const flags = command.parser.flags
        .map((flag) => `'--${flag.name}:${escapeZsh(flag.description)}'`)
        .join(' ');
      return `    ${command.name})\n      _describe -t options 'options' (${flags})\n      ;;`;
    })
    .join('\n');
  const accountsCase = `    accounts)\n      _mzsh_accounts\n      ;;`;
  return `#compdef mzsh

${renderAccountsHelperFunction()}

_mzsh() {
  local -a commands
  commands=(${commandCandidates})
  if (( CURRENT == 2 )); then
    _describe -t commands 'mzsh command' commands
    return
  fi
  case "$words[2]" in
${accountsCase}
${flagCases}
  esac
}

_mzsh "$@"
`;
}
