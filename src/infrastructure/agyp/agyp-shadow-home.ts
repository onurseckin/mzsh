import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { AgypPaths } from '../../domain/agyp/agyp-paths';
import type { AgypKeychain } from './agyp-keychain';

export interface ShadowHomeReport {
  shadowHome: string;
  topLevelLinks: number;
  libraryLinks: number;
  preferenceLinks: number;
  keychainCreated: boolean;
  searchListApplied: boolean;
  defaultKeychainApplied: boolean;
  keychainRebuilt: boolean;
}

export class AgypShadowHome {
  private readonly paths: AgypPaths;
  private readonly keychain: AgypKeychain;

  constructor(paths: AgypPaths, keychain: AgypKeychain) {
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

  private static pruneExcludedSymlinks(
    targetDirectory: string,
    excluded: readonly string[]
  ): number {
    if (!existsSync(targetDirectory)) {
      return 0;
    }
    let entries: string[];
    try {
      entries = readdirSync(targetDirectory);
    } catch {
      return 0;
    }
    const excludedSet = new Set(excluded);
    let pruned = 0;
    for (const entry of entries) {
      if (!excludedSet.has(entry)) {
        continue;
      }
      const entryPath = join(targetDirectory, entry);
      if (lstatSync(entryPath, { throwIfNoEntry: false })?.isSymbolicLink()) {
        rmSync(entryPath, { force: true });
        pruned += 1;
      }
    }
    return pruned;
  }

  private static mirrorDirectory(
    sourceDirectory: string,
    targetDirectory: string,
    excluded: readonly string[]
  ): number {
    if (!existsSync(sourceDirectory)) {
      return 0;
    }
    let created = 0;
    let entries: string[];
    try {
      entries = readdirSync(sourceDirectory);
    } catch {
      return 0;
    }
    for (const entry of entries) {
      if (excluded.includes(entry)) {
        continue;
      }
      const linked = AgypShadowHome.linkEntry(
        join(sourceDirectory, entry),
        join(targetDirectory, entry)
      );
      if (linked) {
        created += 1;
      }
    }
    return created;
  }

  public static prepareSandbox(
    keychain: AgypKeychain,
    home: string,
    keychainPath: string,
    searchList: readonly string[]
  ): {
    keychainCreated: boolean;
    searchListApplied: boolean;
    defaultKeychainApplied: boolean;
    keychainRebuilt: boolean;
  } {
    mkdirSync(join(home, 'Library', 'Preferences'), { recursive: true, mode: 0o700 });
    mkdirSync(dirname(keychainPath), { recursive: true, mode: 0o700 });

    const keychainCreated = keychain.createKeychain(keychainPath, home);

    let keychainRebuilt = false;
    if (!keychain.unlockKeychain(keychainPath)) {
      rmSync(keychainPath, { force: true });
      keychain.createKeychain(keychainPath, home);
      keychain.unlockKeychain(keychainPath);
      keychainRebuilt = true;
    }
    keychain.disableAutoLock(keychainPath);

    try {
      chmodSync(keychainPath, 0o600);
    } catch {
      void 0;
    }

    const searchListApplied = keychain.setSearchList(home, searchList);
    const defaultKeychainApplied = keychain.setDefaultKeychain(home, keychainPath);
    return { keychainCreated, searchListApplied, defaultKeychainApplied, keychainRebuilt };
  }

  public buildFarm(home: string): {
    topLevelLinks: number;
    libraryLinks: number;
    preferenceLinks: number;
  } {
    const libraryDirectory = join(home, 'Library');
    const preferencesDirectory = join(libraryDirectory, 'Preferences');
    mkdirSync(home, { recursive: true, mode: 0o700 });
    AgypShadowHome.pruneExcludedSymlinks(home, this.paths.excludedHomeEntries);
    mkdirSync(preferencesDirectory, { recursive: true, mode: 0o700 });
    AgypShadowHome.pruneExcludedSymlinks(libraryDirectory, this.paths.excludedLibraryEntries);
    AgypShadowHome.pruneExcludedSymlinks(
      preferencesDirectory,
      this.paths.excludedPreferenceEntries
    );

    const topLevelLinks = AgypShadowHome.mirrorDirectory(
      this.paths.realHome,
      home,
      this.paths.excludedHomeEntries
    );
    const libraryLinks = AgypShadowHome.mirrorDirectory(
      join(this.paths.realHome, 'Library'),
      libraryDirectory,
      this.paths.excludedLibraryEntries
    );
    const preferenceLinks = AgypShadowHome.mirrorDirectory(
      join(this.paths.realHome, 'Library', 'Preferences'),
      preferencesDirectory,
      this.paths.excludedPreferenceEntries
    );

    return { topLevelLinks, libraryLinks, preferenceLinks };
  }

  public ensure(email: string, layered: boolean): ShadowHomeReport {
    const shadowHome = this.paths.shadowHome(email);
    const farm = this.buildFarm(shadowHome);
    mkdirSync(this.paths.shadowKeychainDir(email), { recursive: true, mode: 0o700 });

    const keychainPath = this.paths.shadowKeychain(email);
    const searchList = layered ? [keychainPath, this.paths.realKeychain] : [keychainPath];
    const wiring = AgypShadowHome.prepareSandbox(
      this.keychain,
      shadowHome,
      keychainPath,
      searchList
    );

    return { shadowHome, ...farm, ...wiring };
  }

  public exists(email: string): boolean {
    return existsSync(this.paths.shadowKeychain(email));
  }

  public remove(email: string): void {
    const accountDirectory = this.paths.accountDir(email);
    if (existsSync(accountDirectory)) {
      rmSync(accountDirectory, { recursive: true, force: true });
    }
  }

  public staleExcludedSymlinks(email: string): string[] {
    const shadowHome = this.paths.shadowHome(email);
    if (!existsSync(shadowHome)) {
      return [];
    }
    const excluded = new Set(this.paths.excludedHomeEntries);
    const stale: string[] = [];
    for (const entry of readdirSync(shadowHome)) {
      if (!excluded.has(entry)) {
        continue;
      }
      const stats = lstatSync(join(shadowHome, entry), { throwIfNoEntry: false });
      if (stats?.isSymbolicLink()) {
        stale.push(entry);
      }
    }
    return stale.sort();
  }

  public strayEntries(email: string): string[] {
    const shadowHome = this.paths.shadowHome(email);
    if (!existsSync(shadowHome)) {
      return [];
    }
    const stray: string[] = [];
    for (const entry of readdirSync(shadowHome)) {
      if (entry === 'Library') {
        continue;
      }
      const entryPath = join(shadowHome, entry);
      const stats = lstatSync(entryPath, { throwIfNoEntry: false });
      if (stats && !stats.isSymbolicLink()) {
        stray.push(entry);
      }
    }
    return stray;
  }
}
