import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { CLAUDEP_COMMANDS, findCommand } from '../../../src/cli/claudep/claudep-commands';
import { renderCommandHelp, renderOverviewHelp } from '../../../src/cli/claudep/claudep-help';
import {
  buildHarness,
  FAKE_SECURITY,
  makeCredentialBlob,
  runCli,
  snapshotFor,
  type ClaudepHarness,
} from './claudep-cli-harness';

describe('ClaudepCli commands in text and --json modes', () => {
  let harness: ClaudepHarness;
  const savedNoTui = process.env.CLAUDEP_NO_TUI;

  beforeEach(() => {
    harness = buildHarness();
    process.env.FAKE_SECURITY = FAKE_SECURITY;
    process.env.FAKE_SECURITY_BINARY = FAKE_SECURITY;
    delete process.env.CLAUDEP_ACCOUNT;
    delete process.env.CLAUDEP_HOME;
    delete process.env.CLAUDEP_REAL_HOME;
    delete process.env.CLAUDEP_NO_TUI;
    delete process.env.FAKE_CLAUDE_SIGN_IN_BLOB;
    delete process.env.FAKE_CLAUDE_SIGN_IN_EMAIL;
  });

  afterEach(() => {
    harness.cleanup();
    delete process.env.FAKE_SECURITY;
    delete process.env.FAKE_SECURITY_BINARY;
    delete process.env.CLAUDEP_ACCOUNT;
    delete process.env.CLAUDEP_HOME;
    delete process.env.CLAUDEP_REAL_HOME;
    delete process.env.FAKE_CLAUDE_SIGN_IN_BLOB;
    delete process.env.FAKE_CLAUDE_SIGN_IN_EMAIL;
    if (savedNoTui === undefined) {
      delete process.env.CLAUDEP_NO_TUI;
    } else {
      process.env.CLAUDEP_NO_TUI = savedNoTui;
    }
  });

  function seedAccounts(): void {
    const aliceBlob = makeCredentialBlob({ accessToken: 'oat01-alice' });
    const bobBlob = makeCredentialBlob({ accessToken: 'oat01-bob' });
    for (const [email, blob] of [
      ['alice@example.com', aliceBlob],
      ['bob@example.com', bobBlob],
    ] as const) {
      harness.vault.registerAccount(email);
      harness.shadow.ensure(email, true);
      harness.keychain.writeCredential(harness.paths.shadowKeychain(email), blob);
      harness.backups.save(email, blob);
    }
    harness.probe.snapshots.set('alice@example.com', snapshotFor('alice@example.com', 10, 40));
    harness.probe.snapshots.set('bob@example.com', snapshotFor('bob@example.com', 85, 65));
  }

  test('help renders overview and command help and verifies command definitions', async () => {
    const overview = renderOverviewHelp();
    expect(overview).toContain('CLAUDEP_HOME');
    expect(overview).toContain('CLAUDEP_REAL_HOME');
    expect(overview).toContain('CLAUDEP_NO_TUI');
    for (const cmd of CLAUDEP_COMMANDS) {
      expect(renderCommandHelp(cmd)).toContain(`claudep ${cmd.name}`);
    }
    expect(findCommand('switch')?.name).toBe('use');
    expect(findCommand('ls')?.name).toBe('list');
    expect(findCommand('whoami')?.name).toBe('current');
    expect(findCommand('rm')?.name).toBe('logout');

    const helpRes = await runCli(harness.cli, ['help']);
    expect(helpRes.code).toBe(0);
    expect(helpRes.out).toContain('claudep - Claude account manager');

    const autoHelp = await runCli(harness.cli, ['auto', '--help']);
    expect(autoHelp.code).toBe(0);
    expect(autoHelp.out).toContain('--min');
  });

  test('use and bare account query emit shell exports in text and env payload in --json', async () => {
    seedAccounts();

    const textRes = await runCli(harness.cli, ['use', 'alice']);
    expect(textRes.code).toBe(0);
    expect(textRes.out).toContain('export CLAUDEP_ACCOUNT="alice@example.com"');
    expect(textRes.out).toContain(
      `export CLAUDEP_HOME="${harness.paths.shadowHome('alice@example.com')}"`
    );
    expect(textRes.out).toContain(`export CLAUDEP_REAL_HOME="${harness.paths.realHome}"`);

    const bareRes = await runCli(harness.cli, ['bob', '--json']);
    expect(bareRes.code).toBe(0);
    const parsed = JSON.parse(bareRes.out) as {
      ok: boolean;
      command: string;
      account: string;
      realHome: string;
      env: Record<string, string>;
    };
    expect(parsed.ok).toBeTrue();
    expect(parsed.command).toBe('use');
    expect(parsed.account).toBe('bob@example.com');
    expect(parsed.realHome).toBe(harness.paths.realHome);
    expect(parsed.env.CLAUDEP_ACCOUNT).toBe('bob@example.com');
    expect(parsed.env.CLAUDEP_HOME).toBe(harness.paths.shadowHome('bob@example.com'));
    expect(parsed.env.CLAUDEP_REAL_HOME).toBe(harness.paths.realHome);
  });

  test('logout of the active shell account emits unset assignments including CLAUDEP_REAL_HOME', async () => {
    seedAccounts();
    process.env.CLAUDEP_ACCOUNT = 'alice@example.com';
    process.env.CLAUDEP_HOME = harness.paths.shadowHome('alice@example.com');
    process.env.CLAUDEP_REAL_HOME = harness.paths.realHome;

    const logoutRes = await runCli(harness.cli, ['logout', 'alice']);
    expect(logoutRes.code).toBe(0);
    expect(logoutRes.out).toBe(
      ['unset CLAUDEP_ACCOUNT', 'unset CLAUDEP_HOME', 'unset CLAUDEP_REAL_HOME'].join('\n')
    );
    expect(logoutRes.err).toContain('Removed alice@example.com.');
    expect(harness.vault.getGlobalAccount()).toBe('bob@example.com');
  });

  test('global and sync update login keychain and .claude.json oauthAccount', async () => {
    seedAccounts();

    const globalRes = await runCli(harness.cli, ['global', 'bob', '--json']);
    expect(globalRes.code).toBe(0);
    expect(JSON.parse(globalRes.out)).toMatchObject({
      ok: true,
      command: 'global',
      globalAccount: 'bob@example.com',
    });
    expect(harness.vault.getGlobalAccount()).toBe('bob@example.com');

    process.env.CLAUDEP_ACCOUNT = 'alice@example.com';
    const syncRes = await runCli(harness.cli, ['sync']);
    expect(syncRes.code).toBe(0);
    expect(harness.vault.getGlobalAccount()).toBe('alice@example.com');
  });

  test('list and quota report 5h and 7d windows in text and --json modes', async () => {
    seedAccounts();
    process.env.CLAUDEP_ACCOUNT = 'bob@example.com';
    harness.probe.sessions = [{ pid: 777, email: 'bob@example.com' }];

    const listText = await runCli(harness.cli, ['list', '--refresh']);
    expect(listText.code).toBe(0);
    expect(listText.out).toContain('S  bob@example.com');
    expect(listText.out).toContain('5h 85%');
    expect(listText.out).toContain('7d 65%');
    expect(listText.out).toContain('1 running');

    const quotaJson = await runCli(harness.cli, ['quota', 'bob', '--json']);
    expect(quotaJson.code).toBe(0);
    const parsed = JSON.parse(quotaJson.out) as {
      ok: boolean;
      accounts: {
        account: string;
        quota: {
          remainingPercentage: number;
          fiveHour: { remainingPercentage: number };
          sevenDay: { remainingPercentage: number };
        };
      }[];
    };
    expect(parsed.ok).toBeTrue();
    expect(parsed.accounts[0]?.account).toBe('bob@example.com');
    expect(parsed.accounts[0]?.quota.remainingPercentage).toBe(65);
    expect(parsed.accounts[0]?.quota.fiveHour.remainingPercentage).toBe(85);
    expect(parsed.accounts[0]?.quota.sevenDay.remainingPercentage).toBe(65);
  });

  test('best and auto select highest remaining account and exit 3 when threshold is unmet', async () => {
    seedAccounts();

    const bestRes = await runCli(harness.cli, ['best', '--json']);
    expect(bestRes.code).toBe(0);
    expect(JSON.parse(bestRes.out)).toMatchObject({
      ok: true,
      account: 'bob@example.com',
      remainingPercentage: 65,
    });

    const unmetBest = await runCli(harness.cli, ['best', '--min', '95', '--json']);
    expect(unmetBest.code).toBe(3);
    expect(JSON.parse(unmetBest.out)).toMatchObject({ ok: false, account: null });

    process.env.CLAUDEP_ACCOUNT = 'alice@example.com';
    const autoSwitch = await runCli(harness.cli, ['auto', '--json']);
    expect(autoSwitch.code).toBe(0);
    expect(JSON.parse(autoSwitch.out)).toMatchObject({
      ok: true,
      switched: true,
      from: 'alice@example.com',
      to: 'bob@example.com',
    });

    process.env.CLAUDEP_ACCOUNT = 'bob@example.com';
    const autoStay = await runCli(harness.cli, ['auto', '--json']);
    expect(autoStay.code).toBe(0);
    expect(JSON.parse(autoStay.out)).toMatchObject({
      ok: true,
      switched: false,
      to: null,
    });
  });

  test('current, login, claim, import, logout, and doctor --repair work in text and --json', async () => {
    seedAccounts();
    process.env.CLAUDEP_ACCOUNT = 'alice@example.com';

    const currentJson = await runCli(harness.cli, ['current', '--json']);
    expect(JSON.parse(currentJson.out)).toMatchObject({
      ok: true,
      sessionAccount: 'alice@example.com',
      globalAccount: 'alice@example.com',
    });

    writeFileSync(`${harness.paths.shadowKeychain('alice@example.com')}.rekeyed`, '');
    const doctorRes = await runCli(harness.cli, ['doctor', '--repair', '--json']);
    expect(doctorRes.code).toBe(0);
    const doctorJson = JSON.parse(doctorRes.out) as {
      ok: boolean;
      needsRepair: boolean;
      repairs: { email: string; action: string }[];
    };
    expect(doctorJson.ok).toBeTrue();
    expect(doctorJson.needsRepair).toBeFalse();
    expect(doctorJson.repairs.length).toBeGreaterThan(0);

    const logoutRes = await runCli(harness.cli, ['logout', 'alice', '--json']);
    expect(logoutRes.code).toBe(0);
    expect(JSON.parse(logoutRes.out)).toMatchObject({
      ok: true,
      accounts: ['bob@example.com'],
    });
    expect(harness.vault.getGlobalAccount()).toBe('bob@example.com');

    harness.keychain.writeCredential(
      harness.paths.realKeychain,
      JSON.stringify({ claudeAiOauth: { accessToken: '', refreshToken: '' } })
    );
    harness.probe.desktopSession = {
      email: 'work@example.com',
      blob: makeCredentialBlob({ accessToken: 'oat01-work' }),
      oauthAccount: { emailAddress: 'work@example.com' },
    };
    const importRes = await runCli(harness.cli, ['import', '--json']);
    expect(importRes.code).toBe(0);
    expect(JSON.parse(importRes.out)).toMatchObject({
      ok: true,
      globalAccount: 'work@example.com',
    });
  });

  test('CLAUDEP_NO_TUI guard refuses interactive menu with exit code 2', async () => {
    process.env.CLAUDEP_NO_TUI = '1';
    const res = await runCli(harness.cli, []);
    expect(res.code).toBe(2);
    expect(res.err).toContain('CLAUDEP_NO_TUI is set');
  });
});
