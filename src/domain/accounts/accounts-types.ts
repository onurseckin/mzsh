export type ProviderTier = 'vault' | 'native' | 'custom';

export type BuiltInProviderId =
  | 'agyp'
  | 'claudep'
  | 'railwayp'
  | 'git'
  | 'gh'
  | 'aws'
  | 'gcloud'
  | 'vercel'
  | 'kube'
  | 'docker'
  | 'npm'
  | 'codex'
  | 'stripe';

export interface ProviderDescriptor {
  readonly id: string;
  readonly aliases: readonly string[];
  readonly tier: ProviderTier;
  readonly displayName: string;
  readonly cliBinary: string;
  readonly summary: string;
  readonly primaryEnvVar: string;
  readonly allowedEnvVars: readonly string[];
  readonly supportsConfigDir: boolean;
  readonly configDirEnvVar?: string;
  readonly configFileSuffix?: string;
  readonly defaultIsolated?: boolean;
  readonly supportsWorkspace?: boolean;
}

export interface ManagedToolProfile {
  readonly id: string;
  readonly provider: string;
  readonly description?: string;
  readonly configDir?: string;
  readonly env: Readonly<Record<string, string>>;
  readonly updatedAt: string;
}

export interface CustomProviderDefinition {
  readonly id: string;
  readonly displayName: string;
  readonly cliBinary?: string;
  readonly summary?: string;
  readonly allowedEnvVars: readonly string[];
  readonly supportsConfigDir: boolean;
  readonly createdAt: string;
}

export interface BundleBinding {
  readonly account: string;
  readonly workspace?: string;
}

export interface AccountBundle {
  readonly name: string;
  readonly description?: string;
  readonly providers: Readonly<Record<string, BundleBinding>>;
  readonly updatedAt: string;
}

export interface AccountsRegistryData {
  readonly schemaVersion: 1;
  readonly activeGlobalBundle: string | null;
  readonly globalProfiles: Readonly<Record<string, string>>;
  readonly customProviders: Readonly<Record<string, CustomProviderDefinition>>;
  readonly profiles: Readonly<Record<string, Readonly<Record<string, ManagedToolProfile>>>>;
  readonly bundles: Readonly<Record<string, AccountBundle>>;
}

export interface ProviderScopeSummary {
  readonly provider: string;
  readonly displayName: string;
  readonly tier: ProviderTier;
  readonly installed: boolean;
  readonly shellAccount: string | null;
  readonly shellWorkspace?: string | null;
  readonly globalAccount: string | null;
  readonly globalWorkspace?: string | null;
  readonly effectiveAccount: string | null;
  readonly effectiveWorkspace?: string | null;
  readonly accountCount: number;
}

export interface BundleDriftEntry {
  readonly provider: string;
  readonly expectedAccount: string;
  readonly expectedWorkspace?: string;
  readonly actualAccount: string | null;
  readonly actualWorkspace?: string | null;
}

export interface BundleDriftReport {
  readonly activeBundle: string | null;
  readonly status: 'none' | 'aligned' | 'overridden' | 'missing-bundle';
  readonly overrides: readonly BundleDriftEntry[];
}
