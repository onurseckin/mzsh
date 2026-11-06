import { homedir } from 'node:os';
import { join } from 'node:path';

export function resolveRealHome(explicitHome?: string): string {
  if (explicitHome !== undefined && explicitHome.trim().length > 0) {
    return explicitHome;
  }
  const envAgypReal = process.env.AGYP_REAL_HOME;
  if (envAgypReal !== undefined && envAgypReal.trim().length > 0) {
    return envAgypReal;
  }
  const envClaudepReal = process.env.CLAUDEP_REAL_HOME;
  if (envClaudepReal !== undefined && envClaudepReal.trim().length > 0) {
    return envClaudepReal;
  }
  const envHome = process.env.HOME;
  const candidate = envHome !== undefined && envHome.trim().length > 0 ? envHome : homedir();
  const markers = ['/.agyp/', '/.claudep/'];
  let earliestIndex = -1;
  for (const marker of markers) {
    const idx = candidate.indexOf(marker);
    if (idx !== -1 && (earliestIndex === -1 || idx < earliestIndex)) {
      earliestIndex = idx;
    }
  }
  if (earliestIndex !== -1) {
    return candidate.slice(0, earliestIndex);
  }
  if (candidate.endsWith('/.agyp')) {
    return candidate.slice(0, candidate.length - '/.agyp'.length);
  }
  if (candidate.endsWith('/.claudep')) {
    return candidate.slice(0, candidate.length - '/.claudep'.length);
  }
  return candidate;
}

/**
 * On-disk layout of the agyp vault.
 *
 * Each account owns a shadow home: a symlink farm over the real home whose only
 * genuinely private directory is `Library/Keychains`. `agy` resolves both
 * `~/.gemini` and its keychain search list from `$HOME`, so pointing `$HOME` at
 * one of these swaps the Antigravity identity and nothing else.
 */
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

  /** The `$HOME` handed to `agy` for this account. */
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
    return join(this.shadowKeychainDir(email), 'agyp.keychain-db');
  }

  /**
   * agyp's own copy of every sign-in. Lives under the vault, never in a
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

  public get ideStateDatabases(): readonly string[] {
    const apps = ['Antigravity', 'Antigravity IDE'];
    const files = ['state.vscdb', 'state.vscdb.backup'];
    return apps.flatMap((app) =>
      files.map((file) =>
        join(this.realHome, 'Library', 'Application Support', app, 'User', 'globalStorage', file)
      )
    );
  }

  /**
   * Top-level entries that must never be symlinked into a shadow home:
   * `Library` is rebuilt one level deeper so the keychain can be private, and
   * the vault itself is skipped to keep the farm from nesting into itself.
   */
  public get excludedHomeEntries(): readonly string[] {
    return ['Library', '.agyp', '.claudep'];
  }

  /**
   * `Library` children that stay private to the account.
   *
   * `Preferences` is rebuilt one level deeper rather than linked: `security`
   * records the keychain search list in `com.apple.security.plist`, and a
   * symlinked `Preferences` would send that write straight into the real home,
   * repointing the user's own login keychain.
   */
  public get excludedLibraryEntries(): readonly string[] {
    return ['Keychains', 'Preferences'];
  }

  /** `Library/Preferences` entries that must not be shared with the real home. */
  public get excludedPreferenceEntries(): readonly string[] {
    return ['com.apple.security.plist'];
  }
}
