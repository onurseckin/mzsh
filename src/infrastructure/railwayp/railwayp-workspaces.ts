import {
  buildRailwaypShellExports,
  buildRailwaypWorkspaceExports,
  resolveRailwaypScopeState,
} from '../../domain/railwayp/railwayp-export';
import { matchRailwaypWorkspace } from '../../domain/railwayp/railwayp-matcher';
import type { RailwaypPaths } from '../../domain/railwayp/railwayp-paths';
import type {
  RailwaypAccountRecord,
  RailwaypListWorkspacesOptions,
  RailwaypListWorkspacesResult,
  RailwaypSwitchResult,
  RailwaypSwitchWorkspaceOptions,
  RailwaypSyncAccountResult,
  RailwaypSyncOptions,
  RailwaypSyncResult,
  RailwaypWorkspace,
  RailwaypWorkspaceSwitchResult,
} from '../../domain/railwayp/railwayp-types';
import type { RailwaypVault } from '../../domain/railwayp/railwayp-vault';
import type { RailwaypBackups } from './railwayp-backups';
import type { RailwaypCliAdapter } from './railwayp-cli-adapter';
import type { RailwaypConfigStore } from './railwayp-config-store';

function makeWorkspaceResult(
  ok: boolean,
  scope: 'shell' | 'global',
  message: string,
  account: RailwaypAccountRecord | null = null,
  workspace: RailwaypWorkspace | null = null,
  exportScript: string | null = null
): RailwaypWorkspaceSwitchResult {
  return { ok, scope, account, workspace, exportScript, message };
}

export class RailwaypWorkspaces {
  private readonly paths: RailwaypPaths;
  private readonly vault: RailwaypVault;
  private readonly configStore: RailwaypConfigStore;
  private readonly backups: RailwaypBackups;
  private readonly cliAdapter: RailwaypCliAdapter;

  constructor(
    paths: RailwaypPaths,
    vault: RailwaypVault,
    configStore: RailwaypConfigStore,
    backups: RailwaypBackups,
    cliAdapter: RailwaypCliAdapter
  ) {
    this.paths = paths;
    this.vault = vault;
    this.configStore = configStore;
    this.backups = backups;
    this.cliAdapter = cliAdapter;
  }

  private resolveAccountChoice(
    accountQuery: string | undefined,
    fallback: RailwaypAccountRecord | null,
    missingMessage: string
  ):
    | { readonly ok: true; readonly account: RailwaypAccountRecord }
    | { readonly ok: false; readonly error: string } {
    if (accountQuery !== undefined && accountQuery.trim().length > 0) {
      const matched = this.vault.findAccount(accountQuery);
      return matched.ok ? { ok: true, account: matched.item } : { ok: false, error: matched.error };
    }
    return fallback !== null
      ? { ok: true, account: fallback }
      : { ok: false, error: missingMessage };
  }

  public listWorkspaces(
    env: NodeJS.ProcessEnv,
    options: RailwaypListWorkspacesOptions = {}
  ): RailwaypListWorkspacesResult {
    const resolved = resolveRailwaypScopeState(this.vault.load(), env, (slug) =>
      this.paths.shadowHomeDir(slug)
    );
    const choice = this.resolveAccountChoice(
      options.accountQuery,
      resolved.effectiveAccount,
      'No active account selected. Run `railwayp login` or pass an account query.'
    );
    if (!choice.ok) {
      return {
        ok: false,
        account: null,
        workspaces: [],
        activeWorkspaceId: null,
        message: choice.error,
      };
    }
    const account = choice.account;
    const activeWorkspaceId =
      resolved.effectiveAccount?.slug === account.slug
        ? (resolved.effectiveWorkspace?.id ?? null)
        : account.defaultWorkspaceId;
    return {
      ok: true,
      account,
      workspaces: account.workspaces,
      activeWorkspaceId,
      message: `Found ${account.workspaces.length} workspace(s) for ${account.email || account.slug}.`,
    };
  }

  public switchWorkspace(
    env: NodeJS.ProcessEnv,
    workspaceQuery: string | undefined,
    options: RailwaypSwitchWorkspaceOptions,
    activateGlobal: (query: string, workspaceId: string) => RailwaypSwitchResult
  ): RailwaypWorkspaceSwitchResult {
    const scope: 'shell' | 'global' = options.global === true ? 'global' : 'shell';
    const hasAccountQuery =
      options.accountQuery !== undefined && options.accountQuery.trim().length > 0;
    const resolved = resolveRailwaypScopeState(this.vault.load(), env, (slug) =>
      this.paths.shadowHomeDir(slug)
    );
    const fallback = scope === 'global' ? resolved.globalAccount : resolved.effectiveAccount;
    const missingMsg =
      scope === 'global'
        ? 'No global account is configured. Run `railwayp global <account>` first.'
        : 'No active account selected. Run `railwayp use <account>` or `railwayp login` first.';

    if (options.clear === true) {
      const target = hasAccountQuery
        ? this.resolveAccountChoice(options.accountQuery, fallback, missingMsg)
        : { ok: true as const, account: fallback };
      if (!target.ok) {
        return makeWorkspaceResult(false, scope, target.error);
      }
      if (scope === 'global') {
        const state = this.vault.load();
        if (target.account !== null) {
          this.vault.setAccountDefaultWorkspace(target.account.slug, null);
          const isGlobalAccount = state.globalAccount === target.account.slug;
          if (isGlobalAccount) {
            this.vault.setGlobalWorkspace(null);
          }
          const updatedTarget = this.vault.getAccount(target.account.slug) ?? target.account;
          return makeWorkspaceResult(
            true,
            'global',
            isGlobalAccount
              ? 'Cleared global default workspace.'
              : `Cleared default workspace for ${updatedTarget.email || updatedTarget.slug}.`,
            updatedTarget
          );
        }
        this.vault.setGlobalWorkspace(null);
        return makeWorkspaceResult(true, 'global', 'Cleared global default workspace.', null);
      }
      return makeWorkspaceResult(
        true,
        'shell',
        'Cleared shell-scoped workspace override.',
        target.account,
        null,
        buildRailwaypWorkspaceExports(null)
      );
    }

    const choice = this.resolveAccountChoice(options.accountQuery, fallback, missingMsg);
    if (!choice.ok) {
      return makeWorkspaceResult(false, scope, choice.error);
    }
    const account = choice.account;
    if (workspaceQuery === undefined || workspaceQuery.trim().length === 0) {
      return makeWorkspaceResult(
        false,
        scope,
        'Workspace query is required unless clearing the workspace.',
        account
      );
    }
    const matched = matchRailwaypWorkspace(account.workspaces, workspaceQuery);
    if (!matched.ok) {
      return makeWorkspaceResult(false, scope, matched.error, account);
    }
    const workspace = matched.item;

    if (scope === 'global') {
      if (this.vault.load().globalAccount !== account.slug) {
        const switched = activateGlobal(account.slug, workspace.id);
        return makeWorkspaceResult(
          switched.ok,
          'global',
          switched.message,
          switched.account,
          switched.workspace
        );
      }
      this.vault.setGlobalWorkspace(workspace.id);
      return makeWorkspaceResult(
        true,
        'global',
        `Global workspace is now ${workspace.name} (${workspace.id}).`,
        this.vault.getAccount(account.slug) ?? account,
        workspace
      );
    }

    if (hasAccountQuery) {
      this.configStore.ensureShadowHome(account.slug);
      if (!this.configStore.inspectAccountAuth(account.slug).authenticated) {
        this.backups.restoreAccountConfig(account.slug);
      }
    }
    const exportScript = hasAccountQuery
      ? buildRailwaypShellExports({
          account: account.email || account.slug,
          home: this.paths.shadowHomeDir(account.slug),
          realHome: this.paths.realHome,
          workspace,
        })
      : buildRailwaypWorkspaceExports(workspace);
    return makeWorkspaceResult(
      true,
      'shell',
      `Switched this shell workspace to ${workspace.name} (${workspace.id}).`,
      account,
      workspace,
      exportScript
    );
  }

  public async syncAccounts(
    env: NodeJS.ProcessEnv,
    options: RailwaypSyncOptions = {}
  ): Promise<RailwaypSyncResult> {
    let targets: readonly RailwaypAccountRecord[];
    if (options.accountQuery !== undefined && options.accountQuery.trim().length > 0) {
      const matched = this.vault.findAccount(options.accountQuery);
      if (!matched.ok) {
        return { ok: false, results: [], message: matched.error };
      }
      targets = [matched.item];
    } else if (options.all === false) {
      const active = resolveRailwaypScopeState(this.vault.load(), env, (slug) =>
        this.paths.shadowHomeDir(slug)
      ).effectiveAccount;
      if (active === null) {
        return { ok: false, results: [], message: 'No active account selected to sync.' };
      }
      targets = [active];
    } else {
      targets = this.vault.listAccounts();
    }

    if (targets.length === 0) {
      return { ok: true, results: [], message: 'No accounts in vault to sync.' };
    }

    const results: RailwaypSyncAccountResult[] = [];
    for (const account of targets) {
      const whoami = await this.cliAdapter.whoami(this.configStore.ensureShadowHome(account.slug));
      if (!whoami.ok) {
        results.push({
          slug: account.slug,
          email: account.email,
          ok: false,
          account: null,
          workspaceCount: account.workspaces.length,
          error: whoami.error,
        });
        continue;
      }
      this.backups.backupAccountConfig(account.slug);
      const updated = this.vault.upsertAccount({
        slug: account.slug,
        email: whoami.payload.email,
        name: whoami.payload.name,
        userId: this.configStore.readAccountConfig(account.slug)?.user?.id ?? account.userId,
        workspaces: whoami.payload.workspaces,
        syncedAt: new Date().toISOString(),
      });
      results.push({
        slug: updated.slug,
        email: updated.email,
        ok: true,
        account: updated,
        workspaceCount: updated.workspaces.length,
      });
    }

    const failed = results.filter((entry) => !entry.ok).length;
    return {
      ok: failed === 0,
      results,
      message:
        failed === 0
          ? `Synced ${results.length} account(s).`
          : `Synced ${results.length - failed} of ${results.length} account(s); ${failed} failed.`,
    };
  }
}
