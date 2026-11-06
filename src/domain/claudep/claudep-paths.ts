import { join } from 'node:path';
import { resolveRealHome } from '../agyp/agyp-paths';

export { resolveRealHome };

/**
 * On-disk layout of the claudep vault.
 *
 * Each account owns a shadow home: a symlink farm over the real home whose
 * private directories are `Library/Keychains` and a selectively shared
 * `.claude` farm plus an account-scoped `.claude.json` identity state file.
 */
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

  /** The `$HOME` handed to `claude` for this account. */
  public shadowHome(email: string): string {
    return join(this.accountDir(email), 'home');
  }

  public shadowKeychainDir(email: string): string {
    return join(this.shadowHome(email), 'Library', 'Keychains');
  }

  /**
   * Deliberately not named `login.keychain-db`: macOS reserves that name and
   * ignores the password given at creation, which would leave the account
   * keychain impossible to unlock without prompting the user.
   */
  public shadowKeychain(email: string): string {
    return join(this.shadowKeychainDir(email), 'claudep.keychain-db');
  }

  public shadowClaudeDir(email: string): string {
    return join(this.shadowHome(email), '.claude');
  }

  public shadowClaudeStatePath(email: string): string {
    return join(this.shadowHome(email), '.claude.json');
  }

  public get realClaudeDir(): string {
    return join(this.realHome, '.claude');
  }

  public get realClaudeStatePath(): string {
    return join(this.realHome, '.claude.json');
  }

  /**
   * claudep's own copy of every sign-in. Lives under the vault, never in a
   * search list, so it is beyond the reach of anything that resets the
   * host's keychains.
   */
  public get backupKeychain(): string {
    return join(this.vaultRoot, 'backup.keychain-db');
  }

  /** Scratch HOME that absorbs create-keychain's search-list side effect. */
  public get backupHome(): string {
    return join(this.vaultRoot, 'backup-home');
  }

  public get realKeychain(): string {
    return join(this.realHome, 'Library', 'Keychains', 'login.keychain-db');
  }

  /**
   * Top-level entries that must never be symlinked directly into a shadow home:
   * `Library` and `.claude` are rebuilt one level deeper, `.claude.json` is
   * managed per account, and `.agyp`/`.claudep` are skipped to prevent recursion.
   */
  public get excludedHomeEntries(): readonly string[] {
    return ['Library', '.agyp', '.claudep', '.claude', '.claude.json'];
  }

  public get excludedLibraryEntries(): readonly string[] {
    return ['Keychains', 'Preferences'];
  }

  public get excludedPreferenceEntries(): readonly string[] {
    return ['com.apple.security.plist'];
  }

  /**
   * Shared `.claude` subdirectories created in the real home and symlinked into
   * every shadow home so conversations, memory, skills, and plugins are shared.
   */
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

  /**
   * `.claude` entries that are account-specific or transient and must stay out
   * of the shared symlink farm.
   */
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
