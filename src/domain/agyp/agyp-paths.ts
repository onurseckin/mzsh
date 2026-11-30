import { join } from 'node:path';
import { buildExcludedHomeEntries, resolveRealHome } from '../profile-switcher/real-home';

export { resolveRealHome };

export class AgypPaths {
  public readonly realHome: string;
  public readonly vaultRoot: string;

  constructor(realHome?: string, vaultRoot?: string) {
    this.realHome = resolveRealHome(realHome);
    this.vaultRoot = vaultRoot ?? join(this.realHome, '.agyp');
  }

  public canonicalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  public get accountsRoot(): string {
    return join(this.vaultRoot, 'accounts');
  }

  public get registryPath(): string {
    return join(this.vaultRoot, 'registry.json');
  }

  public get quotaCachePath(): string {
    return join(this.vaultRoot, 'quota-cache.json');
  }

  public accountDir(email: string): string {
    return join(this.accountsRoot, this.canonicalizeEmail(email));
  }

  public shadowHome(email: string): string {
    return join(this.accountDir(email), 'home');
  }

  public shadowKeychainDir(email: string): string {
    return join(this.shadowHome(email), 'Library', 'Keychains');
  }

  public shadowKeychain(email: string): string {
    return join(this.shadowKeychainDir(email), 'agyp.keychain-db');
  }

  public get backupKeychain(): string {
    return join(this.vaultRoot, 'backup.keychain-db');
  }

  public get backupHome(): string {
    return join(this.vaultRoot, 'backup-home');
  }

  public get realKeychain(): string {
    return join(this.realHome, 'Library', 'Keychains', 'login.keychain-db');
  }

  public get ideStateDatabases(): readonly string[] {
    const apps = ['Antigravity', 'Antigravity IDE'];
    const files = ['state.vscdb', 'state.vscdb.backup'];
    return apps.flatMap((app) =>
      files.map((file) =>
        join(this.realHome, 'Library', 'Application Support', app, 'User', 'globalStorage', file)
      )
    );
  }

  public get excludedHomeEntries(): readonly string[] {
    return buildExcludedHomeEntries();
  }

  public get excludedLibraryEntries(): readonly string[] {
    return ['Keychains', 'Preferences'];
  }

  public get excludedPreferenceEntries(): readonly string[] {
    return ['com.apple.security.plist'];
  }
}
