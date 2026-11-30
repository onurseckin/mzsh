import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { ClaudepPaths } from '../../domain/claudep/claudep-paths';
import type { ClaudepKeychain, SandboxKeychainReport } from './claudep-keychain';

export interface ClaudeOAuthAccountIdentity {
  accountUuid?: string;
  emailAddress: string;
  organizationUuid?: string;
  DisplayName?: string;
  displayName?: string;
  hasExtraUsageEnabled?: boolean;
  billingType?: string;
  subscriptionType?: string;
}

const SHARED_CLAUDE_STATE_KEYS = [
  'projects',
  'mcpServers',
  'theme',
  'shiftEnterKeyBindingInstalled',
  'editorMode',
  'teammateMode',
  'autoUpdates',
  'respectGitignore',
  'numStartups',
] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readJsonObject(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) {
    return null;
  }
  try {
    return asRecord(JSON.parse(readFileSync(filePath, 'utf8')));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath: string, payload: Record<string, unknown>): void {
  const parent = dirname(filePath);
  if (!existsSync(parent)) {
    mkdirSync(parent, { recursive: true, mode: 0o700 });
  }
  const suffix = `${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const temporaryPath = `${filePath}.tmp.${suffix}`;
  writeFileSync(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  chmodSync(temporaryPath, 0o600);
  renameSync(temporaryPath, filePath);
  chmodSync(filePath, 0o600);
}

export class ClaudepShadowHome {
  private readonly paths: ClaudepPaths;
  private readonly keychain: ClaudepKeychain;

  constructor(paths: ClaudepPaths, keychain: ClaudepKeychain) {
    this.paths = paths;
    this.keychain = keychain;
  }

  private static linkEntry(target: string, linkPath: string): boolean {
    try {
      const existing = lstatSync(linkPath, { throwIfNoEntry: false });
      if (existing?.isSymbolicLink()) {
        if (readlinkSync(linkPath) === target) {
          return false;
        }
        rmSync(linkPath, { force: true });
      } else if (existing) {
        return false;
      }
      symlinkSync(target, linkPath);
      return true;
    } catch {
      return false;
    }
  }

  private static mirrorDirectory(
    sourceDirectory: string,
    targetDirectory: string,
    shouldSkip: (entry: string) => boolean
  ): void {
    if (!existsSync(sourceDirectory)) {
      return;
    }
    let entries: string[];
    try {
      entries = readdirSync(sourceDirectory);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (shouldSkip(entry)) {
        continue;
      }
      ClaudepShadowHome.linkEntry(join(sourceDirectory, entry), join(targetDirectory, entry));
    }
  }

  private static pruneExcludedSymlinks(
    directory: string,
    isExcluded: (entry: string) => boolean
  ): void {
    if (!existsSync(directory)) {
      return;
    }
    let entries: string[];
    try {
      entries = readdirSync(directory);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!isExcluded(entry)) {
        continue;
      }
      const fullPath = join(directory, entry);
      if (lstatSync(fullPath, { throwIfNoEntry: false })?.isSymbolicLink()) {
        rmSync(fullPath, { force: true });
      }
    }
  }

  private static pruneBrokenSymlinks(directory: string): void {
    if (!existsSync(directory)) {
      return;
    }
    let entries: string[];
    try {
      entries = readdirSync(directory);
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = join(directory, entry);
      const stats = lstatSync(fullPath, { throwIfNoEntry: false });
      if (stats?.isSymbolicLink() && !existsSync(fullPath)) {
        rmSync(fullPath, { force: true });
      }
    }
  }

  public buildClaudeFarm(targetClaudeDir: string): void {
    mkdirSync(this.paths.realClaudeDir, { recursive: true, mode: 0o700 });
    for (const subdir of this.paths.sharedClaudeDirectories) {
      mkdirSync(join(this.paths.realClaudeDir, subdir), { recursive: true, mode: 0o700 });
    }
    const historyFile = join(this.paths.realClaudeDir, 'history.jsonl');
    if (!existsSync(historyFile)) {
      writeFileSync(historyFile, '', { encoding: 'utf8', mode: 0o600 });
      chmodSync(historyFile, 0o600);
    }

    mkdirSync(targetClaudeDir, { recursive: true, mode: 0o700 });
    const excluded = new Set(this.paths.excludedClaudeEntries);
    ClaudepShadowHome.pruneExcludedSymlinks(targetClaudeDir, (entry) => excluded.has(entry));
    ClaudepShadowHome.mirrorDirectory(this.paths.realClaudeDir, targetClaudeDir, (entry) =>
      excluded.has(entry)
    );
    ClaudepShadowHome.pruneBrokenSymlinks(targetClaudeDir);
  }

  public buildFarm(home: string): void {
    const libraryDir = join(home, 'Library');
    const preferencesDir = join(libraryDir, 'Preferences');
    const keychainsDir = join(libraryDir, 'Keychains');
    const claudeDir = join(home, '.claude');

    mkdirSync(home, { recursive: true, mode: 0o700 });
    const excludedHome = new Set(this.paths.excludedHomeEntries);
    const isExcludedHome = (entry: string): boolean =>
      excludedHome.has(entry) || entry.startsWith('.claude.json');
    ClaudepShadowHome.pruneExcludedSymlinks(home, isExcludedHome);

    mkdirSync(preferencesDir, { recursive: true, mode: 0o700 });
    mkdirSync(keychainsDir, { recursive: true, mode: 0o700 });
    mkdirSync(claudeDir, { recursive: true, mode: 0o700 });

    const excludedLibrary = new Set(this.paths.excludedLibraryEntries);
    ClaudepShadowHome.pruneExcludedSymlinks(libraryDir, (entry) => excludedLibrary.has(entry));
    const excludedPrefs = new Set(this.paths.excludedPreferenceEntries);
    ClaudepShadowHome.pruneExcludedSymlinks(preferencesDir, (entry) => excludedPrefs.has(entry));

    ClaudepShadowHome.mirrorDirectory(this.paths.realHome, home, isExcludedHome);
    ClaudepShadowHome.mirrorDirectory(join(this.paths.realHome, 'Library'), libraryDir, (entry) =>
      excludedLibrary.has(entry)
    );
    ClaudepShadowHome.mirrorDirectory(
      join(this.paths.realHome, 'Library', 'Preferences'),
      preferencesDir,
      (entry) => excludedPrefs.has(entry)
    );

    this.buildClaudeFarm(claudeDir);

    ClaudepShadowHome.pruneBrokenSymlinks(home);
    ClaudepShadowHome.pruneBrokenSymlinks(libraryDir);
    ClaudepShadowHome.pruneBrokenSymlinks(preferencesDir);
  }

  public ensure(email: string, layered: boolean): SandboxKeychainReport {
    const home = this.paths.shadowHome(email);
    const keychainPath = this.paths.shadowKeychain(email);

    this.buildFarm(home);
    this.syncClaudeState(email);

    return this.keychain.prepareSandbox(home, keychainPath, this.paths.realKeychain, layered);
  }

  public syncClaudeState(email: string, oauthAccountOverride?: Record<string, unknown>): void {
    const canonicalEmail = this.paths.canonicalizeEmail(email);
    const realState = readJsonObject(this.paths.realClaudeStatePath) ?? {};
    const shadowStatePath = this.paths.shadowClaudeStatePath(canonicalEmail);
    const shadowState: Record<string, unknown> = readJsonObject(shadowStatePath) ?? {};

    for (const key of SHARED_CLAUDE_STATE_KEYS) {
      if (realState[key] !== undefined) {
        shadowState[key] = realState[key];
      }
    }

    shadowState.hasCompletedOnboarding = true;

    if (oauthAccountOverride !== undefined) {
      shadowState.oauthAccount = {
        ...oauthAccountOverride,
        emailAddress: canonicalEmail,
      };
    } else {
      const existingOAuth = asRecord(shadowState.oauthAccount);
      const realOAuth = asRecord(realState.oauthAccount);
      const realEmail =
        typeof realOAuth?.emailAddress === 'string'
          ? realOAuth.emailAddress.trim().toLowerCase()
          : null;

      if (existingOAuth && typeof existingOAuth.emailAddress === 'string') {
        shadowState.oauthAccount = existingOAuth;
      } else if (realOAuth && realEmail === canonicalEmail) {
        shadowState.oauthAccount = realOAuth;
      } else {
        shadowState.oauthAccount = { emailAddress: canonicalEmail };
      }
    }

    writeJsonAtomic(shadowStatePath, shadowState);
  }

  public syncGlobalClaudeState(email: string): void {
    const canonicalEmail = this.paths.canonicalizeEmail(email);
    const shadowState = readJsonObject(this.paths.shadowClaudeStatePath(canonicalEmail));
    const oauthAccount = asRecord(shadowState?.oauthAccount) ?? { emailAddress: canonicalEmail };
    const realState = readJsonObject(this.paths.realClaudeStatePath) ?? {};
    realState.oauthAccount = oauthAccount;
    realState.hasCompletedOnboarding = true;
    writeJsonAtomic(this.paths.realClaudeStatePath, realState);
  }

  public readOAuthAccount(statePath: string): Record<string, unknown> | null {
    const state = readJsonObject(statePath);
    const oauthAccount = asRecord(state?.oauthAccount);
    if (!oauthAccount) {
      return null;
    }
    const emailAddress = oauthAccount.emailAddress;
    if (typeof emailAddress !== 'string' || emailAddress.trim().length === 0) {
      return null;
    }
    return oauthAccount;
  }

  public exists(email: string): boolean {
    return (
      existsSync(this.paths.shadowHome(email)) &&
      existsSync(this.paths.shadowKeychain(email)) &&
      existsSync(this.paths.shadowClaudeDir(email)) &&
      existsSync(this.paths.shadowClaudeStatePath(email))
    );
  }

  public staleExcludedSymlinks(email: string): string[] {
    const home = this.paths.shadowHome(email);
    if (!existsSync(home)) {
      return [];
    }
    const excludedHome = new Set(this.paths.excludedHomeEntries);
    const stale: string[] = [];
    for (const entry of readdirSync(home)) {
      if (!excludedHome.has(entry) && !entry.startsWith('.claude.json')) {
        continue;
      }
      if (lstatSync(join(home, entry), { throwIfNoEntry: false })?.isSymbolicLink()) {
        stale.push(entry);
      }
    }
    return stale.sort();
  }

  public strayEntries(email: string): string[] {
    const home = this.paths.shadowHome(email);
    if (!existsSync(home)) {
      return [];
    }
    const stray: string[] = [];

    const checkDirectory = (
      dirPath: string,
      prefix: string,
      allowedNonSymlinks: ReadonlySet<string>
    ): void => {
      if (!existsSync(dirPath)) {
        return;
      }
      for (const entry of readdirSync(dirPath)) {
        if (allowedNonSymlinks.has(entry) || entry.startsWith('.claude.json')) {
          continue;
        }
        const entryPath = join(dirPath, entry);
        const stats = lstatSync(entryPath, { throwIfNoEntry: false });
        if (stats && !stats.isSymbolicLink()) {
          stray.push(prefix.length > 0 ? `${prefix}/${entry}` : entry);
        }
      }
    };

    checkDirectory(home, '', new Set(['Library', '.claude', '.claude.json']));
    checkDirectory(join(home, 'Library'), 'Library', new Set(this.paths.excludedLibraryEntries));
    checkDirectory(
      join(home, 'Library', 'Preferences'),
      'Library/Preferences',
      new Set(this.paths.excludedPreferenceEntries)
    );
    checkDirectory(
      this.paths.shadowClaudeDir(email),
      '.claude',
      new Set(this.paths.excludedClaudeEntries)
    );

    return stray;
  }

  public remove(email: string): void {
    const accountDirectory = this.paths.accountDir(email);
    if (existsSync(accountDirectory)) {
      rmSync(accountDirectory, { recursive: true, force: true });
    }
  }
}
