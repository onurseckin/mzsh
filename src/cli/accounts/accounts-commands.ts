export interface AccountsFlagMetadata {
  readonly short?: string;
  readonly long: string;
  readonly takesValue: boolean;
  readonly multiValue?: boolean;
  readonly valueHint?: string;
  readonly description: string;
}

export const ACCOUNTS_FLAGS: readonly AccountsFlagMetadata[] = [
  { short: 'h', long: 'help', takesValue: false, description: 'Show help for this command' },
  { short: 'j', long: 'json', takesValue: false, description: 'Emit machine-readable JSON output' },
  {
    short: 'p',
    long: 'provider',
    takesValue: true,
    valueHint: '<provider>',
    description: 'Target a specific provider ID or alias',
  },
  {
    short: 'g',
    long: 'global',
    takesValue: false,
    description: 'Also persist global machine default',
  },
  {
    short: 'w',
    long: 'workspace',
    takesValue: true,
    valueHint: '<workspace>',
    description: 'Workspace name/ID (for railwayp)',
  },
  {
    long: 'clear-workspace',
    takesValue: false,
    description: 'Clear Railway shell/global workspace',
  },
  {
    short: 'c',
    long: 'clean',
    takesValue: false,
    description: 'Unset providers absent from bundle',
  },
  {
    short: 's',
    long: 'set',
    takesValue: true,
    multiValue: true,
    valueHint: '<provider=account[:workspace]>',
    description: 'Bundle binding (repeatable)',
  },
  {
    short: 'u',
    long: 'unset',
    takesValue: true,
    multiValue: true,
    valueHint: '<key>',
    description: 'Remove provider binding or env variable (repeatable)',
  },
  {
    short: 'e',
    long: 'env',
    takesValue: true,
    multiValue: true,
    valueHint: '<KEY=VALUE>',
    description: 'Profile env assignment (KEY=VALUE) or allowed provider env var',
  },
  {
    short: 'd',
    long: 'description',
    takesValue: true,
    valueHint: '<text>',
    description: 'Optional human description',
  },
  {
    short: 'i',
    long: 'isolated',
    takesValue: false,
    description: 'Provision an isolated config directory/file',
  },
  {
    long: 'config-dir',
    takesValue: true,
    valueHint: '<path>',
    description: 'Custom isolated config directory or file',
  },
  {
    short: 'n',
    long: 'name',
    takesValue: true,
    valueHint: '<display>',
    description: 'Display name for custom provider',
  },
  {
    short: 'b',
    long: 'bin',
    takesValue: true,
    valueHint: '<binary>',
    description: 'CLI executable name on PATH',
  },
  { short: 'r', long: 'repair', takesValue: false, description: 'Attempt safe automated repairs' },
];

export const CORE_COMMAND_ALIASES: Readonly<Record<string, string>> = {
  menu: 'menu',
  status: 'status',
  current: 'status',
  st: 'status',
  list: 'list',
  ls: 'list',
  use: 'use',
  global: 'global',
  clear: 'clear',
  unset: 'clear',
  reset: 'clear',
  bundle: 'bundle',
  profile: 'profile',
  provider: 'provider',
  doctor: 'doctor',
  help: 'help',
};

export const BUNDLE_ACTIONS: readonly BundleActionKind[] = [
  'list',
  'show',
  'add',
  'edit',
  'remove',
  'use',
  'global',
];

export const PROFILE_ACTIONS: readonly ProfileActionKind[] = [
  'list',
  'show',
  'add',
  'edit',
  'remove',
  'use',
  'global',
];

export const PROVIDER_ACTIONS: readonly ProviderActionKind[] = ['list', 'show', 'add', 'remove'];

export const PROVIDER_SHORTHAND_ACTIONS: readonly string[] = [
  'list',
  'status',
  'clear',
  'show',
  'add',
  'edit',
  'remove',
  'use',
  'global',
];

export const ACTION_ALIASES: Readonly<Record<string, BundleActionKind>> = {
  list: 'list',
  ls: 'list',
  show: 'show',
  add: 'add',
  create: 'add',
  set: 'add',
  edit: 'edit',
  update: 'edit',
  remove: 'remove',
  rm: 'remove',
  delete: 'remove',
  use: 'use',
  global: 'global',
};

export function findFlagSpec(token: string, isShort: boolean): AccountsFlagMetadata | undefined {
  return ACCOUNTS_FLAGS.find((flag) => (isShort ? flag.short === token : flag.long === token));
}

export const TIER1_PASSTHROUGH_MAP: Readonly<Record<string, 'agyp' | 'claudep' | 'railwayp'>> = {
  agyp: 'agyp',
  agy: 'agyp',
  antigravity: 'agyp',
  claudep: 'claudep',
  claude: 'claudep',
  'claude-code': 'claudep',
  railwayp: 'railwayp',
  railway: 'railwayp',
};

export type BundleActionKind = 'list' | 'show' | 'add' | 'edit' | 'remove' | 'use' | 'global';
export type ProfileActionKind = 'list' | 'show' | 'add' | 'edit' | 'remove' | 'use' | 'global';
export type ProviderActionKind = 'list' | 'show' | 'add' | 'remove';

export type ParsedAccountsCommand =
  | { readonly kind: 'help'; readonly topic?: string }
  | { readonly kind: 'menu'; readonly json: boolean }
  | { readonly kind: 'status'; readonly provider?: string; readonly json: boolean }
  | { readonly kind: 'list'; readonly provider?: string; readonly json: boolean }
  | {
      readonly kind: 'useBundle';
      readonly name: string;
      readonly clean: boolean;
      readonly global: boolean;
      readonly json: boolean;
    }
  | { readonly kind: 'globalBundle'; readonly name: string; readonly json: boolean }
  | { readonly kind: 'clear'; readonly provider?: string; readonly json: boolean }
  | {
      readonly kind: 'bundle';
      readonly action: BundleActionKind;
      readonly name?: string;
      readonly description?: string;
      readonly setEntries: readonly string[];
      readonly removeProviders: readonly string[];
      readonly clean: boolean;
      readonly global: boolean;
      readonly json: boolean;
    }
  | {
      readonly kind: 'profile';
      readonly action: ProfileActionKind;
      readonly provider?: string;
      readonly profile?: string;
      readonly description?: string;
      readonly configDir?: string;
      readonly isolated: boolean;
      readonly envEntries: readonly string[];
      readonly unsetEnvKeys: readonly string[];
      readonly global: boolean;
      readonly workspace?: string;
      readonly clearWorkspace: boolean;
      readonly json: boolean;
    }
  | {
      readonly kind: 'provider';
      readonly action: ProviderActionKind;
      readonly id?: string;
      readonly displayName?: string;
      readonly cliBinary?: string;
      readonly summary?: string;
      readonly allowedEnvVars: readonly string[];
      readonly supportsConfigDir: boolean;
      readonly json: boolean;
    }
  | {
      readonly kind: 'doctor';
      readonly repair: boolean;
      readonly provider?: string;
      readonly json: boolean;
    }
  | {
      readonly kind: 'passthrough';
      readonly provider: 'agyp' | 'claudep' | 'railwayp';
      readonly args: readonly string[];
    };
