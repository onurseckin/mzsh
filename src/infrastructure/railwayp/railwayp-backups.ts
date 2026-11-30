import { existsSync, lstatSync, rmSync } from 'node:fs';
import {
  ensureOwnerDir,
  writeOwnerJsonAtomic,
} from '../../domain/profile-switcher/owner-json-store';
import type { RailwaypPaths } from '../../domain/railwayp/railwayp-paths';
import type { RailwaypConfigStore } from './railwayp-config-store';

export interface InitialGlobalBackupResult {
  readonly backedUp: boolean;
  readonly backupPath: string;
}

export class RailwaypBackups {
  private readonly paths: RailwaypPaths;
  private readonly configStore: RailwaypConfigStore;

  constructor(paths: RailwaypPaths, configStore: RailwaypConfigStore) {
    this.paths = paths;
    this.configStore = configStore;
  }

  public backupInitialGlobalRailway(): InitialGlobalBackupResult {
    const backupPath = this.paths.initialGlobalBackupDir;
    if (existsSync(backupPath)) {
      return { backedUp: false, backupPath };
    }
    const stats = lstatSync(this.paths.globalRailwayDir, { throwIfNoEntry: false });
    if (stats === undefined || stats.isSymbolicLink() || !stats.isDirectory()) {
      return { backedUp: false, backupPath };
    }
    ensureOwnerDir(this.paths.backupsDir);
    this.configStore.copyRailwayDirectory(this.paths.globalRailwayDir, backupPath);
    return { backedUp: true, backupPath };
  }

  public backupAccountConfig(slug: string): boolean {
    const sourcePath = this.paths.accountConfigFile(slug);
    const raw = this.configStore.readRawConfig(sourcePath);
    if (raw === null) {
      return false;
    }
    const parsed = this.configStore.parseConfig(raw);
    if (!this.configStore.inspectAuth(parsed).authenticated) {
      return false;
    }
    ensureOwnerDir(this.paths.backupsDir);
    writeOwnerJsonAtomic(this.paths.accountBackupConfigFile(slug), raw);
    return true;
  }

  public hasValidBackup(slug: string): boolean {
    return this.configStore.isAuthenticatedConfig(this.paths.accountBackupConfigFile(slug));
  }

  public restoreAccountConfig(slug: string): boolean {
    const backupFile = this.paths.accountBackupConfigFile(slug);
    const raw = this.configStore.readRawConfig(backupFile);
    if (raw === null) {
      return false;
    }
    const parsed = this.configStore.parseConfig(raw);
    if (!this.configStore.inspectAuth(parsed).authenticated) {
      return false;
    }
    this.configStore.ensureShadowHome(slug);
    this.configStore.writeConfigAtomic(this.paths.accountConfigFile(slug), raw);
    return true;
  }

  public removeAccountBackup(slug: string): void {
    const backupFile = this.paths.accountBackupConfigFile(slug);
    if (existsSync(backupFile)) {
      rmSync(backupFile, { force: true });
    }
  }
}
