import { join } from 'node:path';
import { buildExcludedHomeEntries, resolveRealHome } from '../profile-switcher/real-home';

export { resolveRealHome };

export function toRailwaypSlug(identifier: string): string {
  const normalized = identifier
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized.length > 0 ? normalized : 'account';
}

export class RailwaypPaths {
  public readonly realHome: string;
  public readonly vaultDir: string;

  constructor(realHome?: string, vaultDir?: string) {
    this.realHome = resolveRealHome(realHome);
    this.vaultDir = vaultDir ?? join(this.realHome, '.railwayp');
  }

  public get vaultFile(): string {
    return join(this.vaultDir, 'vault.json');
  }

  public get activeWorkspaceIdFile(): string {
    return join(this.vaultDir, 'active-workspace-id');
  }

  public get accountsDir(): string {
    return join(this.vaultDir, 'accounts');
  }

  public get backupsDir(): string {
    return join(this.vaultDir, 'backups');
  }

  public get initialGlobalBackupDir(): string {
    return join(this.backupsDir, 'initial-global-railway');
  }

  public get stagingDir(): string {
    return join(this.vaultDir, 'staging');
  }

  public get globalRailwayDir(): string {
    return join(this.realHome, '.railway');
  }

  public get globalConfigFile(): string {
    return join(this.globalRailwayDir, 'config.json');
  }

  public get excludedHomeEntries(): readonly string[] {
    return buildExcludedHomeEntries(['.railway'], { excludeLibrary: false });
  }

  public accountDir(slug: string): string {
    return join(this.accountsDir, toRailwaypSlug(slug));
  }

  public shadowHomeDir(slug: string): string {
    return join(this.accountDir(slug), 'home');
  }

  public accountRailwayDir(slug: string): string {
    return join(this.shadowHomeDir(slug), '.railway');
  }

  public accountConfigFile(slug: string): string {
    return join(this.accountRailwayDir(slug), 'config.json');
  }

  public accountBackupConfigFile(slug: string): string {
    return join(this.backupsDir, `${toRailwaypSlug(slug)}.config.json`);
  }
}
