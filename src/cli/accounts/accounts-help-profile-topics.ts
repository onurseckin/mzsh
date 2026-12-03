export interface HelpFlagOverride {
  readonly long: string;
  readonly valueHint?: string;
  readonly description?: string;
}

export type HelpOptionRef = string | HelpFlagOverride;

export interface HelpSection {
  readonly title: string;
  readonly lines: readonly string[];
}

export interface TopicHelpSpec {
  readonly usage: readonly string[];
  readonly summary: string;
  readonly sections?: readonly HelpSection[];
  readonly options: readonly HelpOptionRef[];
  readonly examples: readonly string[];
}

export function topic(
  usage: readonly string[],
  summary: string,
  options: readonly HelpOptionRef[],
  examples: readonly string[],
  sections?: readonly HelpSection[]
): TopicHelpSpec {
  return { usage, summary, options, examples, ...(sections !== undefined ? { sections } : {}) };
}

export const JSON_HELP_OPTS: readonly HelpOptionRef[] = ['json', 'help'];
export const QUERY_OPTS: readonly HelpOptionRef[] = ['provider', 'json', 'help'];
export const WORKSPACE_OPTS: readonly HelpOptionRef[] = [
  'provider',
  'workspace',
  'clear-workspace',
  'json',
  'help',
];

const ENV_ASSIGN_OPT: HelpFlagOverride = {
  long: 'env',
  valueHint: '<KEY=VALUE>',
  description: 'Set an allowed provider environment variable (repeatable)',
};

const UNSET_ENV_OPT: HelpFlagOverride = {
  long: 'unset',
  valueHint: '<KEY>',
  description: 'Remove an environment variable from the profile (repeatable)',
};

const PROFILE_USE_OPTS: readonly HelpOptionRef[] = [
  'provider',
  'global',
  ...WORKSPACE_OPTS.slice(1),
];
const PROFILE_ADD_OPTS: readonly HelpOptionRef[] = [
  'provider',
  ENV_ASSIGN_OPT,
  'isolated',
  'config-dir',
  'description',
  'global',
  ...JSON_HELP_OPTS,
];
const PROFILE_EDIT_OPTS: readonly HelpOptionRef[] = [
  'provider',
  ENV_ASSIGN_OPT,
  UNSET_ENV_OPT,
  ...PROFILE_ADD_OPTS.slice(2),
];

export const PROFILE_TOPIC_SPECS: Readonly<Record<string, TopicHelpSpec>> = {
  profile: topic(
    ['mzsh accounts profile <list|show|add|edit|remove|use|global> [args] [options]'],
    'Manage profiles for Tier-2 native tools and user-registered custom providers.',
    [
      'provider',
      ENV_ASSIGN_OPT,
      UNSET_ENV_OPT,
      'description',
      'isolated',
      'config-dir',
      'global',
      'workspace',
      'clear-workspace',
      ...JSON_HELP_OPTS,
    ],
    [
      'mzsh accounts profile add git work -e GIT_AUTHOR_EMAIL=alice@example.com -g',
      'mzsh accounts profile use git personal',
    ],
    [
      {
        title: 'SUBCOMMANDS',
        lines: [
          'list [provider]              List registered profiles (all or one provider)',
          'show <provider> <profile>    Show profile env vars and isolated config path',
          'add <provider> <profile>     Create a new Tier-2 or custom profile',
          'edit <provider> <profile>    Update env vars, unset keys, or isolation config',
          'remove <provider> <profile>  Delete a Tier-2 or custom profile',
          'use <provider> <profile>     Switch shell to one provider profile',
          'global <provider> <profile>  Set the persistent global default profile',
        ],
      },
    ]
  ),
  'profile list': topic(
    ['mzsh accounts profile list [provider] [-p <provider>] [-j|--json]'],
    'List profiles across all providers or scoped to one provider.',
    QUERY_OPTS,
    ['mzsh accounts profile list git', 'mzsh accounts profile list -p vercel --json']
  ),
  'profile show': topic(
    [
      'mzsh accounts profile show <provider> <profile> [-j|--json]',
      'mzsh accounts profile show -p <provider> <profile> [-j|--json]',
    ],
    'Show stored environment variables, global flag, and isolated path for a profile.',
    QUERY_OPTS,
    ['mzsh accounts profile show git work', 'mzsh accounts profile show -p aws work']
  ),
  'profile add': topic(
    [
      'mzsh accounts profile add <provider> <profile> [-e KEY=VAL...] [-i|--isolated] [--config-dir <path>] [-d <text>] [-g|--global] [-j|--json]',
      'mzsh accounts profile add -p <provider> <profile> [options]',
    ],
    'Create a Tier-2 or custom provider profile and provision isolated config storage when enabled.',
    PROFILE_ADD_OPTS,
    [
      'mzsh accounts profile add git work -e GIT_AUTHOR_EMAIL=alice@example.com -g',
      'mzsh accounts profile add aws work -e AWS_PROFILE=work -e AWS_REGION=us-east-1 -i',
    ]
  ),
  'profile edit': topic(
    [
      'mzsh accounts profile edit <provider> <profile> [-e KEY=VAL...] [-u KEY...] [-i|--isolated] [--config-dir <path>] [-d <text>] [-g|--global] [-j|--json]',
      'mzsh accounts profile edit -p <provider> <profile> [options]',
    ],
    'Modify environment variables, description, or isolated config path on an existing profile.',
    PROFILE_EDIT_OPTS,
    [
      'mzsh accounts profile edit git work -e GIT_AUTHOR_NAME=Alice -u GIT_SSH_COMMAND',
      'mzsh accounts profile edit aws personal -i',
    ]
  ),
  'profile remove': topic(
    [
      'mzsh accounts profile remove <provider> <profile> [-j|--json]',
      'mzsh accounts profile remove -p <provider> <profile> [-j|--json]',
    ],
    'Remove a Tier-2 or custom profile from the registry.',
    QUERY_OPTS,
    ['mzsh accounts profile remove git personal']
  ),
  'profile use': topic(
    [
      'mzsh accounts profile use <provider> <profile> [-g|--global] [-w <workspace>] [--clear-workspace] [-j|--json]',
      'mzsh accounts profile use -p <provider> <profile> [options]',
    ],
    'Activate a single provider profile in the current shell (and optionally global defaults).',
    PROFILE_USE_OPTS,
    [
      'mzsh accounts profile use git work -g',
      'mzsh accounts profile use railwayp alice@example.com -w team-prod',
    ]
  ),
  'profile global': topic(
    [
      'mzsh accounts profile global <provider> <profile> [-w <workspace>] [--clear-workspace] [-j|--json]',
      'mzsh accounts profile global -p <provider> <profile> [options]',
    ],
    'Set a profile as the persistent global default for one provider.',
    WORKSPACE_OPTS,
    ['mzsh accounts profile global vercel work']
  ),
};
