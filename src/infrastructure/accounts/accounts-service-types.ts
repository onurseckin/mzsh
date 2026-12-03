import type {
  AccountBundle,
  BundleDriftReport,
  ManagedToolProfile,
  ProviderDescriptor,
  ProviderScopeSummary,
  ProviderTier,
} from '../../domain/accounts/accounts-types';
import type { AccountsPaths } from '../../domain/accounts/accounts-paths';
import type { AccountsStore } from '../../domain/accounts/accounts-store';
import type { AgypService } from '../agyp/agyp-service';
import type { ClaudepService } from '../claudep/claudep-service';
import type { RailwaypService } from '../railwayp/railwayp-service';

export interface ProviderAccountEntry {
  readonly id: string;
  readonly label: string;
  readonly isSession: boolean;
  readonly isGlobal: boolean;
  readonly detail?: string;
  readonly workspaces?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly configDir?: string;
}

export interface ProviderDiagnostics {
  readonly provider: string;
  readonly displayName: string;
  readonly tier: ProviderTier;
  readonly installed: boolean;
  readonly ok: boolean;
  readonly issues: readonly string[];
  readonly repairActions: readonly string[];
  readonly accountCount: number;
}

export interface ProviderSwitchOutcome {
  readonly ok: boolean;
  readonly message: string;
  readonly accountId?: string | null;
  readonly workspace?: string | null;
  readonly exportScript?: string | null;
}

export interface AccountsProviderBridgeDependencies {
  readonly realHome?: string;
  readonly xdgConfigHome?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly paths?: AccountsPaths;
  readonly store?: AccountsStore;
  readonly agyp?: AgypService;
  readonly claudep?: ClaudepService;
  readonly railwayp?: RailwaypService;
  readonly commandExists?: (binary: string, env: NodeJS.ProcessEnv) => boolean;
}

export interface AccountsStatusReport {
  readonly realHome: string;
  readonly xdgConfigHome: string;
  readonly activeGlobalBundle: string | null;
  readonly envBundle: string | null;
  readonly effectiveBundle: string | null;
  readonly drift: BundleDriftReport;
  readonly providers: readonly ProviderScopeSummary[];
}

export interface AccountsListReport {
  readonly bundles: readonly AccountBundle[];
  readonly providers: ReadonlyArray<{
    readonly descriptor: ProviderDescriptor;
    readonly installed: boolean;
    readonly accounts: readonly ProviderAccountEntry[];
  }>;
}

export interface BundleSwitchResult {
  readonly ok: boolean;
  readonly message: string;
  readonly bundle?: AccountBundle;
  readonly appliedProviders?: readonly string[];
  readonly clearedProviders?: readonly string[];
  readonly setGlobal?: boolean;
  readonly exportScript?: string | null;
}

export interface ProviderUseResult {
  readonly ok: boolean;
  readonly message: string;
  readonly provider?: string;
  readonly accountId?: string | null;
  readonly workspace?: string | null;
  readonly setGlobal?: boolean;
  readonly exportScript?: string | null;
}

export interface BundleUpsertInput {
  readonly name: string;
  readonly description?: string;
  readonly setEntries: readonly string[];
  readonly removeProviders?: readonly string[];
  readonly mode: 'add' | 'edit';
}

export interface ProfileUpsertInput {
  readonly providerQuery: string;
  readonly profileId: string;
  readonly description?: string;
  readonly configDir?: string;
  readonly isolated?: boolean;
  readonly envEntries: readonly string[];
  readonly unsetEnvKeys?: readonly string[];
  readonly setGlobal?: boolean;
  readonly mode: 'add' | 'edit';
}

export interface CustomProviderInput {
  readonly id: string;
  readonly displayName: string;
  readonly cliBinary?: string;
  readonly summary?: string;
  readonly allowedEnvVars: readonly string[];
  readonly supportsConfigDir: boolean;
}

export interface AccountsDoctorReport {
  readonly ok: boolean;
  readonly providers: readonly ProviderDiagnostics[];
  readonly bundleIssues: readonly string[];
}

export interface AccountsQueryOptions {
  readonly providerQuery?: string;
  readonly env?: NodeJS.ProcessEnv;
}

export interface AccountsSwitchOptions {
  readonly clean?: boolean;
  readonly global?: boolean;
  readonly workspace?: string;
  readonly clearWorkspace?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

export interface AccountsDoctorOptions {
  readonly repair?: boolean;
  readonly providerQuery?: string;
  readonly env?: NodeJS.ProcessEnv;
}

export type AccountsProfileListEntry = ManagedToolProfile;
