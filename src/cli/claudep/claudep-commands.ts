export interface ClaudepOptionSpec {
  flag: string;
  alias?: string;
  argument?: string;
  summary: string;
}

export type ClaudepFlagSpec = ClaudepOptionSpec;

export interface ClaudepArgumentSpec {
  name: string;
  required: boolean;
  summary: string;
}

export interface ClaudepCommandSpec {
  name: string;
  aliases: readonly string[];
  summary: string;
  argument?: ClaudepArgumentSpec;
  options: readonly ClaudepOptionSpec[];
  examples: readonly string[];
  /** Marks commands that change stored state, so help can warn about them. */
  mutates?: boolean;
}

const JSON_OPTION: ClaudepOptionSpec = {
  flag: '--json',
  summary: 'Emit a machine-readable result instead of formatted text.',
};

const HELP_OPTION: ClaudepOptionSpec = {
  flag: '--help',
  alias: '-h',
  summary: 'Show help for this command.',
};

const ACCOUNT_ARGUMENT: ClaudepArgumentSpec = {
  name: 'account',
  required: true,
  summary: 'Email, or any unambiguous prefix or substring of one.',
};

export const CLAUDEP_COMMANDS: readonly ClaudepCommandSpec[] = [
  {
    name: 'use',
    aliases: ['switch'],
    summary: 'Bind an account to this shell.',
    argument: ACCOUNT_ARGUMENT,
    options: [JSON_OPTION, HELP_OPTION],
    examples: ['claudep use work', 'claudep use person@example.com --json'],
  },
  {
    name: 'global',
    aliases: [],
    summary: 'Mirror an account into the login keychain for Claude Desktop and bare claude.',
    argument: ACCOUNT_ARGUMENT,
    options: [JSON_OPTION, HELP_OPTION],
    examples: ['claudep global work'],
    mutates: true,
  },
  {
    name: 'sync',
    aliases: [],
    summary: "Re-push this shell's account, or the global one, into the login keychain.",
    argument: { name: 'account', required: false, summary: 'Defaults to this shell, then global.' },
    options: [JSON_OPTION, HELP_OPTION],
    examples: ['claudep sync', 'claudep sync work'],
    mutates: true,
  },
  {
    name: 'list',
    aliases: ['ls'],
    summary: 'List accounts with their quota.',
    options: [
      {
        flag: '--refresh',
        summary: 'Probe accounts via the OAuth usage API instead of using the cached reading.',
      },
      JSON_OPTION,
      HELP_OPTION,
    ],
    examples: ['claudep list', 'claudep list --json', 'claudep list --refresh'],
  },
  {
    name: 'quota',
    aliases: [],
    summary: 'Report remaining Claude quota across 5h and 7d windows.',
    argument: { name: 'account', required: false, summary: 'Limit the report to one account.' },
    options: [
      { flag: '--cached', summary: 'Never query the API; report the last known reading.' },
      JSON_OPTION,
      HELP_OPTION,
    ],
    examples: ['claudep quota', 'claudep quota --json', 'claudep quota work --cached'],
  },
  {
    name: 'best',
    aliases: [],
    summary: 'Print the account with the most quota left.',
    options: [
      {
        flag: '--min',
        argument: '<percent>',
        summary: 'Require at least this much remaining; exit 3 if nothing qualifies.',
      },
      { flag: '--cached', summary: 'Never query the API; use the last known readings.' },
      JSON_OPTION,
      HELP_OPTION,
    ],
    examples: ['claudep best', 'claudep best --min 20 --json'],
  },
  {
    name: 'auto',
    aliases: [],
    summary: 'Switch this shell to the best account when the current one is running low.',
    options: [
      {
        flag: '--min',
        argument: '<percent>',
        summary: 'Switch when the current account falls below this. Default 15.',
      },
      { flag: '--cached', summary: 'Never query the API; use the last known readings.' },
      JSON_OPTION,
      HELP_OPTION,
    ],
    examples: ['claudep auto', 'claudep auto --min 25 --json'],
  },
  {
    name: 'current',
    aliases: ['whoami'],
    summary: "Show this shell's account and the global default.",
    options: [JSON_OPTION, HELP_OPTION],
    examples: ['claudep current --json'],
  },
  {
    name: 'login',
    aliases: [],
    summary: 'Sign in to an additional account. Needs a terminal.',
    argument: {
      name: 'email',
      required: false,
      summary: 'Used only if the account cannot be read from the sign-in itself.',
    },
    options: [JSON_OPTION, HELP_OPTION],
    examples: ['claudep login', 'claudep login person@example.com'],
    mutates: true,
  },
  {
    name: 'claim',
    aliases: [],
    summary: 'Attach a kept sign-in whose account could not be identified.',
    argument: { name: 'email', required: true, summary: 'Account the kept sign-in belongs to.' },
    options: [JSON_OPTION, HELP_OPTION],
    examples: ['claudep claim person@example.com'],
    mutates: true,
  },
  {
    name: 'import',
    aliases: [],
    summary: 'Adopt whatever account the login keychain currently holds.',
    options: [JSON_OPTION, HELP_OPTION],
    examples: ['claudep import'],
    mutates: true,
  },
  {
    name: 'logout',
    aliases: ['rm', 'remove'],
    summary: 'Forget an account and delete its sandbox. The stored sign-in is lost.',
    argument: ACCOUNT_ARGUMENT,
    options: [JSON_OPTION, HELP_OPTION],
    examples: ['claudep logout old@example.com'],
    mutates: true,
  },
  {
    name: 'doctor',
    aliases: [],
    summary:
      'Report vault health, stored sign-ins, their backup copies and running claude instances.',
    options: [
      {
        flag: '--repair',
        summary:
          'Restore any missing or unopenable sign-in from its backup copies and complete the copies.',
      },
      JSON_OPTION,
      HELP_OPTION,
    ],
    examples: ['claudep doctor', 'claudep doctor --repair', 'claudep doctor --json'],
  },
  {
    name: 'menu',
    aliases: ['pick'],
    summary: 'Open the interactive account menu. This is what a bare `claudep` runs.',
    options: [HELP_OPTION],
    examples: ['claudep', 'claudep menu'],
  },
  {
    name: 'help',
    aliases: [],
    summary: 'Show help for claudep or for one command.',
    argument: { name: 'command', required: false, summary: 'Command to describe.' },
    options: [],
    examples: ['claudep help', 'claudep help auto'],
  },
];

export function findCommand(name: string): ClaudepCommandSpec | undefined {
  const lowered = name.toLowerCase();
  return CLAUDEP_COMMANDS.find(
    (command) => command.name === lowered || command.aliases.includes(lowered)
  );
}

export function commandNames(): string[] {
  return CLAUDEP_COMMANDS.flatMap((command) => [command.name, ...command.aliases]);
}
