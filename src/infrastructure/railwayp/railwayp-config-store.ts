import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  ensureOwnerDir,
  writeOwnerJsonAtomic,
} from '../../domain/profile-switcher/owner-json-store';
import {
  findLinkedProjectInConfig,
  inspectRailwayAuth,
  parseRailwayConfig,
} from '../../domain/railwayp/railwayp-config';
import type { RailwaypPaths } from '../../domain/railwayp/railwayp-paths';
import type {
  RailwayConfigFile,
  RailwayLinkedProject,
  RailwaypAuthStatus,
} from '../../domain/railwayp/railwayp-types';

export type GlobalRailwayDirKind = 'missing' | 'symlink' | 'directory' | 'file';

export interface GlobalRailwayDirState {
  readonly kind: GlobalRailwayDirKind;
  readonly target: string | null;
  readonly resolvedTarget: string | null;
  readonly targetExists: boolean;
  readonly configSymlinked: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeRealpath(targetPath: string): string | null {
  try {
    return realpathSync(targetPath);
  } catch {
    return null;
  }
}

function safeReaddir(directory: string): string[] {
  try {
    return existsSync(directory) ? readdirSync(directory) : [];
  } catch {
    return [];
  }
}

function linkEntry(target: string, linkPath: string): void {
  try {
    const existing = lstatSync(linkPath, { throwIfNoEntry: false });
    if (existing?.isSymbolicLink()) {
      if (readlinkSync(linkPath) === target) {
        return;
      }
      rmSync(linkPath, { force: true });
    } else if (existing !== undefined) {
      return;
    }
    symlinkSync(target, linkPath);
  } catch {
    void 0;
  }
}

export class RailwaypConfigStore {
  private readonly paths: RailwaypPaths;

  constructor(paths: RailwaypPaths) {
    this.paths = paths;
  }

  public buildShadowHomeAt(targetHome: string): string {
    ensureOwnerDir(targetHome);
    const targetRailwayDir = join(targetHome, '.railway');
    if (lstatSync(targetRailwayDir, { throwIfNoEntry: false })?.isSymbolicLink()) {
      rmSync(targetRailwayDir, { force: true });
    }
    ensureOwnerDir(targetRailwayDir);

    const excluded = new Set(this.paths.excludedHomeEntries);
    for (const entry of safeReaddir(this.paths.realHome)) {
      if (!excluded.has(entry)) {
        linkEntry(join(this.paths.realHome, entry), join(targetHome, entry));
      }
    }
    for (const entry of safeReaddir(targetHome)) {
      if (entry === '.railway') {
        continue;
      }
      const fullPath = join(targetHome, entry);
      if (
        lstatSync(fullPath, { throwIfNoEntry: false })?.isSymbolicLink() &&
        (excluded.has(entry) || !existsSync(fullPath))
      ) {
        rmSync(fullPath, { force: true });
      }
    }
    return targetHome;
  }

  public ensureShadowHome(slug: string): string {
    ensureOwnerDir(this.paths.accountDir(slug));
    return this.buildShadowHomeAt(this.paths.shadowHomeDir(slug));
  }

  public isShadowHomeReady(slug: string): boolean {
    const home = lstatSync(this.paths.shadowHomeDir(slug), { throwIfNoEntry: false });
    const railway = lstatSync(this.paths.accountRailwayDir(slug), { throwIfNoEntry: false });
    return Boolean(
      home?.isDirectory() &&
      !home.isSymbolicLink() &&
      railway?.isDirectory() &&
      !railway.isSymbolicLink()
    );
  }

  public hasMissingLibrarySymlink(slug: string): boolean {
    const realLibrary = join(this.paths.realHome, 'Library');
    if (!existsSync(realLibrary)) {
      return false;
    }
    const shadowLibrary = join(this.paths.shadowHomeDir(slug), 'Library');
    const stats = lstatSync(shadowLibrary, { throwIfNoEntry: false });
    if (stats === undefined) {
      return true;
    }
    return stats.isSymbolicLink() && readlinkSync(shadowLibrary) !== realLibrary;
  }

  public staleExcludedSymlinks(slug: string): string[] {
    const shadowHome = this.paths.shadowHomeDir(slug);
    const excluded = new Set(this.paths.excludedHomeEntries);
    const stale: string[] = [];
    for (const entry of safeReaddir(shadowHome)) {
      if (!excluded.has(entry)) {
        continue;
      }
      const fullPath = join(shadowHome, entry);
      if (lstatSync(fullPath, { throwIfNoEntry: false })?.isSymbolicLink()) {
        stale.push(entry);
      }
    }
    return stale.sort();
  }

  public removeAccountStorage(slug: string): void {
    rmSync(this.paths.accountDir(slug), { recursive: true, force: true });
  }

  public isConfigSymlinked(configPath: string): boolean {
    return Boolean(lstatSync(configPath, { throwIfNoEntry: false })?.isSymbolicLink());
  }

  public readRawConfig(configPath: string): Record<string, unknown> | null {
    if (!existsSync(configPath)) {
      return null;
    }
    try {
      const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as unknown;
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  public parseConfig(raw: unknown): RailwayConfigFile | null {
    return parseRailwayConfig(raw);
  }

  public readConfig(configPath: string): RailwayConfigFile | null {
    const raw = this.readRawConfig(configPath);
    return raw === null ? null : parseRailwayConfig(raw);
  }

  public readAccountConfig(slug: string): RailwayConfigFile | null {
    return this.readConfig(this.paths.accountConfigFile(slug));
  }

  public writeConfigAtomic(configPath: string, payload: Record<string, unknown>): void {
    if (this.isConfigSymlinked(configPath)) {
      rmSync(configPath, { force: true });
    }
    writeOwnerJsonAtomic(configPath, payload);
  }

  public inspectAuth(
    config: RailwayConfigFile | null,
    nowMs: number = Date.now()
  ): RailwaypAuthStatus {
    return inspectRailwayAuth(config, nowMs);
  }

  public inspectAccountAuth(slug: string, nowMs: number = Date.now()): RailwaypAuthStatus {
    return inspectRailwayAuth(this.readAccountConfig(slug), nowMs);
  }

  public isAuthenticatedConfig(configPath: string): boolean {
    return inspectRailwayAuth(this.readConfig(configPath)).authenticated;
  }

  public mergeProjectsIntoConfig(
    targetConfigPath: string,
    existingProjects: Readonly<Record<string, RailwayLinkedProject>>
  ): void {
    const entries = Object.entries(existingProjects);
    const raw = entries.length > 0 ? this.readRawConfig(targetConfigPath) : null;
    if (raw === null) {
      return;
    }
    const merged: Record<string, unknown> = isRecord(raw.projects) ? { ...raw.projects } : {};
    for (const [projectPath, project] of entries) {
      if (!(projectPath in merged)) {
        merged[projectPath] = project;
      }
    }
    this.writeConfigAtomic(targetConfigPath, { ...raw, projects: merged });
  }

  public findLinkedProject(
    config: RailwayConfigFile | null,
    cwd: string
  ): RailwayLinkedProject | null {
    return findLinkedProjectInConfig(config, cwd, safeRealpath(resolve(cwd)));
  }

  public findAccountLinkedProject(slug: string, cwd: string): RailwayLinkedProject | null {
    return this.findLinkedProject(this.readAccountConfig(slug), cwd);
  }

  public inspectGlobalRailwayDir(): GlobalRailwayDirState {
    const dirPath = this.paths.globalRailwayDir;
    const stats = lstatSync(dirPath, { throwIfNoEntry: false });
    if (stats === undefined) {
      return {
        kind: 'missing',
        target: null,
        resolvedTarget: null,
        targetExists: false,
        configSymlinked: false,
      };
    }
    const configSymlinked = this.isConfigSymlinked(this.paths.globalConfigFile);
    if (stats.isSymbolicLink()) {
      const target = readlinkSync(dirPath);
      const resolvedTarget = resolve(dirname(dirPath), target);
      return {
        kind: 'symlink',
        target,
        resolvedTarget,
        targetExists: existsSync(resolvedTarget),
        configSymlinked,
      };
    }
    return {
      kind: stats.isDirectory() ? 'directory' : 'file',
      target: null,
      resolvedTarget: null,
      targetExists: true,
      configSymlinked,
    };
  }

  public pointsToAccount(slug: string): boolean {
    const state = this.inspectGlobalRailwayDir();
    if (state.kind !== 'symlink' || state.resolvedTarget === null || !state.targetExists) {
      return false;
    }
    const expected = resolve(this.paths.accountRailwayDir(slug));
    if (state.resolvedTarget === expected) {
      return true;
    }
    const realActual = safeRealpath(state.resolvedTarget);
    const realExpected = safeRealpath(expected);
    return realActual !== null && realExpected !== null && realActual === realExpected;
  }

  public copyRailwayDirectory(sourceDir: string, targetDir: string): void {
    const realSource = safeRealpath(sourceDir);
    const realTarget = safeRealpath(targetDir);
    if (!existsSync(sourceDir) || (realSource !== null && realSource === realTarget)) {
      return;
    }
    ensureOwnerDir(targetDir);
    for (const entry of safeReaddir(sourceDir)) {
      if (entry.endsWith('.lock')) {
        continue;
      }
      const sourcePath = join(sourceDir, entry);
      const targetPath = join(targetDir, entry);
      const stats = lstatSync(sourcePath, { throwIfNoEntry: false });
      if (stats === undefined || stats.isSymbolicLink()) {
        continue;
      }
      if (stats.isDirectory()) {
        this.copyRailwayDirectory(sourcePath, targetPath);
      } else if (stats.isFile()) {
        if (lstatSync(targetPath, { throwIfNoEntry: false })?.isSymbolicLink()) {
          rmSync(targetPath, { force: true });
        }
        const raw = entry === 'config.json' ? this.readRawConfig(sourcePath) : null;
        if (raw !== null) {
          this.writeConfigAtomic(targetPath, raw);
        } else {
          copyFileSync(sourcePath, targetPath);
          chmodSync(targetPath, 0o600);
        }
      }
    }
  }

  public activateGlobalAccount(
    slug: string,
    options?: { readonly backupDir?: string; readonly alreadyBackedUp?: boolean }
  ): void {
    this.ensureShadowHome(slug);
    const globalDir = this.paths.globalRailwayDir;
    const stats = lstatSync(globalDir, { throwIfNoEntry: false });
    if (stats?.isSymbolicLink()) {
      if (this.pointsToAccount(slug)) {
        return;
      }
      rmSync(globalDir, { force: true });
    } else if (stats !== undefined) {
      const backupDir = options?.backupDir;
      if (backupDir === undefined || backupDir.trim().length === 0) {
        throw new Error('Refusing to replace non-symlink ~/.railway without backup.');
      }
      const skipCopy = options?.alreadyBackedUp === true && existsSync(backupDir);
      if (!skipCopy) {
        const destination = existsSync(backupDir) ? `${backupDir}-${Date.now()}` : backupDir;
        if (stats.isDirectory()) {
          this.copyRailwayDirectory(globalDir, destination);
        } else {
          ensureOwnerDir(dirname(destination));
          copyFileSync(globalDir, destination);
          chmodSync(destination, 0o600);
        }
      }
      rmSync(globalDir, { recursive: true, force: true });
    }
    symlinkSync(this.paths.accountRailwayDir(slug), globalDir);
  }

  public detachGlobalRailwayDir(): boolean {
    if (!lstatSync(this.paths.globalRailwayDir, { throwIfNoEntry: false })?.isSymbolicLink()) {
      return false;
    }
    rmSync(this.paths.globalRailwayDir, { force: true });
    return true;
  }
}
