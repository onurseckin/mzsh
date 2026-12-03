import { existsSync, lstatSync, readdirSync, readlinkSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

/** Creates or updates a symlink at `linkPath` without disturbing real files. */
export function linkSymlinkEntry(target: string, linkPath: string): boolean {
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

/** Returns true when `dirPath` exists as a real directory (never following a symlink). */
export function isOwnDirectory(dirPath: string): boolean {
  const stats = lstatSync(dirPath, { throwIfNoEntry: false });
  return Boolean(stats && !stats.isSymbolicLink() && stats.isDirectory());
}

function readOwnDirectoryEntries(dirPath: string): string[] {
  if (!isOwnDirectory(dirPath)) {
    return [];
  }
  try {
    return readdirSync(dirPath);
  } catch {
    return [];
  }
}

/** Symlinks non-excluded entries from `sourceDirectory` into `targetDirectory`. */
export function mirrorSymlinkDirectory(
  sourceDirectory: string,
  targetDirectory: string,
  shouldSkip: (entry: string) => boolean
): void {
  if (!existsSync(sourceDirectory) || !isOwnDirectory(targetDirectory)) {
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
    linkSymlinkEntry(join(sourceDirectory, entry), join(targetDirectory, entry));
  }
}

/** Removes pre-existing symlinks matching `isExcluded` without touching real entries. */
export function pruneExcludedSymlinks(
  directory: string,
  isExcluded: (entry: string) => boolean
): void {
  for (const entry of readOwnDirectoryEntries(directory)) {
    if (!isExcluded(entry)) {
      continue;
    }
    const fullPath = join(directory, entry);
    if (lstatSync(fullPath, { throwIfNoEntry: false })?.isSymbolicLink()) {
      rmSync(fullPath, { force: true });
    }
  }
}

/** Removes broken symlinks directly inside `directory`. */
export function pruneBrokenSymlinks(directory: string): void {
  for (const entry of readOwnDirectoryEntries(directory)) {
    const fullPath = join(directory, entry);
    const stats = lstatSync(fullPath, { throwIfNoEntry: false });
    if (stats?.isSymbolicLink() && !existsSync(fullPath)) {
      rmSync(fullPath, { force: true });
    }
  }
}

/** Collects non-symlink entries in `dirPath` that are not part of `allowedNonSymlinks`. */
export function collectStrayEntries(
  dirPath: string,
  prefix: string,
  allowedNonSymlinks: ReadonlySet<string>,
  ignorePrefix?: string
): string[] {
  const stray: string[] = [];
  for (const entry of readOwnDirectoryEntries(dirPath)) {
    if (
      allowedNonSymlinks.has(entry) ||
      (ignorePrefix !== undefined && entry.startsWith(ignorePrefix))
    ) {
      continue;
    }
    const entryPath = join(dirPath, entry);
    const stats = lstatSync(entryPath, { throwIfNoEntry: false });
    if (stats && !stats.isSymbolicLink()) {
      stray.push(prefix.length > 0 ? `${prefix}/${entry}` : entry);
    }
  }
  return stray;
}

/** Collects symlink entries in `dirPath` that belong to an excluded set or prefix. */
export function collectExcludedSymlinks(
  dirPath: string,
  prefix: string,
  excluded: ReadonlySet<string>,
  includePrefix?: string
): string[] {
  const stale: string[] = [];
  for (const entry of readOwnDirectoryEntries(dirPath)) {
    if (!excluded.has(entry) && (includePrefix === undefined || !entry.startsWith(includePrefix))) {
      continue;
    }
    if (lstatSync(join(dirPath, entry), { throwIfNoEntry: false })?.isSymbolicLink()) {
      stale.push(prefix.length > 0 ? `${prefix}/${entry}` : entry);
    }
  }
  return stale;
}
