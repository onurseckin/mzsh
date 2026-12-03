import type { CustomProviderDefinition, ProviderDescriptor } from './accounts-types';

const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const ENV_VAR_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;
const BLOCKED_ENV_VAR_PREFIX_PATTERN = /^(?:LD|DYLD)_/;

export const BLOCKED_ENV_VARS: ReadonlySet<string> = new Set([
  'PATH',
  'HOME',
  'SHELL',
  'USER',
  'LOGNAME',
  'IFS',
  'ENV',
  'BASH_ENV',
  'ZDOTDIR',
  'FPATH',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'DYLD_FRAMEWORK_PATH',
  'NODE_OPTIONS',
  'BUN_OPTIONS',
  'PYTHONSTARTUP',
  'PYTHONPATH',
  'PROMPT_COMMAND',
  'PERL5OPT',
  'RUBYOPT',
  'GIT_EXEC_PATH',
]);

export const BUILT_IN_PROVIDERS: readonly ProviderDescriptor[] = [
  {
    id: 'agyp',
    aliases: ['agy', 'antigravity'],
    tier: 'vault',
    displayName: 'Antigravity',
    cliBinary: 'agy',
    summary: 'Antigravity CLI & Desktop accounts with shadow home and keychain isolation.',
    primaryEnvVar: 'AGYP_ACCOUNT',
    allowedEnvVars: ['AGYP_ACCOUNT', 'AGYP_HOME', 'AGYP_REAL_HOME'],
    supportsConfigDir: false,
  },
  {
    id: 'claudep',
    aliases: ['claude', 'claude-code'],
    tier: 'vault',
    displayName: 'Claude Code & Desktop',
    cliBinary: 'claude',
    summary: 'Claude Code CLI & Desktop accounts with keychain, state, and app-dir isolation.',
    primaryEnvVar: 'CLAUDEP_ACCOUNT',
    allowedEnvVars: ['CLAUDEP_ACCOUNT', 'CLAUDEP_HOME', 'CLAUDEP_REAL_HOME'],
    supportsConfigDir: false,
  },
  {
    id: 'railwayp',
    aliases: ['railway'],
    tier: 'vault',
    displayName: 'Railway',
    cliBinary: 'railway',
    summary: 'Railway CLI accounts and workspace defaults.',
    primaryEnvVar: 'RAILWAYP_ACCOUNT',
    allowedEnvVars: [
      'RAILWAYP_ACCOUNT',
      'RAILWAYP_HOME',
      'RAILWAYP_REAL_HOME',
      'RAILWAYP_WORKSPACE',
      'RAILWAYP_WORKSPACE_ID',
    ],
    supportsConfigDir: false,
    supportsWorkspace: true,
  },
  {
    id: 'git',
    aliases: [],
    tier: 'native',
    displayName: 'Git Identity',
    cliBinary: 'git',
    summary: 'Git author/committer identity, isolated global gitconfig, and SSH command.',
    primaryEnvVar: 'MZSH_GIT_PROFILE',
    allowedEnvVars: [
      'MZSH_GIT_PROFILE',
      'GIT_CONFIG_GLOBAL',
      'GIT_AUTHOR_NAME',
      'GIT_AUTHOR_EMAIL',
      'GIT_COMMITTER_NAME',
      'GIT_COMMITTER_EMAIL',
      'GIT_SSH_COMMAND',
    ],
    supportsConfigDir: true,
    configDirEnvVar: 'GIT_CONFIG_GLOBAL',
    configFileSuffix: 'gitconfig',
    defaultIsolated: true,
  },
  {
    id: 'gh',
    aliases: ['github'],
    tier: 'native',
    displayName: 'GitHub CLI',
    cliBinary: 'gh',
    summary: 'Isolated GH_CONFIG_DIR profiles and GitHub Enterprise hosts.',
    primaryEnvVar: 'MZSH_GH_PROFILE',
    allowedEnvVars: ['MZSH_GH_PROFILE', 'GH_CONFIG_DIR', 'GH_HOST'],
    supportsConfigDir: true,
    configDirEnvVar: 'GH_CONFIG_DIR',
    defaultIsolated: true,
  },
  {
    id: 'aws',
    aliases: [],
    tier: 'native',
    displayName: 'AWS CLI',
    cliBinary: 'aws',
    summary: 'AWS_PROFILE, region, and optional isolated config/credentials files.',
    primaryEnvVar: 'MZSH_AWS_PROFILE',
    allowedEnvVars: [
      'MZSH_AWS_PROFILE',
      'AWS_PROFILE',
      'AWS_DEFAULT_REGION',
      'AWS_REGION',
      'AWS_CONFIG_FILE',
      'AWS_SHARED_CREDENTIALS_FILE',
    ],
    supportsConfigDir: true,
    configDirEnvVar: 'AWS_CONFIG_FILE',
    configFileSuffix: 'config',
    defaultIsolated: false,
  },
  {
    id: 'gcloud',
    aliases: ['gcp'],
    tier: 'native',
    displayName: 'Google Cloud SDK',
    cliBinary: 'gcloud',
    summary: 'CLOUDSDK_ACTIVE_CONFIG_NAME, project, and isolated CLOUDSDK_CONFIG dirs.',
    primaryEnvVar: 'MZSH_GCLOUD_PROFILE',
    allowedEnvVars: [
      'MZSH_GCLOUD_PROFILE',
      'CLOUDSDK_ACTIVE_CONFIG_NAME',
      'CLOUDSDK_CORE_PROJECT',
      'CLOUDSDK_CONFIG',
    ],
    supportsConfigDir: true,
    configDirEnvVar: 'CLOUDSDK_CONFIG',
    defaultIsolated: false,
  },
  {
    id: 'vercel',
    aliases: [],
    tier: 'native',
    displayName: 'Vercel CLI',
    cliBinary: 'vercel',
    summary: 'Isolated Vercel global-config directories routed transparently by the vercel shim.',
    primaryEnvVar: 'MZSH_VERCEL_PROFILE',
    allowedEnvVars: [
      'MZSH_VERCEL_PROFILE',
      'MZSH_VERCEL_CONFIG_DIR',
      'VERCEL_ORG_ID',
      'VERCEL_PROJECT_ID',
    ],
    supportsConfigDir: true,
    configDirEnvVar: 'MZSH_VERCEL_CONFIG_DIR',
    defaultIsolated: true,
  },
  {
    id: 'kube',
    aliases: ['kubectl', 'k8s'],
    tier: 'native',
    displayName: 'Kubernetes',
    cliBinary: 'kubectl',
    summary: 'Per-profile KUBECONFIG isolation for company and personal clusters.',
    primaryEnvVar: 'MZSH_KUBE_PROFILE',
    allowedEnvVars: ['MZSH_KUBE_PROFILE', 'KUBECONFIG'],
    supportsConfigDir: true,
    configDirEnvVar: 'KUBECONFIG',
    configFileSuffix: 'config',
    defaultIsolated: true,
  },
  {
    id: 'docker',
    aliases: [],
    tier: 'native',
    displayName: 'Docker CLI',
    cliBinary: 'docker',
    summary: 'Isolated DOCKER_CONFIG directories for separate registry credentials.',
    primaryEnvVar: 'MZSH_DOCKER_PROFILE',
    allowedEnvVars: ['MZSH_DOCKER_PROFILE', 'DOCKER_CONFIG'],
    supportsConfigDir: true,
    configDirEnvVar: 'DOCKER_CONFIG',
    defaultIsolated: true,
  },
  {
    id: 'npm',
    aliases: [],
    tier: 'native',
    displayName: 'npm / Registry',
    cliBinary: 'npm',
    summary: 'Per-profile NPM_CONFIG_USERCONFIG .npmrc files for scoped registries.',
    primaryEnvVar: 'MZSH_NPM_PROFILE',
    allowedEnvVars: ['MZSH_NPM_PROFILE', 'NPM_CONFIG_USERCONFIG'],
    supportsConfigDir: true,
    configDirEnvVar: 'NPM_CONFIG_USERCONFIG',
    configFileSuffix: '.npmrc',
    defaultIsolated: true,
  },
  {
    id: 'codex',
    aliases: [],
    tier: 'native',
    displayName: 'OpenAI Codex CLI',
    cliBinary: 'codex',
    summary: 'Isolated CODEX_HOME directories for separate Codex CLI accounts.',
    primaryEnvVar: 'MZSH_CODEX_PROFILE',
    allowedEnvVars: ['MZSH_CODEX_PROFILE', 'CODEX_HOME'],
    supportsConfigDir: true,
    configDirEnvVar: 'CODEX_HOME',
    defaultIsolated: true,
  },
  {
    id: 'stripe',
    aliases: [],
    tier: 'native',
    displayName: 'Stripe CLI',
    cliBinary: 'stripe',
    summary: 'Stripe CLI project selection via STRIPE_PROJECT_NAME.',
    primaryEnvVar: 'MZSH_STRIPE_PROFILE',
    allowedEnvVars: ['MZSH_STRIPE_PROFILE', 'STRIPE_PROJECT_NAME'],
    supportsConfigDir: false,
  },
];

export const VAULT_PROVIDER_IDS: ReadonlySet<string> = new Set(['agyp', 'claudep', 'railwayp']);

export const RESERVED_CUSTOM_PROVIDER_IDS: ReadonlySet<string> = new Set([
  'menu',
  'status',
  'st',
  'current',
  'list',
  'ls',
  'use',
  'global',
  'clear',
  'unset',
  'reset',
  'bundle',
  'profile',
  'provider',
  'doctor',
  'help',
]);

export function normalizeSlug(raw: string): string | null {
  if (/[\r\n\0]/.test(raw)) {
    return null;
  }
  const trimmed = raw.trim().toLowerCase();
  if (!SLUG_PATTERN.test(trimmed) || trimmed.includes('..')) {
    return null;
  }
  return trimmed;
}

export function isBlockedEnvVarName(name: string): boolean {
  return BLOCKED_ENV_VARS.has(name) || BLOCKED_ENV_VAR_PREFIX_PATTERN.test(name);
}

export function isSafeCustomEnvVarName(name: string): boolean {
  return ENV_VAR_PATTERN.test(name) && !isBlockedEnvVarName(name);
}

export function customProviderPrimaryEnv(id: string): string {
  const normalized = id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  return `MZSH_CUSTOM_${normalized}_PROFILE`;
}

export function customProviderConfigDirEnv(id: string): string {
  const normalized = id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  return `MZSH_CUSTOM_${normalized}_CONFIG_DIR`;
}

export function toCustomProviderDescriptor(def: CustomProviderDefinition): ProviderDescriptor {
  const primaryEnvVar = customProviderPrimaryEnv(def.id);
  const configDirEnvVar = def.supportsConfigDir ? customProviderConfigDirEnv(def.id) : undefined;
  const allowed = new Set<string>([primaryEnvVar]);
  if (configDirEnvVar !== undefined) {
    allowed.add(configDirEnvVar);
  }
  for (const envVar of def.allowedEnvVars) {
    if (isSafeCustomEnvVarName(envVar)) {
      allowed.add(envVar);
    }
  }
  return {
    id: def.id,
    aliases: [],
    tier: 'custom',
    displayName: def.displayName,
    cliBinary: def.cliBinary ?? def.id,
    summary: def.summary ?? 'User-registered custom provider profile.',
    primaryEnvVar,
    allowedEnvVars: [...allowed],
    supportsConfigDir: def.supportsConfigDir,
    ...(configDirEnvVar !== undefined ? { configDirEnvVar } : {}),
    defaultIsolated: def.supportsConfigDir,
  };
}

export function resolveProviders(
  customProviders: Readonly<Record<string, CustomProviderDefinition>> = {}
): readonly ProviderDescriptor[] {
  const customList = Object.keys(customProviders)
    .sort()
    .map((key) => customProviders[key])
    .filter((entry): entry is CustomProviderDefinition => entry !== undefined)
    .map(toCustomProviderDescriptor);
  return [...BUILT_IN_PROVIDERS, ...customList];
}

export function findProviderDescriptor(
  query: string,
  customProviders: Readonly<Record<string, CustomProviderDefinition>> = {}
): ProviderDescriptor | undefined {
  const clean = query.trim().toLowerCase();
  if (clean.length === 0) {
    return undefined;
  }
  return resolveProviders(customProviders).find(
    (provider) => provider.id === clean || provider.aliases.includes(clean)
  );
}

export const BUILT_IN_ALLOWED_SHELL_EXPORT_VARS: readonly string[] = Array.from(
  new Set([
    'MZSH_ACCOUNT_BUNDLE',
    ...BUILT_IN_PROVIDERS.flatMap((provider) => provider.allowedEnvVars),
  ])
);
