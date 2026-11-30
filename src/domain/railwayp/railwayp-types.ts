export interface RailwaypWorkspace {
  readonly id: string;
  readonly name: string;
}

export interface RailwaypAccountRecord {
  readonly slug: string;
  readonly email: string;
  readonly name: string | null;
  readonly userId: string | null;
  readonly workspaces: readonly RailwaypWorkspace[];
  readonly defaultWorkspaceId: string | null;
  readonly addedAt: string;
  readonly lastUsedAt: string;
  readonly lastSyncedAt: string | null;
}

export interface RailwaypVaultState {
  readonly version: 1;
  readonly globalAccount: string | null;
  readonly globalWorkspaceId: string | null;
  readonly accounts: readonly RailwaypAccountRecord[];
}

export interface RailwayConfigUser {
  readonly id: string | null;
  readonly token: string | null;
  readonly accessToken: string | null;
  readonly refreshToken: string | null;
  readonly tokenExpiresAt: number | null;
}

export interface RailwayLinkedProject {
  readonly projectPath: string;
  readonly name: string;
  readonly project: string;
  readonly environment: string;
  readonly environmentName: string;
  readonly service: string | null;
}

export interface RailwayConfigFile {
  readonly activeSandbox?: unknown;
  readonly agentBootstrapDefaults?: unknown;
  readonly codeAgents?: unknown;
  readonly editor?: unknown;
  readonly linkedFunctions?: unknown;
  readonly projects: Readonly<Record<string, RailwayLinkedProject>>;
  readonly sandboxTemplates?: unknown;
  readonly sandboxes?: unknown;
  readonly user: RailwayConfigUser | null;
}

export interface RailwaypShellScope {
  readonly active: boolean;
  readonly account: string | null;
  readonly home: string | null;
  readonly realHome: string | null;
  readonly workspace: string | null;
  readonly workspaceId: string | null;
}

export interface RailwaypEnvOverride {
  readonly hasApiToken: boolean;
  readonly hasProjectToken: boolean;
  readonly hasProjectId: boolean;
  readonly hasAnyOverride: boolean;
}

export type RailwaypAuthMode = 'oauth' | 'legacy_token' | 'none';

export interface RailwaypAuthStatus {
  readonly authenticated: boolean;
  readonly mode: RailwaypAuthMode;
  readonly userId: string | null;
  readonly hasRefreshToken: boolean;
  readonly expiresAt: string | null;
  readonly expired: boolean;
}

export interface RailwaypActiveStatus {
  readonly effectiveScope: 'shell' | 'global' | 'none';
  readonly effectiveAccount: RailwaypAccountRecord | null;
  readonly effectiveWorkspace: RailwaypWorkspace | null;
  readonly shellScope: RailwaypShellScope;
  readonly shellAccount: RailwaypAccountRecord | null;
  readonly shellWorkspace: RailwaypWorkspace | null;
  readonly globalAccount: RailwaypAccountRecord | null;
  readonly globalWorkspace: RailwaypWorkspace | null;
  readonly auth: RailwaypAuthStatus | null;
  readonly linkedProject: RailwayLinkedProject | null;
  readonly envOverrides: RailwaypEnvOverride;
  readonly globalSymlinkTarget: string | null;
  readonly globalSymlinkHealthy: boolean;
}

export interface RailwaypListEntry {
  readonly account: RailwaypAccountRecord;
  readonly isShellAccount: boolean;
  readonly isGlobalAccount: boolean;
  readonly activeWorkspace: RailwaypWorkspace | null;
  readonly defaultWorkspace: RailwaypWorkspace | null;
  readonly auth: RailwaypAuthStatus;
  readonly hasBackup: boolean;
  readonly shadowHomeReady: boolean;
  readonly linkedProject: RailwayLinkedProject | null;
}

export interface RailwaypSwitchResult {
  readonly ok: boolean;
  readonly scope: 'shell' | 'global';
  readonly account: RailwaypAccountRecord | null;
  readonly workspace: RailwaypWorkspace | null;
  readonly shadowHome: string | null;
  readonly exportScript: string | null;
  readonly message: string;
}

export interface RailwaypWorkspaceSwitchResult {
  readonly ok: boolean;
  readonly scope: 'shell' | 'global';
  readonly account: RailwaypAccountRecord | null;
  readonly workspace: RailwaypWorkspace | null;
  readonly exportScript: string | null;
  readonly message: string;
}

export interface RailwaypListWorkspacesResult {
  readonly ok: boolean;
  readonly account: RailwaypAccountRecord | null;
  readonly workspaces: readonly RailwaypWorkspace[];
  readonly activeWorkspaceId: string | null;
  readonly message: string;
}

export interface RailwaypSyncAccountResult {
  readonly slug: string;
  readonly email: string;
  readonly ok: boolean;
  readonly account: RailwaypAccountRecord | null;
  readonly workspaceCount: number;
  readonly error?: string;
}

export interface RailwaypSyncResult {
  readonly ok: boolean;
  readonly results: readonly RailwaypSyncAccountResult[];
  readonly message: string;
}

export interface RailwaypProvisionResult {
  readonly ok: boolean;
  readonly account: RailwaypAccountRecord | null;
  readonly workspace: RailwaypWorkspace | null;
  readonly shadowHome: string | null;
  readonly exportScript: string | null;
  readonly setGlobal: boolean;
  readonly message: string;
}

export interface RailwaypRemoveResult {
  readonly ok: boolean;
  readonly removedSlug: string | null;
  readonly removedEmail: string | null;
  readonly newGlobalAccount: string | null;
  readonly clearedShell: boolean;
  readonly exportScript: string | null;
  readonly message: string;
}

export type RailwaypDoctorSeverity = 'error' | 'warning';

export interface RailwaypDoctorIssue {
  readonly code: string;
  readonly severity: RailwaypDoctorSeverity;
  readonly account: string | null;
  readonly message: string;
  readonly repairable: boolean;
}

export interface RailwaypDoctorAccountHealth {
  readonly slug: string;
  readonly email: string;
  readonly shadowHomeReady: boolean;
  readonly configPresent: boolean;
  readonly configSymlinked: boolean;
  readonly auth: RailwaypAuthStatus;
  readonly hasBackup: boolean;
  readonly workspaceCount: number;
  readonly defaultWorkspaceValid: boolean;
}

export interface RailwaypDoctorReport {
  readonly ok: boolean;
  readonly vaultDir: string;
  readonly globalRailwayDir: string;
  readonly globalAccount: string | null;
  readonly globalWorkspaceId: string | null;
  readonly globalSymlinkTarget: string | null;
  readonly globalSymlinkHealthy: boolean;
  readonly activeWorkspaceFileSynced: boolean;
  readonly accounts: readonly RailwaypDoctorAccountHealth[];
  readonly issues: readonly RailwaypDoctorIssue[];
  readonly repairs: readonly string[];
}

export interface RailwaypWhoamiPayload {
  readonly name: string | null;
  readonly email: string;
  readonly workspaces: readonly RailwaypWorkspace[];
}

export interface RailwaypUseAccountOptions {
  readonly workspace?: string;
  readonly clearWorkspace?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

export interface RailwaypSetGlobalOptions {
  readonly workspace?: string;
  readonly clearWorkspace?: boolean;
}

export interface RailwaypListWorkspacesOptions {
  readonly accountQuery?: string;
  readonly env?: NodeJS.ProcessEnv;
}

export interface RailwaypSwitchWorkspaceOptions {
  readonly accountQuery?: string;
  readonly global?: boolean;
  readonly clear?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

export interface RailwaypSyncOptions {
  readonly accountQuery?: string;
  readonly all?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}
