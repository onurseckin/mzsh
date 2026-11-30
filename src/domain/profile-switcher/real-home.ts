import { homedir } from 'node:os';

export const PROFILE_VAULT_DIRS = ['.agyp', '.claudep', '.railwayp'] as const;

export const PROFILE_REAL_HOME_ENV_VARS = [
  'AGYP_REAL_HOME',
  'CLAUDEP_REAL_HOME',
  'RAILWAYP_REAL_HOME',
] as const;

export interface BuildExcludedHomeEntriesOptions {
  readonly excludeLibrary?: boolean;
}

export function buildExcludedHomeEntries(
  extra: readonly string[] = [],
  options?: BuildExcludedHomeEntriesOptions
): readonly string[] {
  const entries: string[] = [];
  const seen = new Set<string>();
  const baseEntries =
    options?.excludeLibrary === false
      ? [...PROFILE_VAULT_DIRS, ...extra]
      : ['Library', ...PROFILE_VAULT_DIRS, ...extra];
  for (const entry of baseEntries) {
    if (!seen.has(entry)) {
      seen.add(entry);
      entries.push(entry);
    }
  }
  return entries;
}

function stripVaultPath(candidate: string): string {
  const normalized = candidate.replace(/\/+$/, '');
  if (normalized.length === 0) {
    return candidate;
  }

  let earliestIndex = -1;
  for (const vaultDir of PROFILE_VAULT_DIRS) {
    const marker = `/${vaultDir}/`;
    const index = normalized.indexOf(marker);
    if (index !== -1 && (earliestIndex === -1 || index < earliestIndex)) {
      earliestIndex = index;
    }
  }
  if (earliestIndex !== -1) {
    return earliestIndex === 0 ? '/' : normalized.slice(0, earliestIndex);
  }

  for (const vaultDir of PROFILE_VAULT_DIRS) {
    const suffix = `/${vaultDir}`;
    if (normalized.endsWith(suffix)) {
      const prefix = normalized.slice(0, normalized.length - suffix.length);
      return prefix.length === 0 ? '/' : prefix;
    }
  }

  return candidate;
}

function resolveRealHomeFromEnv(env: NodeJS.ProcessEnv, fallbackHome?: string): string {
  for (const envVar of PROFILE_REAL_HOME_ENV_VARS) {
    const override = env[envVar];
    if (override !== undefined && override.trim().length > 0) {
      return override;
    }
  }

  const envHome = env.HOME;
  const candidate =
    envHome !== undefined && envHome.trim().length > 0
      ? envHome
      : fallbackHome !== undefined && fallbackHome.trim().length > 0
        ? fallbackHome
        : homedir();
  return stripVaultPath(candidate);
}

export function resolveRealHome(env?: NodeJS.ProcessEnv, fallbackHome?: string): string;
export function resolveRealHome(explicitHome?: string): string;
export function resolveRealHome(
  envOrExplicitHome?: NodeJS.ProcessEnv | string,
  fallbackHome?: string
): string {
  if (typeof envOrExplicitHome === 'string') {
    if (envOrExplicitHome.trim().length > 0) {
      return envOrExplicitHome;
    }
    return resolveRealHomeFromEnv(process.env, fallbackHome);
  }
  return resolveRealHomeFromEnv(envOrExplicitHome ?? process.env, fallbackHome);
}
