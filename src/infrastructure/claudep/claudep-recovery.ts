import type { ClaudepPaths } from '../../domain/claudep/claudep-paths';
import type { ClaudepVault } from '../../domain/claudep/claudep-vault';
import type { BackupStatus, ClaudepBackups } from './claudep-backups';
import { ClaudepKeychain } from './claudep-keychain';
import type { ClaudepShadowHome } from './claudep-shadow-home';
import { ClaudepDesktopProfile, type DesktopProfileHealth } from './isolation/desktop-profile';
import {
  inspectClaudeInstallDrift,
  repairClaudeInstallDrift,
  type ClaudeInstallDriftReport,
} from './isolation/install-health';

export interface AccountHealth {
  email: string;
  keychainPath: string;
  hasCredential: boolean;
  credentialExpiry: string | null;
  backups: BackupStatus;
  sandboxReady: boolean;
  strayEntries: string[];
  staleExcludedSymlinks: string[];
}

export interface EnvironmentHealth {
  installDrift: ClaudeInstallDriftReport;
  desktopProfile: DesktopProfileHealth;
}

export interface RepairAction {
  email: string;
  action: string;
}

export interface ClaudepRecoveryOptions {
  claudeBinary?: string;
  desktopProfile?: ClaudepDesktopProfile;
}

export class ClaudepRecovery {
  private readonly paths: ClaudepPaths;
  private readonly vault: ClaudepVault;
  private readonly keychain: ClaudepKeychain;
  private readonly shadowHome: ClaudepShadowHome;
  private readonly backups: ClaudepBackups;
  private readonly claudeBinary: string | undefined;
  private readonly desktopProfile: ClaudepDesktopProfile;

  constructor(
    paths: ClaudepPaths,
    vault: ClaudepVault,
    keychain: ClaudepKeychain,
    shadowHome: ClaudepShadowHome,
    backups: ClaudepBackups,
    options: ClaudepRecoveryOptions = {}
  ) {
    this.paths = paths;
    this.vault = vault;
    this.keychain = keychain;
    this.shadowHome = shadowHome;
    this.backups = backups;
    this.claudeBinary = options.claudeBinary;
    this.desktopProfile = options.desktopProfile ?? new ClaudepDesktopProfile(paths);
  }

  private statePaths(): string[] {
    return [
      this.paths.realClaudeStatePath,
      ...this.vault
        .listAccounts()
        .map((account) => this.paths.shadowClaudeStatePath(account.email)),
    ];
  }

  public inspect(): AccountHealth[] {
    return this.vault.listAccounts().map((account) => {
      const keychainPath = this.paths.shadowKeychain(account.email);
      const blob = this.keychain.readCredential(keychainPath);
      const hasCredential = ClaudepKeychain.hasUsableToken(blob);
      return {
        email: account.email,
        keychainPath,
        hasCredential,
        credentialExpiry:
          blob === null || !hasCredential ? null : ClaudepKeychain.readCredentialExpiry(blob),
        backups: this.backups.status(account.email),
        sandboxReady: this.shadowHome.exists(account.email),
        strayEntries: this.shadowHome.strayEntries(account.email),
        staleExcludedSymlinks: this.shadowHome.staleExcludedSymlinks(account.email),
      };
    });
  }

  public inspectEnvironment(
    globalAccount: string | null = this.vault.getGlobalAccount()
  ): EnvironmentHealth {
    return {
      installDrift: inspectClaudeInstallDrift(this.statePaths(), {
        claudeBinary: this.claudeBinary,
        realHome: this.paths.realHome,
      }),
      desktopProfile: this.desktopProfile.inspect(globalAccount),
    };
  }

  public static needsRepair(
    health: readonly AccountHealth[],
    environment?: EnvironmentHealth
  ): boolean {
    const accountNeedsRepair = health.some(
      (entry) =>
        !entry.sandboxReady ||
        !entry.hasCredential ||
        !entry.backups.store ||
        !entry.backups.login ||
        entry.staleExcludedSymlinks.length > 0
    );
    if (accountNeedsRepair || environment === undefined) {
      return accountNeedsRepair;
    }
    const desktopNeedsRepair =
      environment.desktopProfile.status === 'unlinked-real-dir' ||
      environment.desktopProfile.status === 'dangling' ||
      environment.desktopProfile.status === 'mismatched';
    return environment.installDrift.staleStatePaths.length > 0 || desktopNeedsRepair;
  }

  public repair(layered: boolean): RepairAction[] {
    const actions: RepairAction[] = [];
    for (const account of this.vault.listAccounts()) {
      const email = account.email;
      const keychainPath = this.paths.shadowKeychain(email);
      const staleBefore = this.shadowHome.staleExcludedSymlinks(email);

      const report = this.shadowHome.ensure(email, layered);
      const staleAfter = new Set(this.shadowHome.staleExcludedSymlinks(email));
      const pruned = staleBefore.filter((entry) => !staleAfter.has(entry));
      if (pruned.length > 0) {
        actions.push({ email, action: `pruned stale excluded symlinks (${pruned.join(', ')})` });
      }
      if (report.keychainRebuilt) {
        actions.push({ email, action: 'replaced a sandbox keychain that would not open' });
      }

      let blob = this.keychain.readCredential(keychainPath);
      if (blob === null || !ClaudepKeychain.hasUsableToken(blob)) {
        const recovered = this.backups.recover(email);
        if (recovered !== null && this.keychain.writeCredential(keychainPath, recovered.blob)) {
          blob = recovered.blob;
          const from = recovered.source === 'store' ? 'the claudep store' : 'the login keychain';
          actions.push({ email, action: `restored the sign-in from ${from}` });
        } else {
          actions.push({
            email,
            action: 'no copy of the sign-in exists anywhere; run `claudep login`',
          });
          continue;
        }
      }

      const before = this.backups.status(email);
      if (!before.store || !before.login) {
        const after = this.backups.save(email, blob);
        if (after.store && !before.store) {
          actions.push({ email, action: 'added a copy to the claudep store' });
        }
        if (after.login && !before.login) {
          actions.push({ email, action: 'added a copy to the login keychain' });
        }
      }
    }

    const driftRepair = repairClaudeInstallDrift(this.statePaths(), {
      claudeBinary: this.claudeBinary,
      realHome: this.paths.realHome,
    });
    if (driftRepair.repairedPaths.length > 0) {
      actions.push({
        email: 'global',
        action: `reconciled ${driftRepair.repairedPaths.length} stale native install state file(s) to ${driftRepair.info.installMode}`,
      });
    }

    const globalAccount = this.vault.getGlobalAccount();
    const desktopOutcome = this.desktopProfile.repairGlobalDesktop(globalAccount);
    if (desktopOutcome !== null) {
      actions.push({
        email: globalAccount ?? 'global',
        action: desktopOutcome.switched
          ? desktopOutcome.adoptedInitialDir
            ? 'adopted Claude Desktop profile directory and linked global profile'
            : 'linked Claude Desktop directory to global profile'
          : desktopOutcome.message,
      });
    }
    return actions;
  }
}
