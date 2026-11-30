import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import {
  formatActiveStatusText,
  serializeActiveStatus,
} from '../../../src/cli/railwayp/railwayp-output';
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
  SOLO_EMAIL,
  SOLO_NAME,
  SOLO_USER_ID,
  SOLO_WORKSPACES,
  type RailwaypHarness,
} from './railwayp-test-harness';

describe('multi-account and multi-workspace switching', () => {
  let harness: RailwaypHarness;

  beforeEach(() => {
    harness = buildRailwaypHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('switches accounts and workspaces independently in shell scope versus global scope', () => {
    const alice = harness.seedAccount({
      email: ALICE_EMAIL,
      name: ALICE_NAME,
      userId: ALICE_USER_ID,
      workspaces: ALICE_WORKSPACES,
      defaultWorkspaceId: ALICE_WORKSPACES[0]!.id,
      setGlobal: true,
    });
    const bob = harness.seedAccount({
      email: BOB_EMAIL,
      name: BOB_NAME,
      userId: BOB_USER_ID,
      workspaces: BOB_WORKSPACES,
      defaultWorkspaceId: BOB_WORKSPACES[0]!.id,
    });

    const shellSwitch = harness.service.useAccount('bob', { workspace: 'gamma' });
    expect(shellSwitch.ok).toBe(true);
    expect(shellSwitch.scope).toBe('shell');
    expect(shellSwitch.account?.slug).toBe(bob.slug);
    expect(shellSwitch.workspace?.id).toBe(BOB_WORKSPACES[1]!.id);
    expect(shellSwitch.exportScript).toContain(`export RAILWAYP_ACCOUNT='${BOB_EMAIL}'`);
    expect(shellSwitch.exportScript).toContain(
      `export RAILWAYP_HOME='${harness.paths.shadowHomeDir(bob.slug)}'`
    );
    expect(shellSwitch.exportScript).toContain(
      `export RAILWAYP_WORKSPACE_ID='${BOB_WORKSPACES[1]!.id}'`
    );

    expect(harness.configStore.pointsToAccount(alice.slug)).toBe(true);
    expect(harness.vault.readActiveWorkspaceIdFile()).toBe(ALICE_WORKSPACES[0]!.id);

    const shellEnv: NodeJS.ProcessEnv = {
      ...harness.env,
      RAILWAYP_ACCOUNT: BOB_EMAIL,
      RAILWAYP_HOME: harness.paths.shadowHomeDir(bob.slug),
      RAILWAYP_REAL_HOME: harness.fakeHome,
      RAILWAYP_WORKSPACE: BOB_WORKSPACES[1]!.name,
      RAILWAYP_WORKSPACE_ID: BOB_WORKSPACES[1]!.id,
    };

    const status = harness.service.currentStatus(shellEnv, harness.rootDir);
    expect(status.effectiveScope).toBe('shell');
    expect(status.effectiveAccount?.slug).toBe(bob.slug);
    expect(status.effectiveWorkspace?.id).toBe(BOB_WORKSPACES[1]!.id);
    expect(status.globalAccount?.slug).toBe(alice.slug);
    expect(status.globalWorkspace?.id).toBe(ALICE_WORKSPACES[0]!.id);

    const entries = harness.service.listAccounts(shellEnv, harness.rootDir);
    const bobEntry = entries.find((entry) => entry.account.slug === bob.slug);
    const aliceEntry = entries.find((entry) => entry.account.slug === alice.slug);
    expect(bobEntry?.isShellAccount).toBe(true);
    expect(bobEntry?.isGlobalAccount).toBe(false);
    expect(bobEntry?.activeWorkspace?.id).toBe(BOB_WORKSPACES[1]!.id);
    expect(aliceEntry?.isShellAccount).toBe(false);
    expect(aliceEntry?.isGlobalAccount).toBe(true);
    expect(aliceEntry?.activeWorkspace?.id).toBe(ALICE_WORKSPACES[0]!.id);

    const cleared = harness.service.clearShell();
    expect(cleared.ok).toBe(true);
    expect(cleared.exportScript).toContain('unset RAILWAYP_ACCOUNT');
    expect(cleared.exportScript).toContain('unset RAILWAYP_HOME');
    expect(cleared.exportScript).toContain('unset RAILWAYP_WORKSPACE_ID');
  });

  test('switches workspaces without re-login or duplicating config.json', () => {
    const alice = harness.seedAccount({
      email: ALICE_EMAIL,
      name: ALICE_NAME,
      userId: ALICE_USER_ID,
      workspaces: ALICE_WORKSPACES,
      defaultWorkspaceId: ALICE_WORKSPACES[0]!.id,
      setGlobal: true,
    });

    const configPath = harness.paths.accountConfigFile(alice.slug);
    const beforeBytes = readFileSync(configPath, 'utf8');
    const beforeIno = statSync(configPath).ino;
    const beforeFiles = readdirSync(harness.paths.accountRailwayDir(alice.slug));

    const shellWs = harness.service.switchWorkspace('acme', { env: harness.env });
    expect(shellWs.ok).toBe(true);
    expect(shellWs.scope).toBe('shell');
    expect(shellWs.workspace?.id).toBe(ALICE_WORKSPACES[1]!.id);
    expect(shellWs.exportScript).toBe(
      [
        `export RAILWAYP_WORKSPACE='${ALICE_WORKSPACES[1]!.name}'`,
        `export RAILWAYP_WORKSPACE_ID='${ALICE_WORKSPACES[1]!.id}'`,
      ].join('\n')
    );

    const globalWs = harness.service.switchWorkspace('acme', { global: true, env: harness.env });
    expect(globalWs.ok).toBe(true);
    expect(globalWs.scope).toBe('global');
    expect(globalWs.exportScript).toBeNull();
    expect(harness.vault.readActiveWorkspaceIdFile()).toBe(ALICE_WORKSPACES[1]!.id);

    expect(readFileSync(configPath, 'utf8')).toBe(beforeBytes);
    expect(statSync(configPath).ino).toBe(beforeIno);
    expect(readdirSync(harness.paths.accountRailwayDir(alice.slug))).toEqual(beforeFiles);
    expect(readdirSync(harness.paths.accountsDir)).toEqual([alice.slug]);
  });

  test('remembers defaultWorkspaceId, clears workspace overrides, and handles single-workspace accounts', () => {
    const alice = harness.seedAccount({
      email: ALICE_EMAIL,
      name: ALICE_NAME,
      userId: ALICE_USER_ID,
      workspaces: ALICE_WORKSPACES,
      setGlobal: true,
    });
    const bob = harness.seedAccount({
      email: BOB_EMAIL,
      name: BOB_NAME,
      userId: BOB_USER_ID,
      workspaces: BOB_WORKSPACES,
    });
    const solo = harness.seedAccount({
      email: SOLO_EMAIL,
      name: SOLO_NAME,
      userId: SOLO_USER_ID,
      workspaces: SOLO_WORKSPACES,
    });
    expect(solo.defaultWorkspaceId).toBe(SOLO_WORKSPACES[0]!.id);

    const setGlobalAcme = harness.service.setGlobalAccount('alice', { workspace: 'acme' });
    expect(setGlobalAcme.ok).toBe(true);
    expect(harness.vault.getAccount(alice.slug)?.defaultWorkspaceId).toBe(ALICE_WORKSPACES[1]!.id);

    const recalled = harness.service.useAccount('alice');
    expect(recalled.ok).toBe(true);
    expect(recalled.workspace?.id).toBe(ALICE_WORKSPACES[1]!.id);

    const clearedForShell = harness.service.useAccount('alice', { clearWorkspace: true });
    expect(clearedForShell.ok).toBe(true);
    expect(clearedForShell.workspace).toBeNull();
    expect(clearedForShell.exportScript).toContain('unset RAILWAYP_WORKSPACE');
    expect(clearedForShell.exportScript).toContain('unset RAILWAYP_WORKSPACE_ID');
    expect(harness.vault.getAccount(alice.slug)?.defaultWorkspaceId).toBe(ALICE_WORKSPACES[1]!.id);

    const clearedShellStatus = harness.service.currentStatus(
      {
        ...harness.env,
        RAILWAYP_ACCOUNT: ALICE_EMAIL,
        RAILWAYP_HOME: harness.paths.shadowHomeDir(alice.slug),
      },
      harness.rootDir
    );
    expect(clearedShellStatus.effectiveScope).toBe('shell');
    expect(clearedShellStatus.effectiveWorkspace).toBeNull();

    const shellClearWs = harness.service.switchWorkspace(undefined, {
      clear: true,
      env: harness.env,
    });
    expect(shellClearWs.ok).toBe(true);
    expect(shellClearWs.exportScript).toBe('unset RAILWAYP_WORKSPACE\nunset RAILWAYP_WORKSPACE_ID');

    const globalClearWs = harness.service.switchWorkspace(undefined, {
      global: true,
      clear: true,
      env: harness.env,
    });
    expect(globalClearWs.ok).toBe(true);
    expect(harness.vault.load().globalWorkspaceId).toBeNull();
    expect(harness.vault.getAccount(alice.slug)?.defaultWorkspaceId).toBeNull();
    expect(existsSync(harness.paths.activeWorkspaceIdFile)).toBe(false);

    const switchGlobalViaAccount = harness.service.switchWorkspace('gamma', {
      accountQuery: 'bob',
      global: true,
      env: harness.env,
    });
    expect(switchGlobalViaAccount.ok).toBe(true);
    expect(harness.vault.load().globalAccount).toBe(bob.slug);
    expect(harness.vault.readActiveWorkspaceIdFile()).toBe(BOB_WORKSPACES[1]!.id);

    harness.vault.setAccountDefaultWorkspace(alice.slug, ALICE_WORKSPACES[0]!.id);
    const clearOtherGlobalWs = harness.service.switchWorkspace(undefined, {
      accountQuery: 'alice',
      global: true,
      clear: true,
      env: harness.env,
    });
    expect(clearOtherGlobalWs.ok).toBe(true);
    expect(harness.vault.getAccount(alice.slug)?.defaultWorkspaceId).toBeNull();
    expect(harness.vault.load().globalAccount).toBe(bob.slug);
    expect(harness.vault.load().globalWorkspaceId).toBe(BOB_WORKSPACES[1]!.id);
    expect(harness.vault.readActiveWorkspaceIdFile()).toBe(BOB_WORKSPACES[1]!.id);

    const switchShellViaAccount = harness.service.switchWorkspace('personal', {
      accountQuery: 'alice',
      env: harness.env,
    });
    expect(switchShellViaAccount.ok).toBe(true);
    expect(switchShellViaAccount.exportScript).toContain(
      `export RAILWAYP_ACCOUNT='${ALICE_EMAIL}'`
    );
    expect(switchShellViaAccount.exportScript).toContain(
      `export RAILWAYP_WORKSPACE_ID='${ALICE_WORKSPACES[0]!.id}'`
    );

    harness.vault.setAccountDefaultWorkspace(solo.slug, null);
    const soloSwitch = harness.service.useAccount('solo');
    expect(soloSwitch.ok).toBe(true);
    expect(soloSwitch.account?.slug).toBe(solo.slug);
    expect(soloSwitch.workspace?.id).toBe(SOLO_WORKSPACES[0]!.id);

    const soloGlobalAuto = harness.service.setGlobalAccount('solo');
    expect(soloGlobalAuto.ok).toBe(true);
    expect(soloGlobalAuto.workspace?.id).toBe(SOLO_WORKSPACES[0]!.id);
    expect(harness.vault.readActiveWorkspaceIdFile()).toBe(SOLO_WORKSPACES[0]!.id);

    const soloUseCleared = harness.service.useAccount('solo', { clearWorkspace: true });
    expect(soloUseCleared.ok).toBe(true);
    expect(soloUseCleared.workspace).toBeNull();

    const soloGlobalCleared = harness.service.setGlobalAccount('solo', { clearWorkspace: true });
    expect(soloGlobalCleared.ok).toBe(true);
    expect(soloGlobalCleared.workspace).toBeNull();
    expect(existsSync(harness.paths.activeWorkspaceIdFile)).toBe(false);

    const listed = harness.service.listWorkspaces({ accountQuery: 'solo', env: harness.env });
    expect(listed.ok).toBe(true);
    expect(listed.workspaces).toEqual(SOLO_WORKSPACES);
    expect(listed.activeWorkspaceId).toBeNull();
  });
});

describe('syncAccounts and env override warnings', () => {
  test('syncAccounts updates renamed and added workspaces, preserves defaults, and strips env tokens during probes', async () => {
    const renamedWorkspaces = [
      { id: ALICE_WORKSPACES[0]!.id, name: 'Personal Renamed' },
      { id: ALICE_WORKSPACES[1]!.id, name: 'Acme Platform' },
      { id: '99999999-9999-9999-9999-999999999999', name: 'New Staging Team' },
    ];
    const harness = buildRailwaypHarness({
      fakeEnv: {
        FAKE_RAILWAY_NAME: 'Alice Updated',
        FAKE_RAILWAY_EMAIL: ALICE_EMAIL,
        FAKE_RAILWAY_WORKSPACES_JSON: JSON.stringify(renamedWorkspaces),
        RAILWAY_API_TOKEN: 'invalid-must-be-stripped-during-probe',
        RAILWAY_TOKEN: 'invalid-project-token-must-be-stripped',
      },
    });
    try {
      const alice = harness.seedAccount({
        email: ALICE_EMAIL,
        name: ALICE_NAME,
        userId: ALICE_USER_ID,
        workspaces: ALICE_WORKSPACES,
        defaultWorkspaceId: ALICE_WORKSPACES[1]!.id,
        setGlobal: true,
      });

      const syncResult = await harness.service.syncAccounts({
        accountQuery: 'alice',
        env: harness.env,
      });
      expect(syncResult.ok).toBe(true);
      expect(syncResult.results).toHaveLength(1);
      expect(syncResult.results[0]?.workspaceCount).toBe(3);

      const updated = harness.vault.getAccount(alice.slug);
      expect(updated?.name).toBe('Alice Updated');
      expect(updated?.workspaces).toEqual(renamedWorkspaces);
      expect(updated?.defaultWorkspaceId).toBe(ALICE_WORKSPACES[1]!.id);
      expect(harness.vault.load().globalWorkspaceId).toBe(ALICE_WORKSPACES[1]!.id);
    } finally {
      harness.cleanup();
    }
  });

  test('syncAccounts drops removed global workspace and reports partial failures across --all', async () => {
    const reducedWorkspaces = [{ id: ALICE_WORKSPACES[0]!.id, name: 'Only Remaining' }];
    const harness = buildRailwaypHarness({
      fakeEnv: {
        FAKE_RAILWAY_NAME: ALICE_NAME,
        FAKE_RAILWAY_EMAIL: ALICE_EMAIL,
        FAKE_RAILWAY_WORKSPACES_JSON: JSON.stringify(reducedWorkspaces),
      },
    });
    try {
      const alice = harness.seedAccount({
        email: ALICE_EMAIL,
        name: ALICE_NAME,
        userId: ALICE_USER_ID,
        workspaces: ALICE_WORKSPACES,
        defaultWorkspaceId: ALICE_WORKSPACES[1]!.id,
        setGlobal: true,
      });
      harness.seedAccount({
        email: BOB_EMAIL,
        name: BOB_NAME,
        userId: BOB_USER_ID,
        workspaces: BOB_WORKSPACES,
        config: { loggedOut: true },
        saveBackup: false,
      });

      const allResult = await harness.service.syncAccounts({ all: true, env: harness.env });
      expect(allResult.ok).toBe(false);
      expect(allResult.results).toHaveLength(2);
      expect(allResult.results.find((entry) => entry.slug === alice.slug)?.ok).toBe(true);
      expect(allResult.results.find((entry) => entry.email === BOB_EMAIL)?.ok).toBe(false);

      expect(harness.vault.getAccount(alice.slug)?.defaultWorkspaceId).toBeNull();
      expect(harness.vault.load().globalWorkspaceId).toBeNull();
      expect(existsSync(harness.paths.activeWorkspaceIdFile)).toBe(false);
    } finally {
      harness.cleanup();
    }
  });

  test('surfaces RAILWAY_API_TOKEN and RAILWAY_TOKEN env override warnings without leaking secret values', () => {
    const harness = buildRailwaypHarness();
    try {
      harness.seedAccount({
        email: ALICE_EMAIL,
        workspaces: ALICE_WORKSPACES,
        defaultWorkspaceId: ALICE_WORKSPACES[0]!.id,
        setGlobal: true,
      });

      const apiSecret = 'fake-env-api-secret-99887766';
      const projectSecret = 'fake-env-project-secret-55443322';
      const status = harness.service.currentStatus(
        {
          ...harness.env,
          RAILWAY_API_TOKEN: apiSecret,
          RAILWAY_TOKEN: projectSecret,
        },
        harness.rootDir
      );

      expect(status.envOverrides).toEqual({
        hasApiToken: true,
        hasProjectToken: true,
        hasProjectId: false,
        hasAnyOverride: true,
      });

      const text = formatActiveStatusText(status);
      const serialized = JSON.stringify(serializeActiveStatus(status));

      expect(text).toContain('RAILWAY_API_TOKEN');
      expect(text).toContain('RAILWAY_TOKEN');
      expect(text).not.toContain(apiSecret);
      expect(text).not.toContain(projectSecret);
      expect(serialized).not.toContain(apiSecret);
      expect(serialized).not.toContain(projectSecret);
    } finally {
      harness.cleanup();
    }
  });
});
