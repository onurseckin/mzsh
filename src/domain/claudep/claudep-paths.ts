import { join } from 'node:path';
import { buildExcludedHomeEntries, resolveRealHome } from '../profile-switcher/real-home';

export { resolveRealHome };

export class ClaudepPaths {
  public readonly realHome: string;
  public readonly vaultRoot: string;

  constructor(realHome?: string, vaultRoot?: string) {
    this.realHome = resolveRealHome(realHome);
    this.vaultRoot = vaultRoot ?? join(this.realHome, '.claudep');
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
    return join(this.shadowKeychainDir(email), 'claudep.keychain-db');
  }

  public shadowClaudeDir(email: string): string {
    return join(this.shadowHome(email), '.claude');
  }

  public shadowClaudeStatePath(email: string): string {
    return join(this.shadowHome(email), '.claude.json');
  }

  public desktopProfileDir(email: string): string {
    return join(this.accountDir(email), 'desktop', 'Claude');
  }

  public get sharedDesktopConfigPath(): string {
    return join(this.vaultRoot, 'shared-claude-desktop-config.json');
  }

  public get realClaudeDesktopDir(): string {
    return join(this.realHome, 'Library', 'Application Support', 'Claude');
  }

  public get realClaudeDir(): string {
    return join(this.realHome, '.claude');
  }

  public get realClaudeStatePath(): string {
    return join(this.realHome, '.claude.json');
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

  public get excludedHomeEntries(): readonly string[] {
    return buildExcludedHomeEntries(['.claude', '.claude.json']);
  }

  public get excludedLibraryEntries(): readonly string[] {
    return ['Keychains', 'Preferences', 'Application Support'];
  }

  public get excludedApplicationSupportEntries(): readonly string[] {
    return ['Claude'];
  }

  public get excludedPreferenceEntries(): readonly string[] {
    return ['com.apple.security.plist'];
  }

  public get sharedClaudeDirectories(): readonly string[] {
    return [
      'projects',
      'memory',
      'skills',
      'agents',
      'commands',
      'rules',
      'plugins',
      'plans',
      'todos',
      'tasks',
      'teams',
      'file-history',
      'paste-cache',
    ];
  }

  public get excludedClaudeEntries(): readonly string[] {
    return [
      '.credentials.json',
      '.storage-write',
      'policy-limits.json',
      'policy-limits.json.etag',
      'remote-settings.json',
      'remote-settings.json.etag',
      'sessions',
      'session-env',
      'shell-snapshots',
      'daemon',
      'daemon.json',
      'jobs',
      'spares',
      'state',
      'telemetry',
      'cache',
      'debug',
      'backups',
      'stats-cache.json',
      'statsig',
    ];
  }
}
