import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { ClaudepPaths } from '../../domain/claudep/claudep-paths';
import {
  readOwnerJsonSafe,
  writeOwnerJsonAtomic,
} from '../../domain/profile-switcher/owner-json-store';
import type { ClaudepKeychain, SandboxKeychainReport } from './claudep-keychain';
import { ClaudepDesktopProfile } from './isolation/desktop-profile';
import { detectClaudeInstallMode, reconcileClaudeStateObject } from './isolation/install-health';
import {
  collectExcludedSymlinks,
  collectStrayEntries,
  isOwnDirectory,
  linkSymlinkEntry,
  mirrorSymlinkDirectory,
  pruneBrokenSymlinks,
  pruneExcludedSymlinks,
} from './isolation/shadow-fs';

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

function readJsonObjectForUpdate(filePath: string): Record<string, unknown> | null {
  if (lstatSync(filePath, { throwIfNoEntry: false })?.isSymbolicLink()) {
    return null;
  }
  const result = readOwnerJsonSafe(filePath);
  return result.status === 'ok' ? asRecord(result.data) : null;
}

export interface ClaudepShadowHomeOptions {
  readonly claudeBinary?: string;
  readonly desktopProfile?: ClaudepDesktopProfile;
}

export class ClaudepShadowHome {
  private readonly paths: ClaudepPaths;
  private readonly keychain: ClaudepKeychain;
  private readonly claudeBinary: string | undefined;
  private readonly desktopProfile: ClaudepDesktopProfile;

  constructor(
    paths: ClaudepPaths,
    keychain: ClaudepKeychain,
    options: ClaudepShadowHomeOptions = {}
  ) {
    this.paths = paths;
    this.keychain = keychain;
    this.claudeBinary = options.claudeBinary;
    this.desktopProfile = options.desktopProfile ?? new ClaudepDesktopProfile(paths);
  }

  public buildClaudeFarm(targetClaudeDir: string): void {
    mkdirSync(this.paths.realClaudeDir, { recursive: true, mode: 0o700 });
    for (const subdir of this.paths.sharedClaudeDirectories) {
      mkdirSync(join(this.paths.realClaudeDir, subdir), { recursive: true, mode: 0o700 });
    }
    const historyFile = join(this.paths.realClaudeDir, 'history.jsonl');
    if (lstatSync(historyFile, { throwIfNoEntry: false }) === undefined) {
      writeFileSync(historyFile, '', { encoding: 'utf8', mode: 0o600 });
      chmodSync(historyFile, 0o600);
    }

    if (lstatSync(targetClaudeDir, { throwIfNoEntry: false })?.isSymbolicLink()) {
      rmSync(targetClaudeDir, { force: true });
    }
    mkdirSync(targetClaudeDir, { recursive: true, mode: 0o700 });
    const excluded = new Set(this.paths.excludedClaudeEntries);
    pruneExcludedSymlinks(targetClaudeDir, (entry) => excluded.has(entry));
    mirrorSymlinkDirectory(this.paths.realClaudeDir, targetClaudeDir, (entry) =>
      excluded.has(entry)
    );
    pruneBrokenSymlinks(targetClaudeDir);
  }

  public buildFarm(home: string): void {
    const libraryDir = join(home, 'Library');
    const preferencesDir = join(libraryDir, 'Preferences');
    const appSupportDir = join(libraryDir, 'Application Support');
    const keychainsDir = join(libraryDir, 'Keychains');
    const claudeDir = join(home, '.claude');

    mkdirSync(home, { recursive: true, mode: 0o700 });
    const excludedHome = new Set(this.paths.excludedHomeEntries);
    const isExcludedHome = (entry: string): boolean =>
      excludedHome.has(entry) || entry.startsWith('.claude.json');
    pruneExcludedSymlinks(home, isExcludedHome);

    // Prune excluded Library symlinks before ensuring child directories so stale
    // symlinks (such as pre-existing `Library/Application Support`) are replaced
    // with isolated real directories rather than left unlinked or shadowed.
    mkdirSync(libraryDir, { recursive: true, mode: 0o700 });
    const excludedLibrary = new Set(this.paths.excludedLibraryEntries);
    pruneExcludedSymlinks(libraryDir, (entry) => excludedLibrary.has(entry));

    mkdirSync(preferencesDir, { recursive: true, mode: 0o700 });
    mkdirSync(appSupportDir, { recursive: true, mode: 0o700 });
    mkdirSync(keychainsDir, { recursive: true, mode: 0o700 });
    mkdirSync(claudeDir, { recursive: true, mode: 0o700 });

    const excludedPrefs = new Set(this.paths.excludedPreferenceEntries);
    pruneExcludedSymlinks(preferencesDir, (entry) => excludedPrefs.has(entry));
    const excludedAppSupport = new Set(this.paths.excludedApplicationSupportEntries);
    pruneExcludedSymlinks(appSupportDir, (entry) => excludedAppSupport.has(entry));

    mirrorSymlinkDirectory(this.paths.realHome, home, isExcludedHome);
    mirrorSymlinkDirectory(join(this.paths.realHome, 'Library'), libraryDir, (entry) =>
      excludedLibrary.has(entry)
    );
    mirrorSymlinkDirectory(
      join(this.paths.realHome, 'Library', 'Preferences'),
      preferencesDir,
      (e) => excludedPrefs.has(e)
    );
    mirrorSymlinkDirectory(
      join(this.paths.realHome, 'Library', 'Application Support'),
      appSupportDir,
      (entry) => excludedAppSupport.has(entry)
    );

    this.buildClaudeFarm(claudeDir);

    pruneBrokenSymlinks(home);
    pruneBrokenSymlinks(libraryDir);
    pruneBrokenSymlinks(preferencesDir);
    pruneBrokenSymlinks(appSupportDir);
  }

  public ensure(email: string, layered: boolean): SandboxKeychainReport {
    const home = this.paths.shadowHome(email);
    const keychainPath = this.paths.shadowKeychain(email);

    this.buildFarm(home);
    const desktopDir = this.desktopProfile.ensureAccountDesktopDir(email);
    linkSymlinkEntry(desktopDir, join(home, 'Library', 'Application Support', 'Claude'));
    this.syncClaudeState(email);

    return this.keychain.prepareSandbox(home, keychainPath, this.paths.realKeychain, layered);
  }

  public syncClaudeState(email: string, oauthAccountOverride?: Record<string, unknown>): void {
    const canonicalEmail = this.paths.canonicalizeEmail(email);
    const realState = readJsonObjectForUpdate(this.paths.realClaudeStatePath) ?? {};
    const shadowStatePath = this.paths.shadowClaudeStatePath(canonicalEmail);
    const shadowState: Record<string, unknown> = readJsonObjectForUpdate(shadowStatePath) ?? {};

    for (const key of SHARED_CLAUDE_STATE_KEYS) {
      if (realState[key] !== undefined) {
        shadowState[key] = realState[key];
      }
    }

    shadowState.hasCompletedOnboarding = true;
    const installInfo = detectClaudeInstallMode({
      claudeBinary: this.claudeBinary,
      realHome: this.paths.realHome,
    });
    reconcileClaudeStateObject(shadowState, installInfo);

    if (oauthAccountOverride !== undefined) {
      shadowState.oauthAccount = { ...oauthAccountOverride, emailAddress: canonicalEmail };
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

    writeOwnerJsonAtomic(shadowStatePath, shadowState);
  }

  public syncGlobalClaudeState(email: string): void {
    const canonicalEmail = this.paths.canonicalizeEmail(email);
    const shadowState = readJsonObject(this.paths.shadowClaudeStatePath(canonicalEmail));
    const oauthAccount = asRecord(shadowState?.oauthAccount) ?? { emailAddress: canonicalEmail };
    const realState = readJsonObjectForUpdate(this.paths.realClaudeStatePath) ?? {};
    realState.oauthAccount = oauthAccount;
    realState.hasCompletedOnboarding = true;
    const installInfo = detectClaudeInstallMode({
      claudeBinary: this.claudeBinary,
      realHome: this.paths.realHome,
    });
    reconcileClaudeStateObject(realState, installInfo);
    writeOwnerJsonAtomic(this.paths.realClaudeStatePath, realState);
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
    if (!isOwnDirectory(home)) {
      return [];
    }
    const libraryDir = join(home, 'Library');
    const hasOwnLibrary = isOwnDirectory(libraryDir);
    return [
      ...collectExcludedSymlinks(home, '', new Set(this.paths.excludedHomeEntries), '.claude.json'),
      ...(hasOwnLibrary
        ? [
            ...collectExcludedSymlinks(
              libraryDir,
              'Library',
              new Set(this.paths.excludedLibraryEntries)
            ),
            ...collectExcludedSymlinks(
              join(libraryDir, 'Preferences'),
              'Library/Preferences',
              new Set(this.paths.excludedPreferenceEntries)
            ),
          ]
        : []),
      ...collectExcludedSymlinks(
        this.paths.shadowClaudeDir(email),
        '.claude',
        new Set(this.paths.excludedClaudeEntries)
      ),
    ].sort();
  }

  public strayEntries(email: string): string[] {
    const home = this.paths.shadowHome(email);
    if (!isOwnDirectory(home)) {
      return [];
    }
    const libraryDir = join(home, 'Library');
    const hasOwnLibrary = isOwnDirectory(libraryDir);
    return [
      ...collectStrayEntries(
        home,
        '',
        new Set(['Library', '.claude', '.claude.json']),
        '.claude.json'
      ),
      ...(hasOwnLibrary
        ? [
            ...collectStrayEntries(
              libraryDir,
              'Library',
              new Set(this.paths.excludedLibraryEntries)
            ),
            ...collectStrayEntries(
              join(libraryDir, 'Preferences'),
              'Library/Preferences',
              new Set(this.paths.excludedPreferenceEntries)
            ),
            ...collectStrayEntries(
              join(libraryDir, 'Application Support'),
              'Library/Application Support',
              new Set(this.paths.excludedApplicationSupportEntries)
            ),
          ]
        : []),
      ...collectStrayEntries(
        this.paths.shadowClaudeDir(email),
        '.claude',
        new Set(this.paths.excludedClaudeEntries)
      ),
    ];
  }

  public remove(email: string): void {
    const accountDirectory = this.paths.accountDir(email);
    if (existsSync(accountDirectory)) {
      rmSync(accountDirectory, { recursive: true, force: true });
    }
  }
}
