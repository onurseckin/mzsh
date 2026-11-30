import type { ClaudepPaths } from '../../domain/claudep/claudep-paths';
import type { ClaudepVault } from '../../domain/claudep/claudep-vault';
import type { BackupStatus, ClaudepBackups } from './claudep-backups';
import { ClaudepKeychain } from './claudep-keychain';
import type { ClaudepShadowHome } from './claudep-shadow-home';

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

export interface RepairAction {
  email: string;
  action: string;
}

export class ClaudepRecovery {
  private readonly paths: ClaudepPaths;
  private readonly vault: ClaudepVault;
  private readonly keychain: ClaudepKeychain;
  private readonly shadowHome: ClaudepShadowHome;
  private readonly backups: ClaudepBackups;

  constructor(
    paths: ClaudepPaths,
    vault: ClaudepVault,
    keychain: ClaudepKeychain,
    shadowHome: ClaudepShadowHome,
    backups: ClaudepBackups
  ) {
    this.paths = paths;
    this.vault = vault;
    this.keychain = keychain;
    this.shadowHome = shadowHome;
    this.backups = backups;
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

  public static needsRepair(health: readonly AccountHealth[]): boolean {
    return health.some(
      (entry) =>
        !entry.sandboxReady ||
        !entry.hasCredential ||
        !entry.backups.store ||
        !entry.backups.login ||
        entry.staleExcludedSymlinks.length > 0
    );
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
    return actions;
  }
}
