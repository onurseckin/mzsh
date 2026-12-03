import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { writeOwnerJsonAtomic } from '../../../domain/profile-switcher/owner-json-store';

export type ClaudeInstallMode = 'homebrew' | 'native' | 'other' | 'missing';

export interface ClaudeInstallDetectionOptions {
  readonly claudeBinary?: string;
  readonly pathEnv?: string;
  readonly realHome?: string;
}

export interface ClaudeInstallInfo {
  readonly installMode: ClaudeInstallMode;
  readonly binaryPath: string | null;
  readonly resolvedBinaryPath: string | null;
  readonly nativeBinaryExists: boolean;
}

export interface ClaudeInstallDriftReport extends ClaudeInstallInfo {
  readonly staleStatePaths: readonly string[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isExecutableFile(candidate: string): boolean {
  try {
    const stats = lstatSync(candidate);
    if (stats.isSymbolicLink()) {
      const target = realpathSync(candidate);
      const targetStats = lstatSync(target);
      return targetStats.isFile() && (targetStats.mode & 0o111) !== 0;
    }
    return stats.isFile() && (stats.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function isProfileShimRunner(candidate: string): boolean {
  try {
    const stats = lstatSync(candidate);
    if (!stats.isSymbolicLink()) {
      return false;
    }
    const target = readlinkSync(candidate);
    return basename(target) === 'profile-shim-runner';
  } catch {
    return false;
  }
}

function resolveClaudeExecutable(options: ClaudeInstallDetectionOptions): string | null {
  const explicit = options.claudeBinary;
  if (explicit !== undefined && explicit !== 'claude') {
    return isExecutableFile(explicit) ? explicit : null;
  }

  const pathEnv = options.pathEnv ?? process.env.PATH ?? '';
  for (const rawEntry of pathEnv.split(delimiter)) {
    const entry = rawEntry.trim();
    if (entry.length === 0) {
      continue;
    }
    const candidate = join(entry, 'claude');
    if (isProfileShimRunner(candidate)) {
      continue;
    }
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }

  for (const fallback of ['/opt/homebrew/bin/claude', '/usr/local/bin/claude']) {
    if (isExecutableFile(fallback)) {
      return fallback;
    }
  }
  return null;
}

/**
 * Inspects the real `claude` executable outside MZSH shims and checks whether
 * `~/.local/bin/claude` exists, distinguishing Homebrew cask installs from
 * legacy native installer paths.
 */
export function detectClaudeInstallMode(
  options: ClaudeInstallDetectionOptions = {}
): ClaudeInstallInfo {
  const realHome = options.realHome ?? process.env.HOME ?? '';
  const nativePath = realHome.length > 0 ? join(realHome, '.local', 'bin', 'claude') : '';
  const nativeBinaryExists = nativePath.length > 0 && isExecutableFile(nativePath);
  const binaryPath = resolveClaudeExecutable(options);
  if (binaryPath === null) {
    return {
      installMode: 'missing',
      binaryPath: null,
      resolvedBinaryPath: null,
      nativeBinaryExists,
    };
  }

  let resolvedBinaryPath: string | null = null;
  try {
    resolvedBinaryPath = realpathSync(binaryPath);
  } catch {
    resolvedBinaryPath = resolve(binaryPath);
  }

  let installMode: ClaudeInstallMode = 'other';
  if (/\/(?:Cellar|Caskroom)\//.test(resolvedBinaryPath)) {
    installMode = 'homebrew';
  } else if (nativePath.length > 0) {
    let resolvedNative = resolve(nativePath);
    try {
      if (existsSync(nativePath)) {
        resolvedNative = realpathSync(nativePath);
      }
    } catch {
      resolvedNative = resolve(nativePath);
    }
    if (
      resolvedBinaryPath === resolvedNative ||
      dirname(resolve(binaryPath)) === dirname(resolve(nativePath))
    ) {
      installMode = 'native';
    }
  }

  return {
    installMode,
    binaryPath,
    resolvedBinaryPath,
    nativeBinaryExists,
  };
}

/** Returns true when a `.claude.json` file carries legacy native-install flags. */
export function hasStaleNativeInstallMetadata(statePath: string): boolean {
  if (!existsSync(statePath)) {
    return false;
  }
  try {
    const parsed = asRecord(JSON.parse(readFileSync(statePath, 'utf8')));
    if (!parsed) {
      return false;
    }
    return parsed.installMethod === 'native' || parsed.autoUpdatesProtectedForNative === true;
  } catch {
    return false;
  }
}

/**
 * Updates stale native-installer keys inside an existing `.claude.json` record
 * when Claude Code is actually managed by Homebrew and no native binary exists.
 */
export function reconcileClaudeStateObject(
  state: Record<string, unknown>,
  info: Pick<ClaudeInstallInfo, 'installMode' | 'nativeBinaryExists'>
): boolean {
  if (info.installMode !== 'homebrew' || info.nativeBinaryExists) {
    return false;
  }
  const hasNativeMethod = state.installMethod === 'native';
  const hasProtectedFlag = state.autoUpdatesProtectedForNative === true;
  if (!hasNativeMethod && !hasProtectedFlag) {
    return false;
  }
  state.installMethod = 'homebrew';
  delete state.autoUpdatesProtectedForNative;
  return true;
}

/** Reconciles one `.claude.json` file on disk atomically when drift is present. */
export function reconcileClaudeInstallStateFile(
  statePath: string,
  info: Pick<ClaudeInstallInfo, 'installMode' | 'nativeBinaryExists'>
): boolean {
  if (info.installMode !== 'homebrew' || info.nativeBinaryExists || !existsSync(statePath)) {
    return false;
  }
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = asRecord(JSON.parse(readFileSync(statePath, 'utf8')));
  } catch {
    parsed = null;
  }
  if (!parsed || !reconcileClaudeStateObject(parsed, info)) {
    return false;
  }
  writeOwnerJsonAtomic(statePath, parsed);
  return true;
}

/** Scans real and shadow `.claude.json` state files for stale native-install metadata. */
export function inspectClaudeInstallDrift(
  statePaths: readonly string[],
  options: ClaudeInstallDetectionOptions = {}
): ClaudeInstallDriftReport {
  const info = detectClaudeInstallMode(options);
  if (info.installMode !== 'homebrew' || info.nativeBinaryExists) {
    return { ...info, staleStatePaths: [] };
  }
  const staleStatePaths = statePaths.filter((path) => hasStaleNativeInstallMetadata(path));
  return { ...info, staleStatePaths };
}

/** Repairs all stale `.claude.json` files found across real and shadow homes. */
export function repairClaudeInstallDrift(
  statePaths: readonly string[],
  options: ClaudeInstallDetectionOptions = {}
): { readonly info: ClaudeInstallInfo; readonly repairedPaths: readonly string[] } {
  const info = detectClaudeInstallMode(options);
  const repairedPaths: string[] = [];
  for (const statePath of statePaths) {
    if (reconcileClaudeInstallStateFile(statePath, info)) {
      repairedPaths.push(statePath);
    }
  }
  return { info, repairedPaths };
}
