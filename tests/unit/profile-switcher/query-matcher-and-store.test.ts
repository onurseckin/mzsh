import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { matchByQuery } from '../../../src/domain/profile-switcher/query-matcher';
import {
  ensureOwnerDir,
  readOwnerJsonSafe,
  writeOwnerJsonAtomic,
} from '../../../src/domain/profile-switcher/owner-json-store';

interface SampleProfile {
  readonly id: string;
  readonly email: string;
  readonly label: string;
}

const PROFILES: readonly SampleProfile[] = [
  { id: 'work', email: 'alice.work@example.com', label: 'Work Team' },
  { id: 'work-eu', email: 'alice.eu@example.com', label: 'Work Europe' },
  { id: 'personal', email: 'bob.personal@example.org', label: 'Personal Sandbox' },
];

describe('matchByQuery', () => {
  test('matches exact, prefix, and substring tiers deterministically and case-insensitively', () => {
    const exact = matchByQuery(PROFILES, '  WORK  ', (item) => [item.id, item.email]);
    expect(exact).toEqual({ ok: true, item: PROFILES[0]!, tier: 'exact' });

    const prefix = matchByQuery(PROFILES, 'PERS', (item) => [item.id, item.email]);
    expect(prefix).toEqual({ ok: true, item: PROFILES[2]!, tier: 'prefix' });

    const substring = matchByQuery(PROFILES, 'EXAMPLE.ORG', (item) => [item.id, item.email]);
    expect(substring).toEqual({ ok: true, item: PROFILES[2]!, tier: 'substring' });
  });

  test('reports empty, ambiguous, and missing queries with formatted errors', () => {
    const empty = matchByQuery(PROFILES, '   ', (item) => item.email, { entityName: 'account' });
    expect(empty.ok).toBeFalse();
    if (!empty.ok) {
      expect(empty.reason).toBe('empty');
      expect(empty.error).toBe('Empty account query specified.');
    }

    const ambiguousPrefix = matchByQuery(PROFILES, 'alice.', (item) => item.email, {
      entityName: 'account',
      describe: (item) => `${item.id} (${item.email})`,
    });
    expect(ambiguousPrefix.ok).toBeFalse();
    if (!ambiguousPrefix.ok) {
      expect(ambiguousPrefix.reason).toBe('ambiguous');
      expect(ambiguousPrefix.candidates).toEqual([PROFILES[0]!, PROFILES[1]!]);
      expect(ambiguousPrefix.error).toContain('work (alice.work@example.com)');
      expect(ambiguousPrefix.error).toContain('work-eu (alice.eu@example.com)');
    }

    const ambiguousSubstring = matchByQuery(PROFILES, 'example.com', (item) => item.email, {
      entityName: 'account',
    });
    expect(ambiguousSubstring.ok).toBeFalse();
    if (!ambiguousSubstring.ok) {
      expect(ambiguousSubstring.reason).toBe('ambiguous');
      expect(ambiguousSubstring.candidates).toHaveLength(2);
    }

    const missing = matchByQuery(PROFILES, 'staging', (item) => item.id, {
      entityName: 'workspace',
      notFoundLocation: 'in registry',
    });
    expect(missing).toEqual({
      ok: false,
      reason: 'not_found',
      candidates: [],
      error: 'Workspace "staging" not found in registry.',
    });
  });

  test('reports ambiguity when multiple items share the same exact key', () => {
    const duplicates = [
      { id: 'ws-1', name: 'Production' },
      { id: 'ws-2', name: 'Production' },
    ];
    const outcome = matchByQuery(duplicates, 'production', (item) => [item.id, item.name], {
      entityName: 'workspace',
      describe: (item) => `${item.name} (${item.id})`,
    });
    expect(outcome.ok).toBeFalse();
    if (!outcome.ok) {
      expect(outcome.reason).toBe('ambiguous');
      expect(outcome.candidates).toHaveLength(2);
      expect(outcome.error).toContain('Production (ws-1)');
    }
  });
});

describe('owner-json-store', () => {
  let rootDir = '';

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'profile-switcher-store-'));
  });

  afterEach(() => {
    if (rootDir) {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });

  test('ensureOwnerDir creates nested directories with mode 0700 and tightens permissions', () => {
    const nested = join(rootDir, 'a', 'b', 'vault');
    ensureOwnerDir(nested);
    expect(statSync(nested).mode & 0o777).toBe(0o700);

    chmodSync(nested, 0o755);
    ensureOwnerDir(nested);
    expect(statSync(nested).mode & 0o777).toBe(0o700);
  });

  test('writeOwnerJsonAtomic writes formatted JSON with mode 0600 and no leftover temp files', () => {
    const target = join(rootDir, 'nested', 'registry.json');
    writeOwnerJsonAtomic(target, { version: 1, profiles: ['work'] });

    expect(statSync(join(rootDir, 'nested')).mode & 0o777).toBe(0o700);
    expect(statSync(target).mode & 0o777).toBe(0o600);
    expect(readdirSync(join(rootDir, 'nested'))).toEqual(['registry.json']);

    const read = readOwnerJsonSafe(target);
    expect(read).toEqual({
      status: 'ok',
      data: { version: 1, profiles: ['work'] },
    });

    writeOwnerJsonAtomic(target, { version: 2, profiles: ['work', 'personal'] });
    expect(readOwnerJsonSafe(target)).toEqual({
      status: 'ok',
      data: { version: 2, profiles: ['work', 'personal'] },
    });
  });

  test('readOwnerJsonSafe reports missing files cleanly', () => {
    expect(readOwnerJsonSafe(join(rootDir, 'missing.json'))).toEqual({ status: 'missing' });
  });

  test('readOwnerJsonSafe moves corrupt JSON aside to .corrupt-* with mode 0600', () => {
    const target = join(rootDir, 'registry.json');
    writeFileSync(target, '{ broken json', { encoding: 'utf8', mode: 0o644 });

    const observed: Array<{ filePath: string; backupPath: string | null; error: string }> = [];
    const result = readOwnerJsonSafe(target, {
      now: () => 1700000000000,
      onCorrupt: (filePath, backupPath, error) => {
        observed.push({ filePath, backupPath, error });
      },
    });

    expect(result.status).toBe('corrupt');
    if (result.status === 'corrupt') {
      expect(result.corruptBackupPath).toBe(`${target}.corrupt-1700000000000`);
      expect(existsSync(target)).toBeFalse();
      expect(existsSync(result.corruptBackupPath!)).toBeTrue();
      expect(readFileSync(result.corruptBackupPath!, 'utf8')).toBe('{ broken json');
      expect(statSync(result.corruptBackupPath!).mode & 0o777).toBe(0o600);
      expect(observed).toHaveLength(1);
      expect(observed[0]?.backupPath).toBe(result.corruptBackupPath);
    }

    expect(readOwnerJsonSafe(target)).toEqual({ status: 'missing' });
  });
});
