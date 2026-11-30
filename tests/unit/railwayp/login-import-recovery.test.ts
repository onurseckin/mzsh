import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  ALICE_EMAIL,
  ALICE_NAME,
  ALICE_USER_ID,
  ALICE_WORKSPACES,
  BOB_EMAIL,
  BOB_USER_ID,
  BOB_WORKSPACES,
  buildRailwaypHarness,
  FAKE_ACCESS_TOKEN,
  FAKE_RAILWAY,
  makeRailwayConfig,
  SOLO_EMAIL,
  SOLO_NAME,
  SOLO_USER_ID,
  SOLO_WORKSPACES,
  writeRailwayConfigFile,
  type RailwaypHarness,
} from './railwayp-test-harness';

describe('railwayp login, import, symlink safety, remove, and recovery', () => {
  const harnesses: RailwaypHarness[] = [];

  const trackHarness = (harness: RailwaypHarness): RailwaypHarness => {
    harnesses.push(harness);
    return harness;
  };

  afterEach(() => {
    while (harnesses.length > 0) {
      harnesses.pop()?.cleanup();
    }
  });

  test('login stages in isolation, preserves existing projects on re-auth, and keeps ~/.ssh and Library linked', async () => {
    const harness = trackHarness(
      buildRailwaypHarness({
        fakeEnv: {
          FAKE_RAILWAY_NAME: ALICE_NAME,
          FAKE_RAILWAY_EMAIL: ALICE_EMAIL,
          FAKE_RAILWAY_USER_ID: ALICE_USER_ID,
          FAKE_RAILWAY_WORKSPACES_JSON: JSON.stringify(ALICE_WORKSPACES),
          FAKE_RAILWAY_ACCESS_TOKEN: 'fake-access-token-initial-001',
        },
      })
    );
    mkdirSync(join(harness.fakeHome, 'Library'), { recursive: true, mode: 0o700 });

    const first = await harness.service.login({ browserless: true, workspace: 'acme' });
    expect(first.ok).toBe(true);
    expect(first.account?.email).toBe(ALICE_EMAIL);
    expect(first.workspace?.id).toBe(ALICE_WORKSPACES[1]!.id);
    expect(first.setGlobal).toBe(false);
    expect(first.exportScript).toContain(`export RAILWAYP_ACCOUNT='${ALICE_EMAIL}'`);
    expect(first.exportScript).toContain(
      `export RAILWAYP_WORKSPACE_ID='${ALICE_WORKSPACES[1]!.id}'`
    );
    expect(readdirSync(harness.paths.stagingDir)).toEqual([]);

    const slug = first.account!.slug;
    expect(harness.backups.hasValidBackup(slug)).toBe(true);
    const sshLink = join(harness.paths.shadowHomeDir(slug), '.ssh');
    expect(lstatSync(sshLink).isSymbolicLink()).toBe(true);
    expect(readlinkSync(sshLink)).toBe(join(harness.fakeHome, '.ssh'));
    const libraryLink = join(harness.paths.shadowHomeDir(slug), 'Library');
    expect(lstatSync(libraryLink).isSymbolicLink()).toBe(true);
    expect(readlinkSync(libraryLink)).toBe(join(harness.fakeHome, 'Library'));
    expect(existsSync(join(harness.paths.shadowHomeDir(slug), '.railwayp'))).toBe(false);

    const existingProject = {
      projectPath: '/synthetic/repo/api',
      name: 'demo-api',
      project: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      environment: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      environmentName: 'production',
      service: 'api',
    };
    const configWithProject = makeRailwayConfig({
      userId: ALICE_USER_ID,
      accessToken: 'fake-access-token-initial-001',
      projects: { '/synthetic/repo/api': existingProject },
    });
    harness.configStore.writeConfigAtomic(harness.paths.accountConfigFile(slug), configWithProject);

    const reauthHarness = trackHarness(
      buildRailwaypHarness({
        fakeEnv: {
          FAKE_RAILWAY_NAME: ALICE_NAME,
          FAKE_RAILWAY_EMAIL: ALICE_EMAIL,
          FAKE_RAILWAY_USER_ID: ALICE_USER_ID,
          FAKE_RAILWAY_WORKSPACES_JSON: JSON.stringify(ALICE_WORKSPACES),
          FAKE_RAILWAY_ACCESS_TOKEN: 'fake-access-token-rotated-002',
        },
      })
    );
    const reauthAccount = reauthHarness.seedAccount({
      email: ALICE_EMAIL,
      name: ALICE_NAME,
      userId: ALICE_USER_ID,
      workspaces: ALICE_WORKSPACES,
      config: {
        userId: ALICE_USER_ID,
        accessToken: 'fake-access-token-initial-001',
        projects: { '/synthetic/repo/api': existingProject },
      },
    });

    const reauth = await reauthHarness.service.login();
    expect(reauth.ok).toBe(true);
    const updatedConfig = reauthHarness.configStore.readAccountConfig(reauthAccount.slug);
    expect(updatedConfig?.user?.accessToken).toBe('fake-access-token-rotated-002');
    expect(updatedConfig?.projects['/synthetic/repo/api']).toEqual(existingProject);
  });

  test('failed login cleans staging and leaves vault empty', async () => {
    const harness = trackHarness(
      buildRailwaypHarness({
        fakeEnv: {
          FAKE_RAILWAY_LOGIN_EXIT_CODE: '1',
        },
      })
    );

    const failed = await harness.service.login();
    expect(failed.ok).toBe(false);
    expect(harness.vault.listAccounts()).toHaveLength(0);
    expect(readdirSync(harness.paths.stagingDir)).toEqual([]);
  });

  test('importCurrent backs up original ~/.railway, converts it to a directory symlink, and survives atomic login/logout', async () => {
    const harness = trackHarness(
      buildRailwaypHarness({
        fakeEnv: {
          FAKE_RAILWAY_NAME: ALICE_NAME,
          FAKE_RAILWAY_EMAIL: ALICE_EMAIL,
          FAKE_RAILWAY_USER_ID: ALICE_USER_ID,
          FAKE_RAILWAY_WORKSPACES_JSON: JSON.stringify(ALICE_WORKSPACES),
        },
      })
    );

    writeRailwayConfigFile(harness.paths.globalConfigFile, makeRailwayConfig());
    writeFileSync(
      join(harness.paths.globalRailwayDir, 'preferences.json'),
      JSON.stringify({ telemetryDisabled: true }),
      { encoding: 'utf8', mode: 0o600 }
    );

    const imported = await harness.service.importCurrent({ workspace: 'personal' });
    expect(imported.ok).toBe(true);
    expect(imported.setGlobal).toBe(true);
    expect(imported.account?.email).toBe(ALICE_EMAIL);
    expect(imported.workspace?.id).toBe(ALICE_WORKSPACES[0]!.id);

    expect(existsSync(join(harness.paths.initialGlobalBackupDir, 'config.json'))).toBe(true);
    expect(existsSync(join(harness.paths.initialGlobalBackupDir, 'preferences.json'))).toBe(true);

    const globalStat = lstatSync(harness.paths.globalRailwayDir);
    expect(globalStat.isSymbolicLink()).toBe(true);
    expect(harness.configStore.pointsToAccount(imported.account!.slug)).toBe(true);
    expect(lstatSync(harness.paths.globalConfigFile).isSymbolicLink()).toBe(false);

    const loginRun = spawnSync(FAKE_RAILWAY, ['login'], {
      env: {
        ...harness.env,
        HOME: harness.fakeHome,
        FAKE_RAILWAY_ACCESS_TOKEN: 'fake-atomic-login-token-123',
      },
      encoding: 'utf8',
    });
    expect(loginRun.status).toBe(0);
    expect(lstatSync(harness.paths.globalRailwayDir).isSymbolicLink()).toBe(true);
    expect(lstatSync(harness.paths.globalConfigFile).isSymbolicLink()).toBe(false);
    expect(statSync(harness.paths.accountConfigFile(imported.account!.slug)).mode & 0o777).toBe(
      0o600
    );
    expect(harness.configStore.readAccountConfig(imported.account!.slug)?.user?.accessToken).toBe(
      'fake-atomic-login-token-123'
    );

    const logoutRun = spawnSync(FAKE_RAILWAY, ['logout'], {
      env: { ...harness.env, HOME: harness.fakeHome },
      encoding: 'utf8',
    });
    expect(logoutRun.status).toBe(0);
    expect(lstatSync(harness.paths.globalRailwayDir).isSymbolicLink()).toBe(true);
    expect(harness.configStore.inspectAccountAuth(imported.account!.slug).authenticated).toBe(
      false
    );
  });

  test('removeAccount detaches global symlink, promotes replacement, emits shell clear, and backups resist logged-out overwrites', () => {
    const harness = trackHarness(buildRailwaypHarness());
    const alice = harness.seedAccount({
      email: ALICE_EMAIL,
      workspaces: ALICE_WORKSPACES,
      defaultWorkspaceId: ALICE_WORKSPACES[0]!.id,
      setGlobal: true,
    });
    const bob = harness.seedAccount({
      email: BOB_EMAIL,
      workspaces: BOB_WORKSPACES,
      defaultWorkspaceId: BOB_WORKSPACES[1]!.id,
    });

    harness.configStore.writeConfigAtomic(
      harness.paths.accountConfigFile(alice.slug),
      makeRailwayConfig({ loggedOut: true })
    );
    expect(harness.backups.backupAccountConfig(alice.slug)).toBe(false);
    expect(harness.backups.hasValidBackup(alice.slug)).toBe(true);
    const savedBackup = harness.configStore.readConfig(
      harness.paths.accountBackupConfigFile(alice.slug)
    );
    expect(savedBackup?.user?.accessToken).toBe(FAKE_ACCESS_TOKEN);

    const shellEnv: NodeJS.ProcessEnv = {
      ...harness.env,
      RAILWAYP_ACCOUNT: ALICE_EMAIL,
      RAILWAYP_HOME: harness.paths.shadowHomeDir(alice.slug),
    };
    const removeAlice = harness.service.removeAccount('alice', shellEnv);
    expect(removeAlice.ok).toBe(true);
    expect(removeAlice.clearedShell).toBe(true);
    expect(removeAlice.exportScript).toContain('unset RAILWAYP_ACCOUNT');
    expect(removeAlice.newGlobalAccount).toBe(bob.slug);
    expect(harness.configStore.pointsToAccount(bob.slug)).toBe(true);
    expect(existsSync(harness.paths.accountDir(alice.slug))).toBe(false);
    expect(existsSync(harness.paths.accountBackupConfigFile(alice.slug))).toBe(false);

    const removeBob = harness.service.removeAccount('bob', harness.env);
    expect(removeBob.ok).toBe(true);
    expect(removeBob.clearedShell).toBe(false);
    expect(removeBob.exportScript).toBeNull();
    expect(removeBob.newGlobalAccount).toBeNull();
    expect(existsSync(harness.paths.globalRailwayDir)).toBe(false);
    expect(existsSync(harness.paths.activeWorkspaceIdFile)).toBe(false);
  });

  test('doctor detects and doctor --repair fixes drifted symlink, file-symlinked config.json, missing shadow home, wiped config, stale workspace cache, and flags expired tokens', () => {
    const harness = trackHarness(buildRailwaypHarness());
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
      config: {
        userId: BOB_USER_ID,
        tokenExpiresAt: Math.floor(Date.now() / 1000) - 3600,
      },
    });

    expect(harness.service.inspect().ok).toBe(true);

    rmSync(harness.paths.globalRailwayDir, { force: true });
    mkdirSync(harness.paths.globalRailwayDir, { recursive: true, mode: 0o700 });
    writeRailwayConfigFile(harness.paths.globalConfigFile, makeRailwayConfig({ loggedOut: true }));

    const aliceConfigPath = harness.paths.accountConfigFile(alice.slug);
    const externalConfig = join(harness.rootDir, 'external-config.json');
    writeRailwayConfigFile(externalConfig, makeRailwayConfig({ loggedOut: true }));
    rmSync(aliceConfigPath, { force: true });
    symlinkSync(externalConfig, aliceConfigPath);

    rmSync(harness.paths.shadowHomeDir(bob.slug), { recursive: true, force: true });

    writeFileSync(harness.paths.activeWorkspaceIdFile, 'stale-id-value\n', 'utf8');

    const before = harness.service.inspect();
    expect(before.ok).toBe(false);
    const codes = before.issues.map((issue) => issue.code);
    expect(codes).toContain('global_symlink_drift');
    expect(codes).toContain('config_symlinked');
    expect(codes).toContain('config_unauthenticated_recoverable');
    expect(codes).toContain('shadow_home_missing');
    expect(codes).toContain('active_workspace_file_drift');

    const after = harness.service.repair();
    expect(after.ok).toBe(true);
    expect(after.repairs.length).toBeGreaterThanOrEqual(4);
    expect(after.globalSymlinkHealthy).toBe(true);
    expect(after.activeWorkspaceFileSynced).toBe(true);
    expect(harness.configStore.pointsToAccount(alice.slug)).toBe(true);
    expect(lstatSync(aliceConfigPath).isSymbolicLink()).toBe(false);
    expect(harness.configStore.inspectAccountAuth(alice.slug).authenticated).toBe(true);
    expect(harness.configStore.isShadowHomeReady(bob.slug)).toBe(true);
    expect(harness.configStore.inspectAccountAuth(bob.slug).authenticated).toBe(true);

    const tokenWarning = after.issues.find(
      (issue) => issue.code === 'token_expired' && issue.account === bob.slug
    );
    expect(tokenWarning?.severity).toBe('warning');
    expect(tokenWarning?.repairable).toBe(false);
  });

  test('doctor --repair quarantines both invalid JSON and schema-invalid vault.json files', () => {
    const syntaxHarness = trackHarness(buildRailwaypHarness());
    writeFileSync(syntaxHarness.paths.vaultFile, '{broken-vault', {
      encoding: 'utf8',
      mode: 0o600,
    });

    const syntaxBefore = syntaxHarness.service.inspect();
    expect(syntaxBefore.ok).toBe(false);
    expect(syntaxBefore.issues.some((issue) => issue.code === 'vault_corrupt')).toBe(true);

    const syntaxRepaired = syntaxHarness.service.repair();
    expect(syntaxRepaired.ok).toBe(true);
    expect(syntaxRepaired.repairs.some((step) => step.includes('corrupt vault'))).toBe(true);
    expect(
      readdirSync(syntaxHarness.vaultDir).some((name) => name.startsWith('vault.json.corrupt-'))
    ).toBe(true);

    const schemaHarness = trackHarness(buildRailwaypHarness());
    const badSchemaPayload = JSON.stringify({ version: 2, accounts: 'bad' });
    writeFileSync(schemaHarness.paths.vaultFile, badSchemaPayload, {
      encoding: 'utf8',
      mode: 0o600,
    });

    expect(schemaHarness.service.inspect().issues.some((i) => i.code === 'vault_corrupt')).toBe(
      true
    );
    const schemaRepaired = schemaHarness.service.repair();
    expect(schemaRepaired.ok).toBe(true);
    const quarantined = readdirSync(schemaHarness.vaultDir).filter((name) =>
      name.startsWith('vault.json.corrupt-')
    );
    expect(quarantined).toHaveLength(1);
    expect(statSync(join(schemaHarness.vaultDir, quarantined[0]!)).mode & 0o777).toBe(0o600);
  });

  test('login and importCurrent auto-select a sole workspace and default fake-railway whoami returns valid JSON', async () => {
    const soloEnv = {
      FAKE_RAILWAY_NAME: SOLO_NAME,
      FAKE_RAILWAY_EMAIL: SOLO_EMAIL,
      FAKE_RAILWAY_USER_ID: SOLO_USER_ID,
      FAKE_RAILWAY_WORKSPACES_JSON: JSON.stringify(SOLO_WORKSPACES),
    };
    const loginHarness = trackHarness(buildRailwaypHarness({ fakeEnv: soloEnv }));
    const loggedIn = await loginHarness.service.login();
    expect(loggedIn.ok).toBe(true);
    expect(loggedIn.workspace?.id).toBe(SOLO_WORKSPACES[0]!.id);
    expect(loggedIn.exportScript).toContain(
      `export RAILWAYP_WORKSPACE_ID='${SOLO_WORKSPACES[0]!.id}'`
    );

    const importHarness = trackHarness(buildRailwaypHarness({ fakeEnv: soloEnv }));
    writeRailwayConfigFile(importHarness.paths.globalConfigFile, makeRailwayConfig());
    const imported = await importHarness.service.importCurrent();
    expect(imported.ok).toBe(true);
    expect(imported.workspace?.id).toBe(SOLO_WORKSPACES[0]!.id);
    expect(importHarness.vault.readActiveWorkspaceIdFile()).toBe(SOLO_WORKSPACES[0]!.id);

    const defaultFixtureHarness = trackHarness(buildRailwaypHarness());
    writeRailwayConfigFile(defaultFixtureHarness.paths.globalConfigFile, makeRailwayConfig());
    const whoami = await defaultFixtureHarness.cliAdapter.whoami(defaultFixtureHarness.fakeHome);
    expect(whoami.ok).toBe(true);
    if (whoami.ok) {
      expect(whoami.payload.workspaces).toHaveLength(2);
    }
  });
});
