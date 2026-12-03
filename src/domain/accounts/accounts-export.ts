import type {
  AccountBundle,
  BundleDriftEntry,
  BundleDriftReport,
  ManagedToolProfile,
  ProviderDescriptor,
  ProviderScopeSummary,
} from './accounts-types';

/** Quotes a scalar value safely using POSIX single-quote escaping. */
export function quoteShellValue(value: string): string {
  if (/^[A-Za-z0-9_@.,:/+-]+$/.test(value)) {
    return `"${value}"`;
  }
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/** Emits `export` or `unset` for `MZSH_ACCOUNT_BUNDLE`. */
export function buildBundleVariableExport(bundleName: string | null): string {
  return bundleName === null
    ? 'unset MZSH_ACCOUNT_BUNDLE'
    : `export MZSH_ACCOUNT_BUNDLE=${quoteShellValue(bundleName)}`;
}

/**
 * Builds shell `export` and `unset` statements for a Tier-2 or custom tool
 * profile, strictly filtering keys against `descriptor.allowedEnvVars`.
 */
export function buildProfileExportScript(
  descriptor: ProviderDescriptor,
  profile: ManagedToolProfile
): { readonly script: string; readonly env: Readonly<Record<string, string>> } {
  const allowed = new Set(descriptor.allowedEnvVars);
  const env: Record<string, string> = {
    [descriptor.primaryEnvVar]: profile.id,
  };
  if (
    descriptor.configDirEnvVar !== undefined &&
    profile.configDir !== undefined &&
    profile.configDir.length > 0 &&
    allowed.has(descriptor.configDirEnvVar)
  ) {
    env[descriptor.configDirEnvVar] = profile.configDir;
  }
  for (const [key, value] of Object.entries(profile.env)) {
    if (allowed.has(key) && key !== descriptor.primaryEnvVar) {
      env[key] = value;
    }
  }

  const lines: string[] = [];
  const toUnset: string[] = [];
  for (const key of descriptor.allowedEnvVars) {
    const val = env[key];
    if (val !== undefined) {
      lines.push(`export ${key}=${quoteShellValue(val)}`);
    } else {
      toUnset.push(key);
    }
  }
  if (toUnset.length > 0) {
    lines.push(`unset ${toUnset.join(' ')}`);
  }
  return { script: lines.join('\n'), env };
}

/** Builds `unset` lines clearing every shell variable owned by `descriptor`. */
export function buildProviderClearScript(descriptor: ProviderDescriptor): string {
  return `unset ${descriptor.allowedEnvVars.join(' ')}`;
}

/**
 * Compares the active shell/global provider state against an active bundle to
 * detect manual per-provider overrides.
 */
export function computeBundleDrift(
  activeBundleName: string | null,
  bundle: AccountBundle | null,
  statuses: readonly ProviderScopeSummary[]
): BundleDriftReport {
  if (activeBundleName === null) {
    return { activeBundle: null, status: 'none', overrides: [] };
  }
  if (bundle === null) {
    return { activeBundle: activeBundleName, status: 'missing-bundle', overrides: [] };
  }

  const byProvider = new Map(statuses.map((item) => [item.provider, item]));
  const overrides: BundleDriftEntry[] = [];

  for (const [provider, binding] of Object.entries(bundle.providers)) {
    const current = byProvider.get(provider);
    const actualAccount = current?.effectiveAccount ?? null;
    const actualWorkspace = current?.effectiveWorkspace ?? null;
    const accountMatches =
      actualAccount !== null && actualAccount.toLowerCase() === binding.account.toLowerCase();
    const workspaceMatches =
      binding.workspace === undefined ||
      (actualWorkspace !== null &&
        actualWorkspace.toLowerCase() === binding.workspace.toLowerCase());

    if (!accountMatches || !workspaceMatches) {
      overrides.push({
        provider,
        expectedAccount: binding.account,
        ...(binding.workspace !== undefined ? { expectedWorkspace: binding.workspace } : {}),
        actualAccount,
        ...(binding.workspace !== undefined ? { actualWorkspace } : {}),
      });
    }
  }

  return {
    activeBundle: activeBundleName,
    status: overrides.length === 0 ? 'aligned' : 'overridden',
    overrides,
  };
}
