import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudepPaths, resolveRealHome } from '../../../src/domain/claudep/claudep-paths';
import { ClaudepVault } from '../../../src/domain/claudep/claudep-vault';
import { snapshotFor } from './claudep-cli-harness';

describe('resolveRealHome and ClaudepPaths', () => {
  const savedHome = process.env.HOME;
  const savedAgypReal = process.env.AGYP_REAL_HOME;
  const savedClaudepReal = process.env.CLAUDEP_REAL_HOME;
  const savedRailwaypReal = process.env.RAILWAYP_REAL_HOME;

  afterEach(() => {
    process.env.HOME = savedHome;
    if (savedAgypReal === undefined) {
      delete process.env.AGYP_REAL_HOME;
    } else {
      process.env.AGYP_REAL_HOME = savedAgypReal;
    }
    if (savedClaudepReal === undefined) {
      delete process.env.CLAUDEP_REAL_HOME;
    } else {
      process.env.CLAUDEP_REAL_HOME = savedClaudepReal;
    }
    if (savedRailwaypReal === undefined) {
      delete process.env.RAILWAYP_REAL_HOME;
    } else {
      process.env.RAILWAYP_REAL_HOME = savedRailwaypReal;
    }
  });

  test('strips both /.claudep/... and /.agyp/... shadow homes back to real home', () => {
    delete process.env.AGYP_REAL_HOME;
    delete process.env.CLAUDEP_REAL_HOME;
    delete process.env.RAILWAYP_REAL_HOME;

    process.env.HOME = '/sandbox/alice/.claudep/accounts/alice@example.com/home';
    expect(resolveRealHome()).toBe('/sandbox/alice');

    process.env.HOME = '/sandbox/alice/.agyp/accounts/alice@example.com/home';
    expect(resolveRealHome()).toBe('/sandbox/alice');

    process.env.HOME = '/sandbox/alice/.claudep';
    expect(resolveRealHome()).toBe('/sandbox/alice');

    process.env.HOME = '/sandbox/alice/.agyp';
    expect(resolveRealHome()).toBe('/sandbox/alice');
  });

  test('honors explicit home, AGYP_REAL_HOME, and CLAUDEP_REAL_HOME', () => {
    process.env.HOME = '/sandbox/alice/.claudep/accounts/alice@example.com/home';
    process.env.CLAUDEP_REAL_HOME = '/sandbox/claudep-override';
    expect(resolveRealHome()).toBe('/sandbox/claudep-override');

    process.env.AGYP_REAL_HOME = '/sandbox/agyp-override';
    expect(resolveRealHome()).toBe('/sandbox/agyp-override');

    expect(resolveRealHome('/sandbox/explicit')).toBe('/sandbox/explicit');
  });

  test('exposes shadow home, keychain, .claude farm, and exclusion lists', () => {
    const paths = new ClaudepPaths('/sandbox/alice', '/sandbox/alice/.claudep');
    expect(paths.realHome).toBe('/sandbox/alice');
    expect(paths.vaultRoot).toBe('/sandbox/alice/.claudep');
    expect(paths.shadowHome('Alice@Example.com')).toBe(
      '/sandbox/alice/.claudep/accounts/alice@example.com/home'
    );
    expect(paths.shadowKeychain('Alice@Example.com')).toBe(
      '/sandbox/alice/.claudep/accounts/alice@example.com/home/Library/Keychains/claudep.keychain-db'
    );
    expect(paths.shadowClaudeDir('Alice@Example.com')).toBe(
      '/sandbox/alice/.claudep/accounts/alice@example.com/home/.claude'
    );
    expect(paths.shadowClaudeStatePath('Alice@Example.com')).toBe(
      '/sandbox/alice/.claudep/accounts/alice@example.com/home/.claude.json'
    );
    expect(paths.excludedHomeEntries).toEqual([
      'Library',
      '.agyp',
      '.claudep',
      '.railwayp',
      '.claude',
      '.claude.json',
    ]);
    expect(paths.sharedClaudeDirectories).toContain('projects');
    expect(paths.sharedClaudeDirectories).toContain('memory');
    expect(paths.sharedClaudeDirectories).toContain('skills');
    expect(paths.excludedClaudeEntries).toContain('.credentials.json');
    expect(paths.excludedClaudeEntries).toContain('sessions');
  });
});

describe('ClaudepVault', () => {
  let rootDir = '';
  let paths: ClaudepPaths;
  let vault: ClaudepVault;

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'claudep-vault-'));
    const homeDir = join(rootDir, 'home');
    const vaultDir = join(rootDir, 'vault');
    mkdirSync(homeDir, { recursive: true, mode: 0o700 });
    mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
    paths = new ClaudepPaths(homeDir, vaultDir);
    vault = new ClaudepVault(paths);
  });

  afterEach(() => {
    if (rootDir) {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });

  test('starts empty with version 2 registry', () => {
    const registry = vault.readRegistry();
    expect(registry.version).toBe(2);
    expect(registry.globalAccount).toBeNull();
    expect(registry.accounts).toHaveLength(0);
  });

  test('registers accounts, sets first as global default, and avoids duplicates', () => {
    const first = vault.registerAccount('Alice@Example.com');
    expect(first.email).toBe('alice@example.com');
    expect(vault.getGlobalAccount()).toBe('alice@example.com');

    vault.registerAccount('bob@example.com');
    expect(vault.getGlobalAccount()).toBe('alice@example.com');
    expect(vault.listAccounts()).toHaveLength(2);

    vault.registerAccount('alice@example.com');
    expect(vault.listAccounts()).toHaveLength(2);
  });

  test('setGlobalAccount updates global default and removeAccount promotes survivor', () => {
    vault.registerAccount('alice@example.com');
    vault.registerAccount('bob@example.com');

    vault.setGlobalAccount('Bob@Example.com');
    expect(vault.getGlobalAccount()).toBe('bob@example.com');

    expect(vault.removeAccount('bob@example.com')).toBeTrue();
    expect(vault.getGlobalAccount()).toBe('alice@example.com');

    expect(vault.removeAccount('alice@example.com')).toBeTrue();
    expect(vault.getGlobalAccount()).toBeNull();
    expect(vault.removeAccount('missing@example.com')).toBeFalse();
  });

  test('preserves corrupt registry.json as a backup copy when unreadable', () => {
    writeFileSync(paths.registryPath, '{ invalid json', 'utf8');
    const originalError = console.error;
    console.error = () => {};
    try {
      expect(vault.listAccounts()).toHaveLength(0);
    } finally {
      console.error = originalError;
    }
    expect(readFileSync(paths.registryPath, 'utf8')).toBe('{ invalid json');
    const files = readdirSync(paths.vaultRoot);
    expect(files.some((entry) => entry.startsWith('registry.json.corrupt.'))).toBeTrue();
  });

  test('remembers and recalls quota snapshots with cache source and clears on removal', () => {
    vault.registerAccount('alice@example.com');
    vault.rememberQuota(snapshotFor('Alice@Example.com', 75, 40, 'live_api'));

    const recalled = vault.recallQuota('alice@example.com');
    expect(recalled).not.toBeNull();
    expect(recalled?.remainingPercentage).toBe(40);
    expect(recalled?.fiveHour?.remainingPercentage).toBe(75);
    expect(recalled?.sevenDay?.remainingPercentage).toBe(40);
    expect(recalled?.source).toBe('cache');

    vault.removeAccount('alice@example.com');
    expect(vault.recallQuota('alice@example.com')).toBeNull();
  });

  test('matches accounts by exact, prefix, and substring tiers', () => {
    vault.registerAccount('alice.personal@example.com');
    vault.registerAccount('bob.work@company.org');

    expect(vault.findAccount('alice.personal@example.com').account?.email).toBe(
      'alice.personal@example.com'
    );
    expect(vault.findAccount('alice').account?.email).toBe('alice.personal@example.com');
    expect(vault.findAccount('company').account?.email).toBe('bob.work@company.org');
    expect(vault.findAccount('.').error).toContain('Ambiguous');
    expect(vault.findAccount('nobody').error).toContain('not found');
    expect(vault.findAccount('   ').error).toContain('Empty');
  });
});
