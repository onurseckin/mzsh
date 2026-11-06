import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ClaudepPaths } from '../../domain/claudep/claudep-paths';
import { ClaudepKeychain } from './claudep-keychain';

export type BackupSource = 'store' | 'login';

export interface BackupStatus {
  store: boolean;
  login: boolean;
}

export interface RecoveredCredential {
  blob: string;
  source: BackupSource;
}

/**
 * Keeps two copies of every sign-in outside the sandboxes:
 * one in `~/.claudep/backup.keychain-db` (`store`) and one in `login.keychain-db` (`login`).
 *
 * Only credentials carrying a usable access or refresh token are saved or
 * treated as recoverable so an emptied credential never overwrites a good backup.
 */
export class ClaudepBackups {
  private readonly paths: ClaudepPaths;
  private readonly keychain: ClaudepKeychain;

  constructor(paths: ClaudepPaths, keychain: ClaudepKeychain) {
    this.paths = paths;
    this.keychain = keychain;
  }

  public ensureStore(): boolean {
    const path = this.paths.backupKeychain;
    mkdirSync(join(this.paths.backupHome, 'Library', 'Preferences'), {
      recursive: true,
      mode: 0o700,
    });
    const created = this.keychain.createKeychain(path, this.paths.backupHome);
    this.keychain.unlockKeychain(path);
    this.keychain.disableAutoLock(path);
    try {
      chmodSync(path, 0o600);
    } catch {
      // Reported through `created`.
    }
    return created;
  }

  private openStore(): boolean {
    if (!existsSync(this.paths.backupKeychain)) {
      return false;
    }
    return this.keychain.unlockKeychain(this.paths.backupKeychain);
  }

  public save(email: string, blob: string): BackupStatus {
    if (!ClaudepKeychain.hasUsableToken(blob)) {
      return { store: false, login: false };
    }
    this.ensureStore();
    return {
      store: this.keychain.writeMirror(this.paths.backupKeychain, email, blob),
      login: this.keychain.writeMirror(this.paths.realKeychain, email, blob),
    };
  }

  public recover(email: string): RecoveredCredential | null {
    if (this.openStore()) {
      const fromStore = this.keychain.readMirror(this.paths.backupKeychain, email);
      if (ClaudepKeychain.hasUsableToken(fromStore) && fromStore !== null) {
        return { blob: fromStore, source: 'store' };
      }
    }
    const fromLogin = this.keychain.readMirror(this.paths.realKeychain, email);
    if (ClaudepKeychain.hasUsableToken(fromLogin) && fromLogin !== null) {
      return { blob: fromLogin, source: 'login' };
    }
    return null;
  }

  public status(email: string): BackupStatus {
    const storeBlob = this.openStore()
      ? this.keychain.readMirror(this.paths.backupKeychain, email)
      : null;
    const loginBlob = this.keychain.readMirror(this.paths.realKeychain, email);
    return {
      store: ClaudepKeychain.hasUsableToken(storeBlob),
      login: ClaudepKeychain.hasUsableToken(loginBlob),
    };
  }

  public forget(email: string): void {
    if (this.openStore()) {
      this.keychain.deleteMirror(this.paths.backupKeychain, email);
    }
    this.keychain.deleteMirror(this.paths.realKeychain, email);
  }
}
