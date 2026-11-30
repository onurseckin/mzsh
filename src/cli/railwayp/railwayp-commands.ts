import {
  findProfileCommand,
  PROFILE_HELP_OPTION,
  PROFILE_JSON_OPTION,
  profileCommandNames,
  type ProfileArgumentSpec,
  type ProfileCommandSpec,
  type ProfileOptionSpec,
} from '../profile-switcher/cli-spec';

const ACCOUNT_ARGUMENT: ProfileArgumentSpec = {
  name: 'account',
  required: true,
  summary: 'Account email, slug, name, or unambiguous prefix or substring.',
};

const WORKSPACE_OPTION: ProfileOptionSpec = {
  flag: '--workspace',
  alias: '-w',
  argument: '<workspace>',
  summary: 'Workspace name, ID, or unambiguous prefix or substring.',
};

const CLEAR_WORKSPACE_OPTION: ProfileOptionSpec = {
  flag: '--clear-workspace',
  summary: 'Clear any workspace override instead of using the account default.',
};

const GLOBAL_OPTION: ProfileOptionSpec = {
  flag: '--global',
  alias: '-g',
  summary: 'Apply this change to the global default.',
};

export const RAILWAYP_COMMANDS: readonly ProfileCommandSpec[] = [
  {
    name: 'use',
    aliases: ['switch'],
    summary: 'Bind a Railway account and optional workspace to this shell.',
    argument: ACCOUNT_ARGUMENT,
    options: [WORKSPACE_OPTION, CLEAR_WORKSPACE_OPTION, PROFILE_JSON_OPTION, PROFILE_HELP_OPTION],
    examples: [
      'railwayp use work',
      'railwayp use alice@example.com --workspace acme',
      'railwayp use work --clear-workspace --json',
    ],
  },
  {
    name: 'global',
    aliases: [],
    summary: 'Point ~/.railway at an account as the global default.',
    argument: ACCOUNT_ARGUMENT,
    options: [WORKSPACE_OPTION, CLEAR_WORKSPACE_OPTION, PROFILE_JSON_OPTION, PROFILE_HELP_OPTION],
    examples: [
      'railwayp global work',
      'railwayp global alice@example.com -w acme',
      'railwayp global work --clear-workspace',
    ],
    mutates: true,
  },
  {
    name: 'workspace',
    aliases: ['ws'],
    summary: 'List, switch, or clear the active Railway workspace.',
    argument: {
      name: 'query',
      required: false,
      summary: 'Workspace name, ID, or prefix. Omit to list workspaces.',
    },
    options: [
      {
        flag: '--account',
        alias: '-a',
        argument: '<account>',
        summary: 'Target a specific account instead of the currently active one.',
      },
      GLOBAL_OPTION,
      {
        flag: '--clear',
        summary: 'Clear the active workspace override for the selected scope.',
      },
      {
        flag: '--list',
        summary: 'List cached workspaces for the target account.',
      },
      PROFILE_JSON_OPTION,
      PROFILE_HELP_OPTION,
    ],
    examples: [
      'railwayp workspace',
      'railwayp ws acme',
      'railwayp ws acme --global',
      'railwayp ws --account work --list --json',
      'railwayp ws --clear',
    ],
  },
  {
    name: 'clear',
    aliases: ['unset'],
    summary: 'Remove shell-scoped RAILWAYP_* overrides so this shell follows global.',
    options: [PROFILE_JSON_OPTION, PROFILE_HELP_OPTION],
    examples: ['railwayp clear', 'railwayp unset --json'],
  },
  {
    name: 'list',
    aliases: ['ls'],
    summary: 'List Railway accounts, active workspaces, and authentication status.',
    options: [PROFILE_JSON_OPTION, PROFILE_HELP_OPTION],
    examples: ['railwayp list', 'railwayp ls --json'],
  },
  {
    name: 'current',
    aliases: ['status'],
    summary: 'Show active shell and global Railway account, workspace, and linked project.',
    options: [PROFILE_JSON_OPTION, PROFILE_HELP_OPTION],
    examples: ['railwayp current', 'railwayp status --json'],
  },
  {
    name: 'sync',
    aliases: ['refresh'],
    summary: 'Refresh account metadata and cached workspaces via `railway whoami --json`.',
    argument: {
      name: 'account',
      required: false,
      summary: 'Account query to sync. Omit to sync the active account, or pass --all.',
    },
    options: [
      {
        flag: '--all',
        summary: 'Sync every account registered in the vault.',
      },
      PROFILE_JSON_OPTION,
      PROFILE_HELP_OPTION,
    ],
    examples: ['railwayp sync', 'railwayp sync work', 'railwayp sync --all --json'],
    mutates: true,
  },
  {
    name: 'login',
    aliases: [],
    summary: 'Sign in to a Railway account inside an isolated shadow home.',
    options: [
      WORKSPACE_OPTION,
      {
        flag: '--browserless',
        summary: 'Pass --browserless to `railway login` for device-code sign-in.',
      },
      GLOBAL_OPTION,
      PROFILE_JSON_OPTION,
      PROFILE_HELP_OPTION,
    ],
    examples: ['railwayp login', 'railwayp login --browserless --global', 'railwayp login -w acme'],
    mutates: true,
  },
  {
    name: 'import',
    aliases: [],
    summary: 'Import the currently authenticated ~/.railway account into the vault.',
    options: [WORKSPACE_OPTION, GLOBAL_OPTION, PROFILE_JSON_OPTION, PROFILE_HELP_OPTION],
    examples: ['railwayp import', 'railwayp import -w acme --json'],
    mutates: true,
  },
  {
    name: 'logout',
    aliases: ['remove', 'rm'],
    summary: 'Remove a Railway account and delete its isolated shadow home and backup.',
    argument: ACCOUNT_ARGUMENT,
    options: [PROFILE_JSON_OPTION, PROFILE_HELP_OPTION],
    examples: ['railwayp logout old@example.com', 'railwayp remove work --json'],
    mutates: true,
  },
  {
    name: 'doctor',
    aliases: [],
    summary: 'Inspect vault health, ~/.railway symlink state, backups, and workspaces.',
    options: [
      {
        flag: '--repair',
        summary: 'Repair drift, rebuild shadow homes, restore backups, and sync workspace cache.',
      },
      PROFILE_JSON_OPTION,
      PROFILE_HELP_OPTION,
    ],
    examples: ['railwayp doctor', 'railwayp doctor --repair', 'railwayp doctor --json'],
  },
  {
    name: 'menu',
    aliases: ['pick'],
    summary: 'Open the interactive account and workspace menu. Default for bare `railwayp`.',
    options: [PROFILE_HELP_OPTION],
    examples: ['railwayp', 'railwayp menu'],
  },
  {
    name: 'help',
    aliases: [],
    summary: 'Show help for railwayp or for one command.',
    argument: { name: 'command', required: false, summary: 'Command to describe.' },
    options: [],
    examples: ['railwayp help', 'railwayp help workspace'],
  },
];

export function findRailwaypCommand(name: string): ProfileCommandSpec | undefined {
  return findProfileCommand(RAILWAYP_COMMANDS, name);
}

export function railwaypCommandNames(): readonly string[] {
  return profileCommandNames(RAILWAYP_COMMANDS);
}
