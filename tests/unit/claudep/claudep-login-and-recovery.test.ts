import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PENDING_MIRROR_ACCOUNT } from '../../../src/domain/claudep/claudep-types';
import { ClaudepKeychain } from '../../../src/infrastructure/claudep/claudep-keychain';
import {
  buildHarness,
  FAKE_SECURITY,
  makeCredentialBlob,
  runCli,
  snapshotFor,
  type ClaudepHarness,
} from './claudep-cli-harness';

describe('ClaudepProvisioning login, claim, and import', () => {
  let harness: ClaudepHarness;

  beforeEach(() => {
    harness = buildHarness();
    process.env.FAKE_SECURITY = FAKE_SECURITY;
    process.env.FAKE_SECURITY_BINARY = FAKE_SECURITY;
    delete process.env.CLAUDEP_ACCOUNT;
    delete process.env.FAKE_CLAUDE_SIGN_IN_BLOB;
    delete process.env.FAKE_CLAUDE_SIGN_IN_EMAIL;
    delete process.env.FAKE_CLAUDE_SIGN_IN_RECORD_ARGS;
  });

  afterEach(() => {
    harness.cleanup();
    delete process.env.FAKE_SECURITY;
    delete process.env.FAKE_SECURITY_BINARY;
    delete process.env.CLAUDEP_ACCOUNT;
    delete process.env.FAKE_CLAUDE_SIGN_IN_BLOB;
    delete process.env.FAKE_CLAUDE_SIGN_IN_EMAIL;
    delete process.env.FAKE_CLAUDE_SIGN_IN_RECORD_ARGS;
  });

  test('login stages a sandbox, passes --email hint, adopts identity, and binds shell', async () => {
    const argsFile = join(harness.rootDir, 'recorded-args.txt');
    const blob = makeCredentialBlob({ accessToken: 'oat01-alice-login' });
    process.env.FAKE_CLAUDE_SIGN_IN_RECORD_ARGS = argsFile;
    process.env.FAKE_CLAUDE_SIGN_IN_BLOB = blob;
    process.env.FAKE_CLAUDE_SIGN_IN_EMAIL = 'Alice@Example.com';
    harness.probe.snapshots.set('alice@example.com', snapshotFor('alice@example.com', 85, 60));

    const result = await runCli(harness.cli, ['login', 'Alice@Example.com']);
    expect(result.code).toBe(0);
    expect(readFileSync(argsFile, 'utf8')).toBe('auth login --email alice@example.com');
    expect(harness.vault.listAccounts().map((a) => a.email)).toEqual(['alice@example.com']);
    expect(harness.keychain.readCredential(harness.paths.shadowKeychain('alice@example.com'))).toBe(
      blob
    );
    expect(result.out).toContain('export CLAUDEP_ACCOUNT="alice@example.com"');
  });

  test('login stashes pending mirror when identity cannot be determined, and claim attaches it', async () => {
    const blob = makeCredentialBlob({ accessToken: 'oat01-mystery-token' });
    process.env.FAKE_CLAUDE_SIGN_IN_BLOB = blob;

    const loginResult = await runCli(harness.cli, ['login']);
    expect(loginResult.code).toBe(1);
    expect(loginResult.err).toContain('claudep claim');
    expect(harness.keychain.readMirror(harness.paths.backupKeychain, PENDING_MIRROR_ACCOUNT)).toBe(
      blob
    );

    harness.probe.profileEmails.set(blob, 'alice@example.com');
    const claimResult = await runCli(harness.cli, ['claim', 'wrong@example.com']);
    expect(claimResult.code).toBe(0);
    expect(claimResult.err).toContain('filed under alice@example.com');
    expect(harness.vault.listAccounts().map((a) => a.email)).toEqual(['alice@example.com']);
    expect(
      harness.keychain.readMirror(harness.paths.backupKeychain, PENDING_MIRROR_ACCOUNT)
    ).toBeNull();
  });

  test('importCurrent imports from login keychain when token is usable', async () => {
    const blob = makeCredentialBlob({ accessToken: 'oat01-login-kc' });
    harness.keychain.writeCredential(harness.paths.realKeychain, blob);
    writeFileSync(
      harness.paths.realClaudeStatePath,
      JSON.stringify({
        oauthAccount: { emailAddress: 'alice@example.com', accountUuid: 'u-1' },
      }),
      'utf8'
    );

    const outcome = await harness.provisioning.importCurrent(true);
    expect(outcome.success).toBeTrue();
    expect(outcome.email).toBe('alice@example.com');
    expect(harness.vault.getGlobalAccount()).toBe('alice@example.com');
    expect(harness.keychain.readCredential(harness.paths.shadowKeychain('alice@example.com'))).toBe(
      blob
    );
  });

  test('importCurrent falls back to extractLiveDesktopCredential when login keychain has empty/expired token', async () => {
    const emptyBlob = JSON.stringify({
      claudeAiOauth: { accessToken: '', refreshToken: '', expiresAt: 0 },
    });
    harness.keychain.writeCredential(harness.paths.realKeychain, emptyBlob);

    const liveBlob = makeCredentialBlob({ accessToken: 'oat01-live-desktop-token' });
    harness.probe.desktopSession = {
      email: 'work@example.com',
      blob: liveBlob,
      oauthAccount: {
        emailAddress: 'work@example.com',
        accountUuid: 'uuid-work',
      },
    };

    const outcome = await harness.provisioning.importCurrent(true);
    expect(outcome.success).toBeTrue();
    expect(outcome.email).toBe('work@example.com');
    expect(outcome.message).toContain('active Claude session');
    expect(harness.vault.getGlobalAccount()).toBe('work@example.com');
    expect(harness.keychain.readCredential(harness.paths.shadowKeychain('work@example.com'))).toBe(
      liveBlob
    );
  });
});

describe('ClaudepRecovery inspect, repair, and backup safety', () => {
  let harness: ClaudepHarness;

  beforeEach(() => {
    harness = buildHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('refuses to overwrite valid backups with an empty token', () => {
    const validBlob = makeCredentialBlob({ accessToken: 'oat01-good-token' });
    const emptyBlob = JSON.stringify({
      claudeAiOauth: { accessToken: '', refreshToken: '' },
    });

    expect(harness.backups.save('alice@example.com', validBlob)).toEqual({
      store: true,
      login: true,
    });
    expect(harness.backups.save('alice@example.com', emptyBlob)).toEqual({
      store: false,
      login: false,
    });
    expect(harness.backups.recover('alice@example.com')?.blob).toBe(validBlob);
  });

  test('inspect and repair rebuild broken keychains and restore from claudep store or login keychain', () => {
    const validBlob = makeCredentialBlob({
      accessToken: 'oat01-recoverable',
      expiresAt: Date.parse('2026-11-06T12:00:00Z'),
    });
    harness.vault.registerAccount('alice@example.com');
    harness.shadow.ensure('alice@example.com', true);
    harness.keychain.writeCredential(harness.paths.shadowKeychain('alice@example.com'), validBlob);
    harness.backups.save('alice@example.com', validBlob);

    const beforeHealth = harness.recovery.inspect();
    expect(beforeHealth[0]?.hasCredential).toBeTrue();
    expect(beforeHealth[0]?.credentialExpiry).toBe('2026-11-06T12:00:00.000Z');
    expect(beforeHealth[0]?.backups).toEqual({ store: true, login: true });

    // Simulate a re-keyed sandbox keychain that cannot be unlocked.
    const shadowKc = harness.paths.shadowKeychain('alice@example.com');
    const shadowItemFile = `${shadowKc}.items.Claude Code-credentials.test-user`;
    writeFileSync(`${shadowKc}.rekeyed`, '');
    rmSync(shadowItemFile, { force: true });

    const actions = harness.recovery.repair(true);
    expect(actions.map((a) => a.action)).toEqual([
      'replaced a sandbox keychain that would not open',
      'restored the sign-in from the claudep store',
    ]);
    expect(existsSync(`${shadowKc}.rekeyed`)).toBeFalse();
    expect(harness.keychain.readCredential(shadowKc)).toBe(validBlob);

    // Now test restoring from login keychain when store copy is missing.
    rmSync(harness.paths.backupKeychain, { force: true });
    rmSync(`${harness.paths.backupKeychain}.items.claudep.alice@example.com`, { force: true });
    rmSync(shadowKc, { force: true });
    rmSync(shadowItemFile, { force: true });
    const loginActions = harness.recovery.repair(true);
    expect(loginActions.map((a) => a.action)).toContain(
      'restored the sign-in from the login keychain'
    );
    expect(loginActions.map((a) => a.action)).toContain('added a copy to the claudep store');
    expect(ClaudepKeychain.hasUsableToken(harness.keychain.readCredential(shadowKc))).toBeTrue();
  });
});
