import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  findLinkedProjectInConfig,
  inspectRailwayAuth,
  parseRailwayConfig,
} from '../../../src/domain/railwayp/railwayp-config';
import {
  buildRailwaypClearExports,
  buildRailwaypShellExports,
  buildRailwaypWorkspaceExports,
  detectRailwayEnvOverrides,
  parseRailwaypShellScope,
  RAILWAYP_SHELL_ENV_VARS,
  resolveRailwaypScopeState,
} from '../../../src/domain/railwayp/railwayp-export';
import {
  matchRailwaypAccount,
  matchRailwaypWorkspace,
  normalizeRailwaypWorkspaces,
} from '../../../src/domain/railwayp/railwayp-matcher';
import {
  RailwaypPaths,
  resolveRealHome,
  toRailwaypSlug,
} from '../../../src/domain/railwayp/railwayp-paths';
import {
  ALICE_EMAIL,
  ALICE_NAME,
  ALICE_USER_ID,
  ALICE_WORKSPACES,
  BOB_EMAIL,
  BOB_NAME,
  BOB_USER_ID,
  BOB_WORKSPACES,
  buildRailwaypHarness,
  FAKE_ACCESS_TOKEN,
  FAKE_LEGACY_TOKEN,
  FAKE_REFRESH_TOKEN,
  makeRailwayConfig,
  type RailwaypHarness,
} from './railwayp-test-harness';

describe('RailwaypPaths, RailwaypVault, and active-workspace-id', () => {
  let harness: RailwaypHarness;

  beforeEach(() => {
    harness = buildRailwaypHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('normalizes slugs, resolves paths and exclusions, and strips nested shadow homes', () => {
    expect(toRailwaypSlug('Alice@Example.COM')).toBe('alice-example-com');
    expect(toRailwaypSlug('  --Team_Admin+01-- ')).toBe('team-admin-01');
    expect(toRailwaypSlug('   @@@   ')).toBe('account');

    const paths = new RailwaypPaths(harness.fakeHome, harness.vaultDir);
    const slugDir = join(harness.vaultDir, 'accounts', 'alice-example-com');
    expect(paths.realHome).toBe(harness.fakeHome);
    expect(paths.vaultFile).toBe(join(harness.vaultDir, 'vault.json'));
    expect(paths.activeWorkspaceIdFile).toBe(join(harness.vaultDir, 'active-workspace-id'));
    expect(paths.initialGlobalBackupDir).toBe(
      join(harness.vaultDir, 'backups', 'initial-global-railway')
    );
    expect(paths.stagingDir).toBe(join(harness.vaultDir, 'staging'));
    expect(paths.globalConfigFile).toBe(join(harness.fakeHome, '.railway', 'config.json'));
    expect(paths.accountDir('Alice@Example.com')).toBe(slugDir);
    expect(paths.shadowHomeDir('Alice@Example.com')).toBe(join(slugDir, 'home'));
    expect(paths.accountConfigFile('Alice@Example.com')).toBe(
      join(slugDir, 'home', '.railway', 'config.json')
    );
    expect(paths.accountBackupConfigFile('Alice@Example.com')).toBe(
      join(harness.vaultDir, 'backups', 'alice-example-com.config.json')
    );
    expect(paths.excludedHomeEntries).toEqual(['.agyp', '.claudep', '.railwayp', '.railway']);

    const nestedHome = join(harness.fakeHome, '.railwayp', 'accounts', 'alice-example-com', 'home');
    expect(resolveRealHome({ HOME: nestedHome })).toBe(harness.fakeHome);
    expect(resolveRealHome({ HOME: nestedHome, RAILWAYP_REAL_HOME: '/synthetic/real' })).toBe(
      '/synthetic/real'
    );
  });

  test('upserts accounts and atomically creates, updates, and removes active-workspace-id', () => {
    const alice = harness.vault.upsertAccount({
      email: 'Alice@Example.com',
      name: ALICE_NAME,
      userId: ALICE_USER_ID,
      workspaces: [...ALICE_WORKSPACES, ALICE_WORKSPACES[0]!],
      defaultWorkspaceId: ALICE_WORKSPACES[1]!.id,
    });
    expect(alice.slug).toBe('alice-example-com');
    expect(alice.email).toBe(ALICE_EMAIL);
    expect(alice.workspaces).toEqual(ALICE_WORKSPACES);

    const bob = harness.vault.upsertAccount({
      email: BOB_EMAIL,
      name: BOB_NAME,
      userId: BOB_USER_ID,
      workspaces: BOB_WORKSPACES,
      defaultWorkspaceId: BOB_WORKSPACES[0]!.id,
    });

    harness.vault.setGlobal(alice.slug);
    expect(readFileSync(harness.paths.activeWorkspaceIdFile, 'utf8')).toBe(
      `${ALICE_WORKSPACES[1]!.id}\n`
    );
    expect(statSync(harness.paths.activeWorkspaceIdFile).mode & 0o777).toBe(0o600);
    expect(statSync(harness.paths.vaultFile).mode & 0o777).toBe(0o600);
    expect(harness.vault.isActiveWorkspaceFileSynced()).toBe(true);

    writeFileSync(harness.paths.activeWorkspaceIdFile, 'stale-workspace-id\n', 'utf8');
    expect(harness.vault.isActiveWorkspaceFileSynced()).toBe(false);

    harness.vault.setGlobalWorkspace(null);
    expect(existsSync(harness.paths.activeWorkspaceIdFile)).toBe(false);
    expect(harness.vault.isActiveWorkspaceFileSynced()).toBe(true);
    expect(harness.vault.getAccount(alice.slug)?.defaultWorkspaceId).toBeNull();

    harness.vault.setGlobal(alice.slug, ALICE_WORKSPACES[0]!.id);
    const removal = harness.vault.removeAccount(alice.slug);
    expect(removal.state.globalAccount).toBe(bob.slug);
    expect(harness.vault.readActiveWorkspaceIdFile()).toBe(BOB_WORKSPACES[0]!.id);

    const finalRemoval = harness.vault.removeAccount(bob.slug);
    expect(finalRemoval.state.globalAccount).toBeNull();
    expect(existsSync(harness.paths.activeWorkspaceIdFile)).toBe(false);
  });

  test('detects corrupt and schema-invalid vault files and quarantines broken JSON to 0600 backup', () => {
    writeFileSync(harness.paths.vaultFile, '{not-valid-json', { encoding: 'utf8', mode: 0o600 });
    expect(harness.vault.checkIntegrity().valid).toBe(false);

    const recovered = harness.vault.load();
    expect(recovered).toEqual({
      version: 1,
      globalAccount: null,
      globalWorkspaceId: null,
      accounts: [],
    });

    const corruptFiles = readdirSync(harness.vaultDir).filter((name) =>
      name.startsWith('vault.json.corrupt-')
    );
    expect(corruptFiles).toHaveLength(1);
    const backupPath = join(harness.vaultDir, corruptFiles[0]!);
    expect(readFileSync(backupPath, 'utf8')).toBe('{not-valid-json');
    expect(statSync(backupPath).mode & 0o777).toBe(0o600);

    writeFileSync(harness.paths.vaultFile, JSON.stringify({ version: 2, accounts: 'bad' }), 'utf8');
    expect(harness.vault.checkIntegrity().valid).toBe(false);
    expect(harness.vault.load().accounts).toEqual([]);
  });
});

describe('account and workspace matching', () => {
  test('matches accounts and workspaces across exact, prefix, and substring tiers and rejects ambiguity', () => {
    const baseTime = '2026-01-01T00:00:00.000Z';
    const accounts = [
      {
        slug: 'alice-example-com',
        email: ALICE_EMAIL,
        name: ALICE_NAME,
        userId: ALICE_USER_ID,
        workspaces: ALICE_WORKSPACES,
        defaultWorkspaceId: null,
        addedAt: baseTime,
        lastUsedAt: baseTime,
        lastSyncedAt: null,
      },
      {
        slug: 'bob-example-com',
        email: BOB_EMAIL,
        name: BOB_NAME,
        userId: BOB_USER_ID,
        workspaces: BOB_WORKSPACES,
        defaultWorkspaceId: null,
        addedAt: baseTime,
        lastUsedAt: baseTime,
        lastSyncedAt: null,
      },
    ];

    const exact = matchRailwaypAccount(accounts, ALICE_EMAIL);
    expect(exact.ok && exact.tier === 'exact' && exact.item.slug === 'alice-example-com').toBe(
      true
    );
    const prefix = matchRailwaypAccount(accounts, 'bob');
    expect(prefix.ok && prefix.item.email === BOB_EMAIL).toBe(true);
    expect(matchRailwaypAccount(accounts, ALICE_USER_ID).ok).toBe(true);

    const ambiguous = matchRailwaypAccount(accounts, 'example.com');
    expect(!ambiguous.ok && ambiguous.reason === 'ambiguous').toBe(true);
    const missing = matchRailwaypAccount(accounts, 'charlie');
    expect(!missing.ok && missing.reason === 'not_found').toBe(true);

    const wsByName = matchRailwaypWorkspace(ALICE_WORKSPACES, 'acme');
    expect(wsByName.ok && wsByName.item.id === ALICE_WORKSPACES[1]!.id).toBe(true);
    const wsById = matchRailwaypWorkspace(ALICE_WORKSPACES, '11111111');
    expect(wsById.ok && wsById.item.name === 'Personal Workspace').toBe(true);
    expect(matchRailwaypWorkspace(ALICE_WORKSPACES, 'Workspace').ok).toBe(false);

    expect(
      normalizeRailwaypWorkspaces([
        { id: ' ws-1 ', name: '' },
        { id: 'ws-1', name: 'Duplicate' },
        { id: '   ', name: 'Ignored' },
      ])
    ).toEqual([{ id: 'ws-1', name: 'ws-1' }]);
  });
});

describe('railwayp-config auth inspection and closest-ancestor project lookup', () => {
  test('inspects OAuth, expired OAuth, legacy tokens, logged-out configs, and ancestor projects', () => {
    const nowMs = Date.parse('2026-06-01T12:00:00.000Z');
    const validOauth = inspectRailwayAuth(
      parseRailwayConfig(
        makeRailwayConfig({
          accessToken: FAKE_ACCESS_TOKEN,
          refreshToken: FAKE_REFRESH_TOKEN,
          tokenExpiresAt: Math.floor(nowMs / 1000) + 600,
        })
      ),
      nowMs
    );
    expect(validOauth).toMatchObject({
      authenticated: true,
      mode: 'oauth',
      hasRefreshToken: true,
      expired: false,
      expiresAt: '2026-06-01T12:10:00.000Z',
    });

    const expiredOauth = inspectRailwayAuth(
      parseRailwayConfig(
        makeRailwayConfig({
          accessToken: FAKE_ACCESS_TOKEN,
          refreshToken: null,
          tokenExpiresAt: Math.floor(nowMs / 1000) - 60,
        })
      ),
      nowMs
    );
    expect(expiredOauth).toMatchObject({
      authenticated: true,
      mode: 'oauth',
      hasRefreshToken: false,
      expired: true,
    });

    const legacy = inspectRailwayAuth(
      parseRailwayConfig(makeRailwayConfig({ token: FAKE_LEGACY_TOKEN })),
      nowMs
    );
    expect(legacy).toMatchObject({ authenticated: true, mode: 'legacy_token', expired: false });

    const loggedOut = inspectRailwayAuth(
      parseRailwayConfig(makeRailwayConfig({ loggedOut: true })),
      nowMs
    );
    expect(loggedOut).toMatchObject({ authenticated: false, mode: 'none', expired: false });
    expect(parseRailwayConfig('invalid')).toBeNull();

    const config = parseRailwayConfig(
      makeRailwayConfig({
        projects: {
          '/workspace/monorepo': {
            projectPath: '/workspace/monorepo',
            name: 'root-project',
            project: 'proj-root',
            environment: 'env-root',
            environmentName: 'staging',
            service: null,
          },
          '/workspace/monorepo/apps/api': {
            projectPath: '/workspace/monorepo/apps/api',
            name: 'api-project',
            project: 'proj-api',
            environment: 'env-prod',
            environmentName: 'production',
            service: 'web',
          },
        },
      })
    );
    expect(findLinkedProjectInConfig(config, '/workspace/monorepo/apps/api/src/routes')?.name).toBe(
      'api-project'
    );
    expect(findLinkedProjectInConfig(config, '/workspace/monorepo/packages/shared')?.name).toBe(
      'root-project'
    );
    expect(
      findLinkedProjectInConfig(config, '/linked/alias/sub', '/workspace/monorepo/apps/api/sub')
        ?.name
    ).toBe('api-project');
    expect(findLinkedProjectInConfig(config, '/unrelated/dir')).toBeNull();
  });
});

describe('railwayp-export quoting, scope resolution, and boolean-only env override detection', () => {
  test('escapes POSIX single quotes, resolves scope precedence, and hides token values', () => {
    const script = buildRailwaypShellExports({
      account: ALICE_EMAIL,
      home: "/tmp/shadow's/home",
      realHome: '/tmp/real/home',
      workspace: { id: 'ws-1', name: "Alice's\nTeam" },
    });
    expect(script).toBe(
      [
        "export RAILWAYP_ACCOUNT='alice@example.com'",
        "export RAILWAYP_HOME='/tmp/shadow'\\''s/home'",
        "export RAILWAYP_REAL_HOME='/tmp/real/home'",
        "export RAILWAYP_WORKSPACE='Alice'\\''s Team'",
        "export RAILWAYP_WORKSPACE_ID='ws-1'",
      ].join('\n')
    );
    expect(buildRailwaypWorkspaceExports(null)).toBe(
      'unset RAILWAYP_WORKSPACE\nunset RAILWAYP_WORKSPACE_ID'
    );
    expect(buildRailwaypClearExports()).toBe(
      RAILWAYP_SHELL_ENV_VARS.map((name) => `unset ${name}`).join('\n')
    );

    const parsedScope = parseRailwaypShellScope({
      RAILWAYP_ACCOUNT: ` ${ALICE_EMAIL} `,
      RAILWAYP_WORKSPACE_ID: ALICE_WORKSPACES[1]!.id,
    });
    expect(parsedScope.active).toBe(true);
    expect(parsedScope.account).toBe(ALICE_EMAIL);
    expect(parseRailwaypShellScope({}).active).toBe(false);

    const overrides = detectRailwayEnvOverrides({
      RAILWAY_API_TOKEN: 'secret-api-token-must-not-leak',
      RAILWAY_TOKEN: '   ',
      RAILWAY_PROJECT_ID: 'proj-123',
    });
    expect(overrides).toEqual({
      hasApiToken: true,
      hasProjectToken: false,
      hasProjectId: true,
      hasAnyOverride: true,
    });
    expect(JSON.stringify(overrides)).not.toContain('secret-api-token-must-not-leak');

    const harness = buildRailwaypHarness();
    try {
      const alice = harness.seedAccount({
        email: ALICE_EMAIL,
        workspaces: ALICE_WORKSPACES,
        defaultWorkspaceId: ALICE_WORKSPACES[0]!.id,
        setGlobal: true,
      });
      const bob = harness.seedAccount({
        email: BOB_EMAIL,
        workspaces: BOB_WORKSPACES,
        defaultWorkspaceId: BOB_WORKSPACES[0]!.id,
      });
      const shadowFor = (slug: string): string => harness.paths.shadowHomeDir(slug);

      const globalState = resolveRailwaypScopeState(harness.vault.load(), {}, shadowFor);
      expect(globalState.effectiveScope).toBe('global');
      expect(globalState.effectiveAccount?.slug).toBe(alice.slug);
      expect(globalState.effectiveWorkspace?.id).toBe(ALICE_WORKSPACES[0]!.id);

      mkdirSync(harness.paths.shadowHomeDir(bob.slug), { recursive: true, mode: 0o700 });
      const bobHome = harness.paths.shadowHomeDir(bob.slug);
      const shellState = resolveRailwaypScopeState(
        harness.vault.load(),
        { RAILWAYP_HOME: bobHome, RAILWAYP_WORKSPACE_ID: BOB_WORKSPACES[1]!.id },
        shadowFor
      );
      expect(shellState.effectiveScope).toBe('shell');
      expect(shellState.effectiveAccount?.slug).toBe(bob.slug);
      expect(shellState.effectiveWorkspace?.id).toBe(BOB_WORKSPACES[1]!.id);

      const shellCleared = resolveRailwaypScopeState(
        harness.vault.load(),
        { RAILWAYP_ACCOUNT: BOB_EMAIL, RAILWAYP_HOME: bobHome },
        shadowFor
      );
      expect(shellCleared.effectiveScope).toBe('shell');
      expect(shellCleared.effectiveAccount?.slug).toBe(bob.slug);
      expect(shellCleared.effectiveWorkspace).toBeNull();
    } finally {
      harness.cleanup();
    }
  });
});
