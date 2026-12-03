import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { ClaudepPaths } from '../../../domain/claudep/claudep-paths';
import { ensureOwnerDir } from '../../../domain/profile-switcher/owner-json-store';

export type DesktopProfileStatus =
  | 'linked'
  | 'unlinked-real-dir'
  | 'missing'
  | 'dangling'
  | 'mismatched';

export interface DesktopProfileHealth {
  readonly status: DesktopProfileStatus;
  readonly realDir: string;
  readonly target: string | null;
  readonly expectedTarget: string | null;
  readonly appRunning: boolean;
}

export interface DesktopSwitchOutcome {
  readonly switched: boolean;
  readonly skippedBecauseRunning: boolean;
  readonly target: string;
  readonly adoptedInitialDir: boolean;
  readonly message: string;
}

export interface ClaudepDesktopProfileOptions {
  readonly isAppRunning?: () => boolean;
}

function defaultIsClaudeDesktopRunning(): boolean {
  try {
    const result = spawnSync('pgrep', ['-x', 'Claude'], { encoding: 'utf8', timeout: 2000 });
    return result.status === 0;
  } catch {
    return false;
  }
}

function atomicSymlink(target: string, linkPath: string): void {
  ensureOwnerDir(dirname(linkPath));
  const tempLink = `${linkPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    symlinkSync(target, tempLink);
    renameSync(tempLink, linkPath);
  } catch (error: unknown) {
    try {
      rmSync(tempLink, { force: true });
    } catch {
      void 0;
    }
    throw error;
  }
}

function isRegularFileTarget(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isUninitializedDesktopDir(dir: string): boolean {
  const entries = readdirSync(dir);
  if (entries.length === 0) {
    return true;
  }
  if (entries.length === 1 && entries[0] === 'claude_desktop_config.json') {
    const configStats = lstatSync(join(dir, 'claude_desktop_config.json'), {
      throwIfNoEntry: false,
    });
    return configStats?.isSymbolicLink() === true;
  }
  return false;
}

/**
 * Manages per-account isolation and global symlink switching for Claude Desktop
 * (`~/Library/Application Support/Claude`) while sharing non-auth MCP configuration.
 */
export class ClaudepDesktopProfile {
  private readonly paths: ClaudepPaths;
  private readonly isAppRunningFn: () => boolean;

  constructor(paths: ClaudepPaths, options: ClaudepDesktopProfileOptions = {}) {
    this.paths = paths;
    this.isAppRunningFn = options.isAppRunning ?? defaultIsClaudeDesktopRunning;
  }

  public isAppRunning(): boolean {
    return this.isAppRunningFn();
  }

  private adoptSharedDesktopConfig(sourcePath: string, sharedPath: string): void {
    ensureOwnerDir(dirname(sharedPath));
    copyFileSync(sourcePath, sharedPath);
    chmodSync(sharedPath, 0o600);
  }

  private linkSharedDesktopConfig(profileDir: string): void {
    const configFile = join(profileDir, 'claude_desktop_config.json');
    const sharedPath = this.paths.sharedDesktopConfigPath;
    const stats = lstatSync(configFile, { throwIfNoEntry: false });

    if (stats?.isSymbolicLink()) {
      if (readlinkSync(configFile) === sharedPath) {
        return;
      }
      if (!existsSync(sharedPath) && isRegularFileTarget(configFile)) {
        this.adoptSharedDesktopConfig(configFile, sharedPath);
      }
      rmSync(configFile, { force: true });
    } else if (stats?.isFile()) {
      if (!existsSync(sharedPath)) {
        this.adoptSharedDesktopConfig(configFile, sharedPath);
      } else if (!readFileSync(configFile).equals(readFileSync(sharedPath))) {
        const backupPath = join(
          this.paths.vaultRoot,
          `backup-claude-desktop-config-${Date.now()}.json`
        );
        this.adoptSharedDesktopConfig(configFile, backupPath);
      }
      rmSync(configFile, { force: true });
    } else if (stats) {
      return;
    }

    if (existsSync(sharedPath)) {
      symlinkSync(sharedPath, configFile);
    }
  }

  /** Ensures the isolated desktop directory exists for an account. */
  public ensureAccountDesktopDir(email: string): string {
    const profileDir = this.paths.desktopProfileDir(email);
    ensureOwnerDir(profileDir);
    this.linkSharedDesktopConfig(profileDir);
    return profileDir;
  }

  /** Inspects `~/Library/Application Support/Claude` health relative to the global account. */
  public inspect(globalEmail: string | null): DesktopProfileHealth {
    const realDir = this.paths.realClaudeDesktopDir;
    const expectedTarget =
      globalEmail === null ? null : resolve(this.paths.desktopProfileDir(globalEmail));
    const appRunning = this.isAppRunning();
    const stats = lstatSync(realDir, { throwIfNoEntry: false });

    if (!stats) {
      return {
        status: 'missing',
        realDir,
        target: null,
        expectedTarget,
        appRunning,
      };
    }
    if (!stats.isSymbolicLink()) {
      return {
        status: 'unlinked-real-dir',
        realDir,
        target: null,
        expectedTarget,
        appRunning,
      };
    }

    const rawTarget = readlinkSync(realDir);
    const resolvedTarget = resolve(dirname(realDir), rawTarget);
    if (!existsSync(realDir)) {
      return {
        status: 'dangling',
        realDir,
        target: resolvedTarget,
        expectedTarget,
        appRunning,
      };
    }
    if (expectedTarget !== null && resolvedTarget !== expectedTarget) {
      return {
        status: 'mismatched',
        realDir,
        target: resolvedTarget,
        expectedTarget,
        appRunning,
      };
    }
    return {
      status: 'linked',
      realDir,
      target: resolvedTarget,
      expectedTarget,
      appRunning,
    };
  }

  /**
   * Switches the machine-wide Claude Desktop symlink to `targetEmail`, safely
   * adopting any pre-existing real Application Support directory on first switch.
   */
  public switchGlobalDesktop(
    targetEmail: string,
    previousGlobalEmail: string | null
  ): DesktopSwitchOutcome {
    const targetDir = this.paths.desktopProfileDir(targetEmail);
    if (this.isAppRunning()) {
      return {
        switched: false,
        skippedBecauseRunning: true,
        target: targetDir,
        adoptedInitialDir: false,
        message:
          'Claude Desktop is running; quit Claude Desktop and re-run `claudep global` or `claudep sync` to switch Claude Desktop safely.',
      };
    }

    const realDir = this.paths.realClaudeDesktopDir;
    const existing = lstatSync(realDir, { throwIfNoEntry: false });
    let adoptedInitialDir = false;

    if (existing && !existing.isSymbolicLink()) {
      const owner = previousGlobalEmail ?? targetEmail;
      const ownerDir = this.paths.desktopProfileDir(owner);
      ensureOwnerDir(dirname(ownerDir));
      const ownerStats = lstatSync(ownerDir, { throwIfNoEntry: false });
      if (ownerStats?.isDirectory() && isUninitializedDesktopDir(ownerDir)) {
        rmSync(ownerDir, { recursive: true, force: true });
      }
      if (!existsSync(ownerDir)) {
        renameSync(realDir, ownerDir);
        chmodSync(ownerDir, 0o700);
        this.linkSharedDesktopConfig(ownerDir);
        adoptedInitialDir = true;
      } else {
        const backupDir = join(this.paths.vaultRoot, `backup-desktop-Claude-${Date.now()}`);
        renameSync(realDir, backupDir);
        adoptedInitialDir = true;
      }
    }

    this.ensureAccountDesktopDir(targetEmail);
    atomicSymlink(targetDir, realDir);

    return {
      switched: true,
      skippedBecauseRunning: false,
      target: targetDir,
      adoptedInitialDir,
      message: `Claude Desktop points to ${targetDir}.`,
    };
  }

  /** Repairs dangling, mismatched, or unlinked real desktop directories when safe. */
  public repairGlobalDesktop(globalEmail: string | null): DesktopSwitchOutcome | null {
    if (globalEmail === null) {
      return null;
    }
    const health = this.inspect(globalEmail);
    if (health.status === 'linked' || health.status === 'missing') {
      return null;
    }
    return this.switchGlobalDesktop(globalEmail, globalEmail);
  }

  /** Detaches or relinks the global Claude Desktop symlink when an account is removed. */
  public detachOrRelinkOnRemove(
    removedEmail: string,
    replacementGlobalEmail: string | null
  ): boolean {
    if (this.isAppRunning()) {
      return false;
    }
    const realDir = this.paths.realClaudeDesktopDir;
    const stats = lstatSync(realDir, { throwIfNoEntry: false });
    if (!stats?.isSymbolicLink()) {
      return false;
    }
    const resolvedTarget = resolve(dirname(realDir), readlinkSync(realDir));
    if (resolvedTarget !== resolve(this.paths.desktopProfileDir(removedEmail))) {
      return false;
    }
    if (replacementGlobalEmail !== null) {
      this.ensureAccountDesktopDir(replacementGlobalEmail);
      atomicSymlink(this.paths.desktopProfileDir(replacementGlobalEmail), realDir);
      return true;
    }
    rmSync(realDir, { force: true });
    return true;
  }
}
