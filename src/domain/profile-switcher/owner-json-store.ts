import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';

export type OwnerJsonReadResult =
  | { readonly status: 'ok'; readonly data: unknown }
  | { readonly status: 'missing' }
  | {
      readonly status: 'corrupt';
      readonly corruptBackupPath: string | null;
      readonly error: string;
    };

export interface ReadOwnerJsonOptions {
  readonly now?: () => number;
  readonly onCorrupt?: (filePath: string, backupPath: string | null, error: string) => void;
}

export function ensureOwnerDir(dirPath: string): void {
  mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  chmodSync(dirPath, 0o700);
}

export function writeOwnerJsonAtomic(filePath: string, payload: unknown): void {
  ensureOwnerDir(dirname(filePath));
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const temporaryPath = `${filePath}.tmp.${suffix}`;
  try {
    writeFileSync(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    chmodSync(temporaryPath, 0o600);
    renameSync(temporaryPath, filePath);
    chmodSync(filePath, 0o600);
  } catch (error: unknown) {
    try {
      rmSync(temporaryPath, { force: true });
    } catch {
      void 0;
    }
    throw error;
  }
}

function buildCorruptBackupPath(filePath: string, timestamp: number): string {
  const base = `${filePath}.corrupt-${timestamp}`;
  if (!existsSync(base)) {
    return base;
  }
  return `${base}-${Math.random().toString(36).slice(2, 8)}`;
}

export function readOwnerJsonSafe(
  filePath: string,
  options: ReadOwnerJsonOptions = {}
): OwnerJsonReadResult {
  if (!existsSync(filePath)) {
    return { status: 'missing' };
  }

  try {
    const raw = readFileSync(filePath, 'utf8');
    return { status: 'ok', data: JSON.parse(raw) as unknown };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const timestamp = options.now?.() ?? Date.now();
    let corruptBackupPath: string | null = null;
    try {
      const target = buildCorruptBackupPath(filePath, timestamp);
      renameSync(filePath, target);
      chmodSync(target, 0o600);
      corruptBackupPath = target;
    } catch {
      corruptBackupPath = null;
    }
    options.onCorrupt?.(filePath, corruptBackupPath, message);
    return { status: 'corrupt', corruptBackupPath, error: message };
  }
}
