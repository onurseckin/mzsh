import { afterEach, describe, expect, test } from 'bun:test';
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
  createFakeTtyIo,
  makeRailwayConfig,
  tick,
  trackPromise,
  writeRailwayConfigFile,
  type RailwaypHarness,
} from './railwayp-test-harness';

describe('RailwaypCli commands, aliases, JSON envelopes, and exit codes', () => {
  const harnesses: RailwaypHarness[] = [];

  const createHarness = (options?: Parameters<typeof buildRailwaypHarness>[0]): RailwaypHarness => {
    const harness = buildRailwaypHarness(options);
    harnesses.push(harness);
    return harness;
  };

  afterEach(() => {
    while (harnesses.length > 0) {
      harnesses.pop()?.cleanup();
    }
  });

  test('executes all commands, aliases, bare account shorthand, and help topics', async () => {
    const harness = createHarness({
      fakeEnv: {
        FAKE_RAILWAY_NAME: ALICE_NAME,
        FAKE_RAILWAY_EMAIL: ALICE_EMAIL,
        FAKE_RAILWAY_USER_ID: ALICE_USER_ID,
        FAKE_RAILWAY_WORKSPACES_JSON: JSON.stringify(ALICE_WORKSPACES),
      },
    });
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

    const helpAll = await harness.runCli(['help']);
    expect(helpAll.code).toBe(0);
    expect(helpAll.stdout).toContain('railwayp');
    expect(helpAll.stdout).toContain('workspace');

    expect((await harness.runCli(['--help'])).code).toBe(0);
    expect((await harness.runCli(['-h'])).code).toBe(0);
    expect((await harness.runCli(['workspace', '--help'])).stdout).toContain('--clear');
    expect((await harness.runCli(['help', 'nonexistent'])).code).toBe(2);

    const bareUse = await harness.runCli(['bob', '-w', 'gamma']);
    expect(bareUse.code).toBe(0);
    expect(bareUse.stdout).toContain(`export RAILWAYP_ACCOUNT='${BOB_EMAIL}'`);
    expect(bareUse.stdout).toContain(`export RAILWAYP_WORKSPACE_ID='${BOB_WORKSPACES[1]!.id}'`);

    const switchAlias = await harness.runCli(['switch', 'alice', '--json']);
    expect(switchAlias.code).toBe(0);
    const switchJson = switchAlias.json<{
      ok: boolean;
      command: string;
      scope: string;
      env: Record<string, string | null>;
    }>();
    expect(switchJson.ok).toBe(true);
    expect(switchJson.command).toBe('use');
    expect(switchJson.scope).toBe('shell');
    expect(switchJson.env.RAILWAYP_ACCOUNT).toBe(ALICE_EMAIL);

    const globalCmd = await harness.runCli(['global', 'bob', '-w', 'beta', '--json']);
    expect(globalCmd.code).toBe(0);
    expect(globalCmd.json<{ scope: string }>().scope).toBe('global');
    expect(harness.configStore.pointsToAccount(bob.slug)).toBe(true);

    const wsList = await harness.runCli(['ws', '--account', 'alice', '--json']);
    expect(wsList.code).toBe(0);
    expect(wsList.json<{ workspaces: unknown[] }>().workspaces).toHaveLength(2);

    const wsSwitch = await harness.runCli(['workspace', 'gamma']);
    expect(wsSwitch.code).toBe(0);
    expect(wsSwitch.stdout).toContain(`export RAILWAYP_WORKSPACE_ID='${BOB_WORKSPACES[1]!.id}'`);

    const wsClearGlobal = await harness.runCli(['ws', '--clear', '-g', '--json']);
    expect(wsClearGlobal.code).toBe(0);
    expect(harness.vault.load().globalWorkspaceId).toBeNull();

    const clearAlias = await harness.runCli(['unset']);
    expect(clearAlias.code).toBe(0);
    expect(clearAlias.stdout).toContain('unset RAILWAYP_ACCOUNT');
    expect(clearAlias.stderr).toContain('Cleared');

    const lsAlias = await harness.runCli(['ls', '--json']);
    expect(lsAlias.code).toBe(0);
    expect(lsAlias.json<{ accounts: unknown[] }>().accounts).toHaveLength(2);

    const statusAlias = await harness.runCli(['status', '--json']);
    expect(statusAlias.code).toBe(0);
    expect(statusAlias.json<{ effectiveScope: string }>().effectiveScope).toBe('global');

    const syncAlias = await harness.runCli(['refresh', 'alice', '--json']);
    expect(syncAlias.code).toBe(0);
    expect(syncAlias.json<{ ok: boolean; results: unknown[] }>().results).toHaveLength(1);

    const doctorRun = await harness.runCli(['doctor', '--json']);
    expect(doctorRun.code).toBe(0);
    const doctorJson = doctorRun.json<{
      ok: boolean;
      healthy: boolean;
      needsRepair: boolean;
      issues: unknown[];
      repairs: unknown[];
      accounts: unknown[];
    }>();
    expect(doctorJson.ok).toBe(true);
    expect(doctorJson.healthy).toBe(true);
    expect(doctorJson.needsRepair).toBe(false);
    expect(doctorJson.accounts).toHaveLength(2);

    const shellEnvForAlice: NodeJS.ProcessEnv = {
      ...harness.env,
      RAILWAYP_ACCOUNT: ALICE_EMAIL,
      RAILWAYP_HOME: harness.paths.shadowHomeDir(alice.slug),
    };
    const rmActive = await harness.runCli(['rm', 'alice'], { env: shellEnvForAlice });
    expect(rmActive.code).toBe(0);
    expect(rmActive.stdout).toContain('unset RAILWAYP_ACCOUNT');
    expect(rmActive.stderr).toContain(`Removed ${ALICE_EMAIL}`);

    const logoutRemaining = await harness.runCli(['remove', 'bob', '--json']);
    expect(logoutRemaining.code).toBe(0);
    expect(logoutRemaining.json<{ removedSlug: string }>().removedSlug).toBe(bob.slug);
  });

  test('supports login and import commands in text and --json modes', async () => {
    const harness = createHarness({
      fakeEnv: {
        FAKE_RAILWAY_NAME: ALICE_NAME,
        FAKE_RAILWAY_EMAIL: ALICE_EMAIL,
        FAKE_RAILWAY_USER_ID: ALICE_USER_ID,
        FAKE_RAILWAY_WORKSPACES_JSON: JSON.stringify(ALICE_WORKSPACES),
      },
    });

    writeRailwayConfigFile(harness.paths.globalConfigFile, makeRailwayConfig());
    const imported = await harness.runCli(['import', '-w', 'personal', '--json']);
    expect(imported.code).toBe(0);
    const importJson = imported.json<{
      ok: boolean;
      command: string;
      setGlobal: boolean;
      workspace: { id: string };
    }>();
    expect(importJson.ok).toBe(true);
    expect(importJson.command).toBe('import');
    expect(importJson.setGlobal).toBe(true);
    expect(importJson.workspace.id).toBe(ALICE_WORKSPACES[0]!.id);

    const loggedIn = await harness.runCli(['login', '--browserless', '-w', 'acme', '-g']);
    expect(loggedIn.code).toBe(0);
    expect(loggedIn.stdout).toContain(`export RAILWAYP_ACCOUNT='${ALICE_EMAIL}'`);
    expect(loggedIn.stderr).toContain('global default');
  });

  test('rejects unknown flags, conflicting flags, bad arity, and returns exit codes 1, 2, and 3', async () => {
    const harness = createHarness({
      fakeEnv: {
        FAKE_RAILWAY_LOGIN_EXIT_CODE: '1',
      },
    });
    harness.seedAccount({ email: ALICE_EMAIL, workspaces: ALICE_WORKSPACES });
    harness.seedAccount({ email: BOB_EMAIL, workspaces: BOB_WORKSPACES });

    const usageCases: readonly (readonly string[])[] = [
      ['list', '--bogus'],
      ['use', 'alice', '--unknown=1'],
      ['doctor', '--force'],
      ['use'],
      ['global'],
      ['logout'],
      ['use', 'alice', '-w'],
      ['list', 'extra-arg'],
      ['use', 'alice', '-w', 'acme', '--clear-workspace'],
      ['global', 'alice', '-w', 'acme', '--clear-workspace'],
      ['ws', '--list', 'acme'],
      ['ws', '--list', '--clear'],
      ['ws', 'acme', '--clear'],
      ['sync', 'alice', '--all'],
    ];
    for (const argv of usageCases) {
      const result = await harness.runCli(argv);
      expect(result.code).toBe(2);
    }

    expect((await harness.runCli(['use', 'missing-account', '--json'])).code).toBe(3);
    expect((await harness.runCli(['use', 'example.com', '--json'])).code).toBe(3);
    expect((await harness.runCli(['use', 'alice', '-w', 'missing-ws', '--json'])).code).toBe(3);
    expect((await harness.runCli(['workspace', '--json'])).code).toBe(3);
    expect((await harness.runCli(['sync', '--json'])).code).toBe(3);

    expect((await harness.runCli(['login', '--json'])).code).toBe(1);
    expect((await harness.runCli(['import', '--json'])).code).toBe(1);
  });

  test('handles RAILWAYP_NO_TUI, unavailable TTY, and interactive menu via pick alias', async () => {
    const harness = createHarness();
    harness.seedAccount({ email: ALICE_EMAIL, workspaces: ALICE_WORKSPACES, setGlobal: true });

    const blockedBare = await harness.runCli([], {
      env: { ...harness.env, RAILWAYP_NO_TUI: '1' },
    });
    expect(blockedBare.code).toBe(2);
    expect(blockedBare.stderr).toContain('RAILWAYP_NO_TUI');

    const blockedMenu = await harness.runCli(['menu'], {
      env: { ...harness.env, RAILWAYP_NO_TUI: 'true' },
    });
    expect(blockedMenu.code).toBe(2);

    const noTty = await harness.runCli(['pick'], {
      env: { ...harness.env, RAILWAYP_NO_TUI: '' },
      presentOptions: {
        ttyOptions: { stdin: null, stdout: null, exists: () => false },
      },
    });
    expect(noTty.code).toBe(1);
    expect(noTty.stderr).toContain('No terminal available');

    const io = createFakeTtyIo();
    const menuRun = trackPromise(
      harness.runCli([], {
        env: { ...harness.env, RAILWAYP_NO_TUI: '' },
        presentOptions: { io },
      })
    );
    await tick();
    await io.input.press('\r');
    const result = await menuRun.value();
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(`export RAILWAYP_ACCOUNT='${ALICE_EMAIL}'`);
  });

  test('never leaks OAuth, legacy, or environment tokens in text or JSON output across commands', async () => {
    const secrets = [
      'sentinel-oauth-access-secret-aaaa1111',
      'sentinel-oauth-refresh-secret-bbbb2222',
      'sentinel-legacy-token-secret-cccc3333',
      'sentinel-env-api-token-secret-dddd4444',
      'sentinel-env-project-token-secret-eeee5555',
    ];
    const harness = createHarness({
      fakeEnv: {
        FAKE_RAILWAY_NAME: ALICE_NAME,
        FAKE_RAILWAY_EMAIL: ALICE_EMAIL,
        FAKE_RAILWAY_USER_ID: ALICE_USER_ID,
        FAKE_RAILWAY_WORKSPACES_JSON: JSON.stringify(ALICE_WORKSPACES),
        FAKE_RAILWAY_ACCESS_TOKEN: secrets[0],
        FAKE_RAILWAY_REFRESH_TOKEN: secrets[1],
      },
    });
    harness.seedAccount({
      email: ALICE_EMAIL,
      workspaces: ALICE_WORKSPACES,
      defaultWorkspaceId: ALICE_WORKSPACES[0]!.id,
      config: { accessToken: secrets[0], refreshToken: secrets[1] },
      setGlobal: true,
    });
    harness.seedAccount({
      email: BOB_EMAIL,
      workspaces: BOB_WORKSPACES,
      config: { token: secrets[2] },
    });

    const envWithOverrides: NodeJS.ProcessEnv = {
      ...harness.env,
      RAILWAY_API_TOKEN: secrets[3],
      RAILWAY_TOKEN: secrets[4],
    };

    const commands: readonly (readonly string[])[] = [
      ['list'],
      ['list', '--json'],
      ['current'],
      ['current', '--json'],
      ['use', 'alice'],
      ['use', 'alice', '--json'],
      ['global', 'bob'],
      ['global', 'bob', '--json'],
      ['workspace', '-a', 'alice'],
      ['workspace', '-a', 'alice', '--json'],
      ['sync', 'alice'],
      ['sync', 'alice', '--json'],
      ['doctor'],
      ['doctor', '--json'],
      ['doctor', '--repair', '--json'],
    ];

    for (const argv of commands) {
      const result = await harness.runCli(argv, { env: envWithOverrides });
      const combined = `${result.stdout}\n${result.stderr}`;
      for (const secret of secrets) {
        expect(combined).not.toContain(secret);
      }
    }
  });
});
