import {
  buildRailwaypClearExports,
  buildRailwaypShellExports,
  detectRailwayEnvOverrides,
  resolveRailwaypScopeState,
} from '../../domain/railwayp/railwayp-export';
import {
  findRailwaypWorkspaceById,
  matchRailwaypWorkspace,
  resolveRailwaypWorkspaceOrFallback,
} from '../../domain/railwayp/railwayp-matcher';
import { RailwaypPaths } from '../../domain/railwayp/railwayp-paths';
import type {
  RailwaypAccountRecord,
  RailwaypActiveStatus,
  RailwaypDoctorReport,
  RailwaypListEntry,
  RailwaypListWorkspacesOptions,
  RailwaypListWorkspacesResult,
  RailwaypProvisionResult,
  RailwaypRemoveResult,
  RailwaypSetGlobalOptions,
  RailwaypSwitchResult,
  RailwaypSwitchWorkspaceOptions,
  RailwaypSyncOptions,
  RailwaypSyncResult,
  RailwaypUseAccountOptions,
  RailwaypWorkspace,
  RailwaypWorkspaceSwitchResult,
} from '../../domain/railwayp/railwayp-types';
import { RailwaypVault } from '../../domain/railwayp/railwayp-vault';
import { RailwaypBackups } from './railwayp-backups';
import { RailwaypCliAdapter } from './railwayp-cli-adapter';
import { RailwaypConfigStore } from './railwayp-config-store';
import {
  RailwaypProvisioning,
  type RailwaypImportOptions,
  type RailwaypLoginOptions,
} from './railwayp-provisioning';
import { RailwaypRecovery } from './railwayp-recovery';
import { RailwaypWorkspaces } from './railwayp-workspaces';

export type {
  RailwaypImportOptions,
  RailwaypListWorkspacesOptions,
  RailwaypListWorkspacesResult,
  RailwaypLoginOptions,
  RailwaypSetGlobalOptions,
  RailwaypSwitchWorkspaceOptions,
  RailwaypSyncOptions,
  RailwaypUseAccountOptions,
};

export interface RailwaypServiceDependencies {
  readonly paths?: RailwaypPaths;
  readonly vault?: RailwaypVault;
  readonly configStore?: RailwaypConfigStore;
  readonly backups?: RailwaypBackups;
  readonly cliAdapter?: RailwaypCliAdapter;
  readonly provisioning?: RailwaypProvisioning;
  readonly recovery?: RailwaypRecovery;
  readonly railwayBinary?: string;
  readonly ttyPath?: string | null;
  readonly env?: NodeJS.ProcessEnv;
}

function makeSwitchResult(
  ok: boolean,
  scope: 'shell' | 'global',
  message: string,
  account: RailwaypAccountRecord | null = null,
  workspace: RailwaypWorkspace | null = null,
  shadowHome: string | null = null,
  exportScript: string | null = null
): RailwaypSwitchResult {
  return { ok, scope, account, workspace, shadowHome, exportScript, message };
}

export class RailwaypService {
  public readonly paths: RailwaypPaths;
  public readonly vault: RailwaypVault;
  public readonly configStore: RailwaypConfigStore;
  public readonly backups: RailwaypBackups;
  public readonly cliAdapter: RailwaypCliAdapter;
  public readonly provisioning: RailwaypProvisioning;
  public readonly recovery: RailwaypRecovery;
  private readonly workspaces: RailwaypWorkspaces;
  private readonly defaultEnv: NodeJS.ProcessEnv | undefined;

  constructor(dependencies: RailwaypServiceDependencies = {}) {
    this.defaultEnv = dependencies.env;
    this.paths = dependencies.paths ?? new RailwaypPaths();
    this.vault = dependencies.vault ?? new RailwaypVault(this.paths);
    this.configStore = dependencies.configStore ?? new RailwaypConfigStore(this.paths);
    this.backups = dependencies.backups ?? new RailwaypBackups(this.paths, this.configStore);
    this.cliAdapter =
      dependencies.cliAdapter ??
      new RailwaypCliAdapter({
        railwayBinary: dependencies.railwayBinary,
        ttyPath: dependencies.ttyPath,
        env: dependencies.env,
      });
    this.provisioning =
      dependencies.provisioning ??
      new RailwaypProvisioning({
        paths: this.paths,
        vault: this.vault,
        configStore: this.configStore,
        backups: this.backups,
        cliAdapter: this.cliAdapter,
        railwayBinary: dependencies.railwayBinary,
        ttyPath: dependencies.ttyPath,
        env: dependencies.env,
      });
    this.recovery =
      dependencies.recovery ??
      new RailwaypRecovery(this.paths, this.vault, this.configStore, this.backups);
    this.workspaces = new RailwaypWorkspaces(
      this.paths,
      this.vault,
      this.configStore,
      this.backups,
      this.cliAdapter
    );
  }

  private resolveEnv(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return env ?? this.defaultEnv ?? process.env;
  }

  private prepareSwitch(
    scope: 'shell' | 'global',
    query: string,
    workspaceQuery?: string,
    clearWorkspace?: boolean
  ):
    | {
        readonly ok: true;
        readonly account: RailwaypAccountRecord;
        readonly workspace: RailwaypWorkspace | null;
      }
    | { readonly ok: false; readonly failure: RailwaypSwitchResult } {
    const matched = this.vault.findAccount(query);
    if (!matched.ok) {
      return { ok: false, failure: makeSwitchResult(false, scope, matched.error) };
    }
    const account = matched.item;
    this.configStore.ensureShadowHome(account.slug);
    if (!this.configStore.inspectAccountAuth(account.slug).authenticated) {
      this.backups.restoreAccountConfig(account.slug);
    }
    if (!this.configStore.inspectAccountAuth(account.slug).authenticated) {
      return {
        ok: false,
        failure: makeSwitchResult(
          false,
          scope,
          `No stored authentication for ${account.email || account.slug}. Run \`railwayp login\` to sign in again.`,
          account
        ),
      };
    }
    if (!this.backups.hasValidBackup(account.slug)) {
      this.backups.backupAccountConfig(account.slug);
    }
    if (clearWorkspace === true) {
      return { ok: true, account, workspace: null };
    }
    if (workspaceQuery !== undefined && workspaceQuery.trim().length > 0) {
      const ws = matchRailwaypWorkspace(account.workspaces, workspaceQuery);
      return ws.ok
        ? { ok: true, account, workspace: ws.item }
        : { ok: false, failure: makeSwitchResult(false, scope, ws.error, account) };
    }
    const workspace =
      findRailwaypWorkspaceById(account, account.defaultWorkspaceId) ??
      (account.defaultWorkspaceId === null && account.workspaces.length === 1
        ? (account.workspaces[0] ?? null)
        : null);
    return {
      ok: true,
      account,
      workspace,
    };
  }

  public listAccounts(
    env?: NodeJS.ProcessEnv,
    cwd: string = process.cwd()
  ): readonly RailwaypListEntry[] {
    const state = this.vault.load();
    const resolved = resolveRailwaypScopeState(state, this.resolveEnv(env), (slug) =>
      this.paths.shadowHomeDir(slug)
    );
    return state.accounts.map((account) => {
      const isShellAccount = resolved.shellAccount?.slug === account.slug;
      const isGlobalAccount = state.globalAccount === account.slug;
      const defaultWorkspace = findRailwaypWorkspaceById(account, account.defaultWorkspaceId);
      const globalWorkspace = isGlobalAccount
        ? resolveRailwaypWorkspaceOrFallback(account, state.globalWorkspaceId)
        : null;
      return {
        account,
        isShellAccount,
        isGlobalAccount,
        activeWorkspace: isShellAccount
          ? resolved.shellWorkspace
          : isGlobalAccount
            ? (globalWorkspace ?? defaultWorkspace)
            : defaultWorkspace,
        defaultWorkspace,
        auth: this.configStore.inspectAccountAuth(account.slug),
        hasBackup: this.backups.hasValidBackup(account.slug),
        shadowHomeReady: this.configStore.isShadowHomeReady(account.slug),
        linkedProject: this.configStore.findAccountLinkedProject(account.slug, cwd),
      };
    });
  }

  public currentStatus(env?: NodeJS.ProcessEnv, cwd: string = process.cwd()): RailwaypActiveStatus {
    const activeEnv = this.resolveEnv(env);
    const state = this.vault.load();
    const resolved = resolveRailwaypScopeState(state, activeEnv, (slug) =>
      this.paths.shadowHomeDir(slug)
    );
    const globalDir = this.configStore.inspectGlobalRailwayDir();
    const globalSymlinkHealthy =
      state.globalAccount === null
        ? !(globalDir.kind === 'symlink' && !globalDir.targetExists)
        : this.configStore.pointsToAccount(state.globalAccount) && !globalDir.configSymlinked;
    const slug = resolved.effectiveAccount?.slug ?? null;
    return {
      ...resolved,
      auth: slug === null ? null : this.configStore.inspectAccountAuth(slug),
      linkedProject: slug === null ? null : this.configStore.findAccountLinkedProject(slug, cwd),
      envOverrides: detectRailwayEnvOverrides(activeEnv),
      globalSymlinkTarget: globalDir.resolvedTarget,
      globalSymlinkHealthy,
    };
  }

  public useAccount(query: string, options: RailwaypUseAccountOptions = {}): RailwaypSwitchResult {
    const prepared = this.prepareSwitch('shell', query, options.workspace, options.clearWorkspace);
    if (!prepared.ok) {
      return prepared.failure;
    }
    const updated = this.vault.touchAccount(prepared.account.slug) ?? prepared.account;
    const shadowHome = this.paths.shadowHomeDir(updated.slug);
    const exportScript = buildRailwaypShellExports({
      account: updated.email || updated.slug,
      home: shadowHome,
      realHome: this.paths.realHome,
      workspace: prepared.workspace,
    });
    const wsNote = prepared.workspace !== null ? ` (${prepared.workspace.name})` : '';
    return makeSwitchResult(
      true,
      'shell',
      `Switched this shell to ${updated.email || updated.slug}${wsNote}.`,
      updated,
      prepared.workspace,
      shadowHome,
      exportScript
    );
  }

  public clearShell(): RailwaypSwitchResult {
    return makeSwitchResult(
      true,
      'shell',
      'Cleared shell-scoped Railway profile overrides.',
      null,
      null,
      null,
      buildRailwaypClearExports()
    );
  }

  public setGlobalAccount(
    query: string,
    options: RailwaypSetGlobalOptions = {}
  ): RailwaypSwitchResult {
    const prepared = this.prepareSwitch('global', query, options.workspace, options.clearWorkspace);
    if (!prepared.ok) {
      return prepared.failure;
    }
    const initial = this.backups.backupInitialGlobalRailway();
    this.configStore.activateGlobalAccount(prepared.account.slug, {
      backupDir: initial.backupPath,
      alreadyBackedUp: initial.backedUp,
    });
    if (
      options.workspace !== undefined ||
      options.clearWorkspace === true ||
      (prepared.account.defaultWorkspaceId === null && prepared.workspace !== null)
    ) {
      this.vault.setAccountDefaultWorkspace(prepared.account.slug, prepared.workspace?.id ?? null);
    }
    this.vault.setGlobal(prepared.account.slug, prepared.workspace?.id ?? null);
    const updated = this.vault.touchAccount(prepared.account.slug) ?? prepared.account;
    const wsNote = prepared.workspace !== null ? ` (${prepared.workspace.name})` : '';
    return makeSwitchResult(
      true,
      'global',
      `Global default is now ${updated.email || updated.slug}${wsNote}.`,
      updated,
      prepared.workspace,
      this.paths.shadowHomeDir(updated.slug),
      null
    );
  }

  public listWorkspaces(options: RailwaypListWorkspacesOptions = {}): RailwaypListWorkspacesResult {
    return this.workspaces.listWorkspaces(this.resolveEnv(options.env), options);
  }

  public switchWorkspace(
    workspaceQuery: string | undefined,
    options: RailwaypSwitchWorkspaceOptions = {}
  ): RailwaypWorkspaceSwitchResult {
    return this.workspaces.switchWorkspace(
      this.resolveEnv(options.env),
      workspaceQuery,
      options,
      (accountSlug, workspaceId) => this.setGlobalAccount(accountSlug, { workspace: workspaceId })
    );
  }

  public async syncAccounts(options: RailwaypSyncOptions = {}): Promise<RailwaypSyncResult> {
    return this.workspaces.syncAccounts(this.resolveEnv(options.env), options);
  }

  public async login(options?: RailwaypLoginOptions): Promise<RailwaypProvisionResult> {
    return this.provisioning.login(options);
  }

  public async importCurrent(options?: RailwaypImportOptions): Promise<RailwaypProvisionResult> {
    return this.provisioning.importCurrent(options);
  }

  public removeAccount(query: string, env?: NodeJS.ProcessEnv): RailwaypRemoveResult {
    return this.provisioning.removeAccount(query, this.resolveEnv(env));
  }

  public inspect(): RailwaypDoctorReport {
    return this.recovery.inspect();
  }

  public repair(): RailwaypDoctorReport {
    return this.recovery.repair();
  }
}
