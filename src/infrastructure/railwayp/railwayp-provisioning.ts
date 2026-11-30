import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ensureOwnerDir } from '../../domain/profile-switcher/owner-json-store';
import {
  buildRailwaypClearExports,
  buildRailwaypShellExports,
  parseRailwaypShellScope,
} from '../../domain/railwayp/railwayp-export';
import { matchRailwaypWorkspace } from '../../domain/railwayp/railwayp-matcher';
import { toRailwaypSlug, type RailwaypPaths } from '../../domain/railwayp/railwayp-paths';
import type {
  RailwaypAccountRecord,
  RailwaypProvisionResult,
  RailwaypRemoveResult,
  RailwaypWorkspace,
} from '../../domain/railwayp/railwayp-types';
import type { RailwaypVault } from '../../domain/railwayp/railwayp-vault';
import type { RailwaypBackups } from './railwayp-backups';
import { RailwaypCliAdapter } from './railwayp-cli-adapter';
import type { RailwaypConfigStore } from './railwayp-config-store';

export interface RailwaypProvisioningOptions {
  readonly paths: RailwaypPaths;
  readonly vault: RailwaypVault;
  readonly configStore: RailwaypConfigStore;
  readonly backups: RailwaypBackups;
  readonly cliAdapter?: RailwaypCliAdapter;
  readonly railwayBinary?: string;
  readonly ttyPath?: string | null;
  readonly env?: NodeJS.ProcessEnv;
}

export interface RailwaypLoginOptions {
  readonly workspace?: string;
  readonly browserless?: boolean;
  readonly setGlobal?: boolean;
}

export interface RailwaypImportOptions {
  readonly workspace?: string;
  readonly setGlobal?: boolean;
}

const STAGING_MAX_AGE_MS = 10 * 60 * 1000;

function failedProvision(
  message: string,
  account: RailwaypAccountRecord | null = null
): RailwaypProvisionResult {
  return {
    ok: false,
    account,
    workspace: null,
    shadowHome: null,
    exportScript: null,
    setGlobal: false,
    message,
  };
}

function resolveActiveWorkspace(
  account: RailwaypAccountRecord,
  requestedWorkspace: RailwaypWorkspace | null
): RailwaypWorkspace | null {
  if (requestedWorkspace !== null) {
    return requestedWorkspace;
  }
  if (account.defaultWorkspaceId !== null) {
    return (
      account.workspaces.find((workspace) => workspace.id === account.defaultWorkspaceId) ?? null
    );
  }
  return account.workspaces.length === 1 ? (account.workspaces[0] ?? null) : null;
}

export class RailwaypProvisioning {
  private readonly paths: RailwaypPaths;
  private readonly vault: RailwaypVault;
  private readonly configStore: RailwaypConfigStore;
  private readonly backups: RailwaypBackups;
  private readonly cliAdapter: RailwaypCliAdapter;

  constructor(options: RailwaypProvisioningOptions) {
    this.paths = options.paths;
    this.vault = options.vault;
    this.configStore = options.configStore;
    this.backups = options.backups;
    this.cliAdapter =
      options.cliAdapter ??
      new RailwaypCliAdapter({
        railwayBinary: options.railwayBinary,
        ttyPath: options.ttyPath,
        env: options.env,
      });
  }

  private sweepStaging(): void {
    if (!existsSync(this.paths.stagingDir)) {
      return;
    }
    let entries: string[];
    try {
      entries = readdirSync(this.paths.stagingDir);
    } catch {
      return;
    }
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.startsWith('login-')) {
        continue;
      }
      const parts = entry.split('-');
      const timestamp = Number.parseInt(parts[2] ?? '', 10);
      if (Number.isFinite(timestamp) && now - timestamp > STAGING_MAX_AGE_MS) {
        rmSync(join(this.paths.stagingDir, entry), { recursive: true, force: true });
      }
    }
  }

  private prepareStaging(): { readonly stagingRoot: string; readonly stagingHome: string } {
    ensureOwnerDir(this.paths.stagingDir);
    this.sweepStaging();
    const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const stagingRoot = join(this.paths.stagingDir, `login-${suffix}`);
    const stagingHome = join(stagingRoot, 'home');
    ensureOwnerDir(stagingRoot);
    this.configStore.buildShadowHomeAt(stagingHome);
    return { stagingRoot, stagingHome };
  }

  private findExistingSlug(email: string, userId: string | null): string | null {
    const accounts = this.vault.listAccounts();
    const canonicalEmail = email.trim().toLowerCase();
    const byUser =
      userId !== null ? accounts.find((account) => account.userId === userId) : undefined;
    if (byUser !== undefined) {
      return byUser.slug;
    }
    const byEmail = accounts.find((account) => account.email === canonicalEmail);
    return byEmail?.slug ?? null;
  }

  public async login(options: RailwaypLoginOptions = {}): Promise<RailwaypProvisionResult> {
    const { stagingRoot, stagingHome } = this.prepareStaging();
    try {
      const loginResult = await this.cliAdapter.loginInteractive(stagingHome, {
        browserless: options.browserless,
      });
      if (!loginResult.ok) {
        return failedProvision(loginResult.error ?? 'Railway login did not complete.');
      }

      const stagingConfigPath = join(stagingHome, '.railway', 'config.json');
      const stagingConfig = this.configStore.readConfig(stagingConfigPath);
      if (!this.configStore.inspectAuth(stagingConfig).authenticated) {
        return failedProvision('Sign-in did not store an authenticated Railway config in staging.');
      }

      const whoami = await this.cliAdapter.whoami(stagingHome);
      if (!whoami.ok) {
        return failedProvision(`Signed in, but failed to read account identity: ${whoami.error}`);
      }

      const userId = stagingConfig?.user?.id ?? null;
      const existingSlug = this.findExistingSlug(whoami.payload.email, userId);
      const targetSlug = existingSlug ?? toRailwaypSlug(whoami.payload.email);

      let requestedWorkspace: RailwaypWorkspace | null = null;
      let workspaceError: string | null = null;
      if (options.workspace !== undefined && options.workspace.trim().length > 0) {
        const matched = matchRailwaypWorkspace(whoami.payload.workspaces, options.workspace);
        if (matched.ok) {
          requestedWorkspace = matched.item;
        } else {
          workspaceError = matched.error;
        }
      }

      const registered = this.vault.upsertAccount({
        email: whoami.payload.email,
        name: whoami.payload.name,
        userId,
        workspaces: whoami.payload.workspaces,
        ...(requestedWorkspace !== null ? { defaultWorkspaceId: requestedWorkspace.id } : {}),
        syncedAt: new Date().toISOString(),
        slug: targetSlug,
      });

      const previousProjects = this.configStore.readAccountConfig(registered.slug)?.projects ?? {};
      const shadowHome = this.configStore.ensureShadowHome(registered.slug);
      this.configStore.copyRailwayDirectory(
        join(stagingHome, '.railway'),
        this.paths.accountRailwayDir(registered.slug)
      );
      this.configStore.mergeProjectsIntoConfig(
        this.paths.accountConfigFile(registered.slug),
        previousProjects
      );
      this.backups.backupAccountConfig(registered.slug);

      if (workspaceError !== null) {
        return failedProvision(
          `Saved account ${registered.email}, but ${workspaceError}`,
          registered
        );
      }

      const activeWorkspace = resolveActiveWorkspace(registered, requestedWorkspace);
      const shouldSetGlobal = options.setGlobal === true;

      if (shouldSetGlobal) {
        const initial = this.backups.backupInitialGlobalRailway();
        this.configStore.activateGlobalAccount(registered.slug, {
          backupDir: initial.backupPath,
          alreadyBackedUp: initial.backedUp,
        });
        this.vault.setGlobal(registered.slug, activeWorkspace?.id ?? null);
      }

      const exportScript = buildRailwaypShellExports({
        account: registered.email || registered.slug,
        home: shadowHome,
        realHome: this.paths.realHome,
        workspace: activeWorkspace,
      });

      const workspaceNote = activeWorkspace !== null ? ` (workspace: ${activeWorkspace.name})` : '';
      const globalNote = shouldSetGlobal ? ' and set it as the global default' : '';
      return {
        ok: true,
        account: registered,
        workspace: activeWorkspace,
        shadowHome,
        exportScript,
        setGlobal: shouldSetGlobal,
        message: `Added ${registered.email || registered.slug}${workspaceNote}${globalNote}.`,
      };
    } finally {
      if (existsSync(stagingRoot)) {
        rmSync(stagingRoot, { recursive: true, force: true });
      }
    }
  }

  public async importCurrent(
    options: RailwaypImportOptions = {}
  ): Promise<RailwaypProvisionResult> {
    const globalConfig = this.configStore.readConfig(this.paths.globalConfigFile);
    if (!this.configStore.inspectAuth(globalConfig).authenticated) {
      return failedProvision(
        'No authenticated Railway config found at ~/.railway/config.json. Run `railwayp login` first.'
      );
    }

    const initial = this.backups.backupInitialGlobalRailway();

    const whoami = await this.cliAdapter.whoami(this.paths.realHome);
    if (!whoami.ok) {
      return failedProvision(`Could not verify current ~/.railway login: ${whoami.error}`);
    }

    const userId = globalConfig?.user?.id ?? null;
    const existingSlug = this.findExistingSlug(whoami.payload.email, userId);
    const targetSlug = existingSlug ?? toRailwaypSlug(whoami.payload.email);

    let requestedWorkspace: RailwaypWorkspace | null = null;
    let workspaceError: string | null = null;
    if (options.workspace !== undefined && options.workspace.trim().length > 0) {
      const matched = matchRailwaypWorkspace(whoami.payload.workspaces, options.workspace);
      if (matched.ok) {
        requestedWorkspace = matched.item;
      } else {
        workspaceError = matched.error;
      }
    }

    const registered = this.vault.upsertAccount({
      email: whoami.payload.email,
      name: whoami.payload.name,
      userId,
      workspaces: whoami.payload.workspaces,
      ...(requestedWorkspace !== null ? { defaultWorkspaceId: requestedWorkspace.id } : {}),
      syncedAt: new Date().toISOString(),
      slug: targetSlug,
    });

    const shadowHome = this.configStore.ensureShadowHome(registered.slug);
    this.configStore.copyRailwayDirectory(
      this.paths.globalRailwayDir,
      this.paths.accountRailwayDir(registered.slug)
    );
    this.backups.backupAccountConfig(registered.slug);

    if (workspaceError !== null) {
      return failedProvision(
        `Imported account ${registered.email}, but ${workspaceError}`,
        registered
      );
    }

    const activeWorkspace = resolveActiveWorkspace(registered, requestedWorkspace);
    const shouldSetGlobal = options.setGlobal !== false;

    if (shouldSetGlobal) {
      this.configStore.activateGlobalAccount(registered.slug, {
        backupDir: initial.backupPath,
        alreadyBackedUp: initial.backedUp,
      });
      this.vault.setGlobal(registered.slug, activeWorkspace?.id ?? null);
    }

    const exportScript = buildRailwaypShellExports({
      account: registered.email || registered.slug,
      home: shadowHome,
      realHome: this.paths.realHome,
      workspace: activeWorkspace,
    });

    const workspaceNote = activeWorkspace !== null ? ` (workspace: ${activeWorkspace.name})` : '';
    const globalNote = shouldSetGlobal ? ' and linked ~/.railway as the global default' : '';
    return {
      ok: true,
      account: registered,
      workspace: activeWorkspace,
      shadowHome,
      exportScript,
      setGlobal: shouldSetGlobal,
      message: `Imported ${registered.email || registered.slug}${workspaceNote}${globalNote}.`,
    };
  }

  public removeAccount(query: string, env: NodeJS.ProcessEnv = process.env): RailwaypRemoveResult {
    const matched = this.vault.findAccount(query);
    if (!matched.ok) {
      return {
        ok: false,
        removedSlug: null,
        removedEmail: null,
        newGlobalAccount: this.vault.load().globalAccount,
        clearedShell: false,
        exportScript: null,
        message: matched.error,
      };
    }

    const account = matched.item;
    const beforeState = this.vault.load();
    const wasGlobal = beforeState.globalAccount === account.slug;
    const shellScope = parseRailwaypShellScope(env);
    const shadowHome = this.paths.shadowHomeDir(account.slug);
    const clearedShell =
      shellScope.account === account.slug ||
      shellScope.account === account.email ||
      shellScope.home === shadowHome;

    const { state: nextState } = this.vault.removeAccount(account.slug);
    if (wasGlobal) {
      if (nextState.globalAccount !== null) {
        this.configStore.activateGlobalAccount(nextState.globalAccount, {
          backupDir: this.paths.initialGlobalBackupDir,
        });
      } else {
        this.configStore.detachGlobalRailwayDir();
      }
    }

    this.configStore.removeAccountStorage(account.slug);
    this.backups.removeAccountBackup(account.slug);

    const exportScript = clearedShell ? buildRailwaypClearExports() : null;
    const replacementNote =
      wasGlobal && nextState.globalAccount !== null
        ? ` Global default moved to ${nextState.globalAccount}.`
        : '';
    return {
      ok: true,
      removedSlug: account.slug,
      removedEmail: account.email,
      newGlobalAccount: nextState.globalAccount,
      clearedShell,
      exportScript,
      message: `Removed ${account.email || account.slug}.${replacementNote}`,
    };
  }
}
