import { findProviderDescriptor } from '../../domain/accounts/accounts-providers';
import type { ProviderDescriptor } from '../../domain/accounts/accounts-types';
import { ACCOUNTS_FLAGS, ACTION_ALIASES, CORE_COMMAND_ALIASES } from './accounts-commands';
import {
  TOPIC_HELP_SPECS,
  type HelpOptionRef,
  type HelpSection,
  type TopicHelpSpec,
} from './accounts-help-topics';

export type ProviderDescriptorResolver = (query: string) => ProviderDescriptor | undefined;

function padRight(value: string, width: number): string {
  return value.length >= width ? value : value + ' '.repeat(width - value.length);
}

function formatOptionLines(options: readonly HelpOptionRef[]): string[] {
  const entries = options
    .map((ref) => {
      const longName = typeof ref === 'string' ? ref : ref.long;
      const spec = ACCOUNTS_FLAGS.find((flag) => flag.long === longName);
      if (spec === undefined) return undefined;
      const hint = typeof ref === 'string' ? spec.valueHint : (ref.valueHint ?? spec.valueHint);
      const description =
        typeof ref === 'string' ? spec.description : (ref.description ?? spec.description);
      const shortPrefix = spec.short !== undefined ? `-${spec.short}, ` : '    ';
      const label = `${shortPrefix}--${spec.long}${hint !== undefined ? ` ${hint}` : ''}`;
      return { label, description };
    })
    .filter(
      (entry): entry is { readonly label: string; readonly description: string } =>
        entry !== undefined
    );

  if (entries.length === 0) return [];
  const width = Math.max(...entries.map((entry) => entry.label.length));
  return [
    'OPTIONS',
    ...entries.map((entry) => `  ${padRight(entry.label, width)}  ${entry.description}`),
  ];
}

function renderSection(section: HelpSection): string[] {
  return ['', section.title, ...section.lines.map((line) => `  ${line}`)];
}

function renderTopicSpec(spec: TopicHelpSpec): string {
  const lines: string[] = ['USAGE', ...spec.usage.map((line) => `  ${line}`), '', spec.summary];
  for (const section of spec.sections ?? []) {
    lines.push(...renderSection(section));
  }
  const optionLines = formatOptionLines(spec.options);
  if (optionLines.length > 0) {
    lines.push('', ...optionLines);
  }
  if (spec.examples.length > 0) {
    lines.push('', 'EXAMPLES', ...spec.examples.map((example) => `  ${example}`));
  }
  return lines.join('\n');
}

function describeConfigIsolation(descriptor: ProviderDescriptor): string {
  if (descriptor.tier === 'vault') {
    return 'Managed via encrypted vault and isolated shadow home (supportsConfigDir: false)';
  }
  if (!descriptor.supportsConfigDir || descriptor.configDirEnvVar === undefined) {
    return 'Disabled (supportsConfigDir: false); switches via allowed env variables only';
  }
  const suffix = descriptor.configFileSuffix !== undefined ? `/${descriptor.configFileSuffix}` : '';
  const defaultPath = `$XDG_CONFIG_HOME/mzsh/accounts/profiles/${descriptor.id}/<profile>${suffix}`;
  const mode =
    descriptor.defaultIsolated === true
      ? 'auto-provisioned on add, 0700 dir / 0600 file'
      : 'opt-in via -i/--isolated or --config-dir <path>';
  const shimNote =
    descriptor.id === 'vercel'
      ? '; vercel shim injects --global-config from MZSH_VERCEL_CONFIG_DIR or active-vercel-config-dir'
      : '';
  return `${descriptor.configDirEnvVar} -> ${defaultPath} (${mode}${shimNote})`;
}

function sampleEnvAssignment(descriptor: ProviderDescriptor): string | undefined {
  const candidates = descriptor.allowedEnvVars.filter(
    (name) => name !== descriptor.primaryEnvVar && name !== descriptor.configDirEnvVar
  );
  const candidate = candidates.find((name) => name.endsWith('_EMAIL')) ?? candidates[0];
  if (candidate === undefined) return undefined;
  if (candidate.endsWith('_EMAIL')) return `${candidate}=alice@example.com`;
  if (candidate === 'GH_HOST') return `${candidate}=git.work.example`;
  if (candidate.endsWith('_REGION')) return `${candidate}=us-east-1`;
  return `${candidate}=work`;
}

function renderProviderHelp(descriptor: ProviderDescriptor): string {
  const id = descriptor.id;
  const aliases =
    descriptor.aliases.length > 0 ? `  [aliases: ${descriptor.aliases.join(', ')}]` : '';
  const detailLines = [
    `${descriptor.displayName} (${id})${aliases}`,
    descriptor.summary,
    '',
    'PROVIDER',
    `  Tier              ${descriptor.tier}`,
    `  CLI binary        ${descriptor.cliBinary}`,
    `  Primary env var   ${descriptor.primaryEnvVar}`,
    `  Allowed env vars  ${descriptor.allowedEnvVars.join(', ')}`,
    `  Config isolation  ${describeConfigIsolation(descriptor)}`,
  ];

  if (descriptor.tier === 'vault') {
    const wsFlag =
      descriptor.supportsWorkspace === true ? ' [-w <workspace>] [--clear-workspace]' : '';
    const wsArg = descriptor.supportsWorkspace === true ? ' -w team-prod' : '';
    const optionKeys: HelpOptionRef[] = [
      'global',
      ...(descriptor.supportsWorkspace === true ? (['workspace', 'clear-workspace'] as const) : []),
      'repair',
      'json',
      'help',
    ];
    return [
      ...detailLines,
      '',
      'USAGE',
      `  mzsh accounts ${id} <command> [options]`,
      `  mzsh accounts ${id} <account>`,
      `  mzsh accounts status ${id} [-j|--json]`,
      `  mzsh accounts list ${id} [-j|--json]`,
      `  mzsh accounts clear ${id} [-j|--json]`,
      `  mzsh accounts use -p ${id} <account>${wsFlag} [-g|--global] [-j|--json]`,
      `  mzsh accounts global -p ${id} <account>${wsFlag} [-j|--json]`,
      `  mzsh accounts doctor ${id} [-r|--repair] [-j|--json]`,
      '',
      ...formatOptionLines(optionKeys),
      '',
      'EXAMPLES',
      `  mzsh accounts ${id} list`,
      `  mzsh accounts use -p ${id} alice@example.com${wsArg}`,
      `  mzsh accounts ${id} --help`,
    ].join('\n');
  }

  const sampleEnv = sampleEnvAssignment(descriptor);
  const addFlags = [
    sampleEnv !== undefined ? `-e ${sampleEnv}` : '',
    descriptor.supportsConfigDir && descriptor.defaultIsolated !== true ? '-i' : '',
  ]
    .filter((part) => part.length > 0)
    .join(' ');
  const optionKeys: HelpOptionRef[] = [
    'global',
    {
      long: 'env',
      valueHint: '<KEY=VALUE>',
      description: 'Set an allowed provider environment variable (repeatable)',
    },
    {
      long: 'unset',
      valueHint: '<KEY>',
      description: 'Remove an environment variable during edit (repeatable)',
    },
    'isolated',
    'config-dir',
    'description',
    'repair',
    'json',
    'help',
  ];

  return [
    ...detailLines,
    '',
    'USAGE',
    `  mzsh accounts ${id} [list] [-j|--json]`,
    `  mzsh accounts ${id} status [-j|--json]`,
    `  mzsh accounts ${id} <profile> [-g|--global] [-j|--json]`,
    `  mzsh accounts ${id} use <profile> [-g|--global] [-j|--json]`,
    `  mzsh accounts ${id} global <profile> [-j|--json]`,
    `  mzsh accounts ${id} clear [-j|--json]`,
    `  mzsh accounts ${id} show <profile> [-j|--json]`,
    `  mzsh accounts ${id} add <profile> [-e KEY=VAL...] [-i] [--config-dir <path>] [-d <text>] [-g]`,
    `  mzsh accounts ${id} edit <profile> [-e KEY=VAL...] [-u KEY...] [-i] [--config-dir <path>] [-d <text>] [-g]`,
    `  mzsh accounts ${id} remove <profile> [-j|--json]`,
    `  mzsh accounts doctor ${id} [-r|--repair] [-j|--json]`,
    '',
    ...formatOptionLines(optionKeys),
    '',
    'EXAMPLES',
    `  mzsh accounts ${id} add work${addFlags.length > 0 ? ` ${addFlags}` : ''}`,
    `  mzsh accounts ${id} work`,
    `  mzsh accounts ${id} status`,
    `  mzsh accounts ${id} clear`,
  ].join('\n');
}

function renderOverviewHelp(): string {
  return [
    'USAGE',
    '  mzsh accounts [command] [options]',
    '  mzsh accounts <provider> [subcommand|profile] [options]',
    '',
    'CORE COMMANDS',
    '  menu                         Open interactive two-tab bundle & provider selector',
    '  status [provider]            Show active bundle, drift, shell vs global state',
    '  list [provider]              List configured bundles and registered accounts/profiles',
    '  use <bundle>                 Switch shell (or -g global, -c clean) to a named bundle',
    '  global <bundle>              Set persistent global default bundle',
    '  clear [provider]             Unset shell-scoped overrides across all or one provider',
    '  bundle <subcommand>          Add, edit, show, list, remove, or activate bundles',
    '  profile <subcommand>         Manage profiles for git, gh, aws, gcloud, vercel, kube, docker, npm, codex, stripe, custom',
    '  provider <subcommand>        Inspect built-in providers or register custom CLI providers',
    '  doctor [-r|--repair]         Verify vault health, Claude install/desktop links, and bundles',
    '  help [topic] [action]        Show help for a command, nested sub-action, or provider',
    '',
    'PROVIDER SHORTHANDS & PASSTHROUGH',
    '  mzsh accounts <agyp|claudep|railwayp> ...   Delegate directly to vault switchers',
    '  mzsh accounts <provider> <profile>          Manual per-provider shell override',
    '  mzsh accounts <provider> <action>           Provider-scoped list, status, clear, add, edit, remove, use, global',
    '',
    ...formatOptionLines(['help', 'json', 'provider', 'global', 'clean', 'repair']),
    '',
    'EXAMPLES',
    '  mzsh accounts status',
    '  mzsh accounts use work -c',
    '  mzsh accounts help bundle add',
    '  mzsh accounts provider add --help',
    '  mzsh accounts git --help',
    '',
    'Run `mzsh accounts help <command> [action]` or `mzsh accounts <provider> --help` for details.',
  ].join('\n');
}

export function resolveAccountsHelpTopic(
  positionals: readonly string[],
  cmd: string | undefined,
  hasHelpFlag: boolean,
  resolveProvider?: ProviderDescriptorResolver
): string | undefined {
  if (cmd === 'help') {
    const rest = positionals.slice(1);
    return rest.length === 0 ? (hasHelpFlag ? 'help' : undefined) : rest.join(' ');
  }
  if (cmd === undefined) {
    return undefined;
  }
  const canonical = CORE_COMMAND_ALIASES[cmd];
  if (canonical === 'bundle' || canonical === 'profile' || canonical === 'provider') {
    return positionals[1] !== undefined ? `${canonical} ${positionals[1]}` : canonical;
  }
  if (canonical !== undefined) {
    return canonical;
  }
  const matched = resolveProvider?.(cmd) ?? findProviderDescriptor(cmd);
  if (matched !== undefined) {
    return matched.id;
  }
  return positionals[0];
}

export function renderAccountsHelp(
  topic?: string,
  resolveProvider?: ProviderDescriptorResolver
): {
  readonly text: string;
  readonly validTopic: boolean;
} {
  if (topic === undefined || topic.trim().length === 0) {
    return { text: renderOverviewHelp(), validTopic: true };
  }

  const parts = topic
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((part) => part.length > 0);

  if (parts.length === 1) {
    const raw = parts[0] ?? '';
    const canonical = CORE_COMMAND_ALIASES[raw] ?? raw;
    const spec = TOPIC_HELP_SPECS[canonical];
    if (spec !== undefined) {
      return { text: renderTopicSpec(spec), validTopic: true };
    }
    const provider = resolveProvider?.(raw) ?? findProviderDescriptor(raw);
    if (provider !== undefined) {
      return { text: renderProviderHelp(provider), validTopic: true };
    }
  } else if (parts.length === 2) {
    const parent = CORE_COMMAND_ALIASES[parts[0] ?? ''] ?? parts[0] ?? '';
    const action = ACTION_ALIASES[parts[1] ?? ''] ?? parts[1] ?? '';
    const spec = TOPIC_HELP_SPECS[`${parent} ${action}`];
    if (spec !== undefined) {
      return { text: renderTopicSpec(spec), validTopic: true };
    }
  }

  return {
    validTopic: false,
    text: `Unknown help topic "${topic}".\n\n${renderOverviewHelp()}`,
  };
}
