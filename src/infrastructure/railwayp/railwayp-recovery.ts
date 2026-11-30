import { chmodSync, existsSync, renameSync, rmSync } from 'node:fs';
import type { RailwaypPaths } from '../../domain/railwayp/railwayp-paths';
import type {
  RailwaypAccountRecord,
  RailwaypDoctorAccountHealth,
  RailwaypDoctorIssue,
  RailwaypDoctorReport,
} from '../../domain/railwayp/railwayp-types';
import type { RailwaypVault } from '../../domain/railwayp/railwayp-vault';
import type { RailwaypBackups } from './railwayp-backups';
import type { RailwaypConfigStore } from './railwayp-config-store';

function isInvalidWorkspace(account: RailwaypAccountRecord, workspaceId: string | null): boolean {
  return (
    workspaceId !== null &&
    account.workspaces.length > 0 &&
    !account.workspaces.some((workspace) => workspace.id === workspaceId)
  );
}

function quarantineCorruptVaultFile(filePath: string): void {
  if (!existsSync(filePath)) {
    return;
  }
  const base = `${filePath}.corrupt-${Date.now()}`;
  const target = existsSync(base) ? `${base}-${Math.random().toString(36).slice(2, 8)}` : base;
  renameSync(filePath, target);
  chmodSync(target, 0o600);
}

export class RailwaypRecovery {
  private readonly paths: RailwaypPaths;
  private readonly vault: RailwaypVault;
  private readonly configStore: RailwaypConfigStore;
  private readonly backups: RailwaypBackups;

  constructor(
    paths: RailwaypPaths,
    vault: RailwaypVault,
    configStore: RailwaypConfigStore,
    backups: RailwaypBackups
  ) {
    this.paths = paths;
    this.vault = vault;
    this.configStore = configStore;
    this.backups = backups;
  }

  private replaceSymlinkedConfig(
    configPath: string,
    label: string,
    fallbackSlug: string | null
  ): string | null {
    if (!this.configStore.isConfigSymlinked(configPath)) {
      return null;
    }
    const raw = this.configStore.readRawConfig(configPath);
    rmSync(configPath, { force: true });
    if (raw !== null) {
      this.configStore.writeConfigAtomic(configPath, raw);
      return `Replaced symlinked ${label} with a regular file.`;
    }
    if (fallbackSlug !== null && this.backups.restoreAccountConfig(fallbackSlug)) {
      return `Replaced broken symlinked ${label} from backup.`;
    }
    return fallbackSlug === null ? `Removed broken symlink at ${label}.` : null;
  }

  public inspect(): RailwaypDoctorReport {
    const issues: RailwaypDoctorIssue[] = [];
    const error = (
      code: string,
      account: string | null,
      message: string,
      repairable = true
    ): void => {
      issues.push({ code, severity: 'error', account, message, repairable });
    };
    const warn = (
      code: string,
      account: string | null,
      message: string,
      repairable = true
    ): void => {
      issues.push({ code, severity: 'warning', account, message, repairable });
    };
    const integrity = this.vault.checkIntegrity();

    if (integrity.exists && !integrity.valid) {
      const reason = integrity.error ?? 'invalid JSON';
      error('vault_corrupt', null, `Vault file ${this.paths.vaultFile} is unreadable: ${reason}.`);
    }

    const state = integrity.valid
      ? this.vault.load()
      : { version: 1 as const, globalAccount: null, globalWorkspaceId: null, accounts: [] };

    const globalDir = this.configStore.inspectGlobalRailwayDir();
    const globalAccountRecord =
      state.globalAccount === null
        ? null
        : (state.accounts.find((account) => account.slug === state.globalAccount) ?? null);

    let globalSymlinkHealthy = true;
    if (state.globalAccount !== null) {
      if (globalAccountRecord === null) {
        globalSymlinkHealthy = false;
        error(
          'global_account_missing',
          state.globalAccount,
          `Global account "${state.globalAccount}" is not registered in the vault.`
        );
      } else if (!this.configStore.pointsToAccount(state.globalAccount)) {
        globalSymlinkHealthy = false;
        error(
          'global_symlink_drift',
          state.globalAccount,
          `~/.railway does not symlink to global account "${state.globalAccount}".`
        );
      }
    } else if (globalDir.kind === 'symlink' && !globalDir.targetExists) {
      globalSymlinkHealthy = false;
      warn(
        'global_symlink_dangling',
        null,
        '~/.railway is a broken symlink with no global account selected.'
      );
    }

    if (globalDir.configSymlinked) {
      error(
        'global_config_symlinked',
        state.globalAccount,
        '~/.railway/config.json is a file symlink; Railway atomic writes destroy file symlinks.'
      );
    }

    const activeWorkspaceFileSynced = this.vault.isActiveWorkspaceFileSynced(state);
    if (!activeWorkspaceFileSynced) {
      warn(
        'active_workspace_file_drift',
        state.globalAccount,
        'active-workspace-id cache file is out of sync with vault state.'
      );
    }

    if (
      globalAccountRecord !== null &&
      isInvalidWorkspace(globalAccountRecord, state.globalWorkspaceId)
    ) {
      warn(
        'global_workspace_invalid',
        globalAccountRecord.slug,
        `Global workspace "${state.globalWorkspaceId}" is not in ${globalAccountRecord.email}'s cached workspaces.`
      );
    }

    const accounts: RailwaypDoctorAccountHealth[] = [];
    for (const account of state.accounts) {
      const label = account.email || account.slug;
      const configPath = this.paths.accountConfigFile(account.slug);
      const shadowHomeReady = this.configStore.isShadowHomeReady(account.slug);
      const configSymlinked = this.configStore.isConfigSymlinked(configPath);
      const configPresent = existsSync(configPath);
      const auth = this.configStore.inspectAccountAuth(account.slug);
      const hasBackup = this.backups.hasValidBackup(account.slug);
      const defaultWorkspaceValid = !isInvalidWorkspace(account, account.defaultWorkspaceId);

      if (!shadowHomeReady) {
        error(
          'shadow_home_missing',
          account.slug,
          `Shadow home for ${label} is missing or incomplete.`
        );
      } else {
        if (this.configStore.hasMissingLibrarySymlink(account.slug)) {
          warn(
            'shadow_home_library_missing',
            account.slug,
            `Shadow home for ${label} is missing the Library symlink.`
          );
        }
        const staleExcluded = this.configStore.staleExcludedSymlinks(account.slug);
        if (staleExcluded.length > 0) {
          warn(
            'shadow_home_excluded_symlink',
            account.slug,
            `Shadow home for ${label} contains stale excluded symlinks: ${staleExcluded.join(', ')}.`
          );
        }
      }

      if (configSymlinked) {
        error(
          'config_symlinked',
          account.slug,
          `config.json for ${label} is a file symlink instead of a regular file.`
        );
      }

      if (!auth.authenticated) {
        error(
          hasBackup ? 'config_unauthenticated_recoverable' : 'config_unauthenticated',
          account.slug,
          hasBackup
            ? `Authentication missing for ${label}; recoverable from vault backup.`
            : `Authentication missing for ${label} and no valid backup exists; run \`railwayp login\`.`,
          hasBackup
        );
      } else {
        if (!hasBackup) {
          warn('backup_missing', account.slug, `No valid backup copy stored for ${label}.`);
        }
        if (auth.expired) {
          warn(
            'token_expired',
            account.slug,
            auth.hasRefreshToken
              ? `OAuth access token for ${label} is expired (refresh token present).`
              : `OAuth access token for ${label} is expired; run \`railwayp login\`.`,
            false
          );
        }
      }

      if (!defaultWorkspaceValid) {
        warn(
          'default_workspace_invalid',
          account.slug,
          `Default workspace for ${label} no longer exists in cached workspaces.`
        );
      }

      accounts.push({
        slug: account.slug,
        email: account.email,
        shadowHomeReady,
        configPresent,
        configSymlinked,
        auth,
        hasBackup,
        workspaceCount: account.workspaces.length,
        defaultWorkspaceValid,
      });
    }

    return {
      ok: issues.every((issue) => issue.severity !== 'error'),
      vaultDir: this.paths.vaultDir,
      globalRailwayDir: this.paths.globalRailwayDir,
      globalAccount: state.globalAccount,
      globalWorkspaceId: state.globalWorkspaceId,
      globalSymlinkTarget: globalDir.resolvedTarget,
      globalSymlinkHealthy,
      activeWorkspaceFileSynced,
      accounts,
      issues,
      repairs: [],
    };
  }

  public repair(): RailwaypDoctorReport {
    const repairs: string[] = [];
    const integrity = this.vault.checkIntegrity();

    if (integrity.exists && !integrity.valid) {
      const recoveredState = this.vault.load();
      if (existsSync(this.paths.vaultFile)) {
        quarantineCorruptVaultFile(this.paths.vaultFile);
      }
      this.vault.save(recoveredState);
      repairs.push('Quarantined corrupt vault file and initialized a clean vault.');
    }

    const initialState = this.vault.load();
    for (const account of initialState.accounts) {
      const label = account.email || account.slug;
      const configPath = this.paths.accountConfigFile(account.slug);

      const shadowMissing = !this.configStore.isShadowHomeReady(account.slug);
      const missingLibrary =
        !shadowMissing && this.configStore.hasMissingLibrarySymlink(account.slug);
      const staleExcluded = shadowMissing
        ? []
        : this.configStore.staleExcludedSymlinks(account.slug);
      if (shadowMissing || missingLibrary || staleExcluded.length > 0) {
        this.configStore.ensureShadowHome(account.slug);
        if (shadowMissing) {
          repairs.push(`Rebuilt shadow home for ${label}.`);
        }
        if (missingLibrary) {
          repairs.push(`Linked Library into shadow home for ${label}.`);
        }
        if (staleExcluded.length > 0) {
          repairs.push(
            `Pruned stale excluded symlinks (${staleExcluded.join(', ')}) from shadow home for ${label}.`
          );
        }
      }

      const symlinkRepair = this.replaceSymlinkedConfig(
        configPath,
        `config.json for ${label}`,
        account.slug
      );
      if (symlinkRepair !== null) {
        repairs.push(symlinkRepair);
      }

      const authenticated = this.configStore.inspectAccountAuth(account.slug).authenticated;
      const hasBackup = this.backups.hasValidBackup(account.slug);
      if (!authenticated && hasBackup && this.backups.restoreAccountConfig(account.slug)) {
        repairs.push(`Restored authenticated config.json from backup for ${label}.`);
      } else if (authenticated && !hasBackup && this.backups.backupAccountConfig(account.slug)) {
        repairs.push(`Created missing config backup for ${label}.`);
      }

      if (isInvalidWorkspace(account, account.defaultWorkspaceId)) {
        this.vault.setAccountDefaultWorkspace(account.slug, null);
        repairs.push(`Cleared invalid default workspace for ${label}.`);
      }
    }

    let state = this.vault.load();
    if (state.globalAccount !== null) {
      const globalRecord =
        state.accounts.find((account) => account.slug === state.globalAccount) ?? null;
      if (globalRecord === null) {
        const replacement = state.accounts[0] ?? null;
        state = this.vault.setGlobal(
          replacement?.slug ?? null,
          replacement?.defaultWorkspaceId ?? null
        );
        repairs.push(
          replacement !== null
            ? `Updated global account to ${replacement.email || replacement.slug}.`
            : 'Cleared missing global account.'
        );
      } else {
        if (!this.configStore.pointsToAccount(globalRecord.slug)) {
          const initial = this.backups.backupInitialGlobalRailway();
          this.configStore.activateGlobalAccount(globalRecord.slug, {
            backupDir: initial.backupPath,
            alreadyBackedUp: initial.backedUp,
          });
          repairs.push(
            `Repointed ~/.railway symlink to ${globalRecord.email || globalRecord.slug}.`
          );
        }
        if (isInvalidWorkspace(globalRecord, state.globalWorkspaceId)) {
          state = this.vault.setGlobalWorkspace(null);
          repairs.push('Cleared invalid global workspace ID.');
        }
      }
    } else {
      const globalDir = this.configStore.inspectGlobalRailwayDir();
      if (globalDir.kind === 'symlink' && !globalDir.targetExists) {
        this.configStore.detachGlobalRailwayDir();
        repairs.push('Removed broken ~/.railway symlink.');
      }
    }

    const globalSymlinkRepair = this.replaceSymlinkedConfig(
      this.paths.globalConfigFile,
      '~/.railway/config.json',
      null
    );
    if (globalSymlinkRepair !== null) {
      repairs.push(globalSymlinkRepair);
    }

    const finalState = this.vault.load();
    if (!this.vault.isActiveWorkspaceFileSynced(finalState)) {
      this.vault.syncActiveWorkspaceIdFile(finalState.globalWorkspaceId);
      repairs.push('Synchronized active-workspace-id file with vault state.');
    }

    return { ...this.inspect(), repairs };
  }
}
